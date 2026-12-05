from __future__ import annotations

import pytest

pytest.importorskip('PyQt6')
from PyQt6.QtWidgets import QApplication

from core.preferences import Preferences
from ui.locale_settings_panel import LocaleSettingsPanel


@pytest.fixture(scope='module')
def app():
    return QApplication.instance() or QApplication([])


def test_locale_settings_save_and_reload_regional_preferences(app, tmp_path):
    preferences = Preferences(tmp_path / 'preferences.json')
    panel = LocaleSettingsPanel({'preferences': preferences})
    panel.region.setCurrentIndex(panel.region.findData('US'))
    panel.timezone.setCurrentText('America/New_York')
    panel.date_format.setCurrentIndex(panel.date_format.findData('month_day_year'))
    panel.time_format.setCurrentIndex(panel.time_format.findData('12h'))
    panel.week_start.setCurrentIndex(panel.week_start.findData('sunday'))
    panel.temperature.setCurrentIndex(panel.temperature.findData('fahrenheit'))
    panel.measurement.setCurrentIndex(panel.measurement.findData('imperial'))
    panel.save()

    saved = Preferences(tmp_path / 'preferences.json')
    assert saved.get('locale_region') == 'US'
    assert saved.get('locale_time_zone') == 'America/New_York'
    assert saved.get('locale_date_format') == 'month_day_year'
    assert saved.get('locale_time_format') == '12h'
    assert saved.get('locale_week_start') == 'sunday'
    assert saved.get('locale_temperature') == 'fahrenheit'
    assert saved.get('locale_measurement') == 'imperial'
    assert panel.status.text() == 'Regional preferences saved on this device.'


def test_locale_settings_reject_invalid_time_zone_without_persisting(app, tmp_path):
    preferences = Preferences(tmp_path / 'preferences.json')
    panel = LocaleSettingsPanel({'preferences': preferences})
    panel.timezone.setCurrentText('not/a-zone')
    panel.save()
    assert preferences.get('locale_time_zone') == 'Asia/Kolkata'
    assert 'valid IANA time zone' in panel.status.text()
