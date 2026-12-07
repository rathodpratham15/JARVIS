"""Twilio SMS and WhatsApp messaging service.

Requires three Railway env vars:
    TWILIO_ACCOUNT_SID   — from console.twilio.com
    TWILIO_AUTH_TOKEN    — from console.twilio.com
    TWILIO_SMS_FROM      — your Twilio phone number, e.g. +15017122661
    TWILIO_WHATSAPP_FROM — WhatsApp sender; sandbox default is whatsapp:+14155238886
                           (production: your approved WA business number, e.g. whatsapp:+15017122661)
"""

from __future__ import annotations

import logging
import os

from typing import Optional

import requests

logger = logging.getLogger(__name__)

_TWILIO_API = "https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json"


def _credentials(creds: Optional[dict] = None) -> tuple[str, str, str, str]:
    """Resolve Twilio credentials.

    With ``creds`` (a user's own settings) only those are used — the server
    environment is never consulted, so one user can't spend another's (or the
    operator's) account. Without it, the environment is used (single-user setup).
    """
    if creds is not None:
        sid = str(creds.get("sid") or "").strip()
        token = str(creds.get("token") or "").strip()
        sms_from = str(creds.get("sms_from") or "").strip()
        wa_from = str(creds.get("whatsapp_from") or "whatsapp:+14155238886").strip()
    else:
        sid   = os.getenv("TWILIO_ACCOUNT_SID", "").strip()
        token = os.getenv("TWILIO_AUTH_TOKEN", "").strip()
        sms_from = os.getenv("TWILIO_SMS_FROM", "").strip()
        wa_from  = os.getenv("TWILIO_WHATSAPP_FROM", "whatsapp:+14155238886").strip()
    if not sid or not token:
        raise RuntimeError(
            "Twilio isn't set up for your account. Add your Account SID and Auth Token in Settings → Integrations."
            if creds is not None else
            "Twilio not configured. Add TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN to the server environment."
        )
    return sid, token, sms_from, wa_from


def _send(to: str, from_: str, body: str, creds: Optional[dict] = None) -> dict:
    sid, token, _, _ = _credentials(creds)
    url = _TWILIO_API.format(sid=sid)
    resp = requests.post(
        url,
        data={"To": to, "From": from_, "Body": body},
        auth=(sid, token),
        timeout=15,
    )
    data = resp.json()
    if resp.status_code not in (200, 201):
        raise RuntimeError(data.get("message") or f"Twilio error {resp.status_code}")
    logger.info("Twilio message sent to %s (sid=%s)", to, data.get("sid"))
    return data


def send_sms(to: str, message: str, creds: Optional[dict] = None) -> str:
    """Send an SMS. `to` must be E.164 format e.g. +14155552671."""
    _, _, sms_from, _ = _credentials(creds)
    if not sms_from:
        raise RuntimeError(
            "No SMS 'from' number set. Add your Twilio phone number in Settings → Integrations."
            if creds is not None else
            "TWILIO_SMS_FROM not set. Add your Twilio phone number to the server environment."
        )
    to = to.strip()
    if not to.startswith("+"):
        to = "+" + to
    data = _send(to=to, from_=sms_from, body=message, creds=creds)
    return f"SMS sent to {to} (message SID: {data.get('sid', '?')})"


def send_whatsapp(to: str, message: str, creds: Optional[dict] = None) -> str:
    """Send a WhatsApp message via Twilio sandbox or production sender."""
    _, _, _, wa_from = _credentials(creds)
    to = to.strip()
    if not to.startswith("+"):
        to = "+" + to
    wa_to = f"whatsapp:{to}" if not to.startswith("whatsapp:") else to
    data = _send(to=wa_to, from_=wa_from, body=message, creds=creds)
    return f"WhatsApp message sent to {to} (message SID: {data.get('sid', '?')})"
