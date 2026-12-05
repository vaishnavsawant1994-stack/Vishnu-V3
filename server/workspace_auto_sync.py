"""Lifecycle-managed runner for owner-opted-in Workspace refresh."""
from __future__ import annotations

import asyncio
import json
from collections.abc import Callable, Awaitable


async def run_workspace_auto_sync_worker(
    runner: Callable[[], object] | None,
    interval_seconds: int,
    *,
    sleep: Callable[[float], Awaitable[object]] = asyncio.sleep,
) -> None:
    """Run a synchronous refresh batch, then wait; cancellation stops cleanly."""
    interval = max(60, min(int(interval_seconds), 86400))
    while True:
        try:
            if callable(runner):
                await asyncio.to_thread(runner)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            # Log only the exception type; workspace and provider details may be sensitive.
            print(json.dumps({'event': 'workspace.auto_sync.failed', 'error': type(exc).__name__}), flush=True)
        await sleep(interval)
