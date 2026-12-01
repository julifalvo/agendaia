import datetime as dt
import uuid
from types import SimpleNamespace

import pytest

from app.services import email

START = dt.datetime(2026, 9, 1, 14, 0, tzinfo=dt.timezone(dt.timedelta(hours=-3)))


def make_appointment(**overrides):
    base = dict(
        id=uuid.UUID("11111111-1111-1111-1111-111111111111"),
        guest_name=None,
        guest_email=None,
        start_time=START,
        end_time=START + dt.timedelta(hours=1),
    )
    base.update(overrides)
    return SimpleNamespace(**base)


class FakeClient:
    sent: list[dict] = []

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def post(self, url, json, headers):
        FakeClient.sent.append(json)
        return SimpleNamespace(status_code=200, text="ok")


@pytest.fixture(autouse=True)
def fake_resend(monkeypatch):
    FakeClient.sent = []
    monkeypatch.setattr(email.httpx, "AsyncClient", FakeClient)
    monkeypatch.setattr(
        email,
        "get_settings",
        lambda: SimpleNamespace(resend_api_key="key", resend_from_email="no-reply@x.com"),
    )


async def test_invitada_recibe_la_confirmacion_en_el_mail_del_turno():
    appt = make_appointment(guest_name="Ana", guest_email="ana@example.com")

    await email.send_booking_confirmation(appt, "Manicura", "MC Studio")

    assert FakeClient.sent[0]["to"] == ["ana@example.com"]
    assert "¡Hola Ana!" in FakeClient.sent[0]["html"]


async def test_clienta_con_cuenta_recibe_la_confirmacion_en_el_mail_de_su_perfil():
    appt = make_appointment(client_name="Marti", client_email="marti@example.com")

    await email.send_booking_confirmation(appt, "Manicura", "MC Studio")

    assert FakeClient.sent[0]["to"] == ["marti@example.com"]
    assert "¡Hola Marti!" in FakeClient.sent[0]["html"]


async def test_sin_ningun_mail_no_manda_nada():
    await email.send_booking_confirmation(make_appointment(), "Manicura", "MC Studio")

    assert FakeClient.sent == []
