from pathlib import Path
from types import SimpleNamespace

import pytest

from ifc_importer import process_job as module
from ifc_importer.domain import FileimportError, FileimportResult, FileimportSuccess


class Server:
    """Stands in for the Speckle server and for the converter of IFC files."""

    def __init__(self):
        self.file_import = self
        self.project = SimpleNamespace(get=lambda project_id: f"the {project_id}")
        self.converted: dict[str, object] = {}

    def download_file(self, project_id: str, blob_id: str, target: Path) -> Path:
        _ = target.write_text(f"{blob_id} of {project_id}")
        return target

    def convert(self, **arguments: object) -> SimpleNamespace:
        self.converted = arguments
        self.content = Path(str(arguments["file_path"])).read_text()
        return SimpleNamespace(id="version")


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> Server:
    server = Server()
    monkeypatch.setattr(module, "setup_client", lambda _: server)
    monkeypatch.setattr(module, "open_and_convert_file", server.convert)
    return server


def process(folder: Path, payload) -> FileimportResult:
    module.process_job(str(folder), payload.model_dump_json())
    return FileimportResult.model_validate_json((folder / "result.json").read_text())


def test_converts_the_file_to_a_version(server, payload, tmp_path):
    outcome = process(tmp_path, payload).outcome

    assert isinstance(outcome, FileimportSuccess)
    assert outcome.version_id == "version"
    assert outcome.download_duration_seconds >= 0
    assert outcome.parse_duration_seconds >= 0
    assert server.content == "blob of project"
    assert server.converted["client"] is server
    assert server.converted["project"] == "the project"
    assert server.converted["model_id"] == "model"
    assert server.converted["version_message"] == "Created from house.ifc upload."


@pytest.mark.parametrize("name", ["../outside.ifc", "{root}/outside.ifc", "a/b.ifc"])
def test_keeps_the_file_in_its_folder_whatever_its_name(
    server, payload, tmp_path, name
):
    folder = tmp_path / "job"
    folder.mkdir()
    payload.file_name = name.format(root=tmp_path)

    outcome = process(folder, payload).outcome

    assert isinstance(outcome, FileimportSuccess)
    assert Path(server.converted["file_path"]).parent == folder
    assert [path.name for path in tmp_path.iterdir()] == ["job"]


def test_reports_why_it_failed(server, payload, tmp_path, monkeypatch):
    def fail(**_):
        raise ValueError("not an IFC file")

    monkeypatch.setattr(module, "open_and_convert_file", fail)

    outcome = process(tmp_path, payload).outcome

    assert isinstance(outcome, FileimportError)
    assert outcome.reason == "not an IFC file"
    assert "ValueError" in outcome.stack_trace


def test_does_not_log_the_token(server, payload, tmp_path, capfd):
    _ = process(tmp_path, payload)

    out, err = capfd.readouterr()
    assert "version" in out
    assert payload.token not in out + err


def test_does_not_show_the_token_of_a_job_that_it_cannot_read(payload):
    with pytest.raises(ValueError, match="fileName") as error:
        _ = type(payload).model_validate({"token": payload.token})

    assert payload.token not in str(error.value)
