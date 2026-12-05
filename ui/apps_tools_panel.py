from __future__ import annotations

import json
from urllib.parse import urlencode, urlsplit, urlunsplit

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import (
    QDialog, QDialogButtonBox, QFormLayout, QGroupBox, QHBoxLayout, QLabel,
    QLineEdit, QPushButton, QTabWidget, QTableWidget, QTableWidgetItem,
    QScrollArea, QTextBrowser, QVBoxLayout, QWidget,
)

from apps_tools.projection import AppsToolsProjection
from security.projection_redaction import sanitize_sensitive_text


def connector_settings_url(base_url: str, connector_id: str) -> str:
    """Build a credential-free link to the authenticated web connector screen."""
    connector_id = str(connector_id or '').strip()
    if not connector_id or len(connector_id) > 200:
        raise ValueError('Connector ID is missing or invalid.')
    parsed = urlsplit(str(base_url or '').strip())
    hostname = (parsed.hostname or '').casefold()
    if parsed.username or parsed.password or not parsed.netloc:
        raise ValueError('Vishnu Web address is invalid.')
    if parsed.scheme not in {'http', 'https'}:
        raise ValueError('Vishnu Web must use HTTP or HTTPS.')
    if parsed.scheme == 'http' and hostname not in {'127.0.0.1', 'localhost', '::1'}:
        raise ValueError('Vishnu Web must use HTTPS outside this device.')
    return urlunsplit((parsed.scheme, parsed.netloc, '/iphone/', urlencode({'manage_connector': connector_id}), ''))


