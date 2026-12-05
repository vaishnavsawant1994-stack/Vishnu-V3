from __future__ import annotations
from dataclasses import dataclass
from enum import IntEnum
from pathlib import Path
import sqlite3
import json
from typing import Any, Callable, Mapping
from urllib.parse import urlparse
from core.permissions import PermissionDecision, PermissionEngine
from desktop.operator_context import current_operator_request
from tools.contracts import validate_contract

class Risk(IntEnum): READ_ONLY=0; REVERSIBLE=1; EXTERNAL_SIDE_EFFECT=2; DESTRUCTIVE=3; CRITICAL=4
@dataclass(frozen=True)
class VerificationResult:
    verified: bool; reason: str; evidence: dict[str,Any]
@dataclass
class Tool:
    name:str; description:str; handler:Callable[[dict[str,Any]],Any]; risk:Risk=Risk.READ_ONLY
    verifier:Callable[[dict[str,Any],Any],Any]|None=None; rollback:Callable[[dict[str,Any],Any],Any]|None=None; rollback_description:str=''
    allowed_destinations:tuple[str,...]|None=None; verification_required:bool=False; requires_reauth:bool=False
    connector_id:str|None=None; capability:str|None=None; minimum_risk:Risk|None=None; prohibited_data_classifications:tuple[str,...]=(); prohibited:bool=False
    prepare:Callable[[dict[str,Any]],dict[str,Any]]|None=None; on_reject:Callable[[dict[str,Any]],Any]|None=None; requires_trusted_context:bool=False
    input_schema:Mapping[str,Any]|None=None; output_schema:Mapping[str,Any]|None=None
    input_validator:Callable[[dict[str,Any]],Any]|None=None; output_validator:Callable[[Any],Any]|None=None
    idempotency_supported:bool=False; verification_method:str|None=None
