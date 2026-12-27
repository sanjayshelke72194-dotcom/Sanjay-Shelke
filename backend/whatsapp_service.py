import os
import re
from pathlib import Path
from typing import Optional

import requests
from dotenv import load_dotenv

# Always load backend/.env regardless of current working directory
ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=ENV_PATH)

GRAPH_API_VERSION = "v20.0"
GRAPH_BASE_URL = f"https://graph.facebook.com/{GRAPH_API_VERSION}"


class WhatsAppNotConfiguredError(Exception):
    """Raised when Meta WhatsApp Cloud API credentials are missing in .env."""


class WhatsAppAPIError(Exception):
    """Raised when Meta WhatsApp Cloud API returns an error response."""


def _get_credentials() -> tuple[str, str]:
    load_dotenv(dotenv_path=ENV_PATH, override=False)
    token = (os.getenv("WHATSAPP_ACCESS_TOKEN") or "").strip()
    phone_number_id = (os.getenv("WHATSAPP_PHONE_NUMBER_ID") or "").strip()
    return token, phone_number_id


def is_whatsapp_configured() -> bool:
    token, phone_number_id = _get_credentials()
    return bool(token and phone_number_id)


def clean_indian_phone(raw_phone: str) -> str:
    """Normalize phone number to digits only, prepending '91' for 10-digit Indian numbers."""
    digits = re.sub(r"\D", "", raw_phone or "")
    if len(digits) == 10:
        return f"91{digits}"
    if len(digits) == 11 and digits.startswith("0"):
        return f"91{digits[1:]}"
    if len(digits) < 10:
        raise ValueError(f"Invalid customer phone number: '{raw_phone}'")
    return digits


def sanitize_invoice_filename(invoice_no: str) -> str:
    """Build safe PDF filename like LENSCARE_LC-2026-001.pdf."""
    safe_invoice = re.sub(r"[^A-Za-z0-9_-]", "", (invoice_no or "bill").strip())
    if not safe_invoice:
        safe_invoice = "bill"
    return f"LENSCARE_{safe_invoice}.pdf"


def build_bill_caption(
    invoice_no: str,
    grand_total: float,
    balance_due: float,
    google_review_link: Optional[str] = None,
) -> str:
    """Build a short WhatsApp document caption with key totals and review link."""
    lines = [
        f"Thank you for shopping with LENSCARE Optical!",
        f"Invoice: {invoice_no}",
        f"Grand Total: ₹{float(grand_total or 0):,.2f}",
        f"Balance Due: ₹{float(balance_due or 0):,.2f}",
    ]
    if google_review_link and google_review_link.strip():
        lines.append(f"Rate us on Google ⭐: {google_review_link.strip()}")
    return "\n".join(lines)


def _extract_meta_error(response: requests.Response) -> str:
    try:
        data = response.json()
        err = data.get("error") or {}
        message = err.get("message") or str(data)
        code = err.get("code")
        return f"{message} (code {code})" if code else message
    except ValueError:
        return response.text or f"HTTP {response.status_code}"


def upload_pdf_media(
    pdf_bytes: bytes,
    filename: str,
    access_token: str,
    phone_number_id: str,
) -> str:
    """Upload PDF bytes to Meta WhatsApp Cloud API and return media_id."""
    url = f"{GRAPH_BASE_URL}/{phone_number_id}/media"
    headers = {"Authorization": f"Bearer {access_token}"}
    data = {
        "messaging_product": "whatsapp",
        "type": "application/pdf",
    }
    files = {
        "file": (filename, pdf_bytes, "application/pdf"),
    }

    try:
        response = requests.post(url, headers=headers, data=data, files=files, timeout=30)
    except requests.RequestException as exc:
        raise WhatsAppAPIError(f"Failed to reach Meta media API: {exc}") from exc

    if not response.ok:
        raise WhatsAppAPIError(f"Meta media upload failed: {_extract_meta_error(response)}")

    media_id = response.json().get("id")
    if not media_id:
        raise WhatsAppAPIError("Meta media upload succeeded without returning a media_id.")
    return str(media_id)


