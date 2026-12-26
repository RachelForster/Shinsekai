"""Pure rules for narrowing running work when authorized folders change."""

from __future__ import annotations

import os

from core.agent.permissions.authorization_scope import intersect_roots, narrows, next_revision

BASE = os.path.abspath(os.sep + "work")
X = os.path.join(BASE, "x")
Y = os.path.join(BASE, "y")
X_SUB = os.path.join(X, "sub")


def test_intersection_keeps_only_paths_covered_by_both():
    assert intersect_roots([X, Y], [X]) == (X,)
    assert intersect_roots([X], [X_SUB]) == (X_SUB,)  # Narrowed to a subfolder.
    assert intersect_roots([X_SUB], [X]) == (X_SUB,)  # Widening never adds.
    assert intersect_roots([X], [Y]) == ()
    assert intersect_roots([X], []) == ()
    assert intersect_roots([], [X]) == ()


def test_only_a_loss_of_coverage_is_a_revocation():
    assert narrows([X], [])
    assert narrows([X, Y], [X])
    assert narrows([X], [X_SUB])
    assert not narrows([X_SUB], [X])
    assert not narrows([X], [X, Y])
    assert not narrows([], [X])


def test_revision_advances_on_revocation_only():
    assert next_revision([X], 3, [X, Y]) == 3
    assert next_revision([X, Y], 3, [Y]) == 4
