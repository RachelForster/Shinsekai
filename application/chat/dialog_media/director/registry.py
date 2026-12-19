"""The stage director's registry: what it reads about a line and what it decides for it.

An output is one thing the director may decide for a character line (the voice engine's emotion
cue, a motion, the expression); an input is one thing it reads besides the line itself (the
recent dialogue, the character's last heard performance). Each item brings its own prompt parts
(catalog keys, answer fields, labelled material, see ``ai.llm.template.session.stage_cues``) and,
for an output, how its answer is checked and put on the line. The director's request is made of
whatever items take part for the line, so adding a cue or a source is one module here.

Built-in items are the classes marked ``@director_output`` / ``@director_input`` in the
``outputs`` and ``inputs`` packages, found once on first use and ordered by ``(order, id)``; two
items with one id are an error.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Callable, Mapping
from dataclasses import dataclass
import importlib
import pkgutil
import threading
from types import ModuleType
from typing import Any, ClassVar, TypeVar

from ai.llm.template.session import DirectorPromptPart
from sdk.messages import LLMDialogMessage

SpriteChoices = tuple[tuple[str, str], ...]
"""``(sprite id, label)`` of the expressions a line may take."""

_OUTPUT_MARK = "__shinsekai_director_output__"
_INPUT_MARK = "__shinsekai_director_input__"
OUTPUTS_PACKAGE = "application.chat.dialog_media.director.outputs"
INPUTS_PACKAGE = "application.chat.dialog_media.director.inputs"


@dataclass(frozen=True, slots=True)
class LineToDirect:
    """One character line as the outputs see it when they decide whether to ask about it."""

    message: LLMDialogMessage
    tts_adapter: Any
    director_enabled: bool = False
    """``ApiConfig.stage_director_enabled``: off, only what a two-step voice engine needs is asked."""
    sprite_choices: SpriteChoices = ()
    runtime: Any = None
    character_id: str = ""


@dataclass(frozen=True, slots=True)
class OutputAsk:
    """What one output asks about one line: its prompt parts and what it needs to read the answer."""

    output_id: str
    parts: tuple[DirectorPromptPart, ...]
    data: Any = None


class DirectorOutput(ABC):
    """One thing the director decides for a line."""

    output_id: ClassVar[str] = ""
    order: ClassVar[int] = 100
    serves_scripted_lines: ClassVar[bool] = False
    """Whether it is asked for a Novel Theater line, whose adaptation decided the rest."""
    needs_speech: ClassVar[bool] = False
    """Whether it is dropped for a line with nothing to voice (only an action)."""
    triggers_request: ClassVar[bool] = True
    """Whether it is reason enough to send a request on its own; ``False`` rides along with one."""

    @abstractmethod
    def ask(self, line: LineToDirect) -> OutputAsk | None:
        """What to ask about ``line``, or ``None`` when this output has nothing to decide for it."""

    @abstractmethod
    def apply(
        self,
        ask: OutputAsk,
        answer: Mapping[str, Any],
        message: LLMDialogMessage,
        speech: str,
    ) -> dict[str, Any]:
        """The fields of ``message`` the answer changes; nothing for an empty or unusable answer."""


class DirectorInput(ABC):
    """One thing the director reads about the line besides the line itself."""

    input_id: ClassVar[str] = ""
    order: ClassVar[int] = 100

    @abstractmethod
    def read(self, runtime: Any, character_id: str) -> tuple[DirectorPromptPart, ...]:
        """The prompt parts it adds for this character's line; empty when there is nothing to show."""


T = TypeVar("T", bound=type)


def director_output(cls: T) -> T:
    """Mark a built-in ``DirectorOutput`` subclass for discovery."""
    setattr(cls, _OUTPUT_MARK, True)
    return cls


def director_input(cls: T) -> T:
    """Mark a built-in ``DirectorInput`` subclass for discovery."""
    setattr(cls, _INPUT_MARK, True)
    return cls


def _modules(package: ModuleType) -> list[ModuleType]:
    modules: list[ModuleType] = []
    for info in sorted(pkgutil.iter_modules(package.__path__), key=lambda item: item.name):
        if not info.name.startswith("_"):
            modules.append(importlib.import_module(f"{package.__name__}.{info.name}"))
    return modules


def discover(package_name: str, base: type, mark: str, id_attr: str) -> tuple[Any, ...]:
    """Instances of the classes marked ``mark`` in ``package_name``, ordered by ``(order, id)``."""
    found: dict[str, type] = {}
    for module in _modules(importlib.import_module(package_name)):
        for obj in list(vars(module).values()):
            if getattr(obj, "__module__", None) != module.__name__ or not getattr(obj, "__dict__", {}).get(mark):
                continue
            if not isinstance(obj, type) or not issubclass(obj, base):
                raise TypeError(f"{module.__name__}.{getattr(obj, '__qualname__', obj)} is not a {base.__name__}")
            item_id = str(getattr(obj, id_attr, "") or "").strip()
            if not item_id:
                raise ValueError(f"{module.__name__}.{obj.__qualname__} has no {id_attr}")
            existing = found.get(item_id)
            if existing is not None and existing is not obj:
                raise ValueError(
                    f"Duplicate director {id_attr} {item_id!r}: {existing.__module__}.{existing.__qualname__} "
                    f"and {module.__name__}.{obj.__qualname__}"
                )
            found[item_id] = obj
    ordered = sorted(found.items(), key=lambda pair: (int(getattr(pair[1], "order", 100)), pair[0]))
    return tuple(cls() for _id, cls in ordered)


class _Lazy:
    def __init__(self, load: Callable[[], tuple[Any, ...]]) -> None:
        self._load = load
        self._lock = threading.Lock()
        self._items: tuple[Any, ...] | None = None

    def __call__(self) -> tuple[Any, ...]:
        with self._lock:
            if self._items is None:
                self._items = self._load()
            return self._items


director_outputs: Callable[[], tuple[DirectorOutput, ...]] = _Lazy(
    lambda: discover(OUTPUTS_PACKAGE, DirectorOutput, _OUTPUT_MARK, "output_id")
)
"""The built-in outputs, in order."""

director_inputs: Callable[[], tuple[DirectorInput, ...]] = _Lazy(
    lambda: discover(INPUTS_PACKAGE, DirectorInput, _INPUT_MARK, "input_id")
)
"""The built-in inputs, in order."""


__all__ = [
    "DirectorInput",
    "DirectorOutput",
    "INPUTS_PACKAGE",
    "LineToDirect",
    "OUTPUTS_PACKAGE",
    "OutputAsk",
    "SpriteChoices",
    "director_input",
    "director_inputs",
    "director_output",
    "director_outputs",
    "discover",
]
