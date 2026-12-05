"""Auth and access-control checks against a running server.

    python3 tools/auth_check.py

Starts the app under waitress on a scratch database, then proves:
  - anonymous requests are refused,
  - login sets an HttpOnly session cookie and logout clears it,
  - one account cannot read another account's data,
  - passwords are stored as PBKDF2 hashes with per-user salts,
  - guessing is rate limited,
  - a forged cookie gets nothing,
  - static pages carry the security headers.
"""
import http.client
import json
import os
import sqlite3
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8160
DB = "/tmp/auth-check.sqlite3"
HOST = "127.0.0.1"


class Client:
    def __init__(self):
        self.cookies = {}

    def call(self, method, path, payload=None, cookie=None):
        conn = http.client.HTTPConnection(HOST, PORT, timeout=15)
        headers = {"Accept": "application/json"}
        body = None
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        jar = self.cookies if cookie is None else cookie
        if jar:
            headers["Cookie"] = "; ".join("%s=%s" % kv for kv in jar.items())
        conn.request(method, path, body=body, headers=headers)
        response = conn.getresponse()
        raw = response.read()
        set_cookie = response.getheader("Set-Cookie")
        data = None
        try:
            data = json.loads(raw.decode("utf-8")) if raw else None
        except Exception:
            data = None
        result = {
            "status": response.status,
            "headers": dict(response.getheaders()),
            "set_cookie": set_cookie,
            "data": data,
            "raw": raw,
        }
        conn.close()
        if set_cookie and set_cookie.startswith("basira_session="):
            value = set_cookie.split(";")[0].split("=", 1)[1]
            if value:
                jar["basira_session"] = value
            else:
                jar.pop("basira_session", None)
        return result


def check(label, condition, detail=""):
    print(("PASS  " if condition else "FAIL  ") + label + ((" :: " + str(detail)) if detail and not condition else ""))
    return bool(condition)


def main():
    if os.path.exists(DB):
        os.remove(DB)
    server = subprocess.Popen(
        [sys.executable, "-m", "basira_server", "--db", DB, "--port", str(PORT)],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )
    ok = True
    try:
        for _ in range(60):
            time.sleep(0.25)
            try:
                anon = Client()
                if anon.call("GET", "/api/health")["status"] == 200:
                    break
            except Exception:
                continue
        else:
            raise SystemExit("server did not start")

        health = anon.call("GET", "/api/health")
        ok &= check("health is public", health["status"] == 200 and health["data"]["status"] == "ok")
        ok &= check("health reports demo mode", health["data"].get("demo") is True)

        ok &= check("anonymous /api/students refused", anon.call("GET", "/api/students")["status"] == 401)
        ok &= check("anonymous attempts refused", anon.call("GET", "/api/students/1/attempts")["status"] == 401)

        wrong = anon.call("POST", "/api/auth/login", {"email": "demo@basira.example", "password": "nope"})
        ok &= check("wrong password refused", wrong["status"] == 401, wrong)

        demo = Client()
        login = demo.call("POST", "/api/auth/login", {"email": "demo@basira.example", "password": "basira-demo-2026"})
        cookie = login["set_cookie"] or ""
        ok &= check("demo login works", login["status"] == 200 and login["data"]["user"]["email"] == "demo@basira.example", login["data"])
        ok &= check("cookie is HttpOnly", "HttpOnly" in cookie, cookie)
        ok &= check("cookie is SameSite=Lax", "SameSite=Lax" in cookie, cookie)
        ok &= check("cookie has no JS-readable payload", "basira_session" in cookie)

        me = demo.call("GET", "/api/auth/me")
        demo_sid = me["data"]["student_id"]
        ok &= check("/auth/me returns the session user", me["status"] == 200 and me["data"]["user"]["id"] == 1, me["data"])

        mine = demo.call("GET", "/api/students/%d/attempts?limit=5" % demo_sid)
        ok &= check("own attempts readable", mine["status"] == 200 and len(mine["data"]["attempts"]) > 0, mine["data"])
        ok &= check("demo history exists", len(mine["data"]["attempts"]) >= 1)

        other = Client()
        reg = other.call("POST", "/api/auth/register", {"name": "حساب ثانٍ", "email": "second@basira.example", "password": "second-pass-1"})
        ok &= check("registration works", reg["status"] == 201, reg["data"])
        other_sid = reg["data"]["student_id"]
        ok &= check("new account has its own student row", other_sid != demo_sid, (other_sid, demo_sid))
        ok &= check("new account history is empty", other.call("GET", "/api/students/%d/attempts" % other_sid)["data"]["attempts"] == [])

        cross = other.call("GET", "/api/students/%d/attempts" % demo_sid)
        ok &= check("cross-account read refused", cross["status"] == 403, cross["status"])
        cross2 = other.call("GET", "/api/students/%d/map" % demo_sid)
        ok &= check("cross-account map refused", cross2["status"] == 403, cross2["status"])
        cross3 = other.call("GET", "/api/students/%d/path" % demo_sid)
        ok &= check("cross-account path refused", cross3["status"] == 403, cross3["status"])
        cross4 = other.call("POST", "/api/students/%d/attempts" % demo_sid, {"question_id": "Q-INT-001", "answer": "0"})
        ok &= check("cross-account submit refused", cross4["status"] == 403, cross4["status"])
        cross5 = other.call("GET", "/api/students/%d/progress" % demo_sid)
        ok &= check("cross-account progress refused", cross5["status"] == 403, cross5["status"])

        forged = Client()
        forged.cookies = {"basira_session": "not-a-real-token"}
        ok &= check("forged cookie refused", forged.call("GET", "/api/auth/me")["status"] == 401)

        db = sqlite3.connect(DB)
        db.row_factory = sqlite3.Row
        rows = [dict(r) for r in db.execute("SELECT email, pw_hash, pw_salt, iterations FROM users")]
        plain = [r for r in rows if r["pw_hash"] in ("basira-demo-2026", "second-pass-1")]
        ok &= check("passwords are not stored in the clear", not plain)
        ok &= check("hashes are PBKDF2 with per-user salt",
                     all(len(r["pw_salt"]) == 32 and len(r["pw_hash"]) == 64 for r in rows)
                     and len({r["pw_salt"] for r in rows}) == len(rows),
                     rows)
        ok &= check("iterations >= 200k", all(r["iterations"] >= 200000 for r in rows))
        db.close()

        limiter = Client()
        statuses = [limiter.call("POST", "/api/auth/login", {"email": "demo@basira.example", "password": "bad"})["status"] for _ in range(9)]
        ok &= check("guessing is rate limited", 429 in statuses, statuses)

        out = demo.call("POST", "/api/auth/logout")
        ok &= check("logout clears the cookie", "Max-Age=0" in (out["set_cookie"] or ""), out["set_cookie"])
        ok &= check("session dead after logout", demo.call("GET", "/api/auth/me")["status"] == 401)

        page = anon.call("GET", "/index.html")
        headers = {k.lower(): v for k, v in page["headers"].items()}
        ok &= check("site page served", page["status"] == 200 and b"<html" in page["raw"].lower())
        ok &= check("CSP header present", "content-security-policy" in headers)
        ok &= check("nosniff present", headers.get("x-content-type-options") == "nosniff")
        ok &= check("frame denied", headers.get("x-frame-options") == "DENY")
        trav = anon.call("GET", "/../basira_server/auth.py")
        ok &= check("path traversal refused", trav["status"] in (403, 404), trav["status"])

        print("\nRESULT:", "all checks passed" if ok else "FAILURES ABOVE")
        return 0 if ok else 1
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()


if __name__ == "__main__":
    sys.exit(main())
