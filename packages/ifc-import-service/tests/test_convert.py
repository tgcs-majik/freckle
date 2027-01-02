"""The importer converts a file in another process. These tests replace its script."""

import asyncio
from pathlib import Path

import pytest

from ifc_importer import job_manager
from ifc_importer.domain import FileimportSuccess

PACKAGE = Path(__file__).parent.parent

SUCCESS = (
    '{"outcome": {"download_duration_seconds": 1, "parse_duration_seconds": 2,'
    ' "version_id": "version"}}'
)


@pytest.fixture
def convert(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, payload):
    """Runs a script in the place of job_processor.py."""

    def run(script: str, timeout: float = 20):
        _ = (tmp_path / "job_processor.py").write_text(
            f"import pathlib, sys, time\nfolder = pathlib.Path(sys.argv[1])\n{script}"
        )
        monkeypatch.chdir(tmp_path)
        return asyncio.run(job_manager.convert(payload, str(tmp_path), timeout))

    return run


def write(result: str) -> str:
    return f"(folder / 'result.json').write_text({result!r})"


def test_returns_the_result(convert):
    assert convert(write(SUCCESS)) == FileimportSuccess(
        download_duration_seconds=1, parse_duration_seconds=2, version_id="version"
    )


def test_runs_the_real_script(payload, tmp_path, monkeypatch):
    payload.server_url = "http://127.0.0.1:1"
    payload.file_name = "café.ifc"
    monkeypatch.setenv("PYTHONIOENCODING", "ascii")
    monkeypatch.chdir(PACKAGE)

    with pytest.raises(Exception, match="127.0.0.1|refused|connect") as error:
        _ = asyncio.run(job_manager.convert(payload, str(tmp_path), 20))

    assert "process_job.py" in error.value.__notes__[0]


def test_hands_over_the_job_where_other_programs_cannot_see_it(
    convert, payload, tmp_path
):
    _ = convert(
        "(folder / 'arguments').write_text(' '.join(sys.argv))\n"
        + "(folder / 'input').write_text(sys.stdin.read())\n"
        + write(SUCCESS)
    )

    assert (tmp_path / "input").read_text() == payload.model_dump_json()
    assert payload.token not in (tmp_path / "arguments").read_text()


def test_fails_with_the_reason_of_the_converter(convert):
    with pytest.raises(Exception) as error:
        convert(write('{"outcome": {"reason": "not an IFC file", "stack_trace": "x"}}'))
    assert str(error.value) == "not an IFC file"
    assert error.value.__notes__ == ["x"]


def test_fails_when_the_converter_stops(convert):
    with pytest.raises(Exception, match="^Job failed with exit code 3$"):
        convert("sys.exit(3)")


def test_fails_when_there_is_no_result(convert):
    with pytest.raises(Exception, match="^Job exited without a result$"):
        convert("")


def test_stops_the_converter_when_it_takes_too_long(convert, tmp_path):
    script = "time.sleep(2)\n(folder / 'late').touch()"
    with pytest.raises(Exception, match="reaching the 0.5 second timeout$"):
        convert(script, timeout=0.5)

    asyncio.run(asyncio.sleep(2))
    assert not (tmp_path / "late").exists()


def test_says_it_took_too_long_when_the_converter_ends_at_that_moment(
    convert, monkeypatch
):
    async def time_out_at_the_end(work, **_):
        _ = await work
        raise TimeoutError

    monkeypatch.setattr(asyncio, "wait_for", time_out_at_the_end)

    with pytest.raises(Exception, match="reaching the 20 second timeout$"):
        convert(write(SUCCESS))
