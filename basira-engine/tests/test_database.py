"""Round-trips and constraints for the SQLite data layer."""
import sqlite3

import pytest

from basira_engine.db import Database, parse_iso, to_iso
from basira_engine.models import Question, SolutionStep, Trap


class TestSchema:
    def test_foreign_keys_are_enforced(self, db):
        assert db.conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1

    def test_all_tables_exist(self, db):
        assert {
            "students",
            "concepts",
            "concept_relations",
            "questions",
            "question_concepts",
            "attempts",
            "error_records",
            "mastery",
            "learning_paths",
            "recommendations",
        } <= set(db.table_names())

    def test_initialize_is_idempotent(self, db):
        before = db.count_rows("questions")
        db.initialize()
        assert db.count_rows("questions") == before


class TestStudents:
    def test_round_trip(self, db, now):
        student = db.create_student("S-42", "منة", now=now)
        loaded = db.get_student(student.id)
        assert loaded.external_id == "S-42"
        assert loaded.name == "منة"
        assert loaded.grade == "first_secondary"
        assert loaded.created_at == to_iso(now)

    def test_external_id_is_unique(self, db):
        db.create_student("S-1", "أحمد")
        with pytest.raises(sqlite3.IntegrityError):
            db.create_student("S-1", "أحمد آخر")

    def test_lookup_by_external_id(self, db):
        db.create_student("S-7", "سارة")
        assert db.get_student_by_external_id("S-7").name == "سارة"
        assert db.get_student_by_external_id("nobody") is None

    def test_get_or_create(self, db):
        first = db.get_or_create_student("S-9", "ليلى")
        second = db.get_or_create_student("S-9", "ليلى")
        assert first.id == second.id
        assert len(db.list_students()) == 1

    def test_unknown_student_raises(self, db):
        with pytest.raises(LookupError):
            db.get_student(999)


class TestConcepts:
    def test_get_by_id_and_slug(self, db):
        assert db.get_concept("C01").slug == "integer_operations"
        assert db.get_concept("integer_operations").id == "C01"

    def test_unknown_concept_raises(self, db):
        with pytest.raises(LookupError):
            db.get_concept("C99")

    def test_duplicate_relation_rejected(self, db):
        with pytest.raises(sqlite3.IntegrityError):
            db.create_relation("C02", "C01")

    def test_relation_to_unknown_concept_rejected(self, db):
        with pytest.raises(sqlite3.IntegrityError):
            db.create_relation("C02", "C99")

    def test_concepts_are_ordered(self, db):
        ids = [c.id for c in db.list_concepts()]
        assert ids[0] == "C01"
        assert ids[-1] == "C08"


class TestQuestions:
    def test_round_trip_of_a_custom_question(self, db, now):
        question = Question(
            id="Q-TEST-001",
            concept_id="C01",
            prompt_ar="احسب: 2 + 3",
            answer_type="number",
            correct_answer="5",
            difficulty=2,
            hint_ar="اجمع",
            solution_steps=(
                SolutionStep(index=1, text_ar="2 + 3 = 5", expression="2 + 3", value="5"),
            ),
            traps=(Trap(value="23", code="concept_misunderstanding", note="جمع كسلسلة"),),
            created_at=to_iso(now),
        )
        db.create_question(question)
        loaded = db.get_question("Q-TEST-001")
        assert loaded.prompt_ar == "احسب: 2 + 3"
        assert loaded.answer_type == "number"
        assert loaded.solution_steps[0].value == "5"
        assert loaded.traps[0].code == "concept_misunderstanding"
        assert loaded.difficulty == 2

    def test_primary_concept_link_is_created(self, db, now):
        db.create_question(
            Question(
                id="Q-TEST-002",
                concept_id="C03",
                prompt_ar="1/2 + 1/2",
                answer_type="fraction",
                correct_answer="1",
                created_at=to_iso(now),
            )
        )
        links = db.list_question_concepts("Q-TEST-002")
        assert len(links) == 1
        assert links[0]["is_primary"] == 1
        assert links[0]["concept_id"] == "C03"

    def test_filter_by_concept(self, db):
        questions = db.list_questions(concept_id="C05")
        assert len(questions) == 6
        assert all(q.concept_id == "C05" for q in questions)

    def test_filter_by_difficulty(self, db):
        questions = db.list_questions(difficulty=3)
        assert questions
        assert all(q.difficulty == 3 for q in questions)

    def test_unknown_question_raises(self, db):
        with pytest.raises(LookupError):
            db.get_question("Q-NOPE")

    def test_count(self, db):
        assert db.count_questions() == 48


