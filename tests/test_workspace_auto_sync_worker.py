from __future__ import annotations

import asyncio
import json
import threading

import pytest

from server.workspace_auto_sync import run_workspace_auto_sync_worker


def test_worker_runs_refresh_off_event_loop_and_clamps_interval():
    async def scenario():
        calls = []
        main_thread = threading.get_ident()

        def runner():
            calls.append(threading.get_ident())

        async def stop_after_first_wait(seconds):
            calls.append(seconds)
            raise asyncio.CancelledError

        with pytest.raises(asyncio.CancelledError):
            await run_workspace_auto_sync_worker(runner, 5, sleep=stop_after_first_wait)
        assert len(calls) == 2
        assert calls[0] != main_thread
        assert calls[1] == 60

    asyncio.run(scenario())


def test_worker_retries_after_failure_and_logs_no_exception_details(capsys):
    async def scenario():
        attempts = 0
        waits = []

        def runner():
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise RuntimeError('secret workspace/provider detail')

        async def stop_after_retry(seconds):
            waits.append(seconds)
            if len(waits) == 2:
                raise asyncio.CancelledError

        with pytest.raises(asyncio.CancelledError):
            await run_workspace_auto_sync_worker(runner, 120, sleep=stop_after_retry)
        assert attempts == 2
        assert waits == [120, 120]

    asyncio.run(scenario())
    lines = capsys.readouterr().out.strip().splitlines()
    assert len(lines) == 1
    assert json.loads(lines[0]) == {'event': 'workspace.auto_sync.failed', 'error': 'RuntimeError'}
    assert 'secret workspace/provider detail' not in lines[0]
