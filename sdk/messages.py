"""
队列消息 Pydantic 模型。

字段别名保持 LLM JSON 兼容：旧 key ``character_name`` / ``speech`` / ``sprite`` 可继续用于
解析，代码中统一用 ``name`` / ``text`` / ``asset_id``。
"""

from __future__ import annotations

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, PrivateAttr
from typing import Any, Optional, Union


USER_INPUT_SOURCE = "user"
"""Source tag for text the human user typed, spoke, or otherwise submitted."""

PLUGIN_PROMPT_SOURCE = "plugin_prompt"
"""Source tag for hidden plugin instructions (e.g. proactive/heartbeat prompts).

Text submitted with this source is sent to the LLM as a user-role turn but is
never echoed to the dialog box, the visible chat history, or memory ingestion.
The character speaks up on her own with it, so the host drops it under
do-not-disturb and while the user is busy, and she may decide to stay silent.
"""

PLUGIN_REQUEST_SOURCE = "plugin_request"
"""Source tag for a hidden plugin instruction the user asked for (a study reminder, an alarm).

Hidden like :data:`PLUGIN_PROMPT_SOURCE`, but never held back: the user wants to hear it.
"""

AGENT_REPORT_SOURCE = "agent_report"
"""Source tag for a host-written prompt asking the character to report a finished task.

Like plugin prompts, the prompt is sent to the LLM as a user-role turn but is not
the user's own words: it is hidden from the visible history and memory extraction.
"""

AGENT_QUESTION_SOURCE = "agent_question"
"""Source tag for a host-written prompt asking the character to relay a task's question."""


class UserInputMessage(BaseModel):
    """用户输入队列的消息格式 (user_input_queue)。"""

    text: str = Field(..., description="用户输入的聊天文本")
    attachments: list[dict[str, Any]] = Field(
        default_factory=list,
        description="User-selected chat attachments validated by core.media before processing.",
    )
    source: str = Field(
        default=USER_INPUT_SOURCE,
        description=(
            "输入来源标识：user 表示真实用户输入；perception / plugin_prompt 等为宿主或插件"
            "注入的内部指令，只发给 LLM，不显示在 UI 与可见历史中"
        ),
    )
    expires_at: Optional[float] = Field(
        default=None,
        exclude=True,
        repr=False,
        description=(
            "Monotonic deadline (seconds) after which a host-initiated turn is stale and "
            "is dropped before it reaches the model; None never expires."
        ),
    )
    ticket_id: Optional[int] = Field(
        default=None,
        exclude=True,
        repr=False,
        description=(
            "Claim ticket of a host-initiated turn handed to the input queue by the turn "
            "scheduler; the input worker presents it when it takes the turn. None for input "
            "that did not come from the scheduler."
        ),
    )
    turn_key: Optional[str] = Field(
        default=None,
        exclude=True,
        repr=False,
        description=(
            "The scheduler's dedupe key of a host-initiated turn (a task report's attempt ID), "
            "handed to turn admission so the caller can map it to the turn it became."
        ),
    )


