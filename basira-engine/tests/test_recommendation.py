"""Learning-path building and regeneration."""
from datetime import timedelta

import pytest


class TestPathShape:
    def test_builds_a_path_for_a_new_student(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now)
        assert path.version == 1
        assert path.status == "active"
        assert len(path.steps) == 6  # max_steps
        assert path.concept_ids == ("C01", "C02", "C03", "C04", "C05", "C06")

    def test_every_step_has_a_reason_and_questions(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now)
        for step in path.steps:
            assert step.reason_code in {
                "not_started",
                "critical_gap",
                "skill_decay",
                "needs_practice",
            }
            assert step.reason_text
            assert step.recommended_questions >= 3
            assert step.question_ids

    def test_question_ids_belong_to_the_concept(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now)
        for step in path.steps:
            for question_id in step.question_ids:
                assert db.get_question(question_id).concept_id == step.concept_id

    def test_question_ids_are_not_repeated_across_steps(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now)
        all_ids = [qid for step in path.steps for qid in step.question_ids]
        assert len(all_ids) == len(set(all_ids))

    def test_prerequisites_come_before_dependents(self, db, student, recommender, graph, now):
        path = recommender.build(student.id, now=now, persist=False)
        order = list(path.concept_ids)
        for concept_id in order:
            for prereq in graph.prerequisites(concept_id):
                if prereq in order:
                    assert order.index(prereq) < order.index(concept_id)

    def test_only_gaps_are_included(self, db, student, recommender, mastery, now):
        mastery.seed_scores(student.id, {"C01": 0.95, "C02": 0.95, "C03": 0.95}, now=now)
        path = recommender.build(student.id, now=now, persist=False)
        assert "C01" not in path.concept_ids
        assert "C02" not in path.concept_ids
        assert "C03" not in path.concept_ids
        assert "C04" in path.concept_ids

    def test_max_steps_is_respected(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now, persist=False, max_steps=2)
        assert len(path.steps) == 2

    def test_positions_are_sequential(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now, persist=False)
        assert [s.position for s in path.steps] == list(range(1, len(path.steps) + 1))


class TestReasons:
    def test_untouched_concept_is_not_started(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now, persist=False, max_steps=1)
        assert path.steps[0].reason_code == "not_started"

    def test_repeated_failure_is_a_critical_gap(self, db, student, recommender, service, now):
        service.submit(student.id, "Q-INT-001", answer="10", now=now)
        path = recommender.build(student.id, now=now, persist=False, max_steps=1)
        assert path.steps[0].concept_id == "C01"
        assert path.steps[0].reason_code == "critical_gap"

    def test_forgetting_is_reported_as_decay(self, db, student, recommender, mastery, now):
        mastery.seed_scores(student.id, {"C01": 0.9}, now=now)
        path = recommender.build(student.id, now=now + timedelta(days=60), persist=False, max_steps=1)
        assert path.steps[0].concept_id == "C01"
        assert path.steps[0].reason_code == "skill_decay"

    def test_partial_mastery_needs_practice(self, db, student, recommender, mastery, now):
        mastery.seed_scores(student.id, {"C01": 0.5}, now=now)
        path = recommender.build(student.id, now=now, persist=False, max_steps=1)
        assert path.steps[0].concept_id == "C01"
        assert path.steps[0].reason_code == "needs_practice"

    def test_no_gaps_gives_an_empty_completed_path(self, db, student, recommender, mastery, now):
        mastery.seed_scores(student.id, {f"C0{i}": 0.9 for i in range(1, 9)}, now=now)
        path = recommender.build(student.id, now=now)
        assert path.steps == ()
        assert path.status == "completed"
        assert recommender.active_path(student.id) is None


class TestRegeneration:
    def test_second_build_gets_a_new_version(self, db, student, recommender, now):
        first = recommender.build(student.id, now=now)
        second = recommender.regenerate(student.id, now=now)
        assert second.version == first.version + 1

    def test_old_path_is_superseded(self, db, student, recommender, now):
        first = recommender.build(student.id, now=now)
        recommender.regenerate(student.id, now=now)
        assert db.get_learning_path(first.id).status == "superseded"

    def test_only_one_active_path_at_a_time(self, db, student, recommender, now):
        recommender.build(student.id, now=now)
        recommender.regenerate(student.id, now=now)
        active = [p for p in db.list_learning_paths(student.id) if p.status == "active"]
        assert len(active) == 1

    def test_active_path_returns_the_newest(self, db, student, recommender, now):
        recommender.build(student.id, now=now)
        second = recommender.regenerate(student.id, now=now)
        loaded = recommender.active_path(student.id)
        assert loaded is not None
        assert loaded.id == second.id
        assert loaded.version == second.version

    def test_path_changes_after_progress(self, db, student, recommender, service, mastery, now):
        first = recommender.build(student.id, now=now)
        for question_id, answer in [
            ("Q-INT-001", "0"),
            ("Q-INT-002", "2"),
            ("Q-INT-003", "2"),
        ]:
            service.submit(student.id, question_id, answer=answer, now=now)
        second = recommender.regenerate(student.id, now=now)
        assert second.version == first.version + 1
        assert "C01" in first.concept_ids
        # three correct answers lift the concept out of the gap list
        assert mastery.get(student.id, "C01", now=now) > 0.5
        assert "C01" not in second.concept_ids


class TestPersistence:
    def test_recommendations_are_stored(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now)
        rows = db.list_recommendations(path.id)
        assert len(rows) == len(path.steps)
        assert [row.position for row in rows] == [step.position for step in path.steps]
        assert [row.concept_id for row in rows] == list(path.concept_ids)
        assert tuple(rows[0].question_ids) == path.steps[0].question_ids

    def test_loaded_path_matches_the_built_one(self, db, student, recommender, now):
        built = recommender.build(student.id, now=now)
        loaded = recommender.load(built.id)
        assert loaded.concept_ids == built.concept_ids
        assert loaded.version == built.version
        assert [s.reason_code for s in loaded.steps] == [s.reason_code for s in built.steps]

    def test_recommendation_status_can_change(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now)
        rows = db.list_recommendations(path.id)
        db.update_recommendation_status(rows[0].id, "done")
        assert db.list_recommendations(path.id)[0].status == "done"

    def test_duplicate_position_is_rejected(self, db, student, recommender, now):
        import sqlite3

        path = recommender.build(student.id, now=now)
        with pytest.raises(sqlite3.IntegrityError):
            db.create_recommendation(
                path_id=path.id,
                position=1,
                concept_id="C01",
                reason_code="not_started",
            )


class TestPresentation:
    def test_render_lists_each_step(self, db, student, recommender, now):
        path = recommender.build(student.id, now=now)
        text = recommender.render(path)
        assert "خطة التعلّم" in text
        for step in path.steps:
            assert step.concept_name_ar in text
        assert text.count("\n") == len(path.steps)

    def test_render_of_an_empty_path(self, db, student, recommender, mastery, now):
        mastery.seed_scores(student.id, {f"C0{i}": 0.9 for i in range(1, 9)}, now=now)
        path = recommender.build(student.id, now=now)
        assert "لا توجد فجوات" in recommender.render(path)
