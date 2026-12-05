"""BASIRA engine: mistake analysis and adaptive practice for Arabic maths.

A pure-Python package that sits behind the BASIRA front end. Nothing here
talks to a network or a UI; every entry point takes plain data and returns
plain data.
"""
from .adaptive_engine import AdaptiveEngine, Selection
from .answer_analyzer import AnswerAnalyzer
from .answers import AnswerParseError, parse_answer
from .assessment import AssessmentService, AttemptResult
from .db import Database
from .error_classifier import ClassificationContext, ErrorClassifier
from .knowledge_graph import KnowledgeGraph, KnowledgeGraphError
from .mastery_engine import MasteryEngine, MasteryDetail, level_for, updated_score
from .models import ERROR_CODES, Analysis, Classification, Diagnosis, Question
from .recommendation import LearningPath, PathStep, RecommendationEngine

__version__ = "1.0.0"


def __getattr__(name: str):
    """Load the seeder lazily so ``python -m basira_engine.seed`` stays clean."""
    if name == "seed_database":
        from .seed import seed_database

        return seed_database
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")

__all__ = [
    "AdaptiveEngine",
    "Analysis",
    "AnswerAnalyzer",
    "AnswerParseError",
    "AssessmentService",
    "AttemptResult",
    "Classification",
    "ClassificationContext",
    "Database",
    "Diagnosis",
    "ERROR_CODES",
    "ErrorClassifier",
    "KnowledgeGraph",
    "KnowledgeGraphError",
    "LearningPath",
    "MasteryDetail",
    "MasteryEngine",
    "PathStep",
    "Question",
    "RecommendationEngine",
    "Selection",
    "level_for",
    "parse_answer",
    "seed_database",
    "updated_score",
]
