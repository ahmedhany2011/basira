"""End-to-end check: HTTP API -> engine -> SQLite -> path.

Starts the server on a scratch database, drives it over HTTP, and reads the
SQLite file back to prove the attempt and the diagnosis were stored.
"""
import http.client
import json
import os
import sqlite3
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8140
DB = "/tmp/e2e-check.sqlite3"
BASE = "http://127.0.0.1:%d" % PORT


COOKIE = {}


def call(method, path, payload=None):
    conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=15)
    headers = {"Accept": "application/json"}
    body = None
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if COOKIE:
        headers["Cookie"] = "; ".join("%s=%s" % kv for kv in COOKIE.items())
    conn.request(method, path, body=body, headers=headers)
    response = conn.getresponse()
    raw = response.read()
    jar = response.getheader("Set-Cookie")
    if jar and jar.startswith("basira_session="):
        value = jar.split(";")[0].split("=", 1)[1]
        if value:
            COOKIE["basira_session"] = value
        else:
            COOKIE.pop("basira_session", None)
    conn.close()
    try:
        data = json.loads(raw.decode("utf-8")) if raw else None
    except Exception:
        data = None
    return response.status, data


def main():
    if os.path.exists(DB):
        os.remove(DB)
    server = subprocess.Popen(
        [sys.executable, "-m", "basira_server", "--db", DB, "--port", str(PORT)],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    try:
        for _ in range(50):
            time.sleep(0.2)
            try:
                status, health = call("GET", "/api/health")
                if status == 200:
                    break
            except Exception:
                continue
        else:
            raise SystemExit("server did not start")

        print("health          :", health["status"], "| questions", health["questions"], "| demo", health["demo"], "| users", health["users"])

        status, session = call("POST", "/api/auth/login",
                               {"email": "demo@basira.example", "password": "basira-demo-2026"})
        sid = session["student_id"]
        print("login           :", status, "| user", session["user"]["email"], "| student", sid)

        status, selection = call("GET", "/api/students/%d/next" % sid)
        question = selection["question"]
        print("next question   :", question["id"], "|", question["prompt"], "| difficulty", question["difficulty"])

        # a synthetic wrong answer that matches a seeded trap: 10 instead of 0
        status, wrong = call("POST", "/api/students/%d/attempts" % sid,
                             {"question_id": question["id"], "answer": "10", "time_spent_seconds": 20})
        print("wrong answer    :", status, "| correct:", wrong["correct"])
        print("diagnosis       :", wrong["diagnosis"]["code"], "|", wrong["diagnosis"]["label_ar"],
              "| confidence", wrong["diagnosis"]["confidence"])
        print("mastery         :", wrong["mastery_before"], "->", wrong["mastery_after"], wrong["level"])
        print("next chosen     :", wrong["next_question"]["question"]["id"] if wrong["next_question"] else None)

        status, path_before = call("GET", "/api/students/%d/path" % sid)
        print("path before     : v%d" % path_before["version"],
              [(s["concept_id"], round(s["mastery"], 2), s["reason"]) for s in path_before["steps"][:4]])

        # three correct answers in C01 to lift it out of the gap list
        for qid, answer in (("Q-INT-001", "0"), ("Q-INT-004", "13"), ("Q-INT-002", "2")):
            status, res = call("POST", "/api/students/%d/attempts" % sid,
                               {"question_id": qid, "answer": answer})
            print("correct answer  :", qid, answer, "| correct:", res["correct"], "| mastery", res["mastery_after"])

        status, path_after = call("POST", "/api/students/%d/path" % sid)
        print("path after      : v%d" % path_after["version"],
              [(s["concept_id"], round(s["mastery"], 2), s["reason"]) for s in path_after["steps"][:4]])
        print("path changed    :", path_before["steps"] != path_after["steps"])

        status, progress = call("GET", "/api/students/%d/progress" % sid)
        print("progress        :", progress["attempts"], "attempts,", progress["correct"], "correct, accuracy", progress["accuracy"])
        print("error profile   :", progress["error_profile"])

        status, mapstate = call("GET", "/api/students/%d/map" % sid)
        c01 = [c for c in mapstate["concepts"] if c["id"] == "C01"][0]
        print("map C01         :", c01["mastery"], c01["level"], "| attempts", c01["attempts"], "| ready", c01["ready"])

        status, content = call("GET", "/api/content")
        print("content         :", len(content["concepts"]), "concepts,", len(content["error_codes"]), "error codes")

        print("--- SQLite ---")
        db = sqlite3.connect(DB)
        db.row_factory = sqlite3.Row
        rows = [dict(r) for r in db.execute("select id, question_id, submitted_answer, is_correct from attempts order by id")]
        print("attempts table  :", len(rows), "rows; first:", rows[:3])
        errs = [dict(r) for r in db.execute("select attempt_id, error_code, confidence from error_records order by id")]
        print("error_records   :", len(errs), "rows; first:", errs[:3])
        mastery = [dict(r) for r in db.execute("select concept_id, score, attempts_count, correct_count from mastery where attempts_count > 0")]
        print("mastery table   :", len(mastery), "rows; first:", mastery[:2])
        paths = [dict(r) for r in db.execute("select id, version, status from learning_paths order by version")]
        print("learning_paths  :", paths)
        db.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()


if __name__ == "__main__":
    main()