class ToolRegistry:
    def __init__(self,settings):
        self.settings=settings; self.permissions=PermissionEngine(settings.autonomy_mode); self._tools={}; self.emergency_stop=False; self.computer_control_enabled=False; self._control_path=None; self._approval_path=None; self.policy_gateway=None; self.recovery_authority=None; self._data_root=None; self.device_registry=None
        data_dir=getattr(settings,'data_dir',None)
        if data_dir is not None:self.bind_data_root(data_dir)
    def bind_data_root(self,data_dir):
        data_root=Path(data_dir)
        if self._data_root is not None and self._data_root!=data_root:raise RuntimeError('tool registry data root is already bound')
        if self._data_root is not None:return self._data_root
        self._data_root=data_root;self._control_path=data_root/'runtime-controls.sqlite3';self._approval_path=data_root/'trusted-actions.sqlite3';self._control_path.parent.mkdir(parents=True,exist_ok=True)
        with self._control_con() as con:
            con.execute('CREATE TABLE IF NOT EXISTS runtime_controls (key TEXT PRIMARY KEY,value TEXT NOT NULL)')
            row=con.execute("SELECT value FROM runtime_controls WHERE key='emergency_stop'").fetchone();self.emergency_stop=bool(row and row[0]=='1')
            row=con.execute("SELECT value FROM runtime_controls WHERE key='computer_control_enabled'").fetchone();self.computer_control_enabled=bool(row and row[0]=='1')
            row=con.execute("SELECT value FROM runtime_controls WHERE key='autonomy_mode'").fetchone()
            if row and row[0] in {'observe','suggest','ask','act'}:self.permissions.mode=row[0]
            row=con.execute("SELECT value FROM runtime_controls WHERE key='owner_permission_rules'").fetchone()
            if row:
                try:self.permissions.set_rules(json.loads(row[0]))
                except (TypeError,ValueError):pass
        from security.approvals import ApprovalManager
        from security.policy_gateway import PolicyGateway
        self.policy_gateway=PolicyGateway(data_root/'operator-policies.sqlite3',emergency_stop=lambda:self.emergency_stop,security_epoch_provider=lambda:ApprovalManager(path=self._approval_path).current_security_epoch())
        return data_root
    def set_computer_control_enabled(self,enabled:bool):
        if type(enabled) is not bool:raise ValueError('computer control state must be a boolean')
        if self._control_path is None:raise RuntimeError('computer control settings require a bound local data directory')
        with self._control_con() as con:con.execute("INSERT OR REPLACE INTO runtime_controls(key,value) VALUES('computer_control_enabled',?)",('1' if enabled else '0',))
        self.computer_control_enabled=enabled
        return self.computer_control_enabled
    def _control_con(self):return sqlite3.connect(self._control_path)
    def current_security_epoch(self):
        if self._approval_path is None:return 0
        from security.approvals import ApprovalManager
        return ApprovalManager(path=self._approval_path).current_security_epoch()
    def ensure_recovery_authority(self):
        if self.recovery_authority is not None:return self.recovery_authority
        if self._data_root is None:raise RuntimeError('recovery authority requires local data directory')
        from recovery.recovery_authority import DurableRecoveryAuthority
        self.recovery_authority=DurableRecoveryAuthority(self._data_root/'operator-transactions.sqlite3',emergency_stop=lambda:self.emergency_stop,policy_gateway=self.policy_gateway,security_epoch_provider=self.current_security_epoch)
        return self.recovery_authority
    def set_emergency_stop(self,enabled:bool):
        previous=self.emergency_stop;self.emergency_stop=bool(enabled)
        if self._control_path is not None:
            with self._control_con() as con:con.execute("INSERT OR REPLACE INTO runtime_controls(key,value) VALUES('emergency_stop',?)",('1' if enabled else '0',))
        if self.emergency_stop and not previous and self._approval_path is not None and self._approval_path.exists():
            from security.approvals import ApprovalManager;ApprovalManager(path=self._approval_path).advance_security_epoch()
        if self.emergency_stop and not previous and self.recovery_authority is not None:self.recovery_authority.emergency_stop_snapshot()
        return self.emergency_stop
    def evaluate_policy(self,operation,**kwargs):
        if self.policy_gateway is None:raise PermissionError('policy gateway is unavailable; default deny')
        return self.policy_gateway.evaluate(operation,**kwargs)
    def policy_snapshot(self,owner_id='owner'):
        if self.policy_gateway is None:return {'policies':[],'recent_use':[],'safe_default':'deny','schema_version':None}
        return self.policy_gateway.owner_snapshot(owner_id)
    def recovery_snapshot(self,transaction_id):return self.ensure_recovery_authority().owner_view(transaction_id)
    @staticmethod
    def validate_input(tool,parameters):
        if not isinstance(parameters,dict):raise ValueError('tool parameters must be an object')
        if tool.input_schema is not None:validate_contract(parameters,tool.input_schema,label=f'{tool.name} input')
        if tool.input_validator is not None:
            verdict=tool.input_validator(parameters)
            if verdict is False:raise ValueError('tool input contract rejected parameters')
        return parameters
    @staticmethod
    def validate_output(tool,result):
        if tool.output_schema is not None:validate_contract(result,tool.output_schema,label=f'{tool.name} output')
        if tool.output_validator is not None:
            verdict=tool.output_validator(result)
            if verdict is False:raise ValueError('tool output contract rejected result')
        return result
    def dispatch(self,tool,parameters):
        """Final fail-closed contract check at the exact handler boundary."""
        self.validate_input(tool,parameters)
        result=tool.handler(parameters)
        self.validate_output(tool,result)
        return result
    def contract_snapshot(self,tool):
        return {'name':tool.name,'input_schema':dict(tool.input_schema or {}),'output_schema':dict(tool.output_schema or {}),'input_validator':bool(tool.input_validator),'output_validator':bool(tool.output_validator),'idempotency_supported':bool(tool.idempotency_supported),'verification_method':tool.verification_method,'verification_required':bool(tool.verification_required),'prohibited':bool(tool.prohibited),'risk':tool.risk.name}
    def register(self,tool:Tool):
        if tool.name in self._tools:raise ValueError(f'Duplicate tool {tool.name}')
        if tool.minimum_risk is not None and int(tool.risk)<int(tool.minimum_risk):tool.risk=Risk(int(tool.minimum_risk))
        if tool.input_schema is not None and not isinstance(tool.input_schema,Mapping):raise ValueError(f'tool {tool.name} input_schema must be an object')
        if tool.output_schema is not None and not isinstance(tool.output_schema,Mapping):raise ValueError(f'tool {tool.name} output_schema must be an object')
        self._tools[tool.name]=tool
    def get(self,name):return self._tools[name]
    def all(self):return list(self._tools.values())
    def schema_text(self):
        rows=[]
        for t in self._tools.values():
            if t.prohibited:continue
            contract='typed' if t.input_schema or t.output_schema or t.input_validator or t.output_validator else 'legacy-compatible'
            rows.append(f'- {t.name}: {t.description}; risk={t.risk.name}; contract={contract}')
        return '\n'.join(rows)
    def set_autonomy_mode(self,mode):
        mode=str(mode).lower().strip()
        if mode not in {'observe','suggest','ask','act'}:raise ValueError('invalid autonomy mode')
        self.permissions.mode=mode
        if self._control_path is not None:
            owner_mode='safe' if mode in {'observe','suggest'} else 'balanced' if mode=='ask' else 'custom'
            with self._control_con() as con:
                con.execute("INSERT OR REPLACE INTO runtime_controls(key,value) VALUES('autonomy_mode',?)",(mode,))
                con.execute("INSERT OR REPLACE INTO runtime_controls(key,value) VALUES('permission_mode',?)",(owner_mode,))
        return mode
    @staticmethod
    def permission_operation(tool, parameters):
        """Map a registered capability to the owner-facing permission group."""
        name=' '.join((str(getattr(tool,'name','')),str(getattr(tool,'description','')),str(getattr(tool,'capability','') or ''),str(getattr(tool,'connector_id','') or ''))).casefold()
        risk=int(getattr(tool,'risk',Risk.READ_ONLY))
        if risk==int(Risk.READ_ONLY):return 'read'
        if any(word in name for word in ('financial','payment','invoice','purchase','subscription','charge','refund')):return 'financial_actions'
        if any(word in name for word in ('credential','provider','security','permission','account setting','passkey','password')):return 'account_security_changes'
        if any(word in name for word in ('delete','remove','destroy','erase')):return 'delete'
        if any(word in name for word in ('email','message','send','share','publish','post to')):return 'external_communication'
        if any(word in name for word in ('workflow','deploy','execute','run code','shell','command','integration')):return 'execute_actions'
        if risk>=int(Risk.CRITICAL):return 'account_security_changes'
        if risk>=int(Risk.DESTRUCTIVE):return 'delete'
        if risk>=int(Risk.EXTERNAL_SIDE_EFFECT):return 'execute_actions'
        if any(word in name for word in ('read','list','search','get','inspect','view')):return 'read'
        if any(word in name for word in ('create','new','add','draft')):return 'create'
        if any(word in name for word in ('edit','update','organize','rename','move','modify')):return 'edit'
        return None
    def set_owner_permission_rules(self,rules):
        clean=self.permissions.set_rules(rules)
        if self._control_path is not None:
            with self._control_con() as con:con.execute("INSERT OR REPLACE INTO runtime_controls(key,value) VALUES('owner_permission_rules',?)",(json.dumps(clean,sort_keys=True,separators=(',',':')),))
        return clean
    def update_owner_permissions(self,mode,rules):
        mode=str(mode).lower().strip()
        if mode not in {'safe','balanced','custom'}:raise ValueError('invalid owner permission mode')
        candidate=PermissionEngine(self.permissions.mode)
        clean=candidate.set_rules(rules)
        runtime_mode='observe' if mode=='safe' else 'ask'
        if self._control_path is not None:
            with self._control_con() as con:
                con.execute('BEGIN IMMEDIATE')
                con.execute("INSERT OR REPLACE INTO runtime_controls(key,value) VALUES('permission_mode',?)",(mode,))
                con.execute("INSERT OR REPLACE INTO runtime_controls(key,value) VALUES('autonomy_mode',?)",(runtime_mode,))
                con.execute("INSERT OR REPLACE INTO runtime_controls(key,value) VALUES('owner_permission_rules',?)",(json.dumps(clean,sort_keys=True,separators=(',',':')),))
                con.commit()
        self.permissions.mode=runtime_mode
        self.permissions.rules=clean
        return {'mode':mode,'rules':dict(clean)}
    def owner_permissions(self):
        mode={'observe':'safe','suggest':'safe','ask':'balanced','act':'custom'}.get(self.permissions.mode,'balanced')
        if self._control_path is not None:
            with self._control_con() as con:
                row=con.execute("SELECT value FROM runtime_controls WHERE key='permission_mode'").fetchone()
                if row and row[0] in {'safe','balanced','custom'}:mode=row[0]
        return {'mode':mode,'rules':dict(self.permissions.rules)}
    @property
    def autonomy_mode(self):return self.permissions.mode
    @staticmethod
    def destination(parameters):
        params=parameters or {};sid=params.get('spreadsheet_id');rng=params.get('range')
        if sid not in (None,'') and rng not in (None,''):return f'{str(sid)[:500]}#{str(rng)[:500]}'
        fid=params.get('file_id');parent=params.get('parent_id');filename=params.get('filename')
        if fid not in (None,''):return f'file:{str(fid)[:800]}'
        if filename not in (None,'') and parent not in (None,''):return f'parent:{str(parent)[:500]}/name:{str(filename)[:400]}'
        event=params.get('event')
        if isinstance(event,dict) and event.get('attendees'):
            emails=[str(x.get('email','')) for x in event['attendees'] if isinstance(x,dict) and x.get('email')]
            if emails:return ','.join(emails)[:1000]
        for key in ('destination','recipient','recipients','to','email','emails','url','domain','path','file_path','filename','channel','room','calendar_id','spreadsheet_id','document_id','repository'):
            value=params.get(key)
            if value in (None,'',[],{}):continue
            if isinstance(value,(list,tuple,set)):return ','.join(str(x) for x in value)[:1000]
            if isinstance(value,dict):return str(sorted(value.items()))[:1000]
            return str(value)[:1000]
        return ''
    @staticmethod
    def _destination_host(destination):
        value=str(destination or '').strip().lower()
        if not value:return ''
        if '@' in value and '://' not in value:return value.rsplit('@',1)[-1]
        parsed=urlparse(value if '://' in value else f'https://{value}');return (parsed.hostname or value).lower()
    def validate_destination(self,tool,parameters):
        if not tool.allowed_destinations:return
        host=self._destination_host(self.destination(parameters));allowed=tuple(str(x).strip().lower() for x in tool.allowed_destinations if str(x).strip())
        if not host or not any(host==x or host.endswith('.'+x) for x in allowed):raise PermissionError('destination is outside the configured allowlist')
    def effective_risk(self,tool,*,parameters=None,data_classification='internal'):
        risk=Risk(int(tool.risk))
        if tool.minimum_risk is not None:risk=max(risk,Risk(int(tool.minimum_risk)))
        destination=self.destination(parameters);classification=str(data_classification or 'internal').strip().lower()
        if destination and classification=='secret':risk=max(risk,Risk.CRITICAL)
        elif destination and classification in {'sensitive','restricted'}:risk=max(risk,Risk.DESTRUCTIVE)
        return Risk(int(risk))
    def _prepare_trusted(self,tool,parameters):
        if not tool.requires_trusted_context:return parameters
        if not isinstance(parameters,dict):raise PermissionError('trusted operator parameters are required')
        context=current_operator_request()
        if context is None:raise PermissionError('trusted browser/session context is required for computer control')
        parameters.pop('_trusted_context',None);parameters['_trusted_context']=context.safe_dict()
        if tool.prepare is not None and not parameters.get('_personal_ai_prepared'):
            prepared=tool.prepare(parameters)
            if not isinstance(prepared,dict):raise RuntimeError('trusted tool preparation must return parameters')
            parameters.clear();parameters.update(prepared);parameters['_personal_ai_prepared']=True
        return parameters
    def automatic(self,tool):return self.authorize(tool,confirmed=False).allowed
    @staticmethod
    def _is_computer_control_tool(tool):
        name=str(getattr(tool,'name','') or '')
        return name.startswith(('computer_','desktop_file_','browser_','desktop_'))
    def authorize(self,tool,confirmed=False,*,parameters=None,data_classification='internal'):
        if self.emergency_stop:return PermissionDecision(False,False,'owner emergency stop is active')
        if tool.prohibited:return PermissionDecision(False,False,'this connector operation is prohibited by policy')
        parameters=self._prepare_trusted(tool,parameters);self.validate_input(tool,parameters or {});classification=str(data_classification or 'internal').strip().lower()
        if self._is_computer_control_tool(tool):
            if not self.computer_control_enabled:
                return PermissionDecision(False,False,'computer control is disabled for this computer')
            context=current_operator_request()
            device_id=str(getattr(context,'device_id','') or '') if context is not None else ''
            devices=self.device_registry
            if not device_id or devices is None or not devices.authorize(device_id,'computer:control'):
                return PermissionDecision(False,False,'computer and browser control is not enabled for this trusted device')
        if classification in set(tool.prohibited_data_classifications):return PermissionDecision(False,False,'this data classification is prohibited for the connector operation')
        self.validate_destination(tool,parameters);risk=self.effective_risk(tool,parameters=parameters,data_classification=classification);operation=self.permission_operation(tool,parameters);return self.permissions.decide(int(risk),confirmed=confirmed,operation=operation)
    def verify_result(self,tool,parameters,result):
        self.validate_output(tool,result)
        if tool.verifier is not None:
            verdict=tool.verifier(parameters,result)
            if isinstance(verdict,VerificationResult):verification=verdict
            elif isinstance(verdict,dict):verification=VerificationResult(bool(verdict.get('verified')),str(verdict.get('reason') or ('verified' if verdict.get('verified') else 'verification failed')),dict(verdict.get('evidence') or {}))
            else:verification=VerificationResult(bool(verdict),'custom verification contract',{})
        elif isinstance(result,dict) and result.get('verified') is True:verification=VerificationResult(True,'tool returned explicit verification evidence',dict(result))
        elif tool.risk==Risk.READ_ONLY:verification=VerificationResult(True,'read-only handler returned observed data',{})
        else:verification=VerificationResult(False,'no result verification contract is configured for this side-effecting tool',{})
        if tool.verification_required and not verification.verified:raise RuntimeError(f'tool result verification failed: {verification.reason}')
        return verification
    @staticmethod
    def rollback_metadata(tool):return {'available':callable(tool.rollback),'description':str(tool.rollback_description or '')}
