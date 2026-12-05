"""Every error code must be reachable, and confidence must stay honest."""
import pytest

from basira_engine.answer_analyzer import AnswerAnalyzer
from basira_engine.error_classifier import (
    CODE_PRIORITY,
    ClassificationContext,
    ErrorClassifier,
)
from basira_engine.models import ERROR_CODES, Submission


@pytest.fixture
def analyzer():
    return AnswerAnalyzer()


@pytest.fixture
def classifier():
    return ErrorClassifier()


def diagnose(db, analyzer, classifier, question_id, answer, steps=(), context=None):
    question = db.get_question(question_id)
    analysis = analyzer.analyze(question, Submission.build(answer, steps=steps))
    return analysis, classifier.classify(analysis, question, context)


class TestCodes:
    def test_all_seven_codes_exist(self):
        assert len(ERROR_CODES) == 7
        assert set(ERROR_CODES) == {
            "concept_misunderstanding",
            "rule_application",
            "arithmetic_slip",
            "order_of_operations",
            "sign_error",
            "prerequisite_gap",
            "undetermined",
        }

    def test_correct_answer_produces_nothing(self, db, analyzer, classifier):
        _, result = diagnose(db, analyzer, classifier, "Q-OOO-001", "18")
        assert result.diagnoses == ()
        assert result.primary is None

    def test_order_of_operations_from_left_to_right(self, db, analyzer, classifier):
        _, result = diagnose(db, analyzer, classifier, "Q-OOO-001", "50")
        assert result.primary.code == "order_of_operations"
        assert result.primary.confidence == pytest.approx(0.9)
        assert result.primary.source in {"answer_trap", "left_to_right"}

    def test_sign_error(self, db, analyzer, classifier):
        _, result = diagnose(db, analyzer, classifier, "Q-POW-002", "-9")
        assert result.primary.code == "sign_error"
        assert result.primary.confidence == pytest.approx(0.85)

    def test_rule_application(self, db, analyzer, classifier):
        _, result = diagnose(db, analyzer, classifier, "Q-ALG-002", "8x+2")
        assert result.primary.code == "rule_application"

    def test_concept_misunderstanding(self, db, analyzer, classifier):
        _, result = diagnose(db, analyzer, classifier, "Q-ALG-001", "6")
        assert result.primary.code == "concept_misunderstanding"
        assert result.primary.confidence == pytest.approx(0.8)

    def test_arithmetic_slip(self, db, analyzer, classifier):
        _, result = diagnose(db, analyzer, classifier, "Q-INT-001", "1")
        assert result.primary.code == "arithmetic_slip"

    def test_undetermined_when_nothing_matches(self, db, analyzer, classifier):
        _, result = diagnose(db, analyzer, classifier, "Q-ALG-001", "7x")
        assert result.primary.code == "undetermined"
        assert 0.0 <= result.primary.confidence <= 1.0

    def test_undetermined_for_blank(self, db, analyzer, classifier):
        analysis, result = diagnose(db, analyzer, classifier, "Q-LIN-001", "")
        assert analysis.blank
        assert result.codes == ("undetermined",)

    def test_undetermined_for_unparseable(self, db, analyzer, classifier):
        _, result = diagnose(db, analyzer, classifier, "Q-LIN-001", "لا أعرف")
        assert result.codes == ("undetermined",)