def send_whatsapp_document_message(
    to_phone: str,
    media_id: str,
    filename: str,
    caption: str,
    access_token: str,
    phone_number_id: str,
) -> dict:
    """Send an uploaded PDF document message via Meta WhatsApp Cloud API."""
    url = f"{GRAPH_BASE_URL}/{phone_number_id}/messages"
    headers = {
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json",
    }
    payload = {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": to_phone,
        "type": "document",
        "document": {
            "id": media_id,
            "filename": filename,
            "caption": caption,
        },
    }

    try:
        response = requests.post(url, headers=headers, json=payload, timeout=30)
    except requests.RequestException as exc:
        raise WhatsAppAPIError(f"Failed to reach Meta messages API: {exc}") from exc

    if not response.ok:
        raise WhatsAppAPIError(f"Meta message send failed: {_extract_meta_error(response)}")
    return response.json()


def build_order_caption(
    order_id: int,
    customer_name: str,
    lens_type: Optional[str],
    total_amount: float,
    status: str,
    google_review_link: Optional[str] = None,
    delivery_type: str = "Store Pickup",
    address_line: Optional[str] = None,
    landmark: Optional[str] = None,
    city: Optional[str] = None,
    pincode: Optional[str] = None,
) -> str:
    """Build a clean WhatsApp caption for an online Storefront Order PDF."""
    lines = [
        f"Hello {customer_name}, thank you for ordering from LENSCARE Optical!",
        f"Order ID: #ORD-{order_id}",
        f"Lens Type: {lens_type or 'Frame Only'}",
        f"Total Amount: ₹{float(total_amount or 0):,.2f}",
        f"Status: {status}",
        f"Fulfillment: {delivery_type}",
    ]
    if delivery_type == "Home Delivery" and address_line:
        addr_parts = [address_line.strip()]
        if landmark and landmark.strip():
            addr_parts.append(f"Near {landmark.strip()}")
        city_pin = " - ".join([p for p in [(city or "").strip(), (pincode or "").strip()] if p])
        if city_pin:
            addr_parts.append(city_pin)
        lines.append(f"Address: {', '.join(addr_parts)}")
    if google_review_link and google_review_link.strip():
        lines.append(f"Rate us on Google ⭐: {google_review_link.strip()}")
    return "\n".join(lines)


def send_pdf_via_whatsapp(
    pdf_bytes: bytes,
    customer_phone: str,
    filename: str,
    caption: str,
) -> dict:
    """Reusable helper to upload any PDF and send it via Meta WhatsApp Cloud API."""
    access_token, phone_number_id = _get_credentials()
    if not access_token or not phone_number_id:
        raise WhatsAppNotConfiguredError(
            "WhatsApp Business Cloud API credentials (WHATSAPP_ACCESS_TOKEN, "
            "WHATSAPP_PHONE_NUMBER_ID) are not configured in backend/.env."
        )

    clean_phone = clean_indian_phone(customer_phone)
    media_id = upload_pdf_media(
        pdf_bytes=pdf_bytes,
        filename=filename,
        access_token=access_token,
        phone_number_id=phone_number_id,
    )
    meta_response = send_whatsapp_document_message(
        to_phone=clean_phone,
        media_id=media_id,
        filename=filename,
        caption=caption,
        access_token=access_token,
        phone_number_id=phone_number_id,
    )

    messages = meta_response.get("messages") or []
    message_id = messages[0].get("id") if messages else None
    return {
        "sent": True,
        "to": clean_phone,
        "filename": filename,
        "media_id": media_id,
        "message_id": message_id,
    }


def send_bill_pdf_via_whatsapp(
    pdf_bytes: bytes,
    customer_phone: str,
    invoice_no: str,
    grand_total: float,
    balance_due: float,
    google_review_link: Optional[str] = None,
) -> dict:
    """Upload PDF and send it to the customer's WhatsApp via Meta Cloud API."""
    filename = sanitize_invoice_filename(invoice_no)
    caption = build_bill_caption(
        invoice_no=invoice_no,
        grand_total=grand_total,
        balance_due=balance_due,
        google_review_link=google_review_link,
    )
    return send_pdf_via_whatsapp(
        pdf_bytes=pdf_bytes,
        customer_phone=customer_phone,
        filename=filename,
        caption=caption,
    )
