"""The full attempt pipeline: analyse, classify, store, update, recommend."""
import pytest

from basira_engine.assessment import AssessmentService


class TestCorrectAttempt:
    def test_stores_the_attempt(self, db, student, service, now):
        result = service.submit(student.id, "Q-OOO-001", answer="18", now=now)
        assert result.is_correct
        attempts = db.list_attempts(student.id)
        assert len(attempts) == 1
        assert attempts[0].submitted_answer == "18"
        assert attempts[0].is_correct is True

    def test_no_error_records(self, db, student, service, now):
        result = service.submit(student.id, "Q-OOO-001", answer="18", now=now)
        assert result.error_records == ()
        assert db.list_error_records(student.id) == []

    def test_mastery_goes_up(self, db, student, service, now):
        result = service.submit(student.id, "Q-OOO-001", answer="18", now=now)
        assert result.mastery_after > result.mastery_before

    def test_feedback_is_positive(self, db, student, service, now):
        result = service.submit(student.id, "Q-OOO-001", answer="18", now=now)
        assert "صحيحة" in result.feedback_ar
        assert "%" in result.feedback_ar


class TestWrongAttempt:
    def test_marks_the_attempt_wrong(self, db, student, service, now):
        result = service.submit(student.id, "Q-OOO-001", answer="50", now=now)
        assert result.is_correct is False
        assert result.primary_error == "order_of_operations"

    def test_stores_error_records(self, db, student, service, now):
        result = service.submit(student.id, "Q-OOO-001", answer="50", now=now)
        assert result.error_records
        stored = db.list_error_records(student.id)
        assert stored[0].error_code == "order_of_operations"
        assert stored[0].confidence == pytest.approx(0.9)
        assert stored[0].concept_id == "C02"

    def test_mastery_goes_down(self, db, student, service, mastery, now):
        mastery.seed_scores(student.id, {"C02": 0.6}, now=now)
        result = service.submit(student.id, "Q-OOO-001", answer="50", now=now)
        assert result.mastery_after < result.mastery_before

    def test_feedback_explains_and_shows_steps(self, db, student, service, now):
        result = service.submit(student.id, "Q-OOO-001", answer="50", now=now)
        assert "ترتيب العمليات" in result.feedback_ar
        for step in db.get_question("Q-OOO-001").solution_steps:
            assert step.text_ar in result.feedback_ar

    def test_step_traps_reach_the_database(self, db, student, service, now):
        result = service.submit(
            student.id, "Q-INT-002", answer="-22", steps=[(1, "12"), (2, "-10"), (3, "22")], now=now
        )
        assert "sign_error" in result.error_codes
        stored = db.list_error_records(student.id)
        assert any(record.step_index == 3 for record in stored)

    def test_context_uses_prerequisite_mastery(self, db, student, service, mastery, now):
        mastery.seed_scores(student.id, {"C01": 0.2, "C02": 0.6}, now=now)
        result = service.submit(student.id, "Q-OOO-002", answer="14", now=now)
        assert "prerequisite_gap" in result.error_codes


class TestFlow:
    def test_next_question_is_offered(self, db, student, service, now):
        result = service.submit(student.id, "Q-INT-001", answer="0", now=now)
        assert result.next_question is not None
        assert result.next_question.question.id != "Q-INT-001"

    def test_next_question_can_be_skipped(self, db, student, service, now):
        result = service.submit(student.id, "Q-INT-001", answer="0", now=now, include_next=False)
        assert result.next_question is None

    def test_submitted_steps_are_stored(self, db, student, service, now):
        service.submit(student.id, "Q-OOO-001", answer="18", steps=[(1, "10"), (2, "18")], now=now)
        attempt = db.list_attempts(student.id)[0]
        assert attempt.submitted_steps == (
            {"index": 1, "value": "10"},
            {"index": 2, "value": "18"},
        )

    def test_time_spent_is_stored(self, db, student, service, now):
        service.submit(student.id, "Q-OOO-001", answer="18", time_spent_seconds=75, now=now)
        assert db.list_attempts(student.id)[0].time_spent_seconds == 75

    def test_several_attempts_accumulate(self, db, student, service, now):
        service.submit(student.id, "Q-INT-001", answer="0", now=now)
        service.submit(student.id, "Q-INT-004", answer="13", now=now)
        service.submit(student.id, "Q-INT-002", answer="22", now=now)
        assert db.count_attempts(student.id) == 3

    def test_history_reads_back(self, db, student, service, now):
        service.submit(student.id, "Q-INT-001", answer="0", now=now)
        service.submit(student.id, "Q-INT-004", answer="5", now=now)
        history = service.history(student.id)
        assert len(history) == 2
        assert {entry["question_id"] for entry in history} == {"Q-INT-001", "Q-INT-004"}
        assert sum(1 for entry in history if entry["is_correct"]) == 1

    def test_error_profile(self, db, student, service, now):
        service.submit(student.id, "Q-INT-001", answer="10", now=now)
        service.submit(student.id, "Q-POW-002", answer="-9", now=now)
        profile = service.error_profile(student.id)
        assert profile["sign_error"] == 2

    def test_unknown_question_raises(self, db, student, service, now):
        with pytest.raises(LookupError):
            service.submit(student.id, "Q-NOPE", answer="1", now=now)

    def test_result_carries_the_question_context(self, db, student, service, now):
        result = service.submit(student.id, "Q-FRC-001", answer="2/5", now=now)
        assert result.concept_id == "C03"
        assert result.concept_name_ar == "الكسور"
        assert result.attempt_id > 0

    def test_steps_can_arrive_as_json_dicts(self, db, student, service, now):
        result = service.submit(
            student.id,
            "Q-OOO-001",
            answer="18",
            steps=[{"index": 1, "value": "10"}, {"index": 2, "value": "18"}],
            now=now,
        )
        assert result.is_correct
        assert [check.ok for check in result.analysis.step_checks] == [True, True]

    def test_choice_answer_by_option_text(self, db, student, service, now):
        result = service.submit(student.id, "Q-AFR-004", answer="3/(2x)", now=now)
        assert result.is_correct

    def test_service_can_be_built_from_just_a_database(self, db, student, now):
        plain = AssessmentService(db)
        result = plain.submit(student.id, "Q-ALG-001", answer="6x", now=now)
        assert result.is_correct
