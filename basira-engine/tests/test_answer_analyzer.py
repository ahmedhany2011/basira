"""Step-level analysis of a single submission."""
import pytest

from basira_engine.answer_analyzer import AnswerAnalyzer, AnalyzerConfig
from basira_engine.models import Submission


@pytest.fixture
def analyzer():
    return AnswerAnalyzer()


class TestCorrectness:
    def test_correct_answer(self, db, analyzer):
        question = db.get_question("Q-OOO-001")
        analysis = analyzer.analyze(question, Submission.build("18"))
        assert analysis.is_correct
        assert analysis.blank is False
        assert analysis.parse_error is None

    def test_wrong_answer(self, db, analyzer):
        question = db.get_question("Q-OOO-001")
        analysis = analyzer.analyze(question, Submission.build("50"))
        assert not analysis.is_correct
        assert analysis.normalized_answer == "50"

    def test_equivalent_fraction_accepted(self, db, analyzer):
        question = db.get_question("Q-FRC-003")
        assert analyzer.analyze(question, Submission.build("6/4")).is_correct

    def test_expression_order_does_not_matter(self, db, analyzer):
        question = db.get_question("Q-ALG-002")
        assert analyzer.analyze(question, Submission.build("-7+8x")).is_correct

    def test_expression_normalised_for_display(self, db, analyzer):
        question = db.get_question("Q-ALG-002")
        analysis = analyzer.analyze(question, Submission.build("8x-7"))
        assert analysis.normalized_answer == "8x - 7"

    def test_power_answer(self, db, analyzer):
        question = db.get_question("Q-EXP-001")
        assert analyzer.analyze(question, Submission.build("a^7")).is_correct
        assert not analyzer.analyze(question, Submission.build("a^12")).is_correct

    def test_choice_answer_by_text(self, db, analyzer):
        question = db.get_question("Q-AFR-004")
        assert analyzer.analyze(question, Submission.build("3/(2x)")).is_correct
        assert not analyzer.analyze(question, Submission.build("a")).is_correct


class TestSteps:
    def test_correct_steps(self, db, analyzer):
        question = db.get_question("Q-OOO-001")
        analysis = analyzer.analyze(question, Submission.build("18", steps=[(1, "10"), (2, "18")]))
        assert [c.ok for c in analysis.step_checks] == [True, True]
        assert analysis.first_error_step is None

    def test_wrong_step_is_located(self, db, analyzer):
        question = db.get_question("Q-OOO-001")
        analysis = analyzer.analyze(question, Submission.build("18", steps=[(1, "16"), (2, "18")]))
        assert analysis.step_checks[0].ok is False
        assert analysis.step_checks[1].ok is True
        assert analysis.first_error_step == 1

    def test_missing_step_is_not_judged(self, db, analyzer):
        question = db.get_question("Q-OOO-003")
        analysis = analyzer.analyze(question, Submission.build("39", steps=[(1, "3")]))
        assert analysis.step_checks[0].ok is True
        assert analysis.step_checks[1].ok is None
        assert analysis.step_checks[1].submitted is None

    def test_unparseable_step_is_not_judged(self, db, analyzer):
        question = db.get_question("Q-OOO-001")
        analysis = analyzer.analyze(question, Submission.build("18", steps=[(1, "لا أدري")]))
        assert analysis.step_checks[0].ok is None

    def test_step_count_matches_question(self, db, analyzer):
        question = db.get_question("Q-LIN-003")
        analysis = analyzer.analyze(question, Submission.build("7"))
        assert len(analysis.step_checks) == len(question.solution_steps)


class TestSignals:
    def test_sign_flip(self, db, analyzer):
        question = db.get_question("Q-POW-002")
        analysis = analyzer.analyze(question, Submission.build("-9"))
        assert analysis.signals["sign_flip"] is True

    def test_near_miss(self, db, analyzer):
        question = db.get_question("Q-INT-001")
        analysis = analyzer.analyze(question, Submission.build("1"))
        assert analysis.signals["near_miss"] is True

    def test_not_near_miss_for_far_values(self, db, analyzer):
        question = db.get_question("Q-INT-001")
        analysis = analyzer.analyze(question, Submission.build("40"))
        assert analysis.signals["near_miss"] is False

    def test_left_to_right_detected(self, db, analyzer):
        question = db.get_question("Q-OOO-001")
        analysis = analyzer.analyze(question, Submission.build("50"))
        assert analysis.signals["left_to_right"] is True

    def test_left_to_right_not_flagged_for_correct_answers(self, db, analyzer):
        question = db.get_question("Q-OOO-001")
        analysis = analyzer.analyze(question, Submission.build("18"))
        assert analysis.signals["left_to_right"] is False

    def test_unreduced_fraction_flagged_but_correct(self, db, analyzer):
        question = db.get_question("Q-FRC-003")
        analysis = analyzer.analyze(question, Submission.build("18/12"))
        assert analysis.is_correct
        assert analysis.signals["unreduced_fraction"] is True

    def test_blank_submission(self, db, analyzer):
        question = db.get_question("Q-LIN-001")
        analysis = analyzer.analyze(question, Submission.build())
        assert analysis.blank is True
        assert analysis.is_correct is False

    def test_unparseable_answer(self, db, analyzer):
        question = db.get_question("Q-LIN-001")
        analysis = analyzer.analyze(question, Submission.build("؟؟"))
        assert analysis.parse_error is not None
        assert analysis.is_correct is False

    def test_custom_near_miss_window(self, db):
        analyzer = AnswerAnalyzer(AnalyzerConfig(near_miss_window=0))
        question = db.get_question("Q-INT-001")
        analysis = analyzer.analyze(question, Submission.build("1"))
        assert analysis.signals["near_miss"] is False


class TestTrapMatching:
    def test_answer_trap(self, db, analyzer):
        question = db.get_question("Q-ALG-002")
        analysis = analyzer.analyze(question, Submission.build("8x+2"))
        codes = [hit["code"] for hit in analysis.traps_hit]
        assert "rule_application" in codes
        assert all(hit["source"] == "answer_trap" for hit in analysis.traps_hit)

    def test_step_trap(self, db, analyzer):
        question = db.get_question("Q-INT-002")
        analysis = analyzer.analyze(
            question, Submission.build("-22", steps=[(1, "12"), (2, "-10"), (3, "22")])
        )
        step_hits = [hit for hit in analysis.traps_hit if hit["source"] == "step_trap"]
        assert step_hits
        assert step_hits[0]["step_index"] == 3
        assert step_hits[0]["code"] == "sign_error"

    def test_no_traps_for_correct_answer(self, db, analyzer):
        question = db.get_question("Q-ALG-002")
        analysis = analyzer.analyze(question, Submission.build("8x-7"))
        assert analysis.traps_hit == ()
