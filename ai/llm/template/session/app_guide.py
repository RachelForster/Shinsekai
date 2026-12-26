"""What a character reads about Shinsekai itself: the settings of this moment, then the manual.

The manual is the assistant's own ``shinsekai-guide`` skill, passed in as text, so both
answer from the same page.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass, field

from ai.llm.template.core import I18nSection, PromptSpec, Section, TemplateContext, TextSection

APP_GUIDE_SKILL = "app_guide"
"""The name it is listed under; ``session.role_skill_app_guide_when`` says when to read it."""


@dataclass(frozen=True)
class AppGuidePromptContext(TemplateContext):
    manual: str = ""
    setup: Mapping[str, str] = field(default_factory=dict)


def build_app_guide_section() -> Section[AppGuidePromptContext]:
    return Section(
        id="session.app_guide",
        separator="\n\n",
        children=(
            Section(
                "setup",
                priority=10,
                separator="\n",
                children=(
                    I18nSection("heading", priority=10, key="session.app_guide_setup"),
                    TextSection("values", priority=20, text=lambda ctx: json.dumps(ctx.setup, ensure_ascii=False)),
                ),
            ),
            TextSection("manual", priority=20, text=lambda ctx: ctx.manual.strip()),
        ),
    )


APP_GUIDE_SPEC: PromptSpec[AppGuidePromptContext, AppGuidePromptContext] = PromptSpec(
    id="session.app_guide",
    system_builder=build_app_guide_section,
)

__all__ = ["APP_GUIDE_SKILL", "APP_GUIDE_SPEC", "AppGuidePromptContext"]
