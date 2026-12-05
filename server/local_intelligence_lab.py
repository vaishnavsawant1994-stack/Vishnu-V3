"""Opt-in Intelligence Lab attachment for loopback Direct Home development."""
from __future__ import annotations

from typing import MutableMapping


def attach_direct_home_intelligence_lab(
    runtime: MutableMapping,
    *,
    direct_home_enabled: bool,
    enabled: bool,
):
    """Attach the existing isolated Lab only in an explicitly enabled local run.

    The Lab keeps its own database and governance. This web integration does
    not register Lab compute tools into the stable Core ToolRegistry.
    """
    if not enabled or not direct_home_enabled:
        return None
    from intelligence_lab.bootstrap import attach_intelligence_lab
    from intelligence_lab.config import LabSettings

    stable_settings = runtime.get("settings")
    stable_data_dir = getattr(stable_settings, "data_dir", None)
    lab_settings = LabSettings.from_environment(
        stable_data_dir=stable_data_dir,
    )
    if not lab_settings.enabled:
        return None
    lab = attach_intelligence_lab(
        runtime,
        settings=lab_settings,
        register_core_compute=False,
    )
    workforce = runtime.get("agent_workforce")
    if workforce is not None and callable(getattr(workforce, "set_skill_package_provider", None)):
        workforce.set_skill_package_provider(lab.memory.get)
    return lab
