import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=ENV_PATH)

bearer_scheme = HTTPBearer(auto_error=False)

# Ephemeral fallback if AUTH_SECRET_KEY is unset (tokens reset on restart)
_FALLBACK_SECRET = secrets.token_urlsafe(32)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _get_secret_key() -> bytes:
    load_dotenv(dotenv_path=ENV_PATH, override=False)
    key = (os.getenv("AUTH_SECRET_KEY") or "").strip() or _FALLBACK_SECRET
    return key.encode("utf-8")


def _get_token_ttl_seconds() -> int:
    load_dotenv(dotenv_path=ENV_PATH, override=False)
    try:
        hours = float(os.getenv("AUTH_TOKEN_TTL_HOURS") or "24")
    except ValueError:
        hours = 24.0
    return max(300, int(hours * 3600))


def hash_password(password: str, salt: Optional[str] = None) -> str:
    """Create a salted PBKDF2-SHA256 hash in format pbkdf2_sha256$<salt>$<hex>."""
    salt_val = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_val.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256${salt_val}${dk.hex()}"


def verify_password(plain_password: str, stored_hash: str) -> bool:
    try:
        algo, salt_val, expected_hex = stored_hash.split("$", 2)
        if algo != "pbkdf2_sha256":
            return False
        candidate = hash_password(plain_password, salt_val).split("$", 2)[2]
        return hmac.compare_digest(candidate, expected_hex)
    except Exception:
        return False


def authenticate_owner(username: str, password: str) -> Optional[str]:
    """Validate owner username/password against backend/.env (supports hashed or plain)."""
    load_dotenv(dotenv_path=ENV_PATH, override=False)
    expected_user = (os.getenv("OWNER_USERNAME") or "admin").strip()
    stored_hash = (os.getenv("OWNER_PASSWORD_HASH") or "").strip()
    plain_env = os.getenv("OWNER_PASSWORD")

    if not hmac.compare_digest((username or "").strip(), expected_user):
        return None

    if stored_hash:
        return expected_user if verify_password(password or "", stored_hash) else None

    expected_pass = plain_env if (plain_env is not None and plain_env != "") else "lenscare2026"
    return expected_user if hmac.compare_digest(password or "", expected_pass) else None


def create_access_token(username: str, role: str = "owner") -> tuple[str, int]:
    """Create a signed HS256 JWT token without external dependencies."""
    ttl = _get_token_ttl_seconds()
    now = int(time.time())
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": username,
        "role": role,
        "iat": now,
        "exp": now + ttl,
    }
    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(_get_secret_key(), signing_input, hashlib.sha256).digest()
    token = f"{header_b64}.{payload_b64}.{_b64url_encode(sig)}"
    return token, ttl


def verify_access_token(token: str) -> dict:
    parts = token.split(".")
    if len(parts) != 3:
        raise ValueError("Malformed token")
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = _b64url_encode(hmac.new(_get_secret_key(), signing_input, hashlib.sha256).digest())
    if not hmac.compare_digest(sig_b64, expected_sig):
        raise ValueError("Invalid token signature")
    payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    if int(payload.get("exp", 0)) < int(time.time()):
        raise ValueError("Token expired")
    return payload


def require_owner(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict:
    """FastAPI dependency protecting owner-only endpoints."""
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Owner authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = verify_access_token(credentials.credentials)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session. Please log in again.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if payload.get("role") != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner permissions required.",
        )
    return payload
