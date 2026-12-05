from __future__ import annotations

import base64
import hashlib
import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest


REPO = Path(__file__).resolve().parents[1]
HELPER = REPO / "scripts" / "initialize_local_dev_root_key.ps1"
WINDOWS_POWERSHELL = shutil.which("pwsh") or shutil.which("powershell")


def _run_helper(data_dir: Path, probe: Path, *, root_key: str | None = None) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env.pop("PERSONAL_AI_ROOT_KEY", None)
    if root_key is not None:
        env["PERSONAL_AI_ROOT_KEY"] = root_key
    env["VISHNU_TEST_KEY_HELPER"] = str(HELPER)
    env["VISHNU_TEST_DATA_DIR"] = str(data_dir)
    env["VISHNU_TEST_PYTHON_PROBE"] = str(probe)
    command = (
        "$ErrorActionPreference='Stop'; "
        ". $env:VISHNU_TEST_KEY_HELPER -DataDirectory $env:VISHNU_TEST_DATA_DIR "
        "-PythonExecutable $env:VISHNU_TEST_PYTHON_PROBE; "
        "if ($env:PERSONAL_AI_ROOT_KEY) { "
        "$key=[Convert]::FromBase64String($env:PERSONAL_AI_ROOT_KEY); "
        "[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($key)); "
        "[Array]::Clear($key,0,$key.Length) "
        "}"
    )
    return subprocess.run(
        [WINDOWS_POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command],
        check=False,
        capture_output=True,
        text=True,
        env=env,
        timeout=20,
    )


def _probe(tmp_path: Path, name: str, result: str) -> Path:
    path = tmp_path / name
    path.write_text(f"@echo off\r\necho {result}\r\nexit /b 0\r\n", encoding="ascii")
    return path


@pytest.mark.skipif(os.name != "nt" or not WINDOWS_POWERSHELL, reason="Windows DPAPI development-key helper")
def test_local_root_key_is_dpapi_protected_and_stable_between_launches(tmp_path: Path) -> None:
    unavailable = _probe(tmp_path, "keyring-unavailable.cmd", "unavailable")
    available = _probe(tmp_path, "keyring-available.cmd", "available")
    first = _run_helper(tmp_path / "data", unavailable)
    assert first.returncode == 0, first.stderr
    digest_one = first.stdout.strip().splitlines()[-1]
    assert len(digest_one) == 64

    protected_file = tmp_path / "data" / ".local-dev-root-key.dpapi"
    assert protected_file.is_file()
    assert len(protected_file.read_bytes()) >= 64
    hidden = getattr(stat, "FILE_ATTRIBUTE_HIDDEN", 2)
    assert protected_file.stat().st_file_attributes & hidden
    assert "Local vault key:" in first.stdout

    second = _run_helper(tmp_path / "data", available)
    assert second.returncode == 0, second.stderr
    digest_two = second.stdout.strip().splitlines()[-1]
    assert digest_one == digest_two, "a prior DPAPI data directory must keep its key across launches"


@pytest.mark.skipif(os.name != "nt" or not WINDOWS_POWERSHELL, reason="Windows DPAPI development-key helper")
def test_local_root_key_leaves_working_os_keyring_in_control_and_wires_both_launchers(tmp_path: Path) -> None:
    for name in ("start_web_dev.ps1", "start_windows_dev.ps1"):
        launcher = (REPO / "scripts" / name).read_text(encoding="utf-8")
        assert ". (Join-Path $PSScriptRoot 'initialize_local_dev_root_key.ps1')" in launcher
    available = _probe(tmp_path, "keyring-available.cmd", "available")
    result = _run_helper(tmp_path / "data", available)
    assert result.returncode == 0, result.stderr
    assert not (tmp_path / "data" / ".local-dev-root-key.dpapi").exists()
    assert result.stdout.strip() == "", "the local fallback must not replace a working OS keyring"


@pytest.mark.skipif(os.name != "nt" or not WINDOWS_POWERSHELL, reason="Windows DPAPI development-key helper")
def test_local_root_key_preserves_explicit_key_and_fails_closed_on_invalid_inputs(tmp_path: Path) -> None:
    unavailable = _probe(tmp_path, "keyring-unavailable.cmd", "unavailable")
    explicit = base64.b64encode(b"x" * 32).decode("ascii")
    preserved = _run_helper(tmp_path / "explicit-data", unavailable, root_key=explicit)
    assert preserved.returncode == 0, preserved.stderr
    assert preserved.stdout.strip().splitlines()[-1] == hashlib.sha256(b"x" * 32).hexdigest().upper()
    assert not (tmp_path / "explicit-data" / ".local-dev-root-key.dpapi").exists()

    malformed = _run_helper(tmp_path / "bad-env-data", unavailable, root_key=base64.b64encode(b"short").decode("ascii"))
    assert malformed.returncode != 0
    assert "PERSONAL_AI_ROOT_KEY must decode to exactly 32 bytes" in malformed.stderr
    assert not (tmp_path / "bad-env-data" / ".local-dev-root-key.dpapi").exists()

    data_dir = tmp_path / "corrupt-data"
    data_dir.mkdir()
    protected_file = data_dir / ".local-dev-root-key.dpapi"
    protected_file.write_bytes(b"not a DPAPI blob")
    corrupt = _run_helper(data_dir, unavailable)
    assert corrupt.returncode != 0
    assert protected_file.read_bytes() == b"not a DPAPI blob", "a bad protected key must not be replaced"