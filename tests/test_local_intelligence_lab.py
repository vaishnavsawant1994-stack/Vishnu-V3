from __future__ import annotations

from types import SimpleNamespace

from intelligence_lab.config import CapabilityLevel
from server.local_intelligence_lab import attach_direct_home_intelligence_lab


class Tools:
    def __init__(self):
        self.register_calls = 0

    def register(self, *_args, **_kwargs):
        self.register_calls += 1

    def all(self):
        return []


def test_lab_does_not_attach_without_explicit_direct_home_opt_in(tmp_path, monkeypatch):
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_ENABLED", "true")
    tools = Tools()
    runtime = {"settings": SimpleNamespace(data_dir=tmp_path), "tools": tools}

    assert attach_direct_home_intelligence_lab(
        runtime, direct_home_enabled=False, enabled=True
    ) is None
    assert "intelligence_lab" not in runtime
    assert tools.register_calls == 0


def test_local_lab_attachment_keeps_simulation_level_and_core_tool_registry_unchanged(tmp_path, monkeypatch):
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_ENABLED", "true")
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_LEVEL", "SIMULATE")
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_DATA_DIR", str(tmp_path / "lab"))
    tools = Tools()
    runtime = {"settings": SimpleNamespace(data_dir=tmp_path), "tools": tools}

    lab = attach_direct_home_intelligence_lab(
        runtime, direct_home_enabled=True, enabled=True
    )

    assert runtime["intelligence_lab"] is lab
    assert lab.settings.level is CapabilityLevel.SIMULATE
    assert lab.bridge.attached is True
    assert tools.register_calls == 0


def test_local_lab_flag_off_keeps_main_runtime_unchanged(tmp_path, monkeypatch):
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_ENABLED", "false")
    runtime = {"settings": SimpleNamespace(data_dir=tmp_path)}

    assert attach_direct_home_intelligence_lab(
        runtime, direct_home_enabled=True, enabled=False
    ) is None
    assert "intelligence_lab" not in runtime


def test_local_governed_skills_opt_in_keeps_core_registry_unchanged(tmp_path, monkeypatch):
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_ENABLED", "true")
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_LEVEL", "GOVERNED_EXECUTION")
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_DATA_DIR", str(tmp_path / "lab"))
    tools = Tools()
    runtime = {"settings": SimpleNamespace(data_dir=tmp_path), "tools": tools}

    lab = attach_direct_home_intelligence_lab(
        runtime, direct_home_enabled=True, enabled=True
    )

    assert lab.settings.level is CapabilityLevel.GOVERNED_EXECUTION
    assert lab.bridge.attached is True
    assert runtime["intelligence_lab"] is lab
    assert tools.register_calls == 0


def test_governed_skills_level_does_not_attach_outside_direct_home(tmp_path, monkeypatch):
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_ENABLED", "true")
    monkeypatch.setenv("VISHNU_INTELLIGENCE_LAB_LEVEL", "GOVERNED_EXECUTION")
    tools = Tools()
    runtime = {"settings": SimpleNamespace(data_dir=tmp_path), "tools": tools}

    assert attach_direct_home_intelligence_lab(
        runtime, direct_home_enabled=False, enabled=True
    ) is None
    assert "intelligence_lab" not in runtime
    assert tools.register_calls == 0
