from __future__ import annotations

from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

from PyQt6.QtCore import QLocale
from PyQt6.QtWidgets import (
    QCheckBox, QComboBox, QFormLayout, QHBoxLayout, QLabel, QPushButton,
    QVBoxLayout, QWidget,
)


class LocaleSettingsPanel(QWidget):
    """Persisted regional presentation preferences for the desktop client."""

    DATE_FORMATS = (
        ('day_month_year', '5 Oct 2026'),
        ('month_day_year', 'Oct 5, 2026'),
        ('numeric', '05/10/2026'),
    )

    def __init__(self, runtime: dict, parent=None):
        super().__init__(parent)
        self.preferences = runtime.get('preferences')
        root = QVBoxLayout(self)
        root.setContentsMargins(18, 18, 18, 18)
        root.setSpacing(10)
        title = QLabel('Language & Region')
        title.setStyleSheet('font-size:28px;font-weight:650')
        root.addWidget(title)
        intro = QLabel(
            'Choose regional date, time, number, and measurement formats. '
            'English is the only fully supported interface language; these preferences do not claim to translate app labels.'
        )
        intro.setObjectName('muted')
        intro.setWordWrap(True)
        root.addWidget(intro)

        form = QFormLayout()
        self.language = QLabel('English')
        self.language.setAccessibleName('App language')
        form.addRow('App language', self.language)

        self.region = QComboBox()
        self.region.setAccessibleName('Region')
        for enum_name, country in QLocale.Country.__members__.items():
            if enum_name in {'AnyCountry', 'AnyTerritory'}:
                continue
            code = QLocale(QLocale.Language.English, country).name().split('_')[-1]
            label = QLocale.countryToString(country)
            if len(code) == 2 and label and all(self.region.itemData(i) != code for i in range(self.region.count())):
                self.region.addItem(label, code)
        self.region.model().sort(0)
        form.addRow('Regional formats', self.region)

        self.timezone = QComboBox()
        self.timezone.setEditable(True)
        self.timezone.setInsertPolicy(QComboBox.InsertPolicy.NoInsert)
        self.timezone.setAccessibleName('Time zone')
        zones = set(available_timezones())
        zones.update({'UTC', 'Asia/Kolkata', 'Asia/Tokyo', 'Asia/Singapore', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney'})
        self.timezone.addItems(sorted(zones))
        form.addRow('Time zone', self.timezone)
        self.device_timezone = QCheckBox('Use this computer’s time zone')
        self.device_timezone.setAccessibleName('Use device time zone')
        form.addRow('', self.device_timezone)

        self.date_format = self._combo(self.DATE_FORMATS, 'Date format')
        form.addRow('Date format', self.date_format)
        self.time_format = self._combo((('12h', '12-hour'), ('24h', '24-hour')), 'Time format')
        form.addRow('Time format', self.time_format)
        self.week_start = self._combo((('monday', 'Monday'), ('sunday', 'Sunday')), 'First day of week')
        form.addRow('First day of week', self.week_start)
        self.number_format = self._combo((('indian', 'Indian grouping · 1,23,456.78'), ('western', 'Western grouping · 1,234,567.89')), 'Number format')
        form.addRow('Number format', self.number_format)
        self.temperature = self._combo((('celsius', 'Celsius'), ('fahrenheit', 'Fahrenheit')), 'Temperature unit')
        form.addRow('Temperature', self.temperature)
        self.measurement = self._combo((('metric', 'Metric'), ('imperial', 'Imperial')), 'Measurement system')
        form.addRow('Measurement system', self.measurement)
        root.addLayout(form)

        self.preview = QLabel()
        self.preview.setObjectName('card')
        self.preview.setWordWrap(True)
        self.preview.setAccessibleName('Regional format preview')
        root.addWidget(QLabel('Preview'))
        root.addWidget(self.preview)
        self.status = QLabel()
        self.status.setObjectName('muted')
        self.status.setAccessibleName('Language and region save status')
        root.addWidget(self.status)
        actions = QHBoxLayout()
        self.save_button = QPushButton('Save regional preferences')
        self.save_button.clicked.connect(self.save)
        actions.addStretch(1)
        actions.addWidget(self.save_button)
        root.addLayout(actions)
        self.device_timezone.toggled.connect(self._device_zone_changed)
        for combo in (self.region, self.timezone, self.date_format, self.time_format, self.week_start, self.number_format, self.temperature, self.measurement):
            combo.currentIndexChanged.connect(self._preview)
            combo.currentTextChanged.connect(self._preview)
        self._load()

    @staticmethod
    def _combo(options, accessible_name):
        combo = QComboBox()
        combo.setAccessibleName(accessible_name)
        for value, label in options:
            combo.addItem(label, value)
        return combo

    def _load(self):
        if self.preferences is None:
            self.status.setText('Regional preferences are unavailable in this runtime.')
            self.save_button.setEnabled(False)
            return
        get = self.preferences.get
        region = str(get('locale_region', 'IN'))
        index = self.region.findData(region)
        if index < 0:
            self.region.addItem(region, region)
            index = self.region.count() - 1
        self.region.setCurrentIndex(index)
        zone = str(get('locale_time_zone', 'Asia/Kolkata'))
        if self.timezone.findText(zone) < 0:
            self.timezone.addItem(zone)
        self.timezone.setCurrentText(zone)
        self.device_timezone.setChecked(bool(get('locale_use_device_time_zone', False)))
        for combo, key, default in (
            (self.date_format, 'locale_date_format', 'day_month_year'),
            (self.time_format, 'locale_time_format', '24h'),
            (self.week_start, 'locale_week_start', 'monday'),
            (self.number_format, 'locale_number_format', 'indian'),
            (self.temperature, 'locale_temperature', 'celsius'),
            (self.measurement, 'locale_measurement', 'metric'),
        ):
            idx = combo.findData(get(key, default))
            combo.setCurrentIndex(idx if idx >= 0 else 0)
        self._device_zone_changed(self.device_timezone.isChecked())
        self._preview()

    def _device_zone_changed(self, enabled):
        self.timezone.setEnabled(not enabled)
        self._preview()

    def _preview(self, *_):
        zone = self.timezone.currentText().strip() or 'UTC'
        if self.device_timezone.isChecked():
            zone = datetime.now().astimezone().tzinfo
        try:
            now = datetime.now(timezone.utc).astimezone(ZoneInfo(str(zone))) if isinstance(zone, str) else datetime.now().astimezone()
        except (ZoneInfoNotFoundError, ValueError):
            self.preview.setText('Enter a valid IANA time zone to preview regional time.')
            return
        date_format = self.date_format.currentData()
        if date_format == 'day_month_year':
            date = f'{now.day} {now:%b %Y}'
        elif date_format == 'month_day_year':
            date = f'{now:%b} {now.day}, {now:%Y}'
        else:
            date = now.strftime('%d/%m/%Y')
        time_text = now.strftime('%I:%M %p' if self.time_format.currentData() == '12h' else '%H:%M')
        number = '1,23,456.78' if self.number_format.currentData() == 'indian' else '1,234,567.89'
        temperature = '22 °C' if self.temperature.currentData() == 'celsius' else '72 °F'
        distance = '5 km' if self.measurement.currentData() == 'metric' else '3.1 mi'
        self.preview.setText(f'{date} · {time_text} · {number} · {temperature} · {distance} · {zone}')

    def save(self):
        if self.preferences is None:
            return
        zone = self.timezone.currentText().strip()
        try:
            ZoneInfo(zone)
        except (ZoneInfoNotFoundError, ValueError):
            self.status.setText('Enter a valid IANA time zone; preferences were not saved.')
            return
        try:
            self.preferences.update(
                locale_app_language='en',
                locale_region=str(self.region.currentData()),
                locale_time_zone=zone,
                locale_use_device_time_zone=self.device_timezone.isChecked(),
                locale_date_format=str(self.date_format.currentData()),
                locale_time_format=str(self.time_format.currentData()),
                locale_week_start=str(self.week_start.currentData()),
                locale_number_format=str(self.number_format.currentData()),
                locale_temperature=str(self.temperature.currentData()),
                locale_measurement=str(self.measurement.currentData()),
            )
        except Exception as exc:
            self.status.setText(f'Could not save regional preferences. ({type(exc).__name__})')
            return
        self.status.setText('Regional preferences saved on this device.')
        self._preview()
