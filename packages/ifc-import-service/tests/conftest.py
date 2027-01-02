import pytest

from ifc_importer.domain import FileimportPayload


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
