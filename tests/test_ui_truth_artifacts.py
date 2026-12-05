from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_ui_truth_artifacts_validate() -> None:
    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "validate_ui_truth.py")],
        cwd=ROOT,
        text=True,
        capture_output=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "64 canonical screens" in result.stdout


def test_experimental_pwa_screens_have_canonical_lab_entry_points() -> None:
    truth = json.loads((ROOT / "docs/ui/ui_truth.json").read_text(encoding="utf-8"))
    screens = {screen["id"]: screen for screen in truth["screens"]}
    assert screens["CAP-003"]["pwa"] == "experimental"
    assert screens["VOC-003"]["pwa"] == "experimental"

    pwa = (ROOT / "pwa/index.html").read_text(encoding="utf-8")
    voice_lab = (ROOT / "pwa/voice-lab.js").read_text(encoding="utf-8")
    assert 'data-lab-href="/capabilities/forge/production-readiness"' in pwa
    assert "data-voice-lab-entry" in voice_lab
    assert "window.openModule('voice-lab')" in voice_lab
    assert "read-only" in voice_lab

def test_desktop_auth_platform_classification_matches_shared_webview_and_explicit_direct_home():
    truth = json.loads((ROOT / "docs/ui/ui_truth.json").read_text(encoding="utf-8"))
    auth = next(screen for screen in truth["screens"] if screen["id"] == "AUTH-001")
    assert auth["desktop"] == "partial"

    desktop = (ROOT / "scripts/run_local_desktop.py").read_text(encoding="utf-8")
    assert 'return f"http://127.0.0.1:{settings.control_server_port}/web/"' in desktop
    assert "web_view.setUrl(QUrl(_web_url()))" in desktop

    launcher = (ROOT / "scripts/start_windows_dev.ps1").read_text(encoding="utf-8")
    assert "$env:VISHNU_DIRECT_HOME_DEV = if ($DirectHome) { '1' } else { '0' }" in launcher


def test_product_truth_explicitly_tracks_direct_home_workspaces_and_skills_lab():
    truth = json.loads((ROOT / "docs/audit/product_truth.json").read_text(encoding="utf-8"))
    addendum = truth["worktree_addendum"]
    assert addendum["state"] == "dirty"
    assert addendum["base_sha"] == "cecf9431ae55bc5b05cac96f91fabadc7082bdbe"
    features = {feature["id"]: feature for feature in truth["features"]}

    direct_home = features["DEV-002"]
    assert direct_home["status"] == "PARTIAL"
    assert "Direct Home" in direct_home["name"]
    assert "production" in direct_home["gap"].lower()
    workspaces = features["WSP-001"]
    assert workspaces["status"] == "PARTIAL"
    assert "background synchronization is owner-opt-in and default-off" in workspaces["gap"].lower()
    skills = features["SKILL-001"]
    assert skills["status"] == "EXPERIMENTAL"
    assert "Core" in skills["gap"]


def test_product_local_preview_truth_is_scoped_and_partial():
    truth = json.loads((ROOT / "docs/audit/product_truth.json").read_text(encoding="utf-8"))
    feature = next(item for item in truth["features"] if item["id"] == "PROD-005")
    assert feature["status"] == "PARTIAL"
    assert "not client component execution" in feature["gap"]
    api = (ROOT / "server/products_api.py").read_text(encoding="utf-8")
    pwa = (ROOT / "pwa/our-products.js").read_text(encoding="utf-8")
    assert 'runtime.get("direct_home_enabled")' in api
    assert 'authenticate(pa_device, pa_token, write=True)' in api
    assert "state.runtimePreview.enabled&&state.runtimePreview.local_model_ready&&localPolicy" in pwa
    assert "product?.ai_mode==='local'" in pwa
    assert "runtime-preview" in api and "runtime-preview" in pwa
