"""The seeded content has to be internally consistent before anything uses it."""
from collections import Counter

import pytest

from basira_engine.answers import AnswerParseError, parse_answer
from basira_engine.models import ERROR_CODES
from basira_engine.seed import load_concepts, load_questions, load_relations


@pytest.fixture(scope="module")
def concepts():
    return load_concepts()


@pytest.fixture(scope="module")
def relations():
    return load_relations()


@pytest.fixture(scope="module")
def questions():
    return load_questions()


class TestConcepts:
    def test_eight_concepts(self, concepts):
        assert len(concepts) == 8

    def test_required_topics_present(self, concepts):
        slugs = {c.slug for c in concepts}
        assert slugs == {
            "integer_operations",
            "order_of_operations",
            "fractions",
            "powers",
            "exponent_laws",
            "algebraic_expressions",
            "algebraic_fractions",
            "linear_equations",
        }

    def test_ids_and_slugs_unique(self, concepts):
        assert len({c.id for c in concepts}) == len(concepts)
        assert len({c.slug for c in concepts}) == len(concepts)

    def test_every_concept_has_arabic_name(self, concepts):
        for concept in concepts:
            assert concept.name_ar.strip()
            assert concept.name_en.strip()
            assert concept.description_ar.strip()

    def test_difficulty_in_range(self, concepts):
        assert all(1 <= c.difficulty <= 3 for c in concepts)


class TestRelations:
    def test_relations_exist(self, relations):
        assert len(relations) >= 8

    def test_relations_reference_known_concepts(self, concepts, relations):
        ids = {c.id for c in concepts}
        for relation in relations:
            assert relation.concept_id in ids
            assert relation.prerequisite_id in ids

    def test_no_self_reference(self, relations):
        assert all(r.concept_id != r.prerequisite_id for r in relations)

    def test_strength_in_range(self, relations):
        assert all(0 < r.strength <= 1 for r in relations)

    def test_no_duplicate_edges(self, relations):
        pairs = [(r.concept_id, r.prerequisite_id) for r in relations]
        assert len(pairs) == len(set(pairs))

    def test_every_concept_is_connected(self, concepts, relations):
        connected = set()
        for relation in relations:
            connected.add(relation.concept_id)
            connected.add(relation.prerequisite_id)
        assert connected == {c.id for c in concepts}


class TestQuestions:
    def test_at_least_forty_questions(self, questions):
        assert len(questions) >= 40
        assert len(questions) == 48

    def test_ids_unique(self, questions):
        assert len({q.id for q in questions}) == len(questions)

    def test_every_concept_has_questions(self, questions):
        counts = Counter(q.concept_id for q in questions)
        assert set(counts) == {f"C0{i}" for i in range(1, 9)}
        assert min(counts.values()) >= 4

    def test_every_concept_has_three_difficulties(self, questions):
        by_concept: dict = {}
        for question in questions:
            by_concept.setdefault(question.concept_id, set()).add(question.difficulty)
        for concept_id, levels in by_concept.items():
            assert levels == {1, 2, 3}, concept_id

    def test_answer_types_known(self, questions):
        allowed = {"number", "fraction", "expression", "power", "choice"}
        assert {q.answer_type for q in questions} <= allowed

    def test_correct_answers_parse(self, questions):
        for question in questions:
            try:
                parse_answer(question.correct_answer, question.answer_type, question.options)
            except AnswerParseError as exc:  # pragma: no cover - failure path
                pytest.fail(f"{question.id}: {exc}")

    def test_choice_questions_have_options(self, questions):
        for question in questions:
            if question.answer_type == "choice":
                assert len(question.options) >= 3, question.id
                keys = {o["key"] for o in question.options}
                assert question.correct_answer in keys, question.id

    def test_every_question_has_a_prompt_and_hint(self, questions):
        for question in questions:
            assert question.prompt_ar.strip()
            assert question.hint_ar.strip()

    def test_every_question_has_solution_steps(self, questions):
        for question in questions:
            assert len(question.solution_steps) >= 1, question.id
            indexes = [step.index for step in question.solution_steps]
            assert indexes == list(range(1, len(indexes) + 1)), question.id
            assert all(step.text_ar.strip() for step in question.solution_steps), question.id

    def test_step_values_parse(self, questions):
        for question in questions:
            for step in question.solution_steps:
                if step.value is None:
                    continue
                try:
                    parse_answer(step.value, step.answer_type, question.options)
                except AnswerParseError as exc:  # pragma: no cover - failure path
                    pytest.fail(f"{question.id} step {step.index}: {exc}")

    def test_traps_use_known_error_codes(self, questions):
        for question in questions:
            for trap in question.traps:
                assert trap.code in ERROR_CODES, (question.id, trap.code)
            for step in question.solution_steps:
                for trap in step.traps:
                    assert trap.code in ERROR_CODES, (question.id, step.index)

    def test_trap_values_parse_and_differ_from_answer(self, questions):
        from basira_engine.answers import equivalent

        for question in questions:
            expected = parse_answer(question.correct_answer, question.answer_type, question.options)
            for trap in question.traps:
                parsed = parse_answer(
                    trap.value, trap.answer_type or question.answer_type, question.options
                )
                assert not equivalent(parsed, expected), (question.id, trap.value)

    def test_trap_confidences_in_range(self, questions):
        for question in questions:
            for trap in question.traps:
                if trap.confidence is not None:
                    assert 0.0 <= trap.confidence <= 1.0

    def test_at_least_half_the_questions_carry_a_trap(self, questions):
        with_traps = [q for q in questions if q.traps]
        assert len(with_traps) >= len(questions) // 2


class TestSeededDatabase:
    def test_counts(self, db):
        assert db.count_rows("concepts") == 8
        assert db.count_rows("concept_relations") == 10
        assert db.count_rows("questions") == 48
        assert db.count_rows("question_concepts") == 48

    def test_every_question_links_to_its_primary_concept(self, db):
        rows = db.list_question_concepts()
        primaries = [r for r in rows if r["is_primary"]]
        assert len(primaries) == 48
        for row in primaries:
            question = db.get_question(row["question_id"])
            assert question.concept_id == row["concept_id"]

    def test_question_json_round_trips_through_sqlite(self, db):
        question = db.get_question("Q-AFR-004")
        assert question.answer_type == "choice"
        assert len(question.options) == 4
        assert len(question.solution_steps) == 2
        assert question.traps[0].code == "concept_misunderstanding"

    def test_schema_has_every_expected_table(self, db):
        expected = {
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
        }
        assert expected <= set(db.table_names())
