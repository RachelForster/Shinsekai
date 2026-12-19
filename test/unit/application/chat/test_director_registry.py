"""The director's registry finds its built-in inputs and outputs and refuses a clash."""

from __future__ import annotations

from pathlib import Path
import sys
import textwrap

import pytest

from application.chat.dialog_media.director import (
    DirectorInput,
    DirectorOutput,
    director_inputs,
    director_outputs,
)
from application.chat.dialog_media.director.registry import discover

pytestmark = pytest.mark.unit


def test_the_built_in_outputs_and_inputs_are_found_in_order() -> None:
    assert [output.output_id for output in director_outputs()] == ["tone", "motion", "expression", "mood"]
    assert [item.input_id for item in director_inputs()] == [
        "recent_dialogue",
        "character_state",
        "previous_performance",
    ]
    assert director_outputs() is director_outputs()  # found once


def test_only_the_voice_cue_serves_novel_lines_and_needs_words() -> None:
    by_id = {output.output_id: output for output in director_outputs()}

    assert {key for key, output in by_id.items() if output.serves_scripted_lines} == {"tone"}
    assert {key for key, output in by_id.items() if output.needs_speech} == {"tone"}
    assert {key for key, output in by_id.items() if not output.triggers_request} == {"mood"}


def _package(tmp_path: Path, name: str, modules: dict[str, str]) -> str:
    root = tmp_path / name
    root.mkdir()
    (root / "__init__.py").write_text("", encoding="utf-8")
    for module, source in modules.items():
        (root / f"{module}.py").write_text(textwrap.dedent(source), encoding="utf-8")
    return name


_OUTPUT = """
from application.chat.dialog_media.director.registry import DirectorOutput, director_output

@director_output
class {cls}(DirectorOutput):
    output_id = "{output_id}"
    order = {order}

    def ask(self, line):
        return None

    def apply(self, ask, answer, message, speech):
        return {{}}
"""


@pytest.fixture
def importable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.syspath_prepend(str(tmp_path))
    yield tmp_path
    for name in [name for name in sys.modules if name.startswith("director_fake_")]:
        del sys.modules[name]


def test_a_new_output_is_one_module_and_takes_its_place_by_order(importable: Path) -> None:
    package = _package(
        importable,
        "director_fake_ordered",
        {
            "late": _OUTPUT.format(cls="Late", output_id="mood", order=60),
            "early": _OUTPUT.format(cls="Early", output_id="tone", order=10),
        },
    )

    found = discover(package, DirectorOutput, "__shinsekai_director_output__", "output_id")

    assert [output.output_id for output in found] == ["tone", "mood"]


def test_two_outputs_with_one_id_are_refused(importable: Path) -> None:
    package = _package(
        importable,
        "director_fake_clash",
        {
            "one": _OUTPUT.format(cls="One", output_id="motion", order=1),
            "two": _OUTPUT.format(cls="Two", output_id="motion", order=2),
        },
    )

    with pytest.raises(ValueError, match="Duplicate director output_id 'motion'"):
        discover(package, DirectorOutput, "__shinsekai_director_output__", "output_id")


def test_a_marked_class_of_the_wrong_kind_is_refused(importable: Path) -> None:
    source = _OUTPUT.format(cls="Wrong", output_id="motion", order=1)
    package = _package(importable, "director_fake_kind", {"wrong": source})

    with pytest.raises(TypeError, match="is not a DirectorInput"):
        discover(package, DirectorInput, "__shinsekai_director_output__", "input_id")
