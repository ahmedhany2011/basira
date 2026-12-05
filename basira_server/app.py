"""WSGI application: the JSON API under /api and the static site everywhere else.

No framework. The app is a plain WSGI callable, so it runs under waitress (the
production server this project ships) or any other WSGI container.
"""
from __future__ import annotations

import json
import mimetypes
import os
import posixpath
import re
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, unquote

from .auth import (
    COOKIE_NAME,
    AuthError,
    AuthStore,
    LoginLimiter,
    clear_cookie_header,
    cookie_header,
)
from .service import BasiraService, ServiceError

DEFAULT_SITE_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "site")
MAX_BODY = 64 * 1024

ROUTE_STUDENTS = re.compile(r"^/api/students/?$")
ROUTE_STUDENT = re.compile(r"^/api/students/(?P<sid>[^/]+)/?$")
ROUTE_NEXT = re.compile(r"^/api/students/(?P<sid>[^/]+)/next/?$")
ROUTE_ATTEMPTS = re.compile(r"^/api/students/(?P<sid>[^/]+)/attempts/?$")
ROUTE_MAP = re.compile(r"^/api/students/(?P<sid>[^/]+)/map/?$")
ROUTE_PATH = re.compile(r"^/api/students/(?P<sid>[^/]+)/path/?$")
ROUTE_PROGRESS = re.compile(r"^/api/students/(?P<sid>[^/]+)/progress/?$")

SECURITY_HEADERS = [
    ("X-Content-Type-Options", "nosniff"),
    ("X-Frame-Options", "DENY"),
    ("Referrer-Policy", "same-origin"),
    (
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';"
        " img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'",
    ),
]


class Request:
    def __init__(self, environ):
        self.environ = environ
        self.method = environ.get("REQUEST_METHOD", "GET").upper()
        raw_path = environ.get("PATH_INFO") or "/"
        self.path = posixpath.normpath(unquote(raw_path)) or "/"
        if not self.path.startswith("/"):
            self.path = "/" + self.path
        self.query = parse_qs(environ.get("QUERY_STRING", ""))
        self.headers = environ
        self.remote = environ.get("REMOTE_ADDR", "")
        self.secure = (
            environ.get("HTTP_X_FORWARDED_PROTO", environ.get("wsgi.url_scheme", "http")) == "https"
        )
        self._body = None

    def body(self) -> dict:
        if self._body is not None:
            return self._body
        try:
            length = int(self.environ.get("CONTENT_LENGTH") or 0)
        except ValueError:
            raise ServiceError(400, "bad Content-Length")
        if length > MAX_BODY:
            raise ServiceError(413, "request body too large")
        raw = self.environ["wsgi.input"].read(length) if length else b""
        if not raw.strip():
            self._body = {}
            return self._body
        try:
            self._body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ServiceError(400, "body must be JSON")
        if not isinstance(self._body, dict):
            raise ServiceError(400, "body must be a JSON object")
        return self._body

    def cookie(self, name: str):
        raw = self.environ.get("HTTP_COOKIE")
        if not raw:
            return None
        jar = SimpleCookie()
        try:
            jar.load(raw)
        except Exception:
            return None
        morsel = jar.get(name)
        return morsel.value if morsel else None

    def header(self, name: str, default: str = "") -> str:
        key = "HTTP_" + name.upper().replace("-", "_")
        return self.environ.get(key, default)


class Response:
    def __init__(self, status: int, body, content_type="application/json; charset=utf-8", headers=None, cookies=None):
        self.status = status
        self.body = body
        self.content_type = content_type
        self.headers = headers or []
        self.cookies = cookies or []


def json_response(status: int, payload, cookies=None) -> Response:
    return Response(status, payload, cookies=cookies)


def error_response(status: int, message: str) -> Response:
    return Response(status, {"error": message, "status": status})


