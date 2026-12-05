"""Mastery scoring and forgetting."""
from datetime import timedelta

import pytest

from basira_engine.db import to_iso
from basira_engine.mastery_engine import (
    MasteryEngine,
    apply_decay,
    decay_factor,
    learning_rate,
    level_for,
    updated_score,
)


class TestScoreMath:
    def test_correct_answer_raises_score(self):
        assert updated_score(0.0, True, difficulty=1) == pytest.approx(0.35)

    def test_difficulty_moves_the_score_more(self):
        easy = updated_score(0.0, True, difficulty=1)
        hard = updated_score(0.0, True, difficulty=3)
        assert hard > easy

    def test_wrong_answer_lowers_score(self):
        assert updated_score(0.6, False, difficulty=2) < 0.6

    def test_score_stays_in_range(self):
        assert 0.0 <= updated_score(0.99, True) <= 1.0
        assert 0.0 <= updated_score(0.01, False) <= 1.0

    def test_learning_rate_shrinks_with_attempts(self):
        assert learning_rate(0) > learning_rate(10) > learning_rate(30)
        assert learning_rate(1000) == pytest.approx(0.12 * 1.15)

    def test_learning_rate_is_capped(self):
        assert learning_rate(0, difficulty=3) <= 0.60

    def test_many_correct_answers_converge_upwards(self):
        score = 0.0
        for attempt in range(20):
            score = updated_score(score, True, difficulty=2, attempts=attempt)
        assert score > 0.95

    def test_many_wrong_answers_converge_downwards(self):
        score = 1.0
        for attempt in range(20):
            score = updated_score(score, False, difficulty=2, attempts=attempt)
        assert score < 0.05


class TestDecay:
    def test_no_decay_within_the_same_moment(self):
        assert decay_factor(0) == 1.0

    def test_half_life(self):
        assert decay_factor(21) == pytest.approx(0.5)
        assert decay_factor(42) == pytest.approx(0.25)

    def test_negative_days_do_not_grow_the_score(self):
        assert decay_factor(-5) == 1.0

    def test_apply_decay_uses_last_practice(self, now):
        later = now + timedelta(days=21)
        assert apply_decay(0.8, now, later) == pytest.approx(0.4)

    def test_apply_decay_without_history(self, now):
        assert apply_decay(0.8, None, now) == 0.8

    def test_custom_half_life(self, now):
        later = now + timedelta(days=10)
        assert apply_decay(1.0, now, later, half_life_days=10) == pytest.approx(0.5)


class TestLevels:
    @pytest.mark.parametrize(
        "score,level",
        [
            (0.0, "weak"),
            (0.39, "weak"),
            (0.40, "developing"),
            (0.59, "developing"),
            (0.60, "proficient"),
            (0.84, "proficient"),
            (0.85, "mastered"),
            (1.0, "mastered"),
        ],
    )
    def test_bands(self, score, level):
        assert level_for(score) == level


class TestDatabaseBacked:
    def test_record_creates_row(self, db, student, mastery, now):
        before, after = mastery.record(student.id, "C01", correct=True, difficulty=1, now=now)
        assert before == 0.0
        assert after == pytest.approx(0.35)
        detail = mastery.detail(student.id, "C01", now=now)
        assert detail.attempts == 1
        assert detail.correct == 1
        assert detail.level == "weak"

    def test_counters_accumulate(self, db, student, mastery, now):
        mastery.record(student.id, "C01", correct=True, difficulty=1, now=now)
        mastery.record(student.id, "C01", correct=False, difficulty=2, now=now)
        mastery.record(student.id, "C01", correct=True, difficulty=2, now=now)
        detail = mastery.detail(student.id, "C01", now=now)
        assert (detail.attempts, detail.correct) == (3, 2)

    def test_wrong_answer_after_right_lowers_the_score(self, db, student, mastery, now):
        _, first = mastery.record(student.id, "C02", correct=True, difficulty=2, now=now)
        _, second = mastery.record(student.id, "C02", correct=False, difficulty=2, now=now)
        assert second < first

    def test_score_decays_on_read(self, db, student, mastery, now):
        db.upsert_mastery(student.id, "C01", 0.8, 3, 3, to_iso(now), now=now)
        assert mastery.get(student.id, "C01", now=now) == pytest.approx(0.8)
        assert mastery.get(student.id, "C01", now=now + timedelta(days=21)) == pytest.approx(0.4)

    def test_decayed_flag(self, db, student, mastery, now):
        db.upsert_mastery(student.id, "C01", 0.8, 3, 3, to_iso(now), now=now)
        detail = mastery.detail(student.id, "C01", now=now + timedelta(days=30))
        assert detail.decayed is True
        assert detail.stored_score == pytest.approx(0.8)

    def test_unknown_concept_reads_zero(self, db, student, mastery, now):
        detail = mastery.detail(student.id, "C08", now=now)
        assert detail.score == 0.0
        assert detail.attempts == 0

    def test_get_all_covers_every_concept(self, db, student, mastery, now):
        scores = mastery.get_all(student.id, now=now)
        assert len(scores) == 8
        assert set(scores.values()) == {0.0}

    def test_summary_is_sorted_weakest_first(self, db, student, mastery, now):
        db.upsert_mastery(student.id, "C01", 0.9, 3, 3, to_iso(now), now=now)
        db.upsert_mastery(student.id, "C02", 0.2, 3, 1, to_iso(now), now=now)
        summary = mastery.summary(student.id, now=now)
        assert summary[0].concept_id != "C01"
        assert summary[-1].concept_id == "C01"

    def test_weakest_limits_results(self, db, student, mastery, now):
        assert len(mastery.weakest(student.id, limit=3, now=now)) == 3

    def test_seed_scores_helper(self, db, student, mastery, now):
        mastery.seed_scores(student.id, {"C03": 0.55}, now=now)
        assert mastery.get(student.id, "C03", now=now) == pytest.approx(0.55)

    def test_new_engine_reads_the_same_rows(self, db, student, mastery, now):
        mastery.record(student.id, "C04", correct=True, difficulty=1, now=now)
        fresh = MasteryEngine(db)
        assert fresh.get(student.id, "C04", now=now) == pytest.approx(0.35)