class AppsToolsPanel(QWidget):
    """Desktop catalogue and safe details for integrations, tools and extensions."""

    def __init__(self, runtime: dict, *, open_capabilities=None, open_connector=None, parent=None):
        super().__init__(parent)
        self.runtime = runtime
        self.open_capabilities = open_capabilities
        self.open_connector = open_connector
        self.apps = []
        self.tools = []
        self.extensions = []

        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 18, 18, 18)
        layout.setSpacing(10)
        title = QLabel('Apps & Tools')
        title.setStyleSheet('font-size:28px;font-weight:650')
        layout.addWidget(title)
        intro = QLabel(
            'Inspect connected services, registered tools, and declarative extensions. '
            'Details are read-only; connection, permission, approval, and execution rules stay with their canonical managers.'
        )
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        layout.addWidget(intro)

        controls = QHBoxLayout()
        self.search = QLineEdit()
        self.search.setPlaceholderText('Search apps, tools, or extensions')
        self.search.setAccessibleName('Search Apps & Tools')
        self.search.textChanged.connect(self._render)
        controls.addWidget(self.search, 1)
        self.capabilities_button = QPushButton('Open Universal Capabilities Manager')
        self.capabilities_button.setAccessibleName('Open Universal Capabilities Manager')
        self.capabilities_button.clicked.connect(self._open_capabilities)
        controls.addWidget(self.capabilities_button)
        self.refresh_button = QPushButton('Refresh')
        self.refresh_button.clicked.connect(self.refresh)
        controls.addWidget(self.refresh_button)
        layout.addLayout(controls)

        self.summary = QLabel()
        self.summary.setAccessibleName('Apps and tools summary')
        layout.addWidget(self.summary)
        self.tabs = QTabWidget()
        self.tabs.setAccessibleName('Apps and tools categories')
        self.apps_table = self._table('Connected apps and integrations', ('Service', 'Provider', 'Connection', 'Credential status', 'Capabilities', 'Details'))
        self.tools_table = self._table('Registered tools', ('Tool', 'Category', 'Risk', 'Availability', 'Approval', 'Details'))
        self.extensions_table = self._table('Declarative extensions', ('Extension', 'Version', 'Status', 'Permissions', 'Details'))
        self.tabs.addTab(self.apps_table, 'Integrations')
        self.tabs.addTab(self.tools_table, 'Tools')
        self.tabs.addTab(self.extensions_table, 'Extensions')
        layout.addWidget(self.tabs, 1)
        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setWordWrap(True)
        self.status.setAccessibleName('Apps and tools status')
        layout.addWidget(self.status)
        self.refresh()

    def _table(self, accessible_name, headers):
        table = QTableWidget(0, len(headers))
        table.setHorizontalHeaderLabels(list(headers))
        table.setAccessibleName(accessible_name)
        table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        table.verticalHeader().setVisible(False)
        table.horizontalHeader().setStretchLastSection(True)
        for column in range(len(headers) - 1):
            table.horizontalHeader().setSectionResizeMode(column, table.horizontalHeader().ResizeMode.ResizeToContents)
        return table

    def _projection(self):
        tools = self.runtime.get('tools')
        if tools is None:
            raise RuntimeError('canonical ToolRegistry is unavailable')
        return AppsToolsProjection(tools, self.runtime.get('integrations'), self.runtime.get('memory'))

    @staticmethod
    def _extension_rows(plugins):
        if plugins is None or not hasattr(plugins, 'list'):
            return []
        result = []
        for plugin in plugins.list()[:200]:
            value = lambda key, default='': sanitize_sensitive_text(str(getattr(plugin, key, default) or default))[:500]
            result.append({
                'id': value('id'), 'name': value('name', 'Extension'),
                'version': value('version', 'Unknown'),
                'description': value('description'),
                'permissions': [sanitize_sensitive_text(str(x))[:300] for x in list(getattr(plugin, 'permissions', ()) or ())[:100]],
                'enabled': bool(getattr(plugin, 'enabled', False)),
            })
        return result

    def refresh(self):
        self.refresh_button.setEnabled(False)
        try:
            projection = self._projection()
            self.apps = projection.apps_list()
            self.tools = projection.tools_list()
            self.extensions = self._extension_rows(self.runtime.get('plugins'))
            self._render()
            connected = sum(row.get('connection_status') == 'healthy' for row in self.apps)
            enabled = sum(row.get('enabled') for row in self.extensions)
            self.summary.setText(f'{connected} healthy integrations · {len(self.apps)} services · {len(self.tools)} tools · {enabled} enabled extensions')
            self.status.setText('Read-only catalogue. Use the capability manager for governed connection and capability actions.')
        except Exception as exc:
            self.apps = self.tools = self.extensions = []
            self.apps_table.setRowCount(0)
            self.tools_table.setRowCount(0)
            self.extensions_table.setRowCount(0)
            self.summary.setText('Apps & Tools are unavailable')
            self.status.setText(f'Refresh to try again. ({type(exc).__name__})')
        finally:
            self.refresh_button.setEnabled(True)

    def _matches(self, row):
        query = self.search.text().strip().casefold()
        return not query or query in json.dumps(row, ensure_ascii=False).casefold()

    @staticmethod
    def _cell(table, row_index, column, text):
        cell = QTableWidgetItem(str(text or '—')[:500])
        cell.setFlags(cell.flags() & ~Qt.ItemFlag.ItemIsEditable)
        table.setItem(row_index, column, cell)

    def _render(self, *_):
        if not hasattr(self, 'apps_table'):
            return
        apps = [row for row in self.apps if self._matches(row)]
        self.apps_table.setRowCount(len(apps))
        for index, row in enumerate(apps):
            values = (row.get('name'), row.get('provider'), row.get('connection_status'), row.get('credential_status'), len(row.get('capabilities') or []))
            for column, value in enumerate(values):
                self._cell(self.apps_table, index, column, value)
            button = QPushButton('Details')
            button.setAccessibleName(f"View service details for {row.get('name') or row.get('app_id')}")
            button.clicked.connect(lambda _checked=False, item=dict(row): self._show_app_detail(item))
            self.apps_table.setCellWidget(index, 5, button)

        tools = [row for row in self.tools if self._matches(row)]
        self.tools_table.setRowCount(len(tools))
        for index, row in enumerate(tools):
            values = (row.get('name'), row.get('category'), row.get('risk'), row.get('availability'), row.get('approval_policy'))
            for column, value in enumerate(values):
                self._cell(self.tools_table, index, column, value)
            button = QPushButton('Details')
            button.setAccessibleName(f"View tool details for {row.get('name') or row.get('tool_id')}")
            button.clicked.connect(lambda _checked=False, item=dict(row): self._show_tool_detail(item))
            self.tools_table.setCellWidget(index, 5, button)

        extensions = [row for row in self.extensions if self._matches(row)]
        self.extensions_table.setRowCount(len(extensions))
        for index, row in enumerate(extensions):
            values = (row.get('name'), row.get('version'), 'Enabled' if row.get('enabled') else 'Disabled', len(row.get('permissions') or []))
            for column, value in enumerate(values):
                self._cell(self.extensions_table, index, column, value)
            button = QPushButton('Details')
            button.setAccessibleName(f"View extension details for {row.get('name') or row.get('id')}")
            button.clicked.connect(lambda _checked=False, item=dict(row): self._show_detail('Extension details', item, item))
            self.extensions_table.setCellWidget(index, 4, button)

    def _show_tool_detail(self, row):
        try:
            detail = self._projection().tool_detail(row.get('tool_id')) or row
        except Exception as exc:
            self.status.setText(f'Tool details could not be loaded. ({type(exc).__name__})')
            return
        self._show_detail('Registered tool details', row, detail)

    def _show_app_detail(self, row):
        try:
            detail = self._projection().app_detail(row.get('app_id')) or row
        except Exception as exc:
            self.status.setText(f'Service details could not be loaded. ({type(exc).__name__})')
            return
        self._show_detail('Connected service details', row, detail)

    def open_app(self, app_id):
        """Open safe read-only detail for a related integration."""
        wanted = str(app_id or '').strip()
        row = next((item for item in self.apps if str(item.get('app_id') or '') == wanted), None)
        if row is None:
            self.status.setText('The related integration is unavailable in this runtime.')
            return False
        self.tabs.setCurrentWidget(self.apps_table)
        self.search.clear()
        self._show_app_detail(row)
        return True

    def _show_detail(self, title, summary, detail):
        dialog = QDialog(self)
        dialog.setWindowTitle(title)
        dialog.resize(680, 560)
        layout = QVBoxLayout(dialog)
        heading = QLabel(str(summary.get('name') or summary.get('tool_id') or summary.get('app_id') or 'Details'))
        heading.setTextFormat(Qt.TextFormat.PlainText)
        heading.setStyleSheet('font-size:20px;font-weight:650')
        heading.setWordWrap(True)
        layout.addWidget(heading)
        note = QLabel('Safe, read-only metadata. Credentials and execution handlers are never displayed.')
        note.setObjectName('muted')
        note.setWordWrap(True)
        layout.addWidget(note)
        open_connector = False
        if title == 'Connected service details':
            self._add_service_detail(layout, detail)
            open_in_web = QPushButton('Open connector in Vishnu Web')
            open_in_web.setAccessibleName(f"Open account settings for {heading.text()} in Vishnu Web")
            open_in_web.setEnabled(self.open_connector is not None)
            open_in_web.clicked.connect(lambda: (setattr(dialog, 'open_connector_requested', True), dialog.accept()))
            layout.addWidget(open_in_web)
        else:
            view = QTextBrowser()
            view.setAccessibleName(title)
            view.setPlainText(json.dumps(detail, ensure_ascii=False, indent=2, sort_keys=True))
            layout.addWidget(view, 1)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Close)
        buttons.rejected.connect(dialog.reject)
        buttons.accepted.connect(dialog.accept)
        layout.addWidget(buttons)
        dialog.exec()
        open_connector = bool(getattr(dialog, 'open_connector_requested', False))
        if open_connector and self.open_connector is not None:
            self.open_connector(detail.get('app_id'))

    def _add_service_detail(self, layout, detail):
        """Render only the bounded, credential-free service projection."""
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setAccessibleName('Service detail information')
        content = QWidget()
        content_layout = QVBoxLayout(content)
        overview = QGroupBox('Connection status')
        overview.setAccessibleName('Service connection status')
        form = QFormLayout(overview)
        fields = (
            ('Provider', 'provider'),
            ('Connection', 'connection_status'),
            ('Credential status', 'credential_status'),
            ('Authentication', 'authentication_type'),
            ('Last checked', 'last_checked_at'),
            ('Last successful use', 'last_success_at'),
            ('Revocation', 'revocation_status'),
            ('Provider status', 'last_error_code'),
        )
        for label, key in fields:
            value = detail.get(key)
            if value in (None, ''):
                continue
            safe_value = sanitize_sensitive_text(str(value))[:500]
            value_label = QLabel(safe_value)
            value_label.setTextFormat(Qt.TextFormat.PlainText)
            value_label.setWordWrap(True)
            value_label.setAccessibleName(f'{label}: {safe_value}')
            form.addRow(label, value_label)
        content_layout.addWidget(overview)

        scopes = QGroupBox('Permissions and capabilities')
        scopes.setAccessibleName('Service permissions and capabilities')
        scope_layout = QFormLayout(scopes)
        for label, key in (
            ('Required permissions', 'required_scopes'),
            ('Granted permissions', 'granted_scopes'),
            ('Missing permissions', 'missing_scopes'),
            ('Optional permissions', 'optional_scopes'),
            ('Available capabilities', 'capabilities'),
        ):
            values = detail.get(key)
            if not isinstance(values, (list, tuple)):
                continue
            safe_values = [sanitize_sensitive_text(str(value))[:300] for value in values[:100]]
            text = '\n'.join(safe_values) if safe_values else 'None reported'
            value_label = QLabel(text)
            value_label.setTextFormat(Qt.TextFormat.PlainText)
            value_label.setWordWrap(True)
            value_label.setAccessibleName(f'{label}: {text}')
            scope_layout.addRow(label, value_label)
        reasons = detail.get('scope_reasons')
        if isinstance(reasons, (list, tuple)) and reasons:
            lines = []
            for reason in reasons[:100]:
                if not isinstance(reason, dict):
                    continue
                scope = sanitize_sensitive_text(str(reason.get('scope') or 'Permission'))[:300]
                explanation = sanitize_sensitive_text(str(reason.get('reason') or ''))[:500]
                lines.append(f'{scope}: {explanation}' if explanation else scope)
            reason_label = QLabel('\n'.join(lines) or 'None reported')
            reason_label.setTextFormat(Qt.TextFormat.PlainText)
            reason_label.setWordWrap(True)
            reason_label.setAccessibleName('Permission explanations')
            scope_layout.addRow('Permission explanations', reason_label)
        content_layout.addWidget(scopes)

        recent = detail.get('recent_activities')
        if isinstance(recent, (list, tuple)) and recent:
            history = QGroupBox('Recent connection activity')
            history_layout = QVBoxLayout(history)
            table = QTableWidget(min(len(recent), 20), 4)
            table.setAccessibleName('Recent service connection activity')
            table.setHorizontalHeaderLabels(['Action', 'State', 'Time', 'Code'])
            table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
            table.verticalHeader().setVisible(False)
            table.horizontalHeader().setStretchLastSection(True)
            for row_index, event in enumerate(recent[:20]):
                if not isinstance(event, dict):
                    continue
                for column, key in enumerate(('action', 'state', 'created_at', 'error_code')):
                    value = sanitize_sensitive_text(str(event.get(key) or '—'))[:300]
                    self._cell(table, row_index, column, value)
            history_layout.addWidget(table)
            content_layout.addWidget(history)
        content_layout.addStretch(1)
        scroll.setWidget(content)
        layout.addWidget(scroll, 1)

    def _open_capabilities(self):
        if self.open_capabilities is None:
            self.status.setText('Universal Capabilities Manager is unavailable in this runtime.')
            return
        self.open_capabilities()
