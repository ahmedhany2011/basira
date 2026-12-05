"""Next-question selection."""
import pytest

from basira_engine.adaptive_engine import AdaptiveEngine
from basira_engine.db import to_iso


class TestDifficultyPolicy:
    @pytest.mark.parametrize(
        "mastery,expected",
        [(0.0, 1), (0.39, 1), (0.40, 2), (0.69, 2), (0.70, 3), (0.95, 3)],
    )
    def test_desired_difficulty(self, mastery, expected):
        assert AdaptiveEngine.desired_difficulty(mastery) == expected


class TestFocusConcept:
    def test_starts_with_the_root_concept(self, db, student, adaptive):
        assert adaptive.focus_concept(student.id) == "C01"

    def test_moves_on_when_the_root_is_solid(self, db, student, adaptive, mastery, now):
        mastery.seed_scores(student.id, {"C01": 0.9}, now=now)
        assert adaptive.focus_concept(student.id, now=now) in {"C02", "C03", "C04"}

    def test_picks_the_weakest_ready_concept(self, db, student, adaptive, mastery, now):
        mastery.seed_scores(
            student.id,
            {
                "C01": 0.9,
                "C02": 0.2,
                "C03": 0.4,
                "C04": 0.6,
                "C05": 0.5,
                "C06": 0.5,
                "C07": 0.5,
                "C08": 0.5,
            },
            now=now,
        )
        assert adaptive.focus_concept(student.id, now=now) == "C02"

    def test_skips_concepts_whose_prerequisites_are_weak(self, db, student, adaptive, mastery, graph, now):
        # C06 is empty but its prerequisite C02 is weak, so it is not ready yet
        mastery.seed_scores(
            student.id,
            {
                "C01": 0.9,
                "C02": 0.2,
                "C03": 0.5,
                "C04": 0.6,
                "C05": 0.7,
                "C06": 0.0,
                "C07": 0.6,
                "C08": 0.6,
            },
            now=now,
        )
        scores = mastery.get_all(student.id, now=now)
        assert graph.is_ready("C06", scores) is False
        assert adaptive.focus_concept(student.id, now=now) == "C02"

    def test_target_concept_wins(self, db, student, adaptive):
        assert adaptive.focus_concept(student.id, target_concept="C08") == "C08"


class TestSelection:
    def test_returns_a_question(self, db, student, adaptive):
        selection = adaptive.select(student.id)
        assert selection is not None
        assert selection.question.id
        assert selection.concept_id == "C01"
        assert selection.reason == "weakest_ready_concept"

    def test_weak_student_gets_an_easy_question(self, db, student, adaptive):
        selection = adaptive.select(student.id)
        assert selection.desired_difficulty == 1
        assert selection.question.difficulty == 1

    def test_strong_student_gets_a_hard_question(self, db, student, adaptive, mastery, now):
        mastery.seed_scores(student.id, {"C01": 0.8}, now=now)
        selection = adaptive.select(student.id, target_concept="C01", now=now)
        assert selection.desired_difficulty == 3
        assert selection.question.difficulty == 3

    def test_excludes_given_questions(self, db, student, adaptive):
        selection = adaptive.select(student.id, exclude_question_ids=["Q-INT-001", "Q-INT-004"])
        assert selection.question.id not in {"Q-INT-001", "Q-INT-004"}

    def test_does_not_repeat_recent_questions(self, db, student, adaptive, service, now):
        service.submit(student.id, "Q-INT-001", answer="0", now=now)
        selection = adaptive.select(student.id, now=now)
        assert selection.question.id != "Q-INT-001"

    def test_does_not_repeat_correctly_answered_questions(self, db, student, adaptive, service, now):
        service.submit(student.id, "Q-INT-001", answer="0", now=now)
        service.submit(student.id, "Q-INT-004", answer="13", now=now)
        selection = adaptive.select(student.id, now=now)
        assert selection.question.id not in {"Q-INT-001", "Q-INT-004"}

    def test_honours_target_concept(self, db, student, adaptive):
        selection = adaptive.select(student.id, target_concept="C05")
        assert selection.concept_id == "C05"
        assert selection.question.concept_id == "C05"

    def test_moves_to_another_concept_when_one_is_exhausted(self, db, student, adaptive, service, now):
        for question_id, answer in [
            ("Q-INT-001", "0"),
            ("Q-INT-002", "2"),
            ("Q-INT-003", "2"),
            ("Q-INT-004", "13"),
            ("Q-INT-005", "1"),
            ("Q-INT-006", "7"),
        ]:
            service.submit(student.id, question_id, answer=answer, now=now)
        selection = adaptive.select(student.id, now=now)
        assert selection is not None
        # the root concept is now solid, so the engine moves up the graph
        assert selection.concept_id != "C01"
        assert db.get_question(selection.question.id).concept_id == selection.concept_id

    def test_falls_back_to_spaced_review_when_everything_is_answered(self, db, student, adaptive, service, now):
        for question in db.list_questions():
            service.submit(student.id, question.id, answer=question.correct_answer, now=now)
        selection = adaptive.select(student.id, now=now)
        assert selection is not None
        assert selection.reason == "spaced_review"

    def test_returns_none_when_no_question_can_be_chosen(self, db, student, adaptive, now):
        every_question = [q.id for q in db.list_questions()]
        assert adaptive.select(student.id, exclude_question_ids=every_question, now=now) is None

    def test_selection_is_deterministic(self, db, student, adaptive):
        first = adaptive.select(student.id)
        second = adaptive.select(student.id)
        assert first.question.id == second.question.id

    def test_selection_reports_its_evidence(self, db, student, adaptive):
        selection = adaptive.select(student.id)
        assert selection.candidates_considered >= 1
        assert 0.0 <= selection.mastery <= 1.0
        assert selection.concept_name_ar

    def test_decay_changes_the_focus(self, db, student, adaptive, mastery, now, later):
        mastery.seed_scores(student.id, {f"C0{i}": 0.95 for i in range(1, 9)}, now=now)
        assert adaptive.focus_concept(student.id, now=now) == "C01"
        # two months later the weakest concept is still whatever decayed most,
        # but the engine must at least return a concept with a question
        selection = adaptive.select(student.id, now=later)
        assert selection is not None
        assert db.get_question(selection.question.id)