class BasiraApp:
    def __init__(self, db_path: str, site_dir: str = DEFAULT_SITE_DIR, allow_signup: bool = True):
        self.db_path = db_path
        self.site_dir = os.path.abspath(site_dir)
        self.allow_signup = allow_signup
        self.service = BasiraService(db_path)
        self.auth = AuthStore(db_path)
        self.limiter = LoginLimiter()

    # -- WSGI --------------------------------------------------------------
    def __call__(self, environ, start_response):
        request = Request(environ)
        try:
            response = self.handle(request)
        except ServiceError as exc:
            response = error_response(exc.status, exc.message)
        except AuthError as exc:
            response = error_response(exc.status, exc.message)
        except Exception as exc:  # never leak a traceback
            response = error_response(500, "%s: %s" % (type(exc).__name__, exc))
        return self._emit(start_response, response)

    def _emit(self, start_response, response: Response):
        if isinstance(response.body, (dict, list)):
            payload = json.dumps(response.body, ensure_ascii=False).encode("utf-8")
        elif isinstance(response.body, str):
            payload = response.body.encode("utf-8")
        else:
            payload = response.body
        headers = [
            ("Content-Type", response.content_type),
            ("Content-Length", str(len(payload))),
            ("Cache-Control", "no-store" if response.content_type.startswith("application/json") else "no-cache"),
        ]
        headers.extend(response.headers)
        headers.extend(SECURITY_HEADERS)
        for cookie in response.cookies:
            headers.append(("Set-Cookie", cookie))
        start_response("%d %s" % (response.status, _reason(response.status)), headers)
        if response.body is None or getattr(response, "head_only", False):
            return [b""]
        return [payload]

    # -- routing -----------------------------------------------------------
    def handle(self, request: Request) -> Response:
        if request.method == "OPTIONS":
            return Response(204, b"", "text/plain; charset=utf-8", [("Allow", "GET, POST, HEAD, OPTIONS")])

        if request.path == "/api" or request.path.startswith("/api/"):
            return self.api(request)
        if request.method not in ("GET", "HEAD"):
            return error_response(405, "method not allowed")
        return self.static(request.path)

    # -- api ---------------------------------------------------------------
    def api(self, request: Request) -> Response:
        path = request.path
        method = request.method

        if path in ("/api", "/api/health"):
            return self.health(request)
        if path == "/api/content":
            db = self.service.connect()
            try:
                return json_response(200, self.service.content(db))
            finally:
                db.close()

        if path == "/api/auth/register":
            return self.register(request)
        if path == "/api/auth/login":
            return self.login(request)
        if path == "/api/auth/logout":
            return self.logout(request)
        if path == "/api/auth/me":
            return self.me(request)

        # everything below needs a signed-in user
        user = self.current_user(request)
        if not user:
            return error_response(401, "سجّل الدخول أولًا.")

        student_id = self.student_for_user(user)

        if ROUTE_STUDENTS.match(path):
            if method != "GET":
                return error_response(405, "use GET")
            db = self.service.connect()
            try:
                return json_response(200, {"students": [self.service.student_payload(db, student_id)["student"]]})
            finally:
                db.close()

        match = ROUTE_STUDENT.match(path) or ROUTE_NEXT.match(path) or ROUTE_ATTEMPTS.match(path) \
            or ROUTE_MAP.match(path) or ROUTE_PATH.match(path) or ROUTE_PROGRESS.match(path)
        if match:
            requested = match.group("sid")
            if str(requested) != str(student_id):
                return error_response(403, "هذا ليس حسابك.")
            return self.student_route(request, path, student_id)

        return error_response(404, "no such endpoint: %s" % path)

    def student_route(self, request: Request, path: str, student_id: int) -> Response:
        method = request.method
        service = self.service
        db = service.connect()
        try:
            if ROUTE_NEXT.match(path):
                if method != "GET":
                    return error_response(405, "use GET")
                concept = (request.query.get("concept") or [None])[0]
                return json_response(200, service.next_question(db, student_id, concept))

            if ROUTE_ATTEMPTS.match(path):
                if method == "GET":
                    limit = int((request.query.get("limit") or ["20"])[0])
                    return json_response(200, service.history(db, student_id, limit))
                if method == "POST":
                    return json_response(201, service.submit(db, student_id, request.body()))
                return error_response(405, "use GET or POST")

            if ROUTE_MAP.match(path):
                if method != "GET":
                    return error_response(405, "use GET")
                return json_response(200, service.concept_map(db, student_id))

            if ROUTE_PATH.match(path):
                if method == "GET":
                    return json_response(200, service.learning_path(db, student_id))
                if method == "POST":
                    return json_response(200, service.learning_path(db, student_id, rebuild=True))
                return error_response(405, "use GET or POST")

            if ROUTE_PROGRESS.match(path):
                if method != "GET":
                    return error_response(405, "use GET")
                return json_response(200, service.progress(db, student_id))

            if ROUTE_STUDENT.match(path):
                if method != "GET":
                    return error_response(405, "use GET")
                return json_response(200, service.student_payload(db, student_id))

            return error_response(404, "no such endpoint")
        finally:
            db.close()

    # -- auth --------------------------------------------------------------
    def current_user(self, request: Request):
        token = request.cookie(COOKIE_NAME)
        user = self.auth.session_user(token)
        if user and token:
            self.auth.touch_session(token)
        return user

    def student_for_user(self, user) -> int:
        db = self.service.connect()
        try:
            external = "user:%d" % user["id"]
            existing = db.get_student_by_external_id(external)
            if existing:
                return existing.id
            student = db.get_or_create_student(external, user["name"])
            return student.id
        finally:
            db.close()

    def register(self, request: Request) -> Response:
        if request.method != "POST":
            return error_response(405, "use POST")
        if not self.allow_signup:
            return error_response(403, "التسجيل مغلق في هذه النسخة التجريبية.")
        payload = request.body()
        user = self.auth.create_user(
            payload.get("email", ""), payload.get("name", ""), payload.get("password", ""), is_demo=True
        )
        self.student_for_user(user)
        token, expires = self.auth.create_session(user["id"])
        cookie = cookie_header(token, expires, request.secure)
        return json_response(
            201,
            {
                "user": {"id": user["id"], "name": user["name"], "email": user["email"]},
                "student_id": self.student_for_user(user),
                "demo": True,
            },
            cookies=[cookie],
        )

    def login(self, request: Request) -> Response:
        if request.method != "POST":
            return error_response(405, "use POST")
        payload = request.body()
        email = (payload.get("email") or "").strip().lower()
        key = "%s|%s" % (request.remote, email)
        self.limiter.check(key)
        try:
            user = self.auth.authenticate(email, payload.get("password") or "")
        except AuthError:
            self.limiter.fail(key)
            raise
        self.limiter.reset(key)
        self.auth.delete_session(request.cookie(COOKIE_NAME))
        token, expires = self.auth.create_session(user["id"])
        cookie = cookie_header(token, expires, request.secure)
        return json_response(
            200,
            {
                "user": {"id": user["id"], "name": user["name"], "email": user["email"]},
                "student_id": self.student_for_user(user),
                "demo": bool(user["is_demo"]),
            },
            cookies=[cookie],
        )

    def logout(self, request: Request) -> Response:
        if request.method != "POST":
            return error_response(405, "use POST")
        self.auth.delete_session(request.cookie(COOKIE_NAME))
        return json_response(200, {"ok": True}, cookies=[clear_cookie_header(request.secure)])

    def me(self, request: Request) -> Response:
        user = self.current_user(request)
        if not user:
            return error_response(401, "سجّل الدخول أولًا.")
        return json_response(
            200,
            {
                "user": {"id": user["id"], "name": user["name"], "email": user["email"]},
                "student_id": self.student_for_user(user),
                "demo": bool(user["is_demo"]),
            },
        )

    def health(self, request: Request) -> Response:
        db = self.service.connect()
        try:
            return json_response(
                200,
                {
                    "status": "ok",
                    "engine": "basira_engine",
                    "questions": db.count_questions(),
                    "concepts": db.count_rows("concepts"),
                    "users": self.auth.count_users(),
                    "auth": "session-cookie",
                    "demo": True,
                    "signup": self.allow_signup,
                },
            )
        finally:
            db.close()

    # -- static ------------------------------------------------------------
    def static(self, path: str) -> Response:
        site = self.site_dir
        if not os.path.isdir(site):
            return error_response(500, "site folder not found")
        relative = path.lstrip("/") or "index.html"
        if relative.endswith("/"):
            relative += "index.html"
        target = os.path.abspath(os.path.join(site, relative))
        if not (target == site or target.startswith(site + os.sep)):
            return error_response(403, "path outside the site folder")
        if os.path.isdir(target):
            target = os.path.join(target, "index.html")
        if not os.path.isfile(target):
            return error_response(404, "not found: %s" % path)
        content_type, _ = mimetypes.guess_type(target)
        if content_type is None:
            content_type = "application/octet-stream"
        if content_type.startswith("text/") or content_type in (
            "application/javascript",
            "application/json",
            "image/svg+xml",
        ):
            content_type += "; charset=utf-8"
        with open(target, "rb") as handle:
            return Response(200, handle.read(), content_type)


def _reason(status: int) -> str:
    return {
        200: "OK",
        201: "Created",
        204: "No Content",
        400: "Bad Request",
        401: "Unauthorized",
        403: "Forbidden",
        404: "Not Found",
        405: "Method Not Allowed",
        409: "Conflict",
        413: "Payload Too Large",
        429: "Too Many Requests",
        500: "Internal Server Error",
    }.get(status, "OK")
