from __future__ import annotations

import html
import json
from pathlib import Path

from PyQt6.QtWidgets import QComboBox, QDialog, QHBoxLayout, QLabel, QMessageBox, QPushButton, QTabWidget, QTextBrowser, QVBoxLayout, QWidget

from activities.security_history import SecurityHistoryProjection
from sensorium import NativeDeviceLab
from ui.design_tokens import fit_window_to_screen, stylesheet_for_preferences
from ui.voice_lab import VoiceLabDialog
from ui.voice_studio import VoiceStudioDialog
from voice.platform import VoiceIntelligenceService


def sensorium_status_projection(lab: NativeDeviceLab) -> dict:
    """Build the read-only, owner-facing Sensorium qualification summary."""
    evidence = lab.list(limit=100)
    latest: dict[str, dict] = {}
    for item in evidence:
        provider = str(item.get('provider') or '')
        if provider and provider not in latest:
            latest[provider] = {
                key: item.get(key)
                for key in ('status', 'observed_at', 'target_id', 'platform', 'os_version', 'architecture', 'capabilities')
            }
    providers = []
    for profile in lab.profiles():
        row = {
            key: profile.get(key)
            for key in ('provider', 'platforms', 'environment_kind', 'read_only_probe')
        }
        row['latest_evidence'] = latest.get(str(row.get('provider') or ''))
        row['physical_device'] = False
        row['execution_authority'] = False
        providers.append(row)
    return {
        'providers': providers,
        'evidence_count': len(evidence),
        'live_availability_verified': False,
        'physical_device': False,
        'execution_authority': False,
        'message': (
            'Saved qualification evidence only. This view does not probe or control a live device; '
            'no adb, simctl, shell, keyboard, mouse, or app-launch authority is exposed.'
        ),
    }


def sensorium_status_html(snapshot: dict) -> str:
    cards = []
    for provider in snapshot.get('providers') or []:
        evidence = provider.get('latest_evidence') or {}
        fields = (
            ('Platform', ', '.join(provider.get('platforms') or []) or 'Not reported'),
            ('Environment', provider.get('environment_kind') or 'Not reported'),
            ('Saved status', evidence.get('status') or 'No saved evidence'),
            ('Last evidence', evidence.get('observed_at') or 'Not recorded'),
            ('Target', evidence.get('target_id') or 'Not recorded'),
            ('Capabilities', ', '.join(evidence.get('capabilities') or []) or 'Not reported'),
        )
        details = ''.join(
            f'<tr><th scope="row">{html.escape(label)}</th><td>{html.escape(str(value))}</td></tr>'
            for label, value in fields
        )
        cards.append(
            '<section><h3>' + html.escape(str(provider.get('provider') or 'Provider')) + '</h3>'
            '<table><tbody>' + details + '</tbody></table></section>'
        )
    providers = ''.join(cards) or '<p>No Sensorium provider profiles are available.</p>'
    return ''.join((
        '<h2>Saved qualification evidence</h2>',
        '<p>This page shows saved provider profiles and the latest recorded evidence. '
        'It does not check live devices.</p>',
        f'<p><strong>Evidence records:</strong> {int(snapshot.get("evidence_count") or 0)}</p>',
        providers,
        '<h3>Authority boundary</h3><ul>',
        '<li>Live availability verified: No</li>',
        '<li>Physical device qualification: No</li>',
        '<li>Device execution authority: No</li>',
        '</ul><p>' + html.escape(str(snapshot.get('message') or 'No device-control authority is exposed.')) + '</p>',
    ))


def _sensorium_lab(runtime: dict):
    lab = runtime.get('sensorium_native_lab')
    if lab is not None:
        return lab
    settings = runtime.get('settings')
    data_dir = getattr(settings, 'data_dir', None)
    if data_dir is None:
        return None
    lab = NativeDeviceLab(Path(data_dir) / 'sensorium-native.sqlite3', event_bus=runtime.get('events'))
    runtime['sensorium_native_lab'] = lab
    return lab


