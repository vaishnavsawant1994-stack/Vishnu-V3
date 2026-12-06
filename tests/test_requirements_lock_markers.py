from pathlib import Path

from packaging.markers import Marker, default_environment

from scripts.install_locked_requirements import _normalize_platform_release_markers

ROOT = Path(__file__).resolve().parents[1]
LOCKS = (
    ROOT / "requirements.lock",
    ROOT / "requirements-tools.lock",
    ROOT / "requirements-ml.lock",
    ROOT / "requirements-training.lock",
)


def test_normalized_macos_marker_short_circuits_on_windows_server() -> None:
    raw = "pyobjc-framework-example==1.0 ; platform_release >= '20' and sys_platform == 'darwin' " + "\\" + "\n"
    normalized = _normalize_platform_release_markers(raw)

    expected = "pyobjc-framework-example==1.0 ; sys_platform == 'darwin' and platform_release >= '20' " + "\\" + "\n"
    assert normalized == expected
    environment = default_environment()
    environment.update({"platform_release": "2025Server", "sys_platform": "win32"})
    marker = normalized.split(" ; ", 1)[1].splitlines()[0].rstrip("\\")
    assert Marker(marker).evaluate(environment=environment) is False


def test_cross_platform_lockfiles_guard_macos_release_markers_first() -> None:
    for path in LOCKS:
        text = path.read_text(encoding="utf-8")
        assert _normalize_platform_release_markers(text) == text, path.name
