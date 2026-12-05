from __future__ import annotations

from PyQt6.QtWidgets import QGridLayout, QLabel, QPushButton, QScrollArea, QVBoxLayout, QWidget


class SettingsHubPanel(QWidget):
    """Discoverable map to existing canonical settings surfaces."""

    SECTIONS = (
        ('general', 'General & Profile', 'Owner name, launch preferences, autonomy, and model privacy.', 'preferences'),
        ('appearance', 'Appearance & Accessibility', 'Accent color, compact or comfortable spacing, text size, motion and contrast.', 'preferences'),
    ('language', 'Language & Region', 'Choose the saved region, time zone, date, time, and number formats.', 'language_region'),
        ('models', 'AI Models & Providers', 'Provider setup, model routing, and health checks.', 'preferences'),
        ('voice', 'Voice Studio & Lab', 'Manage voice personas and inspect qualification tools.', 'owner_controls'),
        ('memory', 'Memory', 'Review saved context and memory controls.', 'memory'),
        ('knowledge', 'Knowledge', 'Browse sources and saved knowledge.', 'knowledge'),
        ('storage', 'Data & Storage', 'Choose local-first data placement and review storage providers.', 'storage'),
        ('apps_tools', 'Connected Apps & Tools', 'Inspect available integrations, tools, and extensions.', 'apps_tools'),
        ('devices', 'Devices & Presence', 'Review trusted device status and owner controls.', 'owner_controls'),
    ('notifications', 'Notifications', 'Choose event alerts, delivery channels, quiet hours, and summary schedules.', 'notifications'),
        ('privacy', 'Privacy & Permissions', 'Review privacy preferences and governed tool permissions.', 'preferences'),
    ('security', 'Security & Recovery', 'Review sign-in, trusted-device, recovery, vault, emergency-stop, and audit status.', 'security'),
        ('automations', 'Automations', 'Inspect saved workflows and recent run history.', 'automations'),
        ('projects', 'Projects & Workspaces', 'Open project workspaces and their saved plans.', 'projects'),
        ('workspaces', 'Workspaces', 'Organize owner-scoped spaces and their linked Projects.', 'workspaces'),
        ('workforce', 'Agent Workforce & Skills', 'Inspect agents and their project allocations.', 'workforce'),
        ('updates', 'Updates & Release', 'Inspect the installed build and governed release status.', 'updates'),
        ('about', 'About & Notices', 'Review product, privacy, security, and license notices.', 'about'),
        ('advanced', 'Advanced & Diagnostics', 'Inspect system, device, and service diagnostics.', 'owner_controls'),
    )

    def __init__(self, actions: dict, parent=None):
        super().__init__(parent)
        self.actions = dict(actions or {})
        self.section_buttons = {}

        root = QVBoxLayout(self)
        root.setContentsMargins(18, 18, 18, 18)
        root.setSpacing(10)
        title = QLabel('Settings')
        title.setStyleSheet('font-size:28px;font-weight:650')
        root.addWidget(title)
        intro = QLabel(
            'Open a settings area below. Each area uses its existing owner settings or product page; '
            'unsupported desktop sections are identified instead of opening an empty screen.'
        )
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        root.addWidget(intro)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setAccessibleName('Settings sections')
        content = QWidget()
        grid = QGridLayout(content)
        grid.setContentsMargins(2, 2, 2, 2)
        grid.setHorizontalSpacing(12)
        grid.setVerticalSpacing(12)
        for index, (key, name, description, action_key) in enumerate(self.SECTIONS):
            card = QWidget()
            card.setObjectName('card')
            card_layout = QVBoxLayout(card)
            heading = QLabel(name)
            heading.setStyleSheet('font-size:16px;font-weight:650')
            heading.setWordWrap(True)
            card_layout.addWidget(heading)
            copy = QLabel(description)
            copy.setObjectName('muted')
            copy.setWordWrap(True)
            card_layout.addWidget(copy)
            button = QPushButton('Open' if action_key and action_key in self.actions else 'Unavailable on Desktop')
            button.setAccessibleName(f'{button.text()}: {name}')
            if action_key and action_key in self.actions:
                button.clicked.connect(self.actions[action_key])
            else:
                button.setEnabled(False)
                button.setToolTip(description)
            card_layout.addWidget(button)
            self.section_buttons[key] = button
            grid.addWidget(card, index // 2, index % 2)
        grid.setColumnStretch(0, 1)
        grid.setColumnStretch(1, 1)
        scroll.setWidget(content)
        root.addWidget(scroll, 1)