class TestAttemptsAndErrors:
    def test_attempt_round_trip(self, db, student, now):
        attempt = db.create_attempt(
            student_id=student.id,
            question_id="Q-OOO-001",
            submitted_answer="50",
            submitted_steps=[{"index": 1, "value": "10"}],
            is_correct=False,
            time_spent_seconds=42,
            now=now,
        )
        loaded = db.get_attempt(attempt.id)
        assert loaded.is_correct is False
        assert loaded.time_spent_seconds == 42
        assert loaded.submitted_steps == ({"index": 1, "value": "10"},)
        assert loaded.created_at == to_iso(now)

    def test_attempt_needs_a_real_question(self, db, student):
        with pytest.raises(sqlite3.IntegrityError):
            db.create_attempt(
                student_id=student.id,
                question_id="Q-NOPE",
                submitted_answer="1",
                submitted_steps=[],
                is_correct=True,
            )

    def test_error_record_round_trip(self, db, student, now):
        attempt = db.create_attempt(
            student_id=student.id,
            question_id="Q-OOO-001",
            submitted_answer="50",
            submitted_steps=[],
            is_correct=False,
            now=now,
        )
        record = db.create_error_record(
            attempt_id=attempt.id,
            student_id=student.id,
            concept_id="C02",
            error_code="order_of_operations",
            confidence=0.9,
            step_index=None,
            source="answer_trap",
            evidence="answer='50'",
            note="ترتيب خاطئ",
            now=now,
        )
        loaded = db.get_error_record(record.id)
        assert loaded.error_code == "order_of_operations"
        assert loaded.confidence == pytest.approx(0.9)
        assert loaded.note == "ترتيب خاطئ"

    def test_error_record_needs_a_real_attempt(self, db, student):
        with pytest.raises(sqlite3.IntegrityError):
            db.create_error_record(
                attempt_id=999,
                student_id=student.id,
                concept_id="C02",
                error_code="sign_error",
                confidence=0.5,
            )

    def test_unknown_error_code_rejected(self, db, student):
        attempt = db.create_attempt(
            student_id=student.id,
            question_id="Q-OOO-001",
            submitted_answer="1",
            submitted_steps=[],
            is_correct=False,
        )
        with pytest.raises(sqlite3.IntegrityError):
            db.create_error_record(
                attempt_id=attempt.id,
                student_id=student.id,
                concept_id="C02",
                error_code="vibes",
                confidence=0.5,
            )

    def test_confidence_out_of_range_rejected(self, db, student):
        attempt = db.create_attempt(
            student_id=student.id,
            question_id="Q-OOO-001",
            submitted_answer="1",
            submitted_steps=[],
            is_correct=False,
        )
        with pytest.raises(sqlite3.IntegrityError):
            db.create_error_record(
                attempt_id=attempt.id,
                student_id=student.id,
                concept_id="C02",
                error_code="sign_error",
                confidence=1.5,
            )

    def test_error_code_counts(self, db, student, service):
        service.submit(student.id, "Q-OOO-001", answer="50")
        service.submit(student.id, "Q-POW-002", answer="-9")
        counts = db.error_code_counts(student.id)
        assert counts["order_of_operations"] == 1
        assert counts["sign_error"] == 1

    def test_recent_question_ids(self, db, student, service):
        service.submit(student.id, "Q-INT-001", answer="0")
        service.submit(student.id, "Q-INT-004", answer="13")
        assert db.recent_question_ids(student.id) == ["Q-INT-004", "Q-INT-001"]

    def test_correct_question_ids(self, db, student, service):
        service.submit(student.id, "Q-INT-001", answer="0")
        service.submit(student.id, "Q-INT-004", answer="1")
        assert db.correct_question_ids(student.id) == ["Q-INT-001"]

    def test_question_attempt_counts(self, db, student, service):
        service.submit(student.id, "Q-INT-001", answer="0")
        service.submit(student.id, "Q-INT-001", answer="1")
        assert db.question_attempt_counts(student.id) == {"Q-INT-001": 2}

    def test_concept_error_streak(self, db, student, service):
        service.submit(student.id, "Q-INT-001", answer="5")
        service.submit(student.id, "Q-INT-004", answer="5")
        assert db.concept_error_streak(student.id, "C01") == 2
        service.submit(student.id, "Q-INT-001", answer="0")
        assert db.concept_error_streak(student.id, "C01") == 0

    def test_concept_attempt_stats(self, db, student, service):
        service.submit(student.id, "Q-INT-001", answer="0")
        service.submit(student.id, "Q-INT-004", answer="5")
        stats = db.concept_attempt_stats(student.id, "C01")
        assert stats == {"attempts": 2, "correct": 1}


