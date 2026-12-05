from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]

_BASE_CONFIG = {
    'PERSONAL_AI_STRICT_CONFIG': '0',
    'RAILWAY_ENVIRONMENT_ID': '',
    'RAILWAY_PROJECT_ID': '',
    'RENDER_SERVICE_ID': '',
    'RENDER_INSTANCE_ID': '',
    'RENDER': '',
    'VERCEL': '',
    'VERCEL_ENV': '',
    'NETLIFY': '',
    'FLY_APP_NAME': '',
    'DYNO': '',
    'K_SERVICE': '',
    'WEBSITE_INSTANCE_ID': '',
    'AWS_LAMBDA_FUNCTION_NAME': '',
    'MODEL_RETRY_ATTEMPTS': '1',
    'MODEL_RETRY_BACKOFF_SECONDS': '0.05',
    'MODEL_MAX_FAILOVERS': '5',
    'MODEL_LOCAL_FIRST': 'true',
    'ALLOW_EXTERNAL_FOR_SENSITIVE': 'false',
    'AI_BUDGETS_ENABLED': 'true',
    'MODEL_GLOBAL_MAX_COST': '0',
    'MODEL_GLOBAL_MAX_INPUT_TOKENS': '0',
    'MODEL_GLOBAL_MAX_OUTPUT_TOKENS': '0',
    'MODEL_GLOBAL_MAX_REQUESTS': '0',
    'MODEL_GLOBAL_MAX_RETRIES': '0',
    'MODEL_MAX_PARALLEL_CALLS': '4',
    'MODEL_MAX_PARALLEL_AGENTS': '4',
    'CUSTOM_AI_PRIVATE': 'false',
    'CONTROL_SERVER_ENABLED': 'false',
    'CONTROL_SERVER_PORT': '8766',
    'PAIRING_TTL_SECONDS': '300',
    'CLOUD_RUNTIME_ENABLED': 'false',
    'CLOUD_SESSION_TTL_SECONDS': '900',
    'PERSONAL_AI_IPHONE_ALLOW_INSECURE': 'false',
    'PERSONAL_AI_DEVICE_COOKIE_DAYS': '365',
    'WORKFLOW_DEFAULT_TIMEOUT_SECONDS': '120',
    'WORKFLOW_DEFAULT_RETRIES': '2',
}


