"""Concept ordering and readiness."""
import pytest

from basira_engine.knowledge_graph import KnowledgeGraph, KnowledgeGraphError
from basira_engine.models import Concept, ConceptRelation


def concept(cid, order=10):
    return Concept(id=cid, slug=cid.lower(), name_ar=cid, name_en=cid, sort_order=order)


class TestGraphShape:
    def test_all_concepts_present(self, graph):
        assert len(graph) == 8
        assert "C08" in graph

    def test_direct_prerequisites(self, graph):
        assert graph.prerequisites("C08") == ["C01", "C06"]
        assert graph.prerequisites("C07") == ["C03", "C06"]
        assert graph.prerequisites("C01") == []

    def test_recursive_prerequisites(self, graph):
        deep = set(graph.prerequisites("C07", recursive=True))
        assert {"C03", "C06", "C01", "C02"} <= deep

    def test_dependents(self, graph):
        assert set(graph.dependents("C04")) == {"C05"}
        assert set(graph.dependents("C01", recursive=True)) == {
            "C02",
            "C03",
            "C04",
            "C05",
            "C06",
            "C07",
            "C08",
        }

    def test_roots_and_depth(self, graph):
        assert graph.is_root("C01")
        assert not graph.is_root("C08")
        assert graph.depth("C01") == 0
        assert graph.depth("C07") == 3

    def test_unknown_concept_raises(self, graph):
        with pytest.raises(KeyError):
            graph.concept("C99")


class TestOrdering:
    def test_prerequisite_always_comes_first(self, graph):
        order = graph.topological_order()
        assert order[0] == "C01"
        for concept_id in order:
            for prereq in graph.prerequisites(concept_id):
                assert order.index(prereq) < order.index(concept_id)

    def test_order_is_stable(self, graph):
        assert graph.topological_order() == graph.topological_order()

    def test_order_index(self, graph):
        assert graph.order_index("C01") == 0
        assert graph.order_index("C08") == 7

    def test_path_to_includes_every_prerequisite(self, graph):
        path = graph.path_to("C08")
        assert path[-1] == "C08"
        for concept_id in path:
            for prereq in graph.prerequisites(concept_id):
                assert prereq in path
                assert path.index(prereq) < path.index(concept_id)

    def test_path_to_a_root_is_itself(self, graph):
        assert graph.path_to("C01") == ["C01"]


class TestReadiness:
    def test_nothing_is_ready_without_mastery(self, graph):
        assert graph.ready_concepts({}) == ["C01"]

    def test_ready_after_prerequisites(self, graph):
        mastery = {"C01": 0.7}
        ready = graph.ready_concepts(mastery)
        assert "C02" in ready
        assert "C06" not in ready  # needs C02 as well

    def test_missing_prerequisites(self, graph):
        assert graph.missing_prerequisites("C08", {"C01": 0.8}) == ["C06"]
        assert graph.missing_prerequisites("C08", {"C01": 0.8, "C06": 0.6}) == []

    def test_is_ready(self, graph):
        assert graph.is_ready("C02", {"C01": 0.5})
        assert not graph.is_ready("C02", {"C01": 0.49})

    def test_custom_threshold(self, graph):
        assert graph.is_ready("C02", {"C01": 0.3}, threshold=0.25)

    def test_dependents_count(self, graph):
        assert graph.dependents_count("C01") == 7


class TestValidation:
    def test_seeded_graph_is_valid(self, graph):
        assert graph.validate() == []

    def test_cycle_is_rejected(self):
        concepts = [concept("A", 1), concept("B", 2)]
        relations = [
            ConceptRelation(concept_id="A", prerequisite_id="B"),
            ConceptRelation(concept_id="B", prerequisite_id="A"),
        ]
        with pytest.raises(KnowledgeGraphError):
            KnowledgeGraph.build(concepts, relations)

    def test_self_prerequisite_is_rejected(self):
        with pytest.raises(KnowledgeGraphError):
            KnowledgeGraph.build(
                [concept("A", 1)], [ConceptRelation(concept_id="A", prerequisite_id="A")]
            )

    def test_unknown_prerequisite_is_rejected(self):
        with pytest.raises(KnowledgeGraphError):
            KnowledgeGraph.build(
                [concept("A", 1)], [ConceptRelation(concept_id="A", prerequisite_id="ZZ")]
            )

    def test_duplicate_ids_are_rejected(self):
        with pytest.raises(KnowledgeGraphError):
            KnowledgeGraph.build([concept("A", 1), concept("A", 2)], [])
