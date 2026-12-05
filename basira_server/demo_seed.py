"""Demo accounts and demo data.

Every account in this build is a demo account. Nothing here is a real student
record: the names are placeholders and the history is generated from the seeded
question bank so the analysis pages have something to show on first visit.
"""
from __future__ import annotations

import random
from typing import Optional

from basira_engine import AssessmentService, Database, seed_database

from .auth import AuthStore

DEMO_PASSWORD = "basira-demo-2026"
DEMO_ACCOUNTS = [
    {"email": "demo@basira.example", "name": "طالب تجريبي", "profile": "mixed"},
    {"email": "demo2@basira.example", "name": "طالبة تجريبية", "profile": "strong"},
]


def _script_for(profile: str, questions: list) -> list:
    """A fixed, repeatable answer script: (question_id, answer) pairs."""
    rng = random.Random(7 if profile == "mixed" else 11)
    correct_rate = 0.55 if profile == "mixed" else 0.8
    script = []
    for question in questions:
        right = rng.random() < correct_rate
        if right:
            script.append((question.id, question.correct_answer))
        elif question.traps:
            script.append((question.id, question.traps[0].value))
        else:
            script.append((question.id, "999"))
    return script


def seed_demo_accounts(db_path: str, auth: Optional[AuthStore] = None) -> dict:
    auth = auth or AuthStore(db_path)
    db = Database(db_path)
    created = []
    try:
        seed_database(db)
        service = AssessmentService(db)
        questions = db.list_questions()
        for account in DEMO_ACCOUNTS:
            user = auth.get_user_by_email(account["email"])
            if not user:
                user = auth.create_user(account["email"], account["name"], DEMO_PASSWORD, is_demo=True)
                created.append(account["email"])
            student = db.get_or_create_student("user:%d" % user["id"], account["name"])
            if db.count_attempts(student.id) == 0:
                for question_id, answer in _script_for(account["profile"], questions):
                    try:
                        service.submit(student.id, question_id, answer=answer, include_next=False)
                    except Exception:
                        continue
    finally:
        db.close()
    return {"created": created, "accounts": [a["email"] for a in DEMO_ACCOUNTS], "password": DEMO_PASSWORD}
