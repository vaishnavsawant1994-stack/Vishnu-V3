"""Owner-scoped Vishnu OS workspace organization and Studio layout.

Organizational references only: ProjectStore, WorkRuntime and other domain
authorities retain ownership of their resources. Nothing executes here.
"""
from __future__ import annotations

import json
import base64
import binascii
import os
import uuid
from io import BytesIO
from datetime import datetime, timezone
from contextlib import contextmanager
from pathlib import Path
from threading import RLock
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, Field

from core.sqlite import Migration, connect_sqlite, run_migrations
from security.request_context import current_trusted_request


TEMPLATES = ('blank', 'software', 'product', 'business', 'research', 'creative', '3d', 'personal', 'learning')
KINDS = ('project', 'work', 'conversation', 'agent', 'file', 'knowledge', 'product', 'artifact')
WORKSPACE_MODULES = ('studio', 'projects', 'work', 'agents', 'files', 'knowledge', 'activity')
TEMPLATE_MODULES = {
    'blank': ('projects', 'work', 'files', 'knowledge', 'activity'),
    'software': ('studio', 'projects', 'work', 'agents', 'files', 'activity'),
    'product': ('studio', 'projects', 'work', 'agents', 'files', 'knowledge', 'activity'),
    'business': ('projects', 'work', 'agents', 'files', 'knowledge', 'activity'),
    'research': ('projects', 'work', 'files', 'knowledge', 'activity'),
    'creative': ('studio', 'projects', 'work', 'files', 'knowledge', 'activity'),
    '3d': ('studio', 'projects', 'files', 'knowledge', 'activity'),
    'personal': ('projects', 'work', 'files', 'knowledge', 'activity'),
    'learning': ('projects', 'work', 'files', 'knowledge', 'activity'),
}
MAX_PANELS = 32


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _migrate_v1(con) -> None:
    statements = """
        CREATE TABLE IF NOT EXISTS os_workspaces(
            id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '', template_id TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active', pinned INTEGER NOT NULL DEFAULT 0,
            icon TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '',
            request_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS os_workspaces_retry
            ON os_workspaces(owner_id, request_id) WHERE request_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS os_workspaces_owner
            ON os_workspaces(owner_id, updated_at);
        CREATE TABLE IF NOT EXISTS os_workspace_links(
            workspace_id TEXT NOT NULL REFERENCES os_workspaces(id) ON DELETE CASCADE,
            kind TEXT NOT NULL, resource_id TEXT NOT NULL,
            PRIMARY KEY(workspace_id,kind,resource_id)
        );
        CREATE TABLE IF NOT EXISTS os_studio_views(
            id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL
            REFERENCES os_workspaces(id) ON DELETE CASCADE,
            name TEXT NOT NULL, layout_json TEXT NOT NULL,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS os_studio_workspace
            ON os_studio_views(workspace_id, updated_at);
    """
    for statement in statements.split(';'):
        if statement.strip():
            con.execute(statement)


def _migrate_v2(con) -> None:
    con.execute("ALTER TABLE os_workspaces ADD COLUMN enabled_modules_json TEXT NOT NULL DEFAULT '[]'")
    rows = con.execute('SELECT id,template_id FROM os_workspaces').fetchall()
    for row in rows:
        modules = TEMPLATE_MODULES.get(row['template_id'], TEMPLATE_MODULES['blank'])
        con.execute('UPDATE os_workspaces SET enabled_modules_json=? WHERE id=?',
                    (json.dumps(modules), row['id']))


def _migrate_v3(con) -> None:
    con.execute('''CREATE TABLE os_workspace_command_recents(
        owner_id TEXT NOT NULL, command_id TEXT NOT NULL, target_id TEXT NOT NULL DEFAULT '',
        used_at TEXT NOT NULL, PRIMARY KEY(owner_id,command_id,target_id))''')


class WorkspaceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default='', max_length=2000)
    template_id: Literal['blank', 'software', 'product', 'business', 'research', 'creative', '3d', 'personal', 'learning'] = 'blank'
    enabled_modules: list[Literal['studio', 'projects', 'work', 'agents', 'files', 'knowledge', 'activity']] | None = Field(default=None, max_length=len(WORKSPACE_MODULES))
    request_id: str | None = Field(default=None, min_length=8, max_length=128)


class WorkspacePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    status: Literal['active', 'paused', 'archived'] | None = None
    pinned: bool | None = None
    enabled_modules: list[Literal['studio', 'projects', 'work', 'agents', 'files', 'knowledge', 'activity']] | None = Field(default=None, max_length=len(WORKSPACE_MODULES))


class WorkspaceCoverBody(BaseModel):
    media_type: Literal['image/jpeg', 'image/png', 'image/webp']
    data_base64: str = Field(min_length=1, max_length=2_800_000)


class WorkspaceRecentCommandBody(BaseModel):
    command_id: Literal['workspaces', 'create-workspace', 'projects', 'agents', 'attention', 'home', 'work', 'knowledge', 'settings', 'workspace']
    target_id: str | None = Field(default=None, min_length=1, max_length=128)


class WorkspaceLink(BaseModel):
    kind: Literal['project', 'work', 'conversation', 'agent', 'file', 'knowledge', 'product', 'artifact']
    resource_id: str = Field(min_length=1, max_length=128)


class StudioViewBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    layout: dict = Field(default_factory=dict)


class WorkspaceStore:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.lock = RLock()
        with self._con() as con:
            run_migrations(
                con, component='vishnu_os_workspaces',
                migrations=[Migration(1, 'owner workspaces, links and Studio views', _migrate_v1),
                            Migration(2, 'reviewable Workspace module configuration', _migrate_v2),
                            Migration(3, 'owner-scoped safe Command Center recents', _migrate_v3)],
            )

    @contextmanager
    def _con(self):
        con = connect_sqlite(self.path)
        try:
            with con:
                yield con
        finally:
            con.close()

    def _row(self, con, ident: str, owner_id: str):
        row = con.execute(
            'SELECT * FROM os_workspaces WHERE id=? AND owner_id=?',
            (ident, owner_id),
        ).fetchone()
        if row is None:
            raise KeyError(ident)
        return dict(row)

    def _expand(self, con, row):
        row = dict(row)
        row['pinned'] = bool(row['pinned'])
        try:
            row['enabled_modules'] = [item for item in json.loads(row.get('enabled_modules_json') or '[]')
                                      if item in WORKSPACE_MODULES]
        except (TypeError, ValueError):
            row['enabled_modules'] = list(TEMPLATE_MODULES.get(row.get('template_id'), TEMPLATE_MODULES['blank']))
        links = con.execute(
            'SELECT kind,resource_id FROM os_workspace_links WHERE workspace_id=? ORDER BY kind,resource_id',
            (row['id'],),
        ).fetchall()
        row['links'] = [dict(item) for item in links]
        counts = {kind: 0 for kind in KINDS}
        for item in links:
            counts[item['kind']] += 1
        row['linked_counts'] = counts
        return row

    def list(self, owner_id: str):
        with self._con() as con:
            rows = con.execute(
                'SELECT * FROM os_workspaces WHERE owner_id=? ORDER BY pinned DESC,updated_at DESC',
                (owner_id,),
            ).fetchall()
            return [self._expand(con, row) for row in rows]

    def get(self, ident: str, owner_id: str):
        with self._con() as con:
            return self._expand(con, self._row(con, ident, owner_id))

    def create(self, owner_id: str, body: WorkspaceCreate):
        name = body.name.strip()
        if not name:
            raise ValueError('Workspace name is required')
        with self.lock, self._con() as con:
            if body.request_id:
                row = con.execute(
                    'SELECT * FROM os_workspaces WHERE owner_id=? AND request_id=?',
                    (owner_id, body.request_id),
                ).fetchone()
                if row:
                    return self._expand(con, row)
            ident, stamp = str(uuid.uuid4()), _now()
            modules = body.enabled_modules
            if modules is None:
                modules = TEMPLATE_MODULES.get(body.template_id, TEMPLATE_MODULES['blank'])
            modules = [module for module in WORKSPACE_MODULES if module in modules]
            con.execute(
                '''INSERT INTO os_workspaces
                (id,owner_id,name,description,template_id,request_id,created_at,updated_at,enabled_modules_json)
                VALUES(?,?,?,?,?,?,?,?,?)''',
                (ident, owner_id, name, body.description.strip(),
                 body.template_id, body.request_id, stamp, stamp, json.dumps(modules)),
            )
            return self._expand(con, self._row(con, ident, owner_id))

    def patch(self, ident: str, owner_id: str, body: WorkspacePatch):
        changes = body.model_dump(exclude_unset=True, exclude_none=True)
        if not changes:
            return self.get(ident, owner_id)
        if 'name' in changes:
            changes['name'] = changes['name'].strip()
            if not changes['name']:
                raise ValueError('Workspace name is required')
        if 'pinned' in changes:
            changes['pinned'] = int(changes['pinned'])
        if 'enabled_modules' in changes:
            modules = changes.pop('enabled_modules')
            changes['enabled_modules_json'] = json.dumps(
                [module for module in WORKSPACE_MODULES if module in modules]
            )
        changes['updated_at'] = _now()
        with self.lock, self._con() as con:
            self._row(con, ident, owner_id)
            con.execute(
                'UPDATE os_workspaces SET ' + ','.join(f'{name}=?' for name in changes) + ' WHERE id=?',
                (*changes.values(), ident),
            )
        return self.get(ident, owner_id)

    def set_cover(self, ident: str, owner_id: str, extension: str | None):
        with self.lock, self._con() as con:
            self._row(con, ident, owner_id)
            con.execute('UPDATE os_workspaces SET cover=?,updated_at=? WHERE id=? AND owner_id=?',
                        (extension or '', _now(), ident, owner_id))
        return self.get(ident, owner_id)

    def command_recents(self, owner_id: str, *, limit: int = 12):
        with self._con() as con:
            rows = con.execute('''SELECT r.command_id,r.target_id,r.used_at,w.name AS workspace_name
                FROM os_workspace_command_recents r LEFT JOIN os_workspaces w
                ON w.id=r.target_id AND w.owner_id=r.owner_id
                WHERE r.owner_id=? AND (r.command_id!='workspace' OR w.id IS NOT NULL)
                ORDER BY r.used_at DESC LIMIT ?''',
                (owner_id, max(1, min(int(limit), 20)))).fetchall()
        return [dict(row) for row in rows]

    def record_command_recent(self, owner_id: str, command_id: str, target_id: str | None = None):
        if command_id == 'workspace':
            if not target_id:
                raise ValueError('A Workspace target is required for this recent command')
            self._row_for_owner(owner_id, target_id)
        elif target_id is not None:
            raise ValueError('This command does not accept a target')
        stamp = _now()
        with self.lock, self._con() as con:
            con.execute('''INSERT INTO os_workspace_command_recents(owner_id,command_id,target_id,used_at)
                VALUES(?,?,?,?) ON CONFLICT(owner_id,command_id,target_id) DO UPDATE SET used_at=excluded.used_at''',
                (owner_id, command_id, target_id or '', stamp))
            con.execute('''DELETE FROM os_workspace_command_recents WHERE owner_id=? AND rowid NOT IN
                (SELECT rowid FROM os_workspace_command_recents WHERE owner_id=? ORDER BY used_at DESC LIMIT 20)''',
                (owner_id, owner_id))
        return self.command_recents(owner_id)

    def _row_for_owner(self, owner_id: str, target_id: str):
        with self._con() as con:
            row = con.execute('SELECT id FROM os_workspaces WHERE id=? AND owner_id=?', (target_id, owner_id)).fetchone()
        if row is None:
            raise KeyError(target_id)
        return row

    def link(self, ident: str, owner_id: str, kind: str, resource_id: str, remove=False):
        with self.lock, self._con() as con:
            self._row(con, ident, owner_id)
            if remove:
                con.execute(
                    'DELETE FROM os_workspace_links WHERE workspace_id=? AND kind=? AND resource_id=?',
                    (ident, kind, resource_id),
                )
            else:
                con.execute(
                    'INSERT OR IGNORE INTO os_workspace_links VALUES(?,?,?)',
                    (ident, kind, resource_id),
                )
            con.execute('UPDATE os_workspaces SET updated_at=? WHERE id=?', (_now(), ident))
        return self.get(ident, owner_id)

    def views(self, ident: str, owner_id: str):
        with self._con() as con:
            self._row(con, ident, owner_id)
            rows = con.execute(
                'SELECT * FROM os_studio_views WHERE workspace_id=? ORDER BY updated_at DESC',
                (ident,),
            ).fetchall()
            return [{**dict(row), 'layout': json.loads(row['layout_json'])} for row in rows]

    def save_view(self, ident: str, owner_id: str, body: StudioViewBody, view_id: str | None = None):
        layout = body.layout
        if set(layout) - {'version', 'mode', 'split_ratio', 'panels'} or layout.get('version', 1) != 1:
            raise ValueError('Studio layout must use the supported version 1 view contract')
        mode = layout.get('mode', 'grid')
        if not isinstance(mode, str) or mode not in {'grid', 'list', 'split'}:
            raise ValueError('Studio layout mode must be grid, list or split')
        split_ratio = layout.get('split_ratio', 50)
        if not isinstance(split_ratio, int) or isinstance(split_ratio, bool) or not 30 <= split_ratio <= 70:
            raise ValueError('Studio split ratio must be an integer from 30 to 70')
        panels = layout.get('panels', [])
        if not isinstance(panels, list) or len(panels) > MAX_PANELS:
            raise ValueError('Studio accepts at most 32 panels')
        if not all(isinstance(panel, dict) and
                   str(panel.get('kind', '')) in KINDS + ('note', 'diagram', 'code', 'image', '3d_preview') and
                   len(str(panel.get('resource_id', ''))) <= 128
                   for panel in panels):
            raise ValueError('Invalid panel placement')
        payload = json.dumps({'version': 1, 'mode': mode, 'split_ratio': split_ratio, 'panels': panels}, separators=(',', ':'))
        if len(payload) > 64000:
            raise ValueError('Studio layout exceeds size limit')
        with self.lock, self._con() as con:
            self._row(con, ident, owner_id)
            stamp = _now()
            if view_id:
                existing = con.execute(
                    'SELECT id FROM os_studio_views WHERE id=? AND workspace_id=?',
                    (view_id, ident),
                ).fetchone()
                if not existing:
                    raise KeyError(view_id)
                con.execute(
                    'UPDATE os_studio_views SET name=?,layout_json=?,updated_at=? WHERE id=?',
                    (body.name.strip(), payload, stamp, view_id),
                )
                target = view_id
            else:
                target = str(uuid.uuid4())
                con.execute(
                    'INSERT INTO os_studio_views VALUES(?,?,?,?,?,?)',
                    (target, ident, body.name.strip(), payload, stamp, stamp),
                )
            row = con.execute('SELECT * FROM os_studio_views WHERE id=?', (target,)).fetchone()
            return {**dict(row), 'layout': json.loads(row['layout_json'])}


