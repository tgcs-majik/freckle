import asyncio

import pytest
import structlog

from ifc_importer import repository
from ifc_importer.domain import JobStatus

logger = structlog.stdlib.get_logger()
LONG_AGO = "1 hour"


def test_takes_the_oldest_job_that_waits(queue, payload):
    queue.add("new")
    queue.add("old", age=LONG_AGO)

    job = queue.run(repository.get_next_job)

    assert job.id == "old"
    assert job.payload == payload
    assert job.attempt == 1
    assert job.status == JobStatus.PROCESSING
    assert queue.row("old")["status"] == "processing"
    assert queue.row("old")["updatedAt"] > queue.row("old")["createdAt"]
    assert queue.row("new")["status"] == "queued"


def test_takes_a_job_again_that_another_worker_did_not_finish(queue):
    queue.add("lost", status="processing", attempt=3, age=LONG_AGO)

    assert queue.run(repository.get_next_job).attempt == 4


@pytest.mark.parametrize(
    "job",
    [
        {"fileType": "obj"},
        {"attempt": 3},
        {"budget": 0},
        {"status": "succeeded", "age": LONG_AGO},
        {"status": "failed", "age": LONG_AGO},
        {"status": "processing"},
        {"status": "processing", "age": LONG_AGO, "attempt": 4},
        {"status": "processing", "age": LONG_AGO, "fileType": "obj"},
    ],
    ids=str,
)
def test_leaves_any_other_job(queue, job):
    queue.add("other", **job)

    assert queue.run(repository.get_next_job) is None


def test_does_not_take_a_job_that_another_worker_takes(queue):
    queue.add("job")

    async def take_twice(connection):
        other = await repository.setup_connection()
        async with connection.transaction():
            first = await repository.get_next_job(connection)
            second = await asyncio.wait_for(repository.get_next_job(other), 5)
        await other.close()
        return first, second

    first, second = queue.run(take_twice)
    assert first.id == "job"
    assert second is None


def test_puts_a_job_back(queue):
    queue.add("job", status="processing", age=LONG_AGO)
    queue.add("other", status="processing")

    queue.run(repository.return_job_to_queued, logger, "job")

    assert queue.row("job")["status"] == "queued"
    assert queue.row("job")["updatedAt"] > queue.row("job")["createdAt"]
    assert queue.row("other")["status"] == "processing"


def test_takes_the_time_that_a_job_used_from_its_budget(queue):
    queue.add("job", budget=100)
    queue.add("other", budget=100)

    queue.run(repository.deduct_from_compute_budget, logger, "job", 30)

    assert queue.row("job")["remainingComputeBudgetSeconds"] == 70
    assert queue.row("other")["remainingComputeBudgetSeconds"] == 100