class DeviceDetailDialog(QDialog):
    """Read-only trusted-device details without credential or bearer-token fields."""

    def __init__(self, runtime: dict, device_id: str, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.device_id = str(device_id)
        self.setWindowTitle('Trusted device details')
        self.resize(600, 520)
        layout = QVBoxLayout(self)
        self.heading = QLabel('Device details')
        self.heading.setStyleSheet('font-size:22px;font-weight:650')
        layout.addWidget(self.heading)
        self.view = QTextBrowser()
        self.view.setAccessibleName('Trusted device details')
        layout.addWidget(self.view, 1)
        close = QPushButton('Close')
        close.clicked.connect(self.accept)
        layout.addWidget(close)
        self.refresh()

    def refresh(self):
        registry = self.runtime.get('device_registry')
        item = next((row for row in registry.list() if str(row.get('id')) == self.device_id), None) if registry else None
        if item is None:
            self.heading.setText('Device unavailable')
            self.view.setPlainText('This device is no longer present in the trusted-device registry.')
            return
        active = not bool(item.get('revoked'))
        gateway = self.runtime.get('device_gateway')
        online = self.device_id in set(gateway.online()) if gateway and hasattr(gateway, 'online') else None
        presence = 'revoked' if not active else ('online' if online else 'offline' if online is False else 'unknown')
        fields = (
            ('Name', item.get('name')),
            ('Device ID', item.get('id')),
            ('Platform', item.get('platform')),
            ('Trust', 'trusted' if active else 'revoked'),
            ('Presence', presence),
            ('Created', item.get('created_at')),
            ('Last seen', item.get('last_seen_at') or 'Not recorded'),
            ('Permitted scopes', ', '.join(item.get('permissions') or []) or 'None'),
        )
        self.heading.setText(str(item.get('name') or 'Trusted device'))
        self.view.setPlainText('\n'.join(f'{key}: {value or "Not reported"}' for key, value in fields)
                               + '\n\nCredential material is omitted. Trust changes remain in the owner security flow.')


class ControlPanel(QDialog):
    def __init__(self, runtime, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.setWindowTitle("Vishnu — Owner Control Center")
        fit_window_to_screen(self, preferred=(900, 650))
        self.setStyleSheet(stylesheet_for_preferences(runtime.get('preferences')))
        layout = QVBoxLayout(self)
        top = QHBoxLayout()
        top.addWidget(QLabel("OWNER CONTROL CENTER"))
        top.addStretch(1)
        voice = QPushButton("Voice Studio")
        voice.setToolTip("Manage Vishnu voice personas, expression, pronunciation and authorized voices")
        voice.clicked.connect(self.open_voice_studio)
        top.addWidget(voice)
        lab = QPushButton("Voice Lab")
        lab.setToolTip("Research, benchmark, qualify and prepare governed voice release candidates")
        lab.clicked.connect(self.open_voice_lab)
        top.addWidget(lab)
        refresh = QPushButton("Refresh")
        refresh.clicked.connect(self.refresh)
        top.addWidget(refresh)
        layout.addLayout(top)
        self.tabs = QTabWidget()
        layout.addWidget(self.tabs)
        self.views = {}
        self.device_select = None
        for name in [
            'Overview',
            'Devices & Presence',
            'Sensorium',
            'Automations',
            'Integrations',
            'Models',
            'Voice',
            'Privacy & Data',
            'Security',
            'Security History',
            'Preferences',
        ]:
            view = QTextBrowser()
            self.views[name] = view
            if name == 'Devices & Presence':
                panel = QWidget()
                panel_layout = QVBoxLayout(panel)
                controls = QHBoxLayout()
                self.device_select = QComboBox()
                self.device_select.setAccessibleName('Select trusted device')
                controls.addWidget(self.device_select, 1)
                detail = QPushButton('View device details')
                detail.clicked.connect(self.open_device_detail)
                controls.addWidget(detail)
                panel_layout.addLayout(controls)
                panel_layout.addWidget(view, 1)
                self.tabs.addTab(panel, name)
            else:
                self.tabs.addTab(view, name)
        self.refresh()

    def open_voice_studio(self):
        try:
            VoiceStudioDialog(self.runtime, self).exec()
            self.refresh()
        except Exception as exc:
            QMessageBox.warning(self, "Voice Studio", f"Voice Studio is unavailable: {type(exc).__name__}")

    def open_voice_lab(self):
        try:
            VoiceLabDialog(self.runtime, self).exec()
            self.refresh()
        except Exception as exc:
            QMessageBox.warning(self, "Voice Lab", f"Voice Lab is unavailable: {type(exc).__name__}")

    def _voice_status(self):
        models = self.runtime.get("models")
        settings = self.runtime.get("settings")
        settings = settings or getattr(models, "settings", None)
        if models is None or settings is None:
            return {"available": False}
        try:
            service = VoiceIntelligenceService(models, data_dir=settings.data_dir)
            return {"available": True, **service.status()}
        except Exception as exc:
            return {"available": False, "error_type": type(exc).__name__}

    def refresh(self):
        rt = self.runtime
        graph = rt['second_brain'].graph()
        voice_status = self._voice_status()
        self.views['Overview'].setPlainText(
            json.dumps(
                {
                    "memory_nodes": len(graph.get("nodes", [])),
                    "memory_edges": len(graph.get("edges", [])),
                    "tools": len(rt['tools'].all()),
                    "automations": len(rt['automations'].list()),
                    "devices": len(rt['device_registry'].list()),
                    "voice_intelligence": voice_status.get("available", False),
                    "voice_lab": "isolated owner control surface available",
                },
                indent=2,
            )
        )
        devices = []
        online = set(rt['device_gateway'].online()) if rt.get('device_gateway') else set()
        for item in rt['device_registry'].list():
            active = not bool(item.get("revoked"))
            device_id = item.get("id")
            devices.append(
                {
                    "device_id": device_id,
                    "platform": item.get("platform"),
                    'trust_state':'trusted' if active else 'revoked',
                    'presence_state':'online' if active and device_id in online else ('revoked' if not active else 'unknown'),
                    "last_seen_at": item.get("last_seen_at"),
                    "permissions": item.get("permissions", []),
                }
            )
        self.views['Devices & Presence'].setPlainText(json.dumps(devices, indent=2, default=str))
        if self.device_select is not None:
            selected = self.device_select.currentData()
            self.device_select.blockSignals(True)
            self.device_select.clear()
            for item in rt['device_registry'].list():
                trust = 'revoked' if item.get('revoked') else 'trusted'
                self.device_select.addItem(
                    f"{item.get('name') or 'Device'} · {item.get('platform')} · {trust}", item.get('id')
                )
            index = self.device_select.findData(selected)
            if index >= 0:
                self.device_select.setCurrentIndex(index)
            self.device_select.blockSignals(False)
        try:
            lab = _sensorium_lab(rt)
            sensorium = sensorium_status_projection(lab) if lab is not None else {
                'providers': [], 'evidence_count': 0, 'live_availability_verified': False,
                'physical_device': False, 'execution_authority': False,
                'message': 'Sensorium evidence storage is unavailable in this runtime.',
            }
            self.views['Sensorium'].setHtml(sensorium_status_html(sensorium))
        except Exception as exc:
            self.views['Sensorium'].setHtml(
                f'Saved Sensorium evidence could not be loaded ({type(exc).__name__}). '
                'No live device probe or control was attempted.'
            )
        self.views['Automations'].setPlainText(json.dumps(rt['automations'].list(), indent=2, default=str))
        self.views['Integrations'].setPlainText(json.dumps(rt['integrations'].list(), indent=2, default=str))
        models = rt.get('models')
        model_status = models.health_status(probe=False) if models and hasattr(models, "health_status") else {"available": bool(models)}
        self.views['Models'].setPlainText(json.dumps(model_status, indent=2, default=str))
        self.views['Voice'].setPlainText(json.dumps(voice_status, indent=2, default=str))
        prefs = rt['preferences'].snapshot()
        self.views['Privacy & Data'].setPlainText(
            json.dumps(
                {
                    'sensitive_memory_remote_access':'scope-gated',
                    'secret_store_exported_in_backups':False,
                    "backup_service": "available" if rt.get('backups') else "unavailable",
                    'device_presence':'live-evidence-only',
                    'permission_default':'deny',
                    'model_privacy_mode':prefs.get('model_privacy_mode','local_preferred'),
                    "voice_lab_raw_audio_default": "not retained",
                },
                indent=2,
            )
        )
        self.views['Preferences'].setPlainText(
            json.dumps(
                {
                    "wake_phrase": prefs.get("wake_phrase"),
                    "launch_voice_on_start": prefs.get("launch_voice_on_start"),
                    "show_memory_hints": prefs.get("show_memory_hints"),
                    'reduce_motion':prefs.get('reduce_motion'),
                    "high_contrast": prefs.get("high_contrast"),
                    'autonomy_mode':prefs.get('autonomy_mode'),
                    "model_privacy_mode": prefs.get("model_privacy_mode"),
                },
                indent=2,
                default=str,
            )
        )
        self.views['Security'].setPlainText(
            json.dumps(
                {
                    "autonomy_mode": rt['tools'].settings.autonomy_mode,
                    "vault_enabled": rt.get('vault') is not None,
                    "remote_control": "authenticated device bearer token",
                    "pairing": "loopback initiated",
                    "browser_profile": "persistent local profile",
                    "voice_enrollment": "owner-reauthenticated + explicit-consent",
                    "voice_lab_promotion": "separate explicit owner-approved request only",
                },
                indent=2,
            )
        )
        self._refresh_security_history()

    def _refresh_security_history(self):
        view = self.views.get('Security History')
        if view is None:
            return
        try:
            rows = SecurityHistoryProjection(self.runtime['memory']).list(limit=100)
        except Exception as exc:
            view.setPlainText(f'Security history is unavailable: {type(exc).__name__}')
            return
        if not rows:
            view.setHtml('<p>No recent protected actions are recorded.</p>')
            return
        body = []
        for row in rows:
            details = json.dumps(row.get('details') or {}, ensure_ascii=False, sort_keys=True)
            body.append(
                '<tr>'
                f'<td>{html.escape(str(row.get("created_at") or ""))}</td>'
                f'<td>{html.escape(str(row.get("label") or row.get("kind") or "Event"))}</td>'
                f'<td>{html.escape(str(row.get("action") or ""))}</td>'
                f'<td>{html.escape(str(row.get("status") or "recorded"))}</td>'
                f'<td><code>{html.escape(details)}</code></td>'
                '</tr>'
            )
        view.setHtml(
            '<h3>Recent protected actions</h3>'
            '<p>Read-only history from Vishnu’s existing audit ledger. Sensitive fields are redacted.</p>'
            '<table border="1" cellspacing="0" cellpadding="6">'
            '<thead><tr><th>When</th><th>Area</th><th>Action</th><th>Status</th><th>Safe details</th></tr></thead>'
            f'<tbody>{"".join(body)}</tbody></table>'
        )

    def open_device_detail(self):
        device_id = self.device_select.currentData() if self.device_select is not None else None
        if not device_id:
            QMessageBox.information(self, 'Trusted devices', 'No device is available to inspect.')
            return
        DeviceDetailDialog(self.runtime, str(device_id), self).exec()
