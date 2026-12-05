"""Seeding a database from the packaged data."""
import json

import pytest

from basira_engine.db import Database
from basira_engine.seed import (
    load_concepts,
    load_questions,
    load_relations,
    main,
    question_from_dict,
    seed_database,
)


class TestLoaders:
    def test_load_concepts(self):
        assert len(load_concepts()) == 8

    def test_load_relations(self):
        assert len(load_relations()) == 10

    def test_load_questions(self):
        questions = load_questions()
        assert len(questions) == 48
        assert all(q.solution_steps for q in questions)

    def test_question_from_dict_builds_steps_and_traps(self):
        question = question_from_dict(
            {
                "id": "Q-X",
                "concept_id": "C01",
                "prompt_ar": "سؤال",
                "answer_type": "number",
                "correct_answer": "3",
                "solution_steps": [
                    {"text_ar": "خطوة", "value": "3", "traps": [{"value": "4", "code": "sign_error"}]}
                ],
                "traps": [{"value": "5", "code": "rule_application"}],
            }
        )
        assert question.id == "Q-X"
        assert question.solution_steps[0].index == 1
        assert question.solution_steps[0].traps[0].code == "sign_error"
        assert question.traps[0].code == "rule_application"
        assert question.difficulty == 2


class TestSeeding:
    def test_fresh_database_is_seeded(self, tmp_path):
        database = Database(tmp_path / "fresh.sqlite3")
        result = seed_database(database)
        assert result == {"concepts": 8, "relations": 10, "questions": 48, "seeded": True}
        assert database.count_rows("questions") == 48
        database.close()

    def test_second_call_is_a_no_op(self, db):
        result = seed_database(db)
        assert result["seeded"] is False
        assert result["questions"] == 48

    def test_reset_replaces_data(self, db, student, service):
        service.submit(student.id, "Q-INT-001", answer="0")
        assert db.count_rows("attempts") == 1
        seed_database(db, reset=True)
        assert db.count_rows("attempts") == 0
        assert db.count_rows("questions") == 48
        assert db.count_rows("students") == 0

    def test_cli_seeds_a_file(self, tmp_path, capsys):
        target = tmp_path / "cli.sqlite3"
        assert main(["--db", str(target)]) == 0
        out = capsys.readouterr().out
        assert "seeded=True" in out
        assert "questions=48" in out
        database = Database(target)
        assert database.count_rows("concepts") == 8
        database.close()

    def test_cli_force_reseeds(self, tmp_path, capsys):
        target = tmp_path / "cli2.sqlite3"
        main(["--db", str(target)])
        main(["--db", str(target), "--force"])
        out = capsys.readouterr().out
        assert out.count("seeded=True") == 2

    def test_data_files_are_valid_json(self):
        from basira_engine.seed import DATA_DIR

        for path in sorted((DATA_DIR / "questions").glob("*.json")):
            assert isinstance(json.loads(path.read_text(encoding="utf-8")), list)
