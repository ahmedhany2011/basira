"""Accounts and sessions.

Passwords are stored as PBKDF2-HMAC-SHA256 with a per-user random salt, never
in the clear and never in the browser. Sessions are random 256-bit tokens kept
in the database and sent as an HttpOnly cookie; the browser never sees a user
id it can edit into someone else's.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from typing import Optional

PBKDF2_ITERATIONS = 260_000
SESSION_DAYS = 7
COOKIE_NAME = "basira_session"
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    pw_hash       TEXT NOT NULL,
    pw_salt       TEXT NOT NULL,
    iterations    INTEGER NOT NULL,
    is_demo       INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL,
    last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_seen  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
"""


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(moment: datetime) -> str:
    return moment.replace(microsecond=0).isoformat()


def hash_password(password: str, salt: Optional[str] = None, iterations: int = PBKDF2_ITERATIONS):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), iterations)
    return digest.hex(), salt, iterations


def verify_password(password: str, stored_hash: str, salt: str, iterations: int) -> bool:
    candidate, _, _ = hash_password(password, salt, iterations)
    return hmac.compare_digest(candidate, stored_hash)


class AuthError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


class AuthStore:
    """Users and sessions, on the same SQLite file as the engine."""

    def __init__(self, db_path: str):
        self.db_path = db_path
        self._lock = threading.Lock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(SCHEMA)

    # -- users -------------------------------------------------------------
    def create_user(self, email: str, name: str, password: str, is_demo: bool = True) -> dict:
        email = (email or "").strip().lower()
        name = (name or "").strip()
        if not EMAIL_RE.match(email):
            raise AuthError(400, "بريد إلكتروني غير صحيح.")
        if len(name) < 2:
            raise AuthError(400, "الاسم قصير جدًا.")
        if len(password or "") < 8:
            raise AuthError(400, "كلمة المرور لازم تكون 8 أحرف على الأقل.")
        pw_hash, salt, iterations = hash_password(password)
        with self._lock, self._connect() as conn:
            try:
                cur = conn.execute(
                    "INSERT INTO users (email, name, pw_hash, pw_salt, iterations, is_demo, created_at)"
                    " VALUES (?,?,?,?,?,?,?)",
                    (email, name, pw_hash, salt, iterations, 1 if is_demo else 0, iso(utcnow())),
                )
            except sqlite3.IntegrityError:
                raise AuthError(409, "هذا البريد مسجّل بالفعل.")
            return {"id": cur.lastrowid, "email": email, "name": name, "is_demo": bool(is_demo)}

    def get_user(self, user_id: int) -> Optional[dict]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row) if row else None

    def get_user_by_email(self, email: str) -> Optional[dict]:
        email = (email or "").strip().lower()
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        return dict(row) if row else None

    def count_users(self) -> int:
        with self._connect() as conn:
            return conn.execute("SELECT count(*) FROM users").fetchone()[0]

    def authenticate(self, email: str, password: str) -> dict:
        user = self.get_user_by_email(email)
        # Same message and roughly the same work for "no such user" and "wrong password".
        if not user:
            hash_password(password or "", "00" * 16, PBKDF2_ITERATIONS)
            raise AuthError(401, "البريد أو كلمة المرور غير صحيحة.")
        if not verify_password(password or "", user["pw_hash"], user["pw_salt"], user["iterations"]):
            raise AuthError(401, "البريد أو كلمة المرور غير صحيحة.")
        with self._lock, self._connect() as conn:
            conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (iso(utcnow()), user["id"]))
        return user

    # -- sessions ----------------------------------------------------------
    def create_session(self, user_id: int, days: int = SESSION_DAYS) -> tuple:
        token = secrets.token_urlsafe(32)
        now = utcnow()
        expires = now + timedelta(days=days)
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO sessions (token, user_id, created_at, expires_at, last_seen) VALUES (?,?,?,?,?)",
                (token, user_id, iso(now), iso(expires), iso(now)),
            )
        return token, expires

    def session_user(self, token: Optional[str]) -> Optional[dict]:
        if not token:
            return None
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM sessions WHERE token = ?", (token,)).fetchone()
            if not row:
                return None
            if row["expires_at"] <= iso(utcnow()):
                with self._lock:
                    conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
                return None
            user = conn.execute("SELECT * FROM users WHERE id = ?", (row["user_id"],)).fetchone()
            if not user:
                return None
        return dict(user)

    def touch_session(self, token: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("UPDATE sessions SET last_seen = ? WHERE token = ?", (iso(utcnow()), token))

    def delete_session(self, token: Optional[str]) -> None:
        if not token:
            return
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))

    def delete_user_sessions(self, user_id: int) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))

    def purge_expired(self) -> int:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (iso(utcnow()),))
            return cur.rowcount

    def change_password(self, user_id: int, old: str, new: str) -> None:
        user = self.get_user(user_id)
        if not user or not verify_password(old, user["pw_hash"], user["pw_salt"], user["iterations"]):
            raise AuthError(403, "كلمة المرور الحالية غير صحيحة.")
        pw_hash, salt, iterations = hash_password(new)
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE users SET pw_hash = ?, pw_salt = ?, iterations = ? WHERE id = ?",
                (pw_hash, salt, iterations, user_id),
            )
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))


class LoginLimiter:
    """A small in-memory brake on password guessing: 8 failures per key per 10 minutes."""

    def __init__(self, limit: int = 8, window_seconds: int = 600):
        self.limit = limit
        self.window = window_seconds
        self._hits: dict = {}
        self._lock = threading.Lock()

    def _now(self) -> float:
        return datetime.now(timezone.utc).timestamp()

    def check(self, key: str) -> None:
        with self._lock:
            entries = [t for t in self._hits.get(key, []) if self._now() - t < self.window]
            self._hits[key] = entries
            if len(entries) >= self.limit:
                raise AuthError(429, "محاولات كثيرة. انتظر عشر دقائق ثم جرّب مرة أخرى.")

    def fail(self, key: str) -> None:
        with self._lock:
            self._hits.setdefault(key, []).append(self._now())

    def reset(self, key: str) -> None:
        with self._lock:
            self._hits.pop(key, None)


def cookie_header(token: str, expires: datetime, secure: bool) -> str:
    parts = [
        "%s=%s" % (COOKIE_NAME, token),
        "Path=/",
        "HttpOnly",
        "SameSite=Lax",
        "Max-Age=%d" % int((expires - utcnow()).total_seconds()),
    ]
    if secure:
        parts.append("Secure")
    return "; ".join(parts)


def clear_cookie_header(secure: bool) -> str:
    parts = ["%s=" % COOKIE_NAME, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"]
    if secure:
        parts.append("Secure")
    return "; ".join(parts)
