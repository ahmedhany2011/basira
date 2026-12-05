"""The concept graph: which ideas depend on which.

Concepts are keyed by their ``id`` (``C01`` ...). Every method here is pure;
the graph is built once from the database and then reused.
"""
from __future__ import annotations

import heapq
from dataclasses import dataclass
from typing import Iterable

from .models import Concept, ConceptRelation


class KnowledgeGraphError(ValueError):
    pass


@dataclass(frozen=True)
class KnowledgeGraph:
    concepts: dict            # concept id -> Concept
    _prereqs: dict            # concept id -> tuple of prerequisite ids
    _dependents: dict         # concept id -> tuple of dependent ids

    # -- construction ------------------------------------------------------
    @classmethod
    def build(
        cls, concepts: Iterable[Concept], relations: Iterable[ConceptRelation]
    ) -> "KnowledgeGraph":
        concept_map = {c.id: c for c in concepts}
        if len(concept_map) != len(list(concepts)):
            raise KnowledgeGraphError("duplicate concept ids")
        prereqs: dict = {cid: [] for cid in concept_map}
        dependents: dict = {cid: [] for cid in concept_map}
        for relation in relations:
            if relation.concept_id not in concept_map:
                raise KnowledgeGraphError(f"unknown concept in relation: {relation.concept_id}")
            if relation.prerequisite_id not in concept_map:
                raise KnowledgeGraphError(
                    f"unknown prerequisite in relation: {relation.prerequisite_id}"
                )
            if relation.concept_id == relation.prerequisite_id:
                raise KnowledgeGraphError(f"concept {relation.concept_id} requires itself")
            if relation.prerequisite_id not in prereqs[relation.concept_id]:
                prereqs[relation.concept_id].append(relation.prerequisite_id)
                dependents[relation.prerequisite_id].append(relation.concept_id)
        graph = cls(
            concepts=concept_map,
            _prereqs={k: tuple(sorted(v)) for k, v in prereqs.items()},
            _dependents={k: tuple(sorted(v)) for k, v in dependents.items()},
        )
        cycles = graph.cycles()
        if cycles:
            raise KnowledgeGraphError(f"prerequisite cycle: {cycles[0]}")
        return graph

    @classmethod
    def from_db(cls, db) -> "KnowledgeGraph":
        return cls.build(db.list_concepts(), db.list_relations())

    # -- basics ------------------------------------------------------------
    def __len__(self) -> int:
        return len(self.concepts)

    def __contains__(self, concept_id: object) -> bool:
        return concept_id in self.concepts

    def all_ids(self) -> list:
        return [c.id for c in sorted(self.concepts.values(), key=lambda c: (c.sort_order, c.id))]

    def concept(self, concept_id: str) -> Concept:
        try:
            return self.concepts[concept_id]
        except KeyError:
            raise KeyError(f"unknown concept {concept_id}") from None

    def name(self, concept_id: str) -> str:
        return self.concept(concept_id).name_ar

    def prerequisites(self, concept_id: str, recursive: bool = False) -> list:
        direct = list(self._prereqs.get(concept_id, ()))
        if not recursive:
            return direct
        seen: list = []
        stack = list(direct)
        while stack:
            current = stack.pop(0)
            if current in seen:
                continue
            seen.append(current)
            stack.extend(self._prereqs.get(current, ()))
        return seen

    def dependents(self, concept_id: str, recursive: bool = False) -> list:
        direct = list(self._dependents.get(concept_id, ()))
        if not recursive:
            return direct
        seen: list = []
        stack = list(direct)
        while stack:
            current = stack.pop(0)
            if current in seen:
                continue
            seen.append(current)
            stack.extend(self._dependents.get(current, ()))
        return seen

    def is_root(self, concept_id: str) -> bool:
        return not self._prereqs.get(concept_id)

    def depth(self, concept_id: str) -> int:
        """Longest prerequisite chain below a concept (roots are depth 0)."""
        memo: dict = {}

        def walk(node: str, trail: frozenset) -> int:
            if node in memo:
                return memo[node]
            if node in trail:
                raise KnowledgeGraphError("cycle while computing depth")
            parents = self._prereqs.get(node, ())
            value = 0 if not parents else 1 + max(walk(p, trail | {node}) for p in parents)
            memo[node] = value
            return value

        return walk(concept_id, frozenset())

    # -- ordering ----------------------------------------------------------
    def topological_order(self) -> list:
        """Prerequisites before dependents; ties broken by the concept's sort order."""
        indegree = {cid: len(self._prereqs.get(cid, ())) for cid in self.concepts}
        heap = [
            (self.concepts[cid].sort_order, cid)
            for cid, degree in indegree.items()
            if degree == 0
        ]
        heapq.heapify(heap)
        order: list = []
        while heap:
            _, cid = heapq.heappop(heap)
            order.append(cid)
            for dependent in self._dependents.get(cid, ()):
                indegree[dependent] -= 1
                if indegree[dependent] == 0:
                    heapq.heappush(heap, (self.concepts[dependent].sort_order, dependent))
        if len(order) != len(self.concepts):
            raise KnowledgeGraphError("cycle detected while ordering concepts")
        return order

    def order_index(self, concept_id: str) -> int:
        return self.topological_order().index(concept_id)

    def sort_key(self, concept_id: str) -> tuple:
        concept = self.concept(concept_id)
        return (self.depth(concept_id), concept.sort_order, concept_id)

    def path_to(self, concept_id: str) -> list:
        """Every prerequisite needed before a concept, in teaching order."""
        needed = set(self.prerequisites(concept_id, recursive=True)) | {concept_id}
        return [cid for cid in self.topological_order() if cid in needed]

    # -- readiness ---------------------------------------------------------
    def missing_prerequisites(
        self, concept_id: str, mastery: dict, threshold: float = 0.5
    ) -> list:
        return [
            prereq
            for prereq in self.prerequisites(concept_id)
            if float(mastery.get(prereq, 0.0)) < threshold
        ]

    def is_ready(self, concept_id: str, mastery: dict, threshold: float = 0.5) -> bool:
        return not self.missing_prerequisites(concept_id, mastery, threshold)

    def ready_concepts(self, mastery: dict, threshold: float = 0.5) -> list:
        return [
            cid for cid in self.topological_order() if self.is_ready(cid, mastery, threshold)
        ]

    def blocked_by(self, concept_id: str, mastery: dict, threshold: float = 0.5) -> list:
        return self.missing_prerequisites(concept_id, mastery, threshold)

    def dependents_count(self, concept_id: str) -> int:
        return len(self.dependents(concept_id, recursive=True))

    # -- validation --------------------------------------------------------
    def cycles(self) -> list:
        colour: dict = {cid: "white" for cid in self.concepts}
        found: list = []

        def visit(node: str, trail: list) -> None:
            colour[node] = "grey"
            trail.append(node)
            for dependent in self._dependents.get(node, ()):
                if colour[dependent] == "grey":
                    start = trail.index(dependent)
                    found.append(trail[start:] + [dependent])
                elif colour[dependent] == "white":
                    visit(dependent, trail)
            trail.pop()
            colour[node] = "black"

        for cid in self.concepts:
            if colour[cid] == "white":
                visit(cid, [])
        return found

    def validate(self) -> list:
        problems = []
        if self.cycles():
            problems.append("prerequisite graph contains a cycle")
        for cid in self.concepts:
            if not self._prereqs[cid] and not self._dependents[cid]:
                problems.append(f"{cid} is isolated: no prerequisites and no dependents")
        return problems