def workspaces_os_router(runtime: dict, store: WorkspaceStore) -> APIRouter:
    router = APIRouter(prefix='/iphone/api/os/workspaces', tags=['vishnu-os-workspaces'])
    registry = runtime['device_registry']

    def owner_id() -> str:
        ctx = current_trusted_request()
        if ctx is None or not registry.is_active(ctx.device_id):
            raise HTTPException(401, 'Trusted owner session required')
        if hasattr(registry, 'authorize') and not registry.authorize(ctx.device_id, 'ai:chat'):
            raise HTTPException(403, 'Device lacks permission')
        return 'owner'  # Existing Vishnu single-owner authority.

    def read(call):
        try:
            return call()
        except KeyError as exc:
            raise HTTPException(404, 'Workspace or view not found') from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    def cover_path(workspace_id: str, extension: str):
        try:
            safe_id = str(uuid.UUID(workspace_id))
        except (ValueError, AttributeError) as exc:
            raise HTTPException(404, 'Workspace cover is unavailable') from exc
        return store.path.parent / 'workspace-covers' / (safe_id + extension)

    def knowledge_access_classes(device_id: str) -> set[str]:
        if not hasattr(registry, 'authorize') or not registry.authorize(device_id, 'knowledge:read'):
            raise HTTPException(403, 'This device cannot access Knowledge')
        allowed = {'owner', 'trusted-devices'}
        if registry.authorize(device_id, 'knowledge:private'):
            allowed.add('private')
        return allowed

    def linked_knowledge(workspace: dict, device_id: str) -> list[dict]:
        allowed = knowledge_access_classes(device_id)
        knowledge = runtime.get('knowledge')
        if knowledge is None:
            raise HTTPException(503, 'Canonical Knowledge service is unavailable')
        rows = []
        for link in workspace['links']:
            if link['kind'] != 'knowledge':
                continue
            resolve_current = getattr(knowledge, 'current_version', None)
            document = (resolve_current(link['resource_id'], include_history=False)
                        if callable(resolve_current)
                        else knowledge.detail(link['resource_id'], include_history=False))
            if not document or not document.get('current', True) or document.get('access_class') not in allowed:
                continue
            rows.append({**{key: document.get(key) for key in
                           ('id', 'title', 'filename', 'media_type', 'source', 'access_class', 'updated_at')},
                         'link_id': link['resource_id']})
        return rows

    def linked_project_files(workspace: dict) -> list[dict]:
        projects = runtime.get('project_store')
        if projects is None:
            return []
        direct_file_ids = {link['resource_id'] for link in workspace['links'] if link['kind'] == 'file'}
        rows = []
        for link in workspace['links']:
            if link['kind'] != 'project':
                continue
            try:
                project = projects.get(link['resource_id'])
            except Exception:
                project = None
            if not project or project.get('status') == 'archived':
                continue
            for file in project.get('files') or []:
                if not file.get('id'):
                    continue
                rows.append({
                    'id': str(file['id']),
                    'title': str(file.get('title') or file.get('name') or 'Project file'),
                    'kind': str(file.get('kind') or file.get('media_type') or 'File'),
                    'size_bytes': file.get('size_bytes'),
                    'project_id': str(project['id']),
                    'project_name': str(project.get('name') or 'Project'),
                    'directly_linked': str(file['id']) in direct_file_ids,
                })
        return rows

    @router.get('')
    def list_workspaces():
        identity = owner_id()
        rows = store.list(identity)
        # Search metadata is projected from the canonical Project authority;
        # Workspace links never become a second copy or permission grant.
        projects = runtime.get('project_store')
        if projects is not None:
            for workspace in rows:
                searchable = []
                for link in workspace['links']:
                    if link['kind'] != 'project':
                        continue
                    try:
                        project = projects.get(link['resource_id'])
                    except Exception:
                        project = None
                    if project and project.get('status') != 'archived':
                        searchable.append({key: str(project.get(key) or '')[:1000]
                                           for key in ('id', 'name', 'description', 'goal')})
                workspace['searchable_projects'] = searchable
        return {'workspaces': rows, 'templates': TEMPLATES}

    @router.get('/commands/recent')
    def list_recent_commands():
        return {'commands': store.command_recents(owner_id())}

    @router.post('/commands/recent')
    def record_recent_command(body: WorkspaceRecentCommandBody):
        identity = owner_id()
        try:
            commands = store.record_command_recent(identity, body.command_id, body.target_id)
        except KeyError as exc:
            raise HTTPException(404, 'Workspace not found') from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        return {'commands': commands}

    @router.post('', status_code=201)
    def create_workspace(body: WorkspaceCreate):
        identity = owner_id()
        return {'workspace': read(lambda: store.create(identity, body))}

    @router.get('/{workspace_id}')
    def workspace_detail(workspace_id: str):
        identity = owner_id()
        return {'workspace': read(lambda: store.get(workspace_id, identity))}

    @router.patch('/{workspace_id}')
    def update_workspace(workspace_id: str, body: WorkspacePatch):
        identity = owner_id()
        return {'workspace': read(lambda: store.patch(workspace_id, identity, body))}

    @router.put('/{workspace_id}/cover')
    def upload_workspace_cover(workspace_id: str, body: WorkspaceCoverBody):
        identity = owner_id()
        workspace = read(lambda: store.get(workspace_id, identity))
        try:
            image = base64.b64decode(body.data_base64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(422, 'Cover image must be valid base64 data') from exc
        if len(image) > 2 * 1024 * 1024:
            raise HTTPException(413, 'Workspace covers must be 2 MB or smaller')
        signatures = {
            'image/png': image.startswith(b'\x89PNG\r\n\x1a\n'),
            'image/jpeg': image.startswith(b'\xff\xd8\xff'),
            'image/webp': len(image) >= 12 and image[:4] == b'RIFF' and image[8:12] == b'WEBP',
        }
        if not signatures.get(body.media_type, False):
            raise HTTPException(415, 'The selected file does not match a supported image type')
        try:
            from PIL import Image
            with Image.open(BytesIO(image)) as decoded:
                if decoded.format not in {'PNG', 'JPEG', 'WEBP'} or decoded.width < 1 or decoded.height < 1 or decoded.width * decoded.height > 16_000_000:
                    raise HTTPException(415, 'The selected image dimensions or format are not supported')
                decoded.verify()
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(415, 'The selected file is not a valid supported image') from exc
        extension = {'image/png': '.png', 'image/jpeg': '.jpeg', 'image/webp': '.webp'}[body.media_type]
        directory = store.path.parent / 'workspace-covers'
        directory.mkdir(parents=True, exist_ok=True)
        target = cover_path(workspace['id'], extension)
        temporary = target.with_suffix(target.suffix + '.tmp')
        temporary.write_bytes(image)
        os.chmod(temporary, 0o600)
        temporary.replace(target)
        for suffix in ('.png', '.jpeg', '.webp'):
            old = cover_path(workspace['id'], suffix)
            if old != target:
                old.unlink(missing_ok=True)
        return {'workspace': store.set_cover(workspace_id, identity, extension)}

    @router.delete('/{workspace_id}/cover')
    def remove_workspace_cover(workspace_id: str):
        identity = owner_id()
        workspace = read(lambda: store.get(workspace_id, identity))
        extension = workspace.get('cover')
        if extension in {'.png', '.jpeg', '.webp'}:
            cover_path(workspace['id'], extension).unlink(missing_ok=True)
        return {'workspace': store.set_cover(workspace_id, identity, None)}

    @router.get('/{workspace_id}/cover')
    def get_workspace_cover(workspace_id: str):
        identity = owner_id()
        workspace = read(lambda: store.get(workspace_id, identity))
        extension = workspace.get('cover')
        media_type = {'.png': 'image/png', '.jpeg': 'image/jpeg', '.webp': 'image/webp'}.get(extension)
        path = cover_path(workspace['id'], str(extension or '')) if media_type else None
        if not media_type or path is None or not path.is_file():
            raise HTTPException(404, 'Workspace cover is unavailable')
        return Response(path.read_bytes(), media_type=media_type, headers={
            'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff'
        })

    @router.post('/{workspace_id}/links')
    def add_link(workspace_id: str, body: WorkspaceLink):
        identity = owner_id()
        owned = read(lambda: store.get(workspace_id, identity))
        if body.kind == 'project':
            project_store = runtime.get('project_store')
            if project_store is None or project_store.get(body.resource_id) is None:
                raise HTTPException(404, 'Project not found')
        elif body.kind == 'knowledge':
            ctx = current_trusted_request()
            allowed = knowledge_access_classes(ctx.device_id)
            knowledge = runtime.get('knowledge')
            if knowledge is None:
                raise HTTPException(503, 'Canonical Knowledge service is unavailable')
            document = knowledge.detail(body.resource_id, include_history=False)
            if (not document or not document.get('current', True)
                    or document.get('access_class') not in allowed):
                raise HTTPException(404, 'Accessible current Knowledge document not found')
        elif body.kind == 'file':
            if not any(file['id'] == body.resource_id for file in linked_project_files(owned)):
                raise HTTPException(404, 'File must belong to a Project already linked to this Workspace')
        else:
            raise HTTPException(409, 'Linking this resource type is not qualified yet')
        return {'workspace': read(lambda: store.link(workspace_id, identity, body.kind, body.resource_id))}

    @router.delete('/{workspace_id}/links/{kind}/{resource_id}')
    def remove_link(workspace_id: str, kind: str, resource_id: str):
        identity = owner_id()
        read(lambda: store.get(workspace_id, identity))
        if kind == 'knowledge':
            ctx = current_trusted_request()
            knowledge_access_classes(ctx.device_id)
        elif kind == 'project':
            workspace = read(lambda: store.get(workspace_id, identity))
            project_store = runtime.get('project_store')
            project = project_store.get(resource_id) if project_store is not None else None
            child_file_ids = {file['id'] for file in linked_project_files(workspace)
                              if project and file['project_id'] == resource_id}
            if child_file_ids & {link['resource_id'] for link in workspace['links'] if link['kind'] == 'file'}:
                raise HTTPException(409, 'Unlink this Workspace’s direct file references before unlinking their Project')
        elif kind != 'file':
            raise HTTPException(409, 'Removing this resource type is not qualified yet')
        return {'workspace': read(lambda: store.link(workspace_id, identity, kind, resource_id, remove=True))}

    @router.get('/resources/knowledge')
    def list_linkable_knowledge(q: str = Query(default='', max_length=120)):
        ctx = current_trusted_request()
        allowed = knowledge_access_classes(ctx.device_id)
        knowledge = runtime.get('knowledge')
        if knowledge is None:
            raise HTTPException(503, 'Canonical Knowledge service is unavailable')
        documents = knowledge.list(q, limit=100, access_classes=allowed)
        return {'documents': [{key: item.get(key) for key in
                               ('id', 'title', 'filename', 'media_type', 'source', 'access_class', 'updated_at')}
                              for item in documents if item.get('current', True)]}

    @router.get('/{workspace_id}/summary')
    def workspace_summary(workspace_id: str):
        identity = owner_id()
        workspace = read(lambda: store.get(workspace_id, identity))
        project_store = runtime.get('project_store')
        projects = []
        if project_store:
            for link in workspace['links']:
                if link['kind'] == 'project':
                    project = project_store.get(link['resource_id'])
                    if project and project.get('status') != 'archived':
                        projects.append({
                            'id': project['id'], 'name': project['name'],
                            'description': project.get('description', ''),
                            'status': project.get('status', 'active'),
                            'task_count': project.get('task_count', len(project.get('tasks', []))),
                            'done_count': project.get('done_count', sum(task.get('status') == 'done' for task in project.get('tasks', []))),
                            'tasks': [{key: task.get(key) for key in
                                       ('id', 'title', 'status', 'priority', 'owner', 'due_date', 'updated_at')}
                                      for task in project.get('tasks', []) if task.get('id')],
                            'milestones': [{key: milestone.get(key) for key in
                                            ('id', 'title', 'status', 'target_date')}
                                           for milestone in project.get('milestones', []) if milestone.get('id')],
                            'files': [
                                {
                                    'id': file.get('id'),
                                    'title': file.get('title') or file.get('name') or 'Project file',
                                    'kind': file.get('kind') or file.get('media_type') or 'File',
                                    'media_type': file.get('media_type') or '',
                                }
                                for file in project.get('files', [])
                                if file.get('id')
                            ],
                        })
        return {'workspace': workspace, 'projects': projects}

    @router.get('/{workspace_id}/knowledge')
    def workspace_knowledge(workspace_id: str):
        identity = owner_id()
        workspace = read(lambda: store.get(workspace_id, identity))
        ctx = current_trusted_request()
        return {'documents': linked_knowledge(workspace, ctx.device_id)}

    @router.get('/{workspace_id}/files')
    def workspace_files(workspace_id: str):
        identity = owner_id()
        workspace = read(lambda: store.get(workspace_id, identity))
        if runtime.get('project_store') is None:
            raise HTTPException(503, 'Canonical Project file service is unavailable')
        return {'files': linked_project_files(workspace)}

    @router.get('/{workspace_id}/activity')
    def workspace_activity(workspace_id: str, limit: int = Query(default=100, ge=1, le=200)):
        identity = owner_id()
        workspace = read(lambda: store.get(workspace_id, identity))
        project_ids = [link['resource_id'] for link in workspace['links'] if link['kind'] == 'project']
        if not project_ids:
            return {'activities': [], 'available': True}
        project_store = runtime.get('project_store')
        if project_store is None or not hasattr(project_store, 'activity_feed_for_projects'):
            raise HTTPException(503, 'Canonical Project activity service is unavailable')
        activities = project_store.activity_feed_for_projects(project_ids, limit=limit)
        return {'activities': activities, 'available': True}

    @router.get('/{workspace_id}/studio/views')
    def list_views(workspace_id: str):
        identity = owner_id()
        return {'views': read(lambda: store.views(workspace_id, identity))}

    @router.post('/{workspace_id}/studio/views', status_code=201)
    def create_view(workspace_id: str, body: StudioViewBody):
        identity = owner_id()
        return {'view': read(lambda: store.save_view(workspace_id, identity, body))}

    @router.put('/{workspace_id}/studio/views/{view_id}')
    def update_view(workspace_id: str, view_id: str, body: StudioViewBody):
        identity = owner_id()
        return {'view': read(lambda: store.save_view(workspace_id, identity, body, view_id))}

    return router