class LLMDialogMessage(BaseModel):
    """LLM 输出对话片段队列的消息格式 (dialog_queue)。"""

    model_config = ConfigDict(populate_by_name=True, extra="allow")

    name: str = Field(
        ...,
        alias="character_name",
        description="实体名称（角色名 / 系统关键字如 bgm/NARR 等）",
    )
    text: Optional[str] = Field(
        "", alias="speech", description="文本内容（台词 / 系统提示）"
    )
    asset_id: Optional[Union[str, int]] = Field(
        "-1",
        alias="sprite",
        description="资源编号（立绘索引 / BGM 索引等），-1 表示无需变化",
    )
    vibe: Optional[str] = Field(
        "",
        description="用于语义选择立绘、场景或 BGM 的简短氛围描述",
    )
    translate: Optional[str] = Field(
        "", description="可选的翻译文本，如果存在则用于 TTS"
    )
    effect: Optional[str] = Field("", description="特效名称")
    outfit: Optional[str] = Field(
        "",
        validation_alias=AliasChoices("outfit", "sprite_group"),
        description="可选的服装分组名称；仅当剧情发生换装时输出",
    )
    transition: Optional[str] = Field(
        "",
        description="可选的切场过渡效果名称（仅 SCENE 条目使用）",
    )
    motion: Optional[str] = Field(
        "",
        description="可选的角色立绘动态特效名称（仅角色台词条目使用）",
    )
    voice_instruct: Optional[str] = Field(
        "",
        validation_alias=AliasChoices("voice_instruct", "voice_instruction", "instruct"),
        description="可选的语音演绎自然语言指导（仅当当前 TTS 适配器支持时使用）",
    )
    stage_note: str = Field(
        "",
        validation_alias=AliasChoices("stage_note", "act"),
        exclude=True,
        repr=False,
        description="What the character does while saying the line; read by the stage director, never shown or voiced",
    )
    voice_text: str = Field(
        "",
        exclude=True,
        repr=False,
        description="TTS-only text with inline voice tags; never shown or saved, preferred over translate/text for speech",
    )
    dialog_id: str = Field("", exclude=True, repr=False, description="Durable history dialog identity")
    turn_id: Optional[int] = Field(
        None,
        exclude=True,
        repr=False,
        description="Internal runtime turn identity",
    )
    _scripted: bool = PrivateAttr(default=False)

    @property
    def scripted(self) -> bool:
        """Whether the line comes from a fixed script (Novel Theater) whose performance was decided when it
        was adapted; the per-line stage director leaves it alone.

        Internal and never shown or saved. Only :meth:`as_scripted` sets it: no model output or saved
        item can, and copies (``model_copy``) keep it.
        """
        return self._scripted

    def as_scripted(self) -> LLMDialogMessage:
        """A copy of this line marked as :attr:`scripted`."""
        copied = self.model_copy()
        copied._scripted = True
        return copied


class PresentationMessage(BaseModel):
    """Dialog media worker 处理后输出的 UI 队列消息 (presentation_queue)。"""

    model_config = ConfigDict(populate_by_name=True)

    audio_path: str = Field(..., description="生成的语音 / 资源文件的路径")
    voice_id: str = Field("", description="历史语音的稳定标识")
    dialog_id: str = Field("", exclude=True, repr=False, description="Durable history dialog identity")
    name: str = Field(..., alias="character_name", description="实体名称")
    display_name: str = Field(
        "",
        description="Optional stage-visible speaker name; falls back to name when empty",
    )
    text: Optional[str] = Field("", alias="speech", description="文本内容")
    asset_id: Optional[Union[str, int]] = Field(
        "-1", alias="sprite", description="资源编号"
    )
    effect: Optional[str] = Field("", description="特效名称")
    transition: Optional[str] = Field("", description="可选的切场过渡效果名称")
    motion: Optional[str] = Field("", description="可选的角色立绘动态特效名称")
    is_system_message: bool = Field(False, description="是否是系统通知或非对话消息")
    is_final_segment: bool = Field(True, description="是否是多段TTS中的最后一段")
    timeout: Optional[float] = Field(None, description="可选的等待时间（秒）")
    message_key: str = Field(
        "",
        description="Optional frontend i18n message key for localized system notices",
    )
    message_params: dict[str, Any] = Field(
        default_factory=dict,
        description="Optional interpolation parameters for message_key",
    )
    error_code: str = Field(
        "",
        description="Optional structured error code for localized system notices",
    )
    error_params: dict[str, Any] = Field(
        default_factory=dict,
        description="Optional interpolation parameters for error_code",
    )
    record_history: bool = Field(
        True,
        exclude=True,
        repr=False,
        description="Whether to append this message to persistent chat history",
    )
    voice_failed: bool = Field(
        False,
        exclude=True,
        repr=False,
        description="Speech was synthesized for this clip but produced no audio",
    )
    turn_id: Optional[int] = Field(
        None,
        exclude=True,
        repr=False,
        description="Chat turn that produced this output (TurnHandle.id); None when not turn-bound",
    )
    segment_index: Optional[int] = Field(
        None,
        exclude=True,
        repr=False,
        description="Position of this message among its dialog item's presentation messages, from 0",
    )
    session_epoch: Optional[int] = Field(
        None,
        exclude=True,
        repr=False,
        description=(
            "Set on output that outlives its turn (a CG picture made in the background and its "
            "notices): shown after the turn ended or was interrupted, unless the session was "
            "closed, reverted or cleared since (its epoch moved on). None: bound to its turn."
        ),
    )


# Public compatibility alias for plugins built against releases before the
# dialog-media stage received its broader name.
TTSOutputMessage = PresentationMessage
