"""Pure localized prompt blocks for online Instant Messaging (DM & Group chat)."""

from __future__ import annotations

from dataclasses import dataclass

from ai.llm.template.core import (
    I18nSection,
    PromptSpec,
    Section,
    TemplateContext,
    TextSection,
)

IM_CONTEXT_MARKER = "[Shinsekai:im]"
ALL_IM_CONTEXT_MARKERS: tuple[str, ...] = (IM_CONTEXT_MARKER,)


@dataclass(frozen=True)
class ImContextPromptContext(TemplateContext):
    """Prompt rendering inputs for one IM chat turn."""

    chat_type: str = "dm"
    character_names: tuple[str, ...] = ()
    voice_frequency: str = "occasional"
    proactive_allow_calls: bool = True
    call_status: str = "idle"
    call_mode: str = ""
    caller: str = ""
    topic: str = ""
    needs_voice_translation: bool = False
    target_voice_name: str = ""
    video_stage_catalog: str = ""


@dataclass(frozen=True)
class ImProactivePromptContext(TemplateContext):
    """Prompt rendering inputs for an idle proactive IM check-in turn."""

    chat_type: str = "dm"
    character_names: tuple[str, ...] = ()
    idle_minutes: int = 3
    allow_calls: bool = True


@dataclass(frozen=True)
class ImCallAcceptedPromptContext(TemplateContext):
    """Prompt rendering inputs right after user answers an IM call."""

    call_mode: str = "voice"
    caller: str = ""


@dataclass(frozen=True)
class ImCallDeclinedPromptContext(TemplateContext):
    """Prompt rendering inputs right after user declines an IM call."""

    call_mode: str = "voice"
    caller: str = ""


class _ImContextSection(Section[ImContextPromptContext]):
    def _resolve_children(
        self,
        context: ImContextPromptContext,
    ) -> tuple[Section[ImContextPromptContext], ...]:
        children: list[Section[ImContextPromptContext]] = [
            TextSection(
                id="header",
                priority=10,
                text=lambda ctx: f"{IM_CONTEXT_MARKER} {ctx.tr('session.im_context_header')}",
            )
        ]

        if context.chat_type == "group" and len(context.character_names) > 1:
            children.append(
                I18nSection(
                    id="mode_group",
                    priority=20,
                    key="session.im_mode_group",
                    params=lambda ctx: {
                        "character_names": ctx.tr("dialog.name_sep").join(ctx.character_names),
                    },
                )
            )
        else:
            primary_name = context.character_names[0] if context.character_names else ""
            children.append(
                I18nSection(
                    id="mode_dm",
                    priority=20,
                    key="session.im_mode_dm",
                    params=lambda _ctx, target=primary_name: {"character_name": target},
                )
            )

        clean_topic = str(context.topic or "").strip()
        if clean_topic:
            children.append(
                TextSection(
                    id="topic",
                    priority=25,
                    text=lambda ctx, topic=clean_topic: ctx.tr(
                        "session.im_topic_line",
                        topic=topic,
                    ),
                )
            )

        children.append(
            I18nSection(
                id="style_rules",
                priority=30,
                key="session.im_style_rules",
            )
        )

        if context.call_status == "active" and context.call_mode in {"voice", "video"}:
            call_key = (
                "session.im_call_active_video"
                if context.call_mode == "video"
                else "session.im_call_active_voice"
            )
            caller_name = context.caller or (
                context.character_names[0] if context.character_names else ""
            )
            children.append(
                I18nSection(
                    id="active_call",
                    priority=40,
                    key=call_key,
                    params=lambda _ctx, caller=caller_name: {"caller": caller},
                )
            )
            if context.call_mode == "video":
                children.append(
                    I18nSection(
                        id="video_stage_rules",
                        priority=42,
                        key="session.im_video_stage_rules",
                    )
                )
                catalog_text = str(context.video_stage_catalog or "").strip()
                if catalog_text:
                    children.append(
                        TextSection(
                            id="video_stage_catalog",
                            priority=43,
                            text=catalog_text,
                        )
                    )
            if context.needs_voice_translation and context.target_voice_name:
                children.append(
                    I18nSection(
                        id="call_tr_rule",
                        priority=45,
                        key="session.im_call_tr_rule",
                        params=lambda _ctx, target=context.target_voice_name: {
                            "target_voice_name": target,
                        },
                    )
                )
            children.append(
                I18nSection(
                    id="output_contract",
                    priority=60,
                    key="session.im_output_contract",
                )
            )
            return tuple(children)

        voice_freq = context.voice_frequency
        if voice_freq not in {"off", "rare", "occasional", "frequent"}:
            voice_freq = "occasional"
        children.append(
            I18nSection(
                id="voice_rule",
                priority=40,
                key=f"session.im_voice_rule_{voice_freq}",
            )
        )
        if voice_freq != "off" and context.needs_voice_translation and context.target_voice_name:
            children.append(
                I18nSection(
                    id="voice_tr_rule",
                    priority=45,
                    key="session.im_voice_tr_rule",
                    params=lambda _ctx, target=context.target_voice_name: {
                        "target_voice_name": target,
                    },
                )
            )
        children.append(
            I18nSection(
                id="call_rule",
                priority=50,
                key=(
                    "session.im_call_rule_enabled"
                    if context.proactive_allow_calls
                    else "session.im_call_rule_disabled"
                ),
            )
        )
        children.append(
            I18nSection(
                id="silence_rule",
                priority=55,
                key="session.im_silence_rule",
            )
        )
        children.append(
            I18nSection(
                id="output_contract",
                priority=60,
                key="session.im_output_contract",
            )
        )
        return tuple(children)


