from types import SimpleNamespace

import pytest

from ifc_importer import client as module


class Client:
    """Stands in for the client of specklepy, for a user with the given address."""

    email: str | None = "user@speckle.test"

    def __init__(self, host: str, use_ssl: bool):
        self.host = host
        self.use_ssl = use_ssl
        self.token = ""
        self.account = SimpleNamespace(userInfo=SimpleNamespace(email=None))

    def authenticate_with_token(self, token: str):
        self.token = token
        self.account.userInfo.email = self.email


@pytest.fixture(autouse=True)
def stand_in(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(module, "SpeckleClient", Client)


@pytest.mark.parametrize(
    ("url", "ssl"), [("http://speckle.test", False), ("https://speckle.test", True)]
)
def test_signs_in_with_the_token_of_the_job(payload, url, ssl):
    payload.server_url = url

    client = module.setup_client(payload)

    assert (client.host, client.use_ssl) == (url, ssl)
    assert client.token == payload.token


def test_fails_when_the_token_does_not_show_the_user(payload, monkeypatch):
    monkeypatch.setattr(Client, "email", None)

    with pytest.raises(ValueError, match="Does the token lack profile:email"):
        _ = module.setup_client(payload)
