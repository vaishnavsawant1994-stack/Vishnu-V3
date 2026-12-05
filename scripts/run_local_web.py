"""Run Vishnu's authenticated local web/PWA surface without the desktop shell."""

import json

import uvicorn

from core.config import settings
from recovery.pending_restore import PendingRestoreError, apply_pending_restore
from server.local_direct_home import direct_home_configuration_allowed


def main() -> None:
    data_dir = settings.data_dir.resolve()
    interrupted = data_dir / '.vishnu-restore-applying.json'
    if interrupted.exists():
        raise PendingRestoreError(
            'A prior restore was interrupted. Preserve the data directory and use offline recovery before starting Vishnu.'
        )
    direct_home = direct_home_configuration_allowed(
        enabled=settings.direct_home_dev,
        bind_host=settings.control_server_host,
        allow_insecure=settings.iphone_pwa_allow_insecure,
        hosted_runtime=settings.hosted_runtime,
        cloud_runtime_enabled=settings.cloud_runtime_enabled,
    )
    if direct_home:
        result = apply_pending_restore(data_dir)
        if result is not None:
            print(json.dumps({'event': 'owner.backup.restore_startup', **result}), flush=True)
    uvicorn.run(
        "server.cloud_app:app",
        host=settings.control_server_host,
        port=settings.control_server_port,
        log_level="warning",
    )


if __name__ == "__main__":
    main()
