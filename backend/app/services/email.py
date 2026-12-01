"""Mail de confirmación de turno con el evento adjunto (.ics), vía Resend.

Mismo criterio que app/services/payments.py: una integración externa
opcional nunca debe romper la reserva. Si RESEND_API_KEY no está
configurado, o Resend responde error, se loguea y se sigue — el turno ya
quedó guardado antes de intentar esto.
"""

from __future__ import annotations

import base64
import logging

import httpx

from app.core.config import get_settings
from app.db.models import Appointment, Profile
from app.services.calendar import build_booking_ics, client_contact

logger = logging.getLogger(__name__)

_TIMEOUT_SECONDS = 10.0


async def send_booking_confirmation(
    appointment: Appointment,
    service_name: str,
    salon_name: str,
    booking_link: str | None = None,
) -> None:
    """Manda el mail con el turno adjunto a la clienta, si hay un mail al que mandarlo.

    El mail es el que dejó la invitada en el turno, o el de su perfil si
    reservó con cuenta (ver `calendar.client_contact`).

    No-op silencioso si no hay email o Resend no está configurado — no
    levanta excepción en ningún caso, se llama de forma "fire and forget"
    después de que la reserva ya está confirmada.

    `booking_link` es el link público "ver mi turno" (ver
    `services/booking_links.py`) — None si esa feature no está configurada,
    en cuyo caso el mail sale igual, solo sin esa línea.
    """
    settings = get_settings()
    client_name, client_email = client_contact(appointment)
    if not client_email or not settings.resend_api_key:
        return

    ics = build_booking_ics(appointment, service_name, settings.resend_from_email, salon_name)
    greeting = f" {client_name}" if client_name else ""
    link_html = (
        f'<p><a href="{booking_link}">Ver mi turno</a></p>' if booking_link else ""
    )
    body = {
        "from": f"{salon_name} <{settings.resend_from_email}>",
        "to": [client_email],
        "subject": f"Tu turno en {salon_name} — {service_name}",
        "html": (
            f"<p>¡Hola{greeting}!</p>"
            f"<p>Confirmamos tu turno de <strong>{service_name}</strong>. "
            "Te adjuntamos el evento para que lo sumes a tu calendario.</p>"
            f"{link_html}"
        ),
        "attachments": [
            {
                "filename": "turno.ics",
                "content": base64.b64encode(ics.encode("utf-8")).decode("ascii"),
            }
        ],
    }

    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT_SECONDS) as client:
            response = await client.post(
                "https://api.resend.com/emails",
                json=body,
                headers={"Authorization": f"Bearer {settings.resend_api_key}"},
            )
        if response.status_code >= 400:
            logger.warning(
                "Resend rechazó el mail de confirmación del turno %s: %s",
                appointment.id,
                response.text,
            )
    except httpx.HTTPError:
        logger.exception(
            "No se pudo mandar el mail de confirmación del turno %s", appointment.id
        )


async def send_staff_notification(
    appointment: Appointment, service_name: str, staff: Profile, salon_name: str
) -> None:
    """Avisa por mail a la profesional asignada que le agendaron un turno.

    Mismo criterio "fire and forget" que send_booking_confirmation: no-op
    silencioso si la profesional no tiene email cargado o Resend no está
    configurado, y nunca propaga una excepción.

    Nota: mientras la cuenta de Resend siga en modo sandbox (sin dominio
    propio verificado), Resend solo entrega a la casilla con la que se creó
    la cuenta — si esa casilla es la de la profesional, este mail le llega;
    el de confirmación a la clienta (arriba) seguirá sin poder salir hasta
    que se verifique un dominio propio.
    """
    settings = get_settings()
    if not staff.email or not settings.resend_api_key:
        return

    client_label = appointment.client_name or appointment.guest_name or "Un cliente"
    ics = build_booking_ics(appointment, service_name, settings.resend_from_email, salon_name)
    greeting = f" {staff.full_name}" if staff.full_name else ""
    body = {
        "from": f"{salon_name} <{settings.resend_from_email}>",
        "to": [staff.email],
        "subject": f"Nuevo turno: {service_name} con {client_label}",
        "html": (
            f"<p>¡Hola{greeting}!</p>"
            f"<p><strong>{client_label}</strong> reservó <strong>{service_name}</strong> "
            "con vos. Te adjuntamos el evento para que lo sumes a tu calendario.</p>"
        ),
        "attachments": [
            {
                "filename": "turno.ics",
                "content": base64.b64encode(ics.encode("utf-8")).decode("ascii"),
            }
        ],
    }

    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT_SECONDS) as client:
            response = await client.post(
                "https://api.resend.com/emails",
                json=body,
                headers={"Authorization": f"Bearer {settings.resend_api_key}"},
            )
        if response.status_code >= 400:
            logger.warning(
                "Resend rechazó la notificación a la profesional del turno %s: %s",
                appointment.id,
                response.text,
            )
    except httpx.HTTPError:
        logger.exception(
            "No se pudo notificar a la profesional del turno %s", appointment.id
        )