def _run_config(tmp_path: Path, **overrides: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env.update(_BASE_CONFIG)
    env['PERSONAL_AI_DATA_DIR'] = str(tmp_path / 'data')
    env.update(overrides)
    code = (
        'from core.config import settings; '
        'print(settings.control_server_port); '
        'print(settings.strict_configuration); '
        'print(settings.hosted_runtime)'
    )
    return subprocess.run(
        [sys.executable, '-c', code],
        cwd=ROOT,
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )


def test_local_development_preserves_malformed_integer_fallback(tmp_path):
    result = _run_config(tmp_path, CONTROL_SERVER_PORT='not-a-number')

    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == ['8766', 'False', 'False']


def test_explicit_strict_mode_rejects_malformed_integer(tmp_path):
    result = _run_config(
        tmp_path,
        PERSONAL_AI_STRICT_CONFIG='1',
        CONTROL_SERVER_PORT='not-a-number',
    )

    assert result.returncode != 0
    assert 'CONTROL_SERVER_PORT must be an integer' in result.stderr


def test_hosted_runtime_enables_strict_validation_automatically(tmp_path):
    result = _run_config(
        tmp_path,
        RAILWAY_PROJECT_ID='test-project',
        CONTROL_SERVER_PORT='not-a-number',
    )

    assert result.returncode != 0
    assert 'CONTROL_SERVER_PORT must be an integer' in result.stderr


def test_render_hosted_runtime_enables_strict_validation_automatically(tmp_path):
    result = _run_config(
        tmp_path,
        RENDER_SERVICE_ID='srv-vishnu',
        CONTROL_SERVER_PORT='not-a-number',
    )

    assert result.returncode != 0
    assert 'CONTROL_SERVER_PORT must be an integer' in result.stderr


def test_hosted_runtime_rejects_out_of_range_port(tmp_path):
    result = _run_config(
        tmp_path,
        RAILWAY_PROJECT_ID='test-project',
        CONTROL_SERVER_PORT='70000',
    )

    assert result.returncode != 0
    assert 'CONTROL_SERVER_PORT must be <= 65535' in result.stderr


def test_hosted_runtime_rejects_invalid_security_boolean(tmp_path):
    result = _run_config(
        tmp_path,
        RAILWAY_PROJECT_ID='test-project',
        CONTROL_SERVER_ENABLED='maybe',
    )

    assert result.returncode != 0
    assert 'CONTROL_SERVER_ENABLED must be a boolean' in result.stderr


def test_hosted_runtime_rejects_malformed_budget_limit(tmp_path):
    result = _run_config(
        tmp_path,
        RAILWAY_PROJECT_ID='test-project',
        MODEL_GLOBAL_MAX_REQUESTS='unlimited-ish',
    )

    assert result.returncode != 0
    assert 'MODEL_GLOBAL_MAX_REQUESTS must be an integer' in result.stderr


def test_hosted_runtime_rejects_non_finite_budget_limit(tmp_path):
    result = _run_config(
        tmp_path,
        RAILWAY_PROJECT_ID='test-project',
        MODEL_GLOBAL_MAX_COST='nan',
    )

    assert result.returncode != 0
    assert 'MODEL_GLOBAL_MAX_COST must be a finite number' in result.stderr


def test_hosted_runtime_rejects_nonpositive_session_ttl(tmp_path):
    result = _run_config(
        tmp_path,
        RAILWAY_PROJECT_ID='test-project',
        CLOUD_SESSION_TTL_SECONDS='0',
    )

    assert result.returncode != 0
    assert 'CLOUD_SESSION_TTL_SECONDS must be >= 1' in result.stderr


def test_valid_hosted_configuration_starts_normally(tmp_path):
    result = _run_config(
        tmp_path,
        RAILWAY_PROJECT_ID='test-project',
        CONTROL_SERVER_PORT='9000',
        PAIRING_TTL_SECONDS='120',
        CLOUD_SESSION_TTL_SECONDS='600',
        MODEL_MAX_PARALLEL_CALLS='8',
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == ['9000', 'True', 'True']


def test_invalid_explicit_strict_mode_value_fails_closed(tmp_path):
    result = _run_config(tmp_path, PERSONAL_AI_STRICT_CONFIG='sometimes')

    assert result.returncode != 0
    assert 'PERSONAL_AI_STRICT_CONFIG must be a boolean' in result.stderr


def _read_owner_bootstrap(tmp_path: Path, **overrides: str) -> subprocess.CompletedProcess[str]:
    """Read real Settings in a clean child process, not a mocked setting."""
    env = os.environ.copy()
    env.update(_BASE_CONFIG)
    env.pop('PERSONAL_AI_BOOTSTRAP_SECRET', None)
    env.pop('PERSONAL_AI_OWNER_BOOTSTRAP_SECRET', None)
    env['PERSONAL_AI_DATA_DIR'] = str(tmp_path / 'data')
    env.update(overrides)
    return subprocess.run(
        [sys.executable, '-c',
         'from core.config import settings; print(settings.owner_bootstrap_secret)'],
        cwd=ROOT, env=env, capture_output=True, text=True, check=False,
    )


def test_render_legacy_owner_bootstrap_env_still_provisions_first_run(tmp_path):
    """Existing Render installs must not reject the original blueprint secret."""
    secret = 'A' * 48
    result = _read_owner_bootstrap(
        tmp_path,
        PERSONAL_AI_STRICT_CONFIG='1',
        PERSONAL_AI_OWNER_BOOTSTRAP_SECRET=secret,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == secret


def test_canonical_bootstrap_secret_has_priority_over_legacy_env(tmp_path):
    result = _read_owner_bootstrap(
        tmp_path,
        PERSONAL_AI_BOOTSTRAP_SECRET='B' * 48,
        PERSONAL_AI_OWNER_BOOTSTRAP_SECRET='A' * 48,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == 'B' * 48


def test_render_blueprint_keeps_existing_owner_bootstrap_key_compatible():
    # Do not silently change the required Render setup prompt in existing deployments.
    blueprint = (ROOT / 'render.yaml').read_text(encoding='utf-8')
    assert '- key: PERSONAL_AI_OWNER_BOOTSTRAP_SECRET' in blueprint


def _read_direct_home_setting(tmp_path: Path, **overrides: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env.update(_BASE_CONFIG)
    env.pop('VISHNU_DIRECT_HOME_DEV', None)
    env['PERSONAL_AI_DATA_DIR'] = str(tmp_path / 'direct-home-data')
    env.update(overrides)
    return subprocess.run(
        [sys.executable, '-c',
         'from core.config import settings; print(settings.direct_home_dev)'],
        cwd=ROOT, env=env, capture_output=True, text=True, check=False,
    )


def test_direct_home_is_disabled_by_default_and_explicit_opt_in_is_required(tmp_path):
    default = _read_direct_home_setting(tmp_path / 'default')
    assert default.returncode == 0, default.stderr
    assert default.stdout.strip() == 'False'

    opted_in = _read_direct_home_setting(tmp_path / 'opted-in', VISHNU_DIRECT_HOME_DEV='true')
    assert opted_in.returncode == 0, opted_in.stderr
    assert opted_in.stdout.strip() == 'True'


def test_malformed_local_direct_home_opt_in_is_treated_as_off(tmp_path):
    result = _read_direct_home_setting(tmp_path, VISHNU_DIRECT_HOME_DEV='sometimes')

    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == 'False'


def test_malformed_hosted_direct_home_opt_in_is_rejected(tmp_path):
    result = _read_direct_home_setting(
        tmp_path, VISHNU_DIRECT_HOME_DEV='sometimes', RAILWAY_PROJECT_ID='test-project',
    )

    assert result.returncode != 0
    assert 'VISHNU_DIRECT_HOME_DEV must be a boolean' in result.stderr


def _read_workspace_auto_sync_interval(tmp_path: Path, **overrides: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env.update(_BASE_CONFIG)
    env.pop('VISHNU_WORKSPACE_AUTO_SYNC_INTERVAL_SECONDS', None)
    env['PERSONAL_AI_DATA_DIR'] = str(tmp_path / 'workspace-auto-sync-data')
    env.update(overrides)
    return subprocess.run(
        [sys.executable, '-c',
         'from core.config import settings; print(settings.workspace_auto_sync_interval_seconds)'],
        cwd=ROOT, env=env, capture_output=True, text=True, check=False,
    )


def test_workspace_auto_sync_interval_defaults_to_15_minutes_and_accepts_minimum(tmp_path):
    default = _read_workspace_auto_sync_interval(tmp_path / 'default')
    assert default.returncode == 0, default.stderr
    assert default.stdout.strip() == '900'

    minimum = _read_workspace_auto_sync_interval(tmp_path / 'minimum',
                                                  VISHNU_WORKSPACE_AUTO_SYNC_INTERVAL_SECONDS='60')
    assert minimum.returncode == 0, minimum.stderr
    assert minimum.stdout.strip() == '60'


def test_hosted_workspace_auto_sync_interval_rejects_out_of_range_value(tmp_path):
    result = _read_workspace_auto_sync_interval(
        tmp_path, VISHNU_WORKSPACE_AUTO_SYNC_INTERVAL_SECONDS='59', RAILWAY_PROJECT_ID='test-project',
    )

    assert result.returncode != 0
    assert 'VISHNU_WORKSPACE_AUTO_SYNC_INTERVAL_SECONDS must be >= 60' in result.stderr
