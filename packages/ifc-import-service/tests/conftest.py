import asyncio
from uuid import uuid4

import pytest

from ifc_importer import repository
from ifc_importer.domain import FileimportPayload

# the Postgres of docker-compose-deps.yml
POSTGRES_URL = "postgresql://speckle:speckle@127.0.0.1:5432/speckle"

# as the migrations of packages/server/modules/backgroundjobs make it
TABLE = """
    CREATE TABLE background_jobs (
        "id" text PRIMARY KEY,
        "jobType" text NOT NULL,
        "payload" jsonb NOT NULL,
        "status" text NOT NULL,
        "originServerUrl" text NOT NULL,
        "attempt" integer NOT NULL,
        "maxAttempt" integer NOT NULL,
        "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
        "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
        "remainingComputeBudgetSeconds" integer NOT NULL DEFAULT 3600
    )
"""


@pytest.fixture
def payload() -> FileimportPayload:
    return FileimportPayload(
        payload_version=1,
        job_type="fileImport",
        server_url="http://speckle.test",
        project_id="project",
        model_id="model",
        token="secret-token",
        blob_id="blob",
        file_type="ifc",
        file_name="house.ifc",
        time_out_seconds=60,
    )


class Queue:
    """A queue in Postgres, in a schema of its own."""

    def __init__(self, payload: FileimportPayload):
        self.payload = payload
        self.schema = f"ifc_importer_test_{uuid4().hex}"
        self.url = f"{POSTGRES_URL}?search_path={self.schema}"

    def run(self, work, *arguments):
        """Runs an async function that needs a connection."""

        async def connect_and_work():
            connection = await repository.setup_connection()
            try:
                return await work(connection, *arguments)
            finally:
                await connection.close()

        return asyncio.run(connect_and_work())

    def execute(self, *query):
        self.run(lambda connection: connection.execute(*query))

    def add(self, job_id, status="queued", attempt=0, budget=3600, age="0", **payload):
        self.execute(
            """
            INSERT INTO background_jobs
            VALUES ($1, 'fileImport', $2, $3, '', $4, 3,
                now() - $5::text::interval, now() - $5::text::interval, $6)
            """,
            job_id,
            self.payload.model_dump(by_alias=True) | payload,
            status,
            attempt,
            age,
            budget,
        )

    def row(self, job_id):
        return self.run(
            lambda connection: connection.fetchrow(
                "SELECT * FROM background_jobs WHERE id = $1", job_id
            )
        )


@pytest.fixture
def queue(payload, monkeypatch: pytest.MonkeyPatch):
    queue = Queue(payload)
    monkeypatch.setattr(repository.settings, "fileimport_queue_postgres_url", queue.url)
    queue.execute(f"CREATE SCHEMA {queue.schema}")
    queue.execute(TABLE)
    yield queue
    queue.execute(f"DROP SCHEMA {queue.schema} CASCADE")
