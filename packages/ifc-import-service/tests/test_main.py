"""Starts the worker as its image does, with a queue in Postgres."""

import os
import runpy
import signal
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

import pytest

PACKAGE = Path(__file__).parent.parent


@pytest.fixture
def start(tmp_path: Path):
    """Starts the worker, and stops it after the test."""
    workers: list[subprocess.Popen[bytes]] = []

    def start(postgres_url: str):
        environment = os.environ | {"FILEIMPORT_QUEUE_POSTGRES_URL": postgres_url}
        with (tmp_path / "log").open("w") as log:
            worker = subprocess.Popen(
                [sys.executable, "main.py"],
                cwd=PACKAGE,
                env=environment,
                stdout=log,
                stderr=log,
            )
        workers.append(worker)
        return worker

    yield start
    for worker in workers:
        # not kill, which would leave its health check process and the port of that
        worker.send_signal(signal.SIGINT)
        _ = worker.wait(10)
    print((tmp_path / "log").read_text())


def wait_until(check, seconds=30):
    end = time.monotonic() + seconds
    while not (result := check()):
        assert time.monotonic() < end, "it took too long"
        time.sleep(0.1)
    return result


def get(url: str) -> tuple[int, str] | None:
    try:
        with urlopen(url, timeout=5) as response:
            return response.status, response.read().decode()
    except HTTPError as error:
        return error.code, ""
    except URLError:
        return None


def test_goes_on_after_a_job_whose_server_it_cannot_use(start, queue):
    queue.add("job", serverUrl="http://127.0.0.1:1")

    worker = start(queue.url)

    def is_tried_as_often_as_allowed():
        row = queue.row("job")
        return row["attempt"] == 3 and row["status"] == "queued"

    _ = wait_until(is_tried_as_often_as_allowed, 60)
    assert worker.poll() is None
    assert get("http://127.0.0.1:9080/healthz") == (200, '{"status": "OK"}')
    assert get("http://127.0.0.1:9080/other") == (404, "")
    status, metrics = get("http://127.0.0.1:9093/metrics") or (0, "")
    assert status == 200
    assert "python_info" in metrics

    worker.send_signal(signal.SIGINT)
    _ = worker.wait(10)
    assert get("http://127.0.0.1:9080/healthz") is None


def test_stops_when_it_cannot_reach_the_queue(start, tmp_path):
    worker = start("postgresql://nobody@127.0.0.1:1/nothing")

    assert worker.wait(30) == 1
    assert "Execution failed with exception" in (tmp_path / "log").read_text()


def test_does_not_start_a_second_worker_in_its_health_check_process():
    # a system that cannot fork loads the script again in the new process, like this
    assert "main" in runpy.run_path(str(PACKAGE / "main.py"), run_name="__mp_main__")
