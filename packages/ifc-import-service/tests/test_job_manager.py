import asyncio
from datetime import datetime
from types import SimpleNamespace

import pytest
import structlog
from specklepy.core.api.inputs.file_import_inputs import (
    FileImportErrorInput,
    FileImportSuccessInput,
)

from ifc_importer import job_manager as module
from ifc_importer.domain import FileimportJob, FileimportSuccess, JobStatus


class QueueIsEmpty(BaseException):
    """Ends the endless loop of the job manager."""


class World:
    """Stands in for the queue, for the server and for the process that converts."""

    def __init__(self, payload):
        self.payload = payload
        self.jobs: list[FileimportJob | None] = []
        self.timeouts: list[float] = []
        self.reports = []
        self.deducted: list[tuple[str, int]] = []
        self.returned: list[str] = []
        self.fail_to_convert = self.fail_to_report = False
        self.file_import = SimpleNamespace(finish_file_import_job=self.report)

    def add_job(self, attempt=1, budget=100):
        self.jobs.append(
            FileimportJob(
                id="job",
                job_type="fileImport",
                payload=self.payload,
                status=JobStatus.PROCESSING,
                attempt=attempt,
                max_attempt=3,
                created_at=datetime.now(),
                updated_at=datetime.now(),
                remaining_compute_budget_seconds=budget,
            )
        )

    async def next_job(self, _connection):
        if not self.jobs:
            raise QueueIsEmpty
        return self.jobs.pop(0)

    async def convert(self, payload, _folder, job_timeout):
        self.timeouts.append(job_timeout)
        if self.fail_to_convert:
            raise Exception("not an IFC file")
        return FileimportSuccess(
            download_duration_seconds=1, parse_duration_seconds=2, version_id="version"
        )

    def report(self, result):
        if self.fail_to_report:
            raise Exception("the server is away")
        self.reports.append(result)

    async def deduct(self, _connection, _logger, job_id, seconds):
        self.deducted.append((job_id, seconds))

    async def return_to_queue(self, _connection, _logger, job_id):
        self.returned.append(job_id)

    def run(self):
        with pytest.raises(QueueIsEmpty):
            asyncio.run(module.job_manager(structlog.stdlib.get_logger()))


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch, payload) -> World:
    world = World(payload)

    async def connect():
        return None

    monkeypatch.setattr(module, "IDLE_TIMEOUT", 0)
    monkeypatch.setattr(module, "setup_connection", connect)
    monkeypatch.setattr(module, "setup_client", lambda _: world)
    monkeypatch.setattr(module, "get_next_job", world.next_job)
    monkeypatch.setattr(module, "convert", world.convert)
    monkeypatch.setattr(module, "deduct_from_compute_budget", world.deduct)
    monkeypatch.setattr(module, "return_job_to_queued", world.return_to_queue)
    return world


def test_waits_for_a_job_and_reports_the_new_version(world):
    world.jobs.append(None)
    world.add_job()

    world.run()

    [report] = world.reports
    assert isinstance(report, FileImportSuccessInput)
    assert (report.project_id, report.job_id) == ("project", "blob")
    assert report.result.version_id == "version"
    assert report.result.download_duration_seconds == 1
    assert report.result.parse_duration_seconds == 2
    assert world.returned == []


@pytest.mark.parametrize(
    ("budget", "expected"), [(100, 60), (60, 60), (7, 7), (0, 1), (-5, 1)]
)
def test_gives_a_job_no_more_time_than_is_left(world, budget, expected):
    world.add_job(budget=budget)

    world.run()

    assert world.timeouts == [expected]


def test_reports_a_failure_and_goes_on_with_the_next_job(world):
    world.fail_to_convert = True
    world.add_job()
    world.add_job()

    world.run()

    assert len(world.reports) == 2
    for report in world.reports:
        assert isinstance(report, FileImportErrorInput)
        assert (report.project_id, report.job_id) == ("project", "blob")
        assert report.reason == "not an IFC file"
        assert report.result.version_id is None
    assert world.deducted == [("job", 0), ("job", 0)]
    assert world.returned == []


def test_does_not_try_a_job_too_often(world):
    world.add_job(attempt=4)

    world.run()

    assert world.timeouts == []
    [report] = world.reports
    assert "failed the job multiple times" in report.reason


def test_gives_the_job_back_when_the_server_cannot_be_told(world):
    world.fail_to_report = True
    world.add_job()

    world.run()

    assert world.returned == ["job"]
