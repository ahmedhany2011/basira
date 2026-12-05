import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from basira_engine import (  # noqa: E402
    AdaptiveEngine,
    AssessmentService,
    Database,
    KnowledgeGraph,
    MasteryEngine,
    RecommendationEngine,
    seed_database,
)

NOW = datetime(2026, 12, 1, 9, 0, tzinfo=timezone.utc)


@pytest.fixture
def now():
    return NOW


@pytest.fixture
def db(tmp_path):
    database = Database(tmp_path / "basira.sqlite3")
    seed_database(database)
    yield database
    database.close()


@pytest.fixture
def student(db):
    return db.create_student("S-0001", "أحمد", now=NOW)


@pytest.fixture
def graph(db):
    return KnowledgeGraph.from_db(db)


@pytest.fixture
def mastery(db):
    return MasteryEngine(db)


@pytest.fixture
def service(db, graph, mastery):
    return AssessmentService(db, graph=graph, mastery=mastery)


@pytest.fixture
def adaptive(db, graph, mastery):
    return AdaptiveEngine(db, graph=graph, mastery=mastery)


@pytest.fixture
def recommender(db, graph, mastery, adaptive):
    return RecommendationEngine(db, graph=graph, mastery=mastery, adaptive=adaptive)


@pytest.fixture
def later():
    return NOW + timedelta(days=30)
