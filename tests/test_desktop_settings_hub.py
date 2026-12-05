from __future__ import annotations

from types import SimpleNamespace

import pytest

pytest.importorskip('PyQt6')
from PyQt6.QtWidgets import QApplication

from ui.main_window import MainWindow
from ui.settings_hub_panel import SettingsHubPanel


@pytest.fixture(scope='module')
def app():
    return QApplication.instance() or QApplication([])


def test_settings_hub_sections_route_to_existing_surfaces_and_label_gaps(app):
    calls = []
    actions = {key: (lambda _checked=False, value=key: calls.append(value)) for key in {
        'preferences', 'owner_controls', 'storage', 'apps_tools', 'automations',
        'language_region', 'notifications', 'projects', 'workforce', 'memory',
        'knowledge', 'security', 'updates', 'about', 'workspaces',
    }}
    panel = SettingsHubPanel(actions)
    assert len(panel.section_buttons) == 20
    panel.section_buttons['appearance'].click()
    panel.section_buttons['language'].click()
    panel.section_buttons['notifications'].click()
    panel.section_buttons['storage'].click()
    panel.section_buttons['devices'].click()
    panel.section_buttons['security'].click()
    panel.section_buttons['workspaces'].click()
    assert calls == ['preferences', 'language_region', 'notifications', 'storage', 'owner_controls', 'security', 'workspaces']


def test_settings_hub_is_the_main_window_settings_destination(app):
    actions = []
    fake = SimpleNamespace(
        open_settings=lambda: actions.append('preferences'),
        open_control=lambda: actions.append('owner_controls'),
        open_storage_settings=lambda: actions.append('storage'),
        open_locale_settings=lambda: actions.append('language_region'),
        open_notifications_settings=lambda: actions.append('notifications'),
        _show_page=lambda name: actions.append(name),
    )
    assert 'Settings' in MainWindow.NAV
    panel = MainWindow._build_page(fake, 'Settings')
    assert isinstance(panel, SettingsHubPanel)
    panel.section_buttons['apps_tools'].click()
    panel.section_buttons['security'].click()
    panel.section_buttons['workspaces'].click()
    assert actions == ['Apps & Tools', 'Security', 'Workspaces']


def test_every_desktop_settings_section_opens_its_configured_destination(app):
    actions = []
    fake = SimpleNamespace(
        open_settings=lambda: actions.append('preferences'),
        open_control=lambda: actions.append('owner_controls'),
        open_storage_settings=lambda: actions.append('storage'),
        open_locale_settings=lambda: actions.append('language_region'),
        open_notifications_settings=lambda: actions.append('notifications'),
        _show_page=lambda name: actions.append(name),
    )
    panel = MainWindow._build_page(fake, 'Settings')
    destinations = {
        'general': 'preferences', 'appearance': 'preferences', 'language': 'language_region',
        'models': 'preferences', 'voice': 'owner_controls', 'memory': 'Memory',
        'knowledge': 'Knowledge', 'storage': 'storage', 'apps_tools': 'Apps & Tools',
        'devices': 'owner_controls', 'notifications': 'notifications', 'privacy': 'preferences',
        'security': 'Security', 'automations': 'Automations', 'projects': 'Projects',
        'workspaces': 'Workspaces', 'workforce': 'Agent Workforce',
        'updates': 'Updates & Release', 'about': 'About & Notices', 'advanced': 'owner_controls',
    }

    assert set(panel.section_buttons) == set(destinations)
    for key, expected in destinations.items():
        button = panel.section_buttons[key]
        assert button.isEnabled(), f'{key} should have a desktop destination'
        button.click()
        assert actions[-1] == expected, f'{key} should open {expected}'
    assert len(actions) == len(destinations)