class TestConfidence:
    def test_step_trap_raises_confidence(self, db, analyzer, classifier):
        _, result = diagnose(
            db, analyzer, classifier, "Q-INT-002", "-22", steps=[(1, "12"), (2, "-10"), (3, "22")]
        )
        sign = result.get("sign_error")
        assert sign is not None
        assert sign.confidence > 0.85

    def test_confidences_are_probabilities(self, db, analyzer, classifier):
        for question_id, answer in [
            ("Q-OOO-001", "50"),
            ("Q-POW-002", "-9"),
            ("Q-ALG-001", "6"),
            ("Q-FRC-001", "2/5"),
            ("Q-LIN-001", "9"),
        ]:
            _, result = diagnose(db, analyzer, classifier, question_id, answer)
            for diagnosis in result.diagnoses:
                assert 0.0 <= diagnosis.confidence <= 1.0

    def test_primary_is_the_highest_confidence(self, db, analyzer, classifier):
        _, result = diagnose(
            db, analyzer, classifier, "Q-INT-002", "-22", steps=[(1, "12"), (2, "-10"), (3, "22")]
        )
        assert result.primary.confidence == max(d.confidence for d in result.diagnoses)

    def test_tie_break_order(self):
        assert CODE_PRIORITY.index("order_of_operations") < CODE_PRIORITY.index("undetermined")

    def test_at_most_three_records(self, db, analyzer, classifier):
        context = ClassificationContext(
            mastery={"C01": 0.1, "C02": 0.5}, prerequisites=("C01",), concept_error_streak=4
        )
        _, result = diagnose(db, analyzer, classifier, "Q-OOO-002", "14", context=context)
        assert 1 <= len(result.diagnoses) <= 3

    def test_codes_are_unique(self, db, analyzer, classifier):
        context = ClassificationContext(
            mastery={"C01": 0.1, "C02": 0.5}, prerequisites=("C01",), concept_error_streak=4
        )
        _, result = diagnose(db, analyzer, classifier, "Q-OOO-002", "14", context=context)
        assert len(set(result.codes)) == len(result.codes)


class TestContext:
    def test_streak_raises_concept_misunderstanding(self, db, analyzer, classifier):
        context = ClassificationContext(concept_error_streak=3)
        _, result = diagnose(db, analyzer, classifier, "Q-ALG-001", "7x", context=context)
        assert "concept_misunderstanding" in result.codes

    def test_no_streak_below_threshold(self, db, analyzer, classifier):
        context = ClassificationContext(concept_error_streak=2)
        _, result = diagnose(db, analyzer, classifier, "Q-ALG-001", "7x", context=context)
        assert "concept_misunderstanding" not in result.codes

    def test_prerequisite_gap_reported(self, db, analyzer, classifier):
        context = ClassificationContext(mastery={"C01": 0.2, "C02": 0.6}, prerequisites=("C01",))
        _, result = diagnose(db, analyzer, classifier, "Q-OOO-002", "14", context=context)
        gap = result.get("prerequisite_gap")
        assert gap is not None
        assert 0.5 <= gap.confidence <= 0.62
        assert "C01" in gap.note

    def test_no_prerequisite_gap_when_topic_is_new(self, db, analyzer, classifier):
        context = ClassificationContext(mastery={"C01": 0.2, "C02": 0.0}, prerequisites=("C01",))
        _, result = diagnose(db, analyzer, classifier, "Q-OOO-002", "14", context=context)
        assert "prerequisite_gap" not in result.codes

    def test_no_prerequisite_gap_when_foundation_is_solid(self, db, analyzer, classifier):
        context = ClassificationContext(mastery={"C01": 0.8, "C02": 0.6}, prerequisites=("C01",))
        _, result = diagnose(db, analyzer, classifier, "Q-OOO-002", "14", context=context)
        assert "prerequisite_gap" not in result.codes

    def test_specific_code_outranks_prerequisite_gap(self, db, analyzer, classifier):
        context = ClassificationContext(mastery={"C01": 0.2, "C02": 0.6}, prerequisites=("C01",))
        _, result = diagnose(db, analyzer, classifier, "Q-OOO-002", "14", context=context)
        assert result.primary.code == "rule_application"


class TestContract:
    def test_returns_classification_object(self, db, analyzer, classifier):
        question = db.get_question("Q-INT-001")
        analysis = analyzer.analyze(question, Submission.build("10"))
        result = classifier.classify(analysis, question)
        assert result.primary is not None
        assert result.primary.label_ar
        assert result.primary.to_dict()["code"] == result.primary.code

    def test_classifier_is_deterministic(self, db, analyzer, classifier):
        question = db.get_question("Q-INT-003")
        analysis = analyzer.analyze(question, Submission.build("20"))
        first = classifier.classify(analysis, question)
        second = classifier.classify(analysis, question)
        assert [d.to_dict() for d in first.diagnoses] == [d.to_dict() for d in second.diagnoses]
