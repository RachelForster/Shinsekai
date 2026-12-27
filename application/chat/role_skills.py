"""The skills one chat's role can read: the built-in ones and the user's own files."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence

from ai.llm.template.core import TemplateContext
from ai.llm.template.session import ROLE_SKILLS, SKILLS_CONTEXT_SPEC, SkillsContextPromptContext
from core.storage.skill_files import SkillFolder


class RoleSkills:
    """A user's file with a built-in skill's name replaces that skill."""

    def __init__(
        self, builtin: Sequence[str], folder: SkillFolder, *, locale: Callable[[], str],
        documents: Mapping[str, Callable[[], str]] | None = None,
    ) -> None:
        """``documents`` are built-in too, but written at the moment they are read."""
        self._documents = dict(documents or {})
        self._builtin = (*builtin, *self._documents)
        self._folder = folder
        self._locale = locale

    def names(self) -> tuple[str, ...]:
        return tuple(dict.fromkeys((*self._builtin, *(skill.name for skill in self._folder.read_all()))))

    def read(self, name: str) -> str | None:
        for skill in self._folder.read_all():
            if skill.name == name:
                return skill.text
        if name in self._documents:
            return self._documents[name]()
        if name in self._builtin:
            return ROLE_SKILLS[name].render_system(TemplateContext(locale=self._locale()))
        return None

    def render_list(self) -> str:
        own = tuple((skill.name, skill.description) for skill in self._folder.read_all())
        replaced = {name for name, _when in own}
        return SKILLS_CONTEXT_SPEC.render_system(SkillsContextPromptContext(
            names=tuple(name for name in self._builtin if name not in replaced),
            own=own, locale=self._locale(),
        ))


__all__ = ["RoleSkills"]