class TestMasteryAndPaths:
    def test_mastery_upsert_keeps_one_row(self, db, student, now):
        db.upsert_mastery(student.id, "C01", 0.4, 1, 1, to_iso(now), now=now)
        db.upsert_mastery(student.id, "C01", 0.7, 2, 2, to_iso(now), now=now)
        rows = db.list_mastery(student.id)
        assert len(rows) == 1
        assert rows[0].score == pytest.approx(0.7)
        assert rows[0].attempts_count == 2

    def test_mastery_score_is_clamped(self, db, student):
        record = db.upsert_mastery(student.id, "C01", 1.7, 1, 1, None)
        assert record.score == 1.0

    def test_path_versions_increment(self, db, student):
        first = db.create_learning_path(student.id)
        second = db.create_learning_path(student.id)
        assert (first.version, second.version) == (1, 2)

    def test_path_version_is_unique_per_student(self, db, student):
        db.create_learning_path(student.id, version=1)
        with pytest.raises(sqlite3.IntegrityError):
            db.create_learning_path(student.id, version=1)

    def test_supersede_paths(self, db, student):
        db.create_learning_path(student.id)
        assert db.supersede_paths(student.id) == 1
        assert db.get_active_path(student.id) is None

    def test_recommendations_are_ordered(self, db, student):
        path = db.create_learning_path(student.id)
        db.create_recommendation(path.id, 2, "C02", "not_started")
        db.create_recommendation(path.id, 1, "C01", "not_started")
        positions = [r.position for r in db.list_recommendations(path.id)]
        assert positions == [1, 2]


class TestTimestamps:
    def test_iso_round_trip(self, now):
        assert parse_iso(to_iso(now)) == now

    def test_zulu_suffix_accepted(self):
        assert parse_iso("2026-12-01T09:00:00Z") is not None

    def test_garbage_returns_none(self):
        assert parse_iso("not a date") is None
        assert parse_iso(None) is None

    def test_naive_timestamp_is_read_as_utc(self):
        parsed = parse_iso("2026-12-01T09:00:00")
        assert parsed.tzinfo is not None


class TestConnection:
    def test_context_manager_closes(self, tmp_path):
        with Database(tmp_path / "temp.sqlite3") as database:
            assert database.count_rows("concepts") == 0
        with pytest.raises(sqlite3.ProgrammingError):
            database.conn.execute("SELECT 1")
