"""The motion compiler consumes a fixed vocabulary of action and expression IDs."""

from dataclasses import dataclass

from ..core.context import TemplateContext
from ..core.prompt_spec import PromptLanguagePolicy, PromptSpec
from ..core.section import I18nSection


@dataclass(frozen=True)
class MotionContext(TemplateContext):
    actions: str
    expressions: str


MOTION_PLAN = PromptSpec(
    id="generation.mmd_motion",
    language_policy=PromptLanguagePolicy.LOCKED_CONTRACT,
    locked_locale="en",
    system_builder=lambda: I18nSection(
        "mmd_motion",
        key="generation.mmd_motion",
        params=lambda ctx: {"actions": ctx.actions, "expressions": ctx.expressions},
    ),
)


def motion_instructions(actions: list[str], expressions: list[str]) -> str:
    return MOTION_PLAN.render_system(MotionContext(", ".join(actions), ", ".join(expressions)))
