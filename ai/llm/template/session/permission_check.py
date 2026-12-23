"""Prompt of the fast model that checks one assistant step at the 'auto' approval level."""

from __future__ import annotations

from dataclasses import dataclass

from ai.llm.template.core import I18nSection, PromptSpec, Section, TemplateContext, TextSection


@dataclass(frozen=True)
class PermissionCheckPromptContext(TemplateContext):
    """What the check sees. Every text is untrusted material, never formatted."""

    request: str = ""
    """The job as it was given to the assistant; a role may have worded it."""
    user_words: str = ""
    """What the user last said, if known."""
    step_json: str = ""


def build_permission_check_system_section() -> Section[PermissionCheckPromptContext]:
    return I18nSection(id="session.permission_check.system", key="session.permission_check_system")


class _PermissionCheckUserSection(Section[PermissionCheckPromptContext]):
    def _resolve_children(
        self, context: PermissionCheckPromptContext
    ) -> tuple[Section[PermissionCheckPromptContext], ...]:
        parts = (
            ("request", context.request),
            ("words", context.user_words),
            ("step", context.step_json),
        )
        sections: list[Section[PermissionCheckPromptContext]] = []
        for index, (name, text) in enumerate(parts):
            if text:
                sections.append(
                    I18nSection(
                        id=f"{name}_label",
                        priority=index * 20 + 10,
                        key=f"session.permission_check_user_{name}",
                    )
                )
                sections.append(TextSection(id=name, priority=index * 20 + 20, text=text))
        return tuple(sections)


def build_permission_check_user_section() -> Section[PermissionCheckPromptContext]:
    return _PermissionCheckUserSection(id="session.permission_check.user", separator="\n")


PERMISSION_CHECK_SPEC = PromptSpec(
    id="session.permission_check",
    system_builder=build_permission_check_system_section,
    user_builder=build_permission_check_user_section,
)


__all__ = [
    "PERMISSION_CHECK_SPEC",
    "PermissionCheckPromptContext",
    "build_permission_check_system_section",
    "build_permission_check_user_section",
]
