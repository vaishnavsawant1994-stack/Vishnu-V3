from __future__ import annotations

from types import SimpleNamespace

import pytest

pytest.importorskip('PyQt6')
from PyQt6.QtWidgets import QApplication, QDialog, QGroupBox, QLabel, QPushButton

from tools.registry import Risk, Tool
from ui.apps_tools_panel import AppsToolsPanel, connector_settings_url


@pytest.fixture(scope='module')
def app():
    return QApplication.instance() or QApplication([])


class ToolRegistry:
    emergency_stop = False

    class Permissions:
        def decide(self, risk, confirmed=False):
            return SimpleNamespace(allowed=risk == 0, needs_confirmation=risk > 0)

    permissions = Permissions()

    def __init__(self):
        self.tool = Tool('local.read', 'Read local status', lambda _: {}, Risk.READ_ONLY)

    def all(self):
        return [self.tool]

    def get(self, name):
        return self.tool if name == self.tool.name else None


class IntegrationRegistry:
    state_store = None

    def list(self):
        return [{
            'id': 'sample', 'name': 'Sample Service', 'provider': 'local',
            'configured': True, 'state': 'healthy', 'capabilities': ['status.read'],
            'required_scopes': ['status.read'], 'granted_scopes': ['status.read'],
            'missing_scopes': [], 'optional_scopes': ['status.describe'],
            'scope_reasons': [], 'operations': [], 'last_error': None,
            'last_checked_at': '2026-11-21T10:00:00Z',
            'last_success_at': '2026-11-21T09:55:00Z',
            'revocation_status': 'none', 'access_token': 'NEVER_RENDER_THIS_SECRET',
        }]


def test_desktop_apps_tools_panel_shows_catalog_and_details(app, monkeypatch):
    panel = AppsToolsPanel({'tools': ToolRegistry(), 'integrations': IntegrationRegistry()})
    assert panel.summary.text().startswith('1 healthy integrations')
    assert panel.apps_table.rowCount() == 1
    assert panel.tools_table.rowCount() == 1

    opened = []

    def show_detail(title, summary, detail):
        opened.append((title, summary, detail))

    monkeypatch.setattr(panel, '_show_detail', show_detail)
    panel.apps_table.cellWidget(0, 5).click()
    assert opened[-1][0] == 'Connected service details'
    assert opened[-1][2]['required_scopes'] == ['status.read']
    panel.tools_table.cellWidget(0, 5).click()
    assert opened[-1][0] == 'Registered tool details'
    panel.search.setText('not present')
    assert panel.apps_table.rowCount() == 0
    assert panel.tools_table.rowCount() == 0


def test_desktop_apps_tools_capability_action_routes_to_canonical_manager(app):
    calls = []
    panel = AppsToolsPanel(
        {'tools': ToolRegistry(), 'integrations': IntegrationRegistry()},
        open_capabilities=lambda: calls.append('opened'),
    )
    panel.capabilities_button.click()
    assert calls == ['opened']


def test_desktop_apps_service_detail_reports_projection_failure_without_raising(app, monkeypatch):
    panel = AppsToolsPanel({'tools': ToolRegistry(), 'integrations': IntegrationRegistry()})

    def unavailable():
        raise RuntimeError('projection unavailable')

    monkeypatch.setattr(panel, '_projection', unavailable)
    panel.apps_table.cellWidget(0, 5).click()
    assert panel.status.text() == 'Service details could not be loaded. (RuntimeError)'


def test_desktop_apps_service_detail_is_readable_safe_and_routes_connection_management(app, monkeypatch):
    calls = []
    panel = AppsToolsPanel(
        {'tools': ToolRegistry(), 'integrations': IntegrationRegistry()},
        open_connector=lambda connector_id: calls.append(connector_id),
    )
    dialogs = []

    def accept_manager_action(dialog):
        dialogs.append(dialog)
        manage = next(
            button for button in dialog.findChildren(QPushButton)
            if button.text() == 'Open connector in Vishnu Web'
        )
        manage.click()
        return 1

    monkeypatch.setattr(QDialog, 'exec', accept_manager_action)
    panel._show_app_detail(panel.apps[0])

    dialog = dialogs[0]
    labels = [label.text() for label in dialog.findChildren(QLabel)]
    groups = [group.title() for group in dialog.findChildren(QGroupBox)]
    assert 'Connection status' in groups
    assert 'Permissions and capabilities' in groups
    assert 'healthy' in labels
    assert 'Configured' in labels
    assert 'status.read' in labels
    assert 'status.describe' in labels
    assert all('NEVER_RENDER_THIS_SECRET' not in value for value in labels)
    assert calls == ['sample'], 'service details should open the account-settings route for the selected connector'


def test_connector_settings_url_is_credential_free_and_https_outside_loopback():
    assert connector_settings_url('http://127.0.0.1:8771/web/', 'google mail') == (
        'http://127.0.0.1:8771/iphone/?manage_connector=google+mail'
    )
    assert connector_settings_url('https://vishnu.example/web/', 'gmail') == (
        'https://vishnu.example/iphone/?manage_connector=gmail'
    )
    with pytest.raises(ValueError):
        connector_settings_url('http://vishnu.example/', 'gmail')
    with pytest.raises(ValueError):
        connector_settings_url('https://user:secret@vishnu.example/', 'gmail')


def test_desktop_apps_tools_opens_integration_by_canonical_id(app, monkeypatch):
    panel = AppsToolsPanel({'tools': ToolRegistry(), 'integrations': IntegrationRegistry()})
    opened = []
    monkeypatch.setattr(panel, '_show_app_detail', lambda row: opened.append(row['app_id']))
    assert panel.open_app('sample') is True
    assert panel.tabs.currentWidget() is panel.apps_table
    assert opened == ['sample']
    assert panel.open_app('missing') is False