def build_im_context_section() -> Section[ImContextPromptContext]:
    """Return the composite section describing IM chat & call capabilities."""
    return _ImContextSection(id="session.context.im", separator="\n")


def _render_proactive_user(context: ImProactivePromptContext) -> str:
    allow_hint = context.tr(
        "session.im_proactive_allow_call_yes"
        if context.allow_calls
        else "session.im_proactive_allow_call_no"
    )
    minutes = max(1, int(context.idle_minutes or 1))
    if context.chat_type == "group" and len(context.character_names) > 1:
        names = context.tr("dialog.name_sep").join(context.character_names)
        return context.tr(
            "session.im_proactive_user_group",
            idle_minutes=minutes,
            character_names=names,
            allow_call_hint=allow_hint,
        )
    return context.tr(
        "session.im_proactive_user_dm",
        idle_minutes=minutes,
        allow_call_hint=allow_hint,
    )


def build_im_proactive_user_section() -> Section[ImProactivePromptContext]:
    """Return the user-side proactive trigger prompt section."""
    return TextSection(id="session.im.proactive_user", text=_render_proactive_user)


def build_im_call_accepted_section() -> Section[ImCallAcceptedPromptContext]:
    """Return the synthetic trigger prompt after the user answers an IM call."""
    return TextSection(
        id="session.im.call_accepted",
        text=lambda ctx: ctx.tr(
            "session.im_call_accepted_video"
            if ctx.call_mode == "video"
            else "session.im_call_accepted_voice",
            caller=ctx.caller,
        ),
    )


def build_im_call_declined_section() -> Section[ImCallDeclinedPromptContext]:
    """Return the synthetic trigger prompt after the user declines an IM call."""
    return TextSection(
        id="session.im.call_declined",
        text=lambda ctx: ctx.tr(
            "session.im_call_declined_video"
            if ctx.call_mode == "video"
            else "session.im_call_declined_voice",
            caller=ctx.caller,
        ),
    )


IM_CONTEXT_SPEC = PromptSpec(
    id="session.context.im",
    system_builder=build_im_context_section,
)
IM_PROACTIVE_SPEC = PromptSpec(
    id="session.im.proactive",
    user_builder=build_im_proactive_user_section,
)
IM_CALL_ACCEPTED_SPEC = PromptSpec(
    id="session.im.call_accepted",
    user_builder=build_im_call_accepted_section,
)
IM_CALL_DECLINED_SPEC = PromptSpec(
    id="session.im.call_declined",
    user_builder=build_im_call_declined_section,
)


__all__ = [
    "ALL_IM_CONTEXT_MARKERS",
    "IM_CALL_ACCEPTED_SPEC",
    "IM_CALL_DECLINED_SPEC",
    "IM_CONTEXT_MARKER",
    "IM_CONTEXT_SPEC",
    "IM_PROACTIVE_SPEC",
    "ImCallAcceptedPromptContext",
    "ImCallDeclinedPromptContext",
    "ImContextPromptContext",
    "ImProactivePromptContext",
    "build_im_call_accepted_section",
    "build_im_call_declined_section",
    "build_im_context_section",
    "build_im_proactive_user_section",
]
