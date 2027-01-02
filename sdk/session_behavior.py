"""Public SDK contracts for plugin-provided SessionBehavior controllers."""

from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

from sdk.adapters.dialog_format import DialogStreamParser
from sdk.casting import CastingMap
from sdk.hooks import BeforeCompactContext
from sdk.messages import LLMDialogMessage
from sdk.session_behavior_commands import (
    BehaviorCommand,
    CommandIdempotencyCache,
    parse_behavior_command,
)
from sdk.session_presentation import (
    BackgroundMediaView,
    DialogStreamSession,
    EffectGroupView,
    EffectItemView,
    SessionPresentationProfile,
)
from sdk.session_setup import (
    CharacterSelectionConstraints,
    SessionLaunchContext,
    SessionSetupSpec,
    SetupBlockRef,
)
from sdk.stage_layers import PluginAllowedStageSlot

PlaybackEndAction = Literal["idle", "auto_advance", "show_options"]
WindowTopBarPolicy = Literal["auto", "show", "hide"]
_WINDOW_TOPBAR_POLICIES: tuple[WindowTopBarPolicy, ...] = ("auto", "show", "hide")


def _normalize_window_topbar_policy(value: object) -> WindowTopBarPolicy:
    """Normalize ``InteractionPolicy.window_topbar`` (auto/show/hide, bool, or None)."""
    if value is None:
        return "auto"
    if isinstance(value, bool):
        return "show" if value else "hide"
    if isinstance(value, str):
        cleaned = value.strip().lower()
        if cleaned == "auto":
            return "auto"
        if cleaned == "show":
            return "show"
        if cleaned == "hide":
            return "hide"
    allowed = ", ".join(_WINDOW_TOPBAR_POLICIES)
    raise ValueError(f"Unsupported window_topbar policy {value!r}; allowed: {allowed}")


class BehaviorStateSnapshotLike(Protocol):
    """Structural snapshot view passed to :meth:`SessionBehavior.on_state_restored`."""

    @property
    def branch_id(self) -> str: ...

    @property
    def turn_seq(self) -> int: ...

    @property
    def behavior_id(self) -> str: ...

    @property
    def state_version(self) -> int: ...

    @property
    def state(self) -> dict[str, Any]: ...

    @property
    def created_at_ms(self) -> int: ...


@dataclass(frozen=True)
class CharacterSummaryView:
    """Read-only character catalog entry exposed to session behavior plugins."""

    name: str
    description: str = ""
    aliases: tuple[str, ...] = ()
    tags: tuple[str, ...] = ()
    sprite_groups: tuple[str, ...] = ()
    has_voice: bool = False
    sprite_tags: tuple[str, ...] = ()


@dataclass(frozen=True)
class InteractionPolicy:
    """Stage interaction controls declared dynamically by the active SessionBehavior."""

    hide_input_layer: bool = False
    playback_end_action: PlaybackEndAction = "idle"
    allow_free_text_interject: bool = True
    allow_unbound_speakers: bool = False
    window_topbar: WindowTopBarPolicy = "auto"

    def __post_init__(self) -> None:
        object.__setattr__(
            self,
            "window_topbar",
            _normalize_window_topbar_policy(self.window_topbar),
        )

    def to_camel_dict(self) -> dict[str, Any]:
        return {
            "hideInputLayer": bool(self.hide_input_layer),
            "playbackEndAction": str(self.playback_end_action),
            "allowFreeTextInterject": bool(self.allow_free_text_interject),
            "allowUnboundSpeakers": bool(self.allow_unbound_speakers),
            "windowTopbar": str(self.window_topbar),
        }


@dataclass(frozen=True)
class BehaviorOption:
    """Explicit stage option or action button exposed by a SessionBehavior."""

    id: str
    label: str
    action: str
    payload: dict[str, Any] = field(default_factory=dict)

    def to_camel_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "action": self.action,
            "payload": dict(self.payload),
        }


@dataclass(frozen=True)
class BehaviorStateEnvelope:
    """Authoritative frontend projection published via ``behavior.state.replace``."""

    behavior_id: str
    state_version: int
    stage_policy: InteractionPolicy = field(default_factory=InteractionPolicy)
    hud: dict[str, Any] = field(default_factory=dict)
    options: tuple[BehaviorOption, ...] = ()
    casting: dict[str, Any] = field(default_factory=dict)

    def to_camel_dict(self) -> dict[str, Any]:
        return {
            "behaviorId": self.behavior_id,
            "stateVersion": int(self.state_version),
            "stagePolicy": self.stage_policy.to_camel_dict(),
            "hud": dict(self.hud),
            "options": [opt.to_camel_dict() for opt in self.options],
            "casting": dict(self.casting),
        }


@dataclass(frozen=True)
class BehaviorTransition:
    """Authoritative state mutation and raw LLM turns to commit atomically."""

    next_state: dict[str, Any]
    messages_to_commit: tuple[dict[str, Any], ...] = ()
    envelope: BehaviorStateEnvelope | None = None
    invalidate_prefetch: bool = False
    reset_history_context: bool = False


@dataclass(frozen=True)
class CommandResolution:
    """Outcome of handling one ``behavior-command``."""

    status: Literal["accepted", "duplicate", "stale_version", "rejected"]
    envelope: BehaviorStateEnvelope | None = None
    error_code: str | None = None
    error_message: str | None = None


@dataclass(frozen=True)
class UserInputInterceptResult:
    """Outcome of :meth:`SessionBehavior.on_user_input` interception."""

    handled: bool
    transition: BehaviorTransition | None = None
    passthrough_text: str | None = None


class SessionRuntimePort(Protocol):
    """Host capabilities exposed safely to an attached plugin SessionBehavior."""

    def complete_llm(
        self,
        messages: Sequence[Mapping[str, Any]],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        model: str | None = None,
        extra_params: Mapping[str, Any] | None = None,
    ) -> str: ...

    def stream_llm(
        self,
        messages: Sequence[Mapping[str, Any]],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        model: str | None = None,
        extra_params: Mapping[str, Any] | None = None,
        cancelled: Callable[[], bool] | None = None,
    ) -> Iterator[str]: ...

    def list_characters(self) -> tuple[CharacterSummaryView, ...]: ...

    def get_background_info(
        self, name: str | None = None
    ) -> BackgroundMediaView | None: ...

    def list_backgrounds(self) -> tuple[BackgroundMediaView, ...]: ...

    def list_effects(
        self, *, selected_only: bool = False
    ) -> tuple[EffectGroupView, ...]: ...

    def deliver_dialogs(
        self,
        dialogs: Sequence[LLMDialogMessage | Mapping[str, Any]],
    ) -> int: ...

    def commit_async_transition(
        self,
        *,
        expected_state_version: int,
        transition: BehaviorTransition,
        branch_id: str | None = None,
    ) -> BehaviorStateEnvelope: ...

    def present_plugin_page(
        self,
        page_id: str,
        *,
        title: str = "",
        mode: Literal["overlay", "layer"] = "overlay",
        params: Mapping[str, Any] | None = None,
        slot: PluginAllowedStageSlot | None = None,
        order: int | None = None,
        replaces: Sequence[str] | None = None,
        pointer_mode: Literal["auto", "none"] | None = None,
        region: str | Mapping[str, Any] | None = None,
        chrome: Literal["auto", "bar", "pill", "none"] | None = None,
        keep_mounted: bool | None = None,
        opaque_surface: bool | None = None,
    ) -> str: ...

    def dismiss_plugin_page(self, page_id: str | None = None) -> None: ...

    def emit_custom_event(
        self,
        event_type: str,
        payload: Mapping[str, Any],
    ) -> None: ...

    def get_presentation_profile(
        self,
        *,
        speaker_names: Sequence[str] = (),
        locale: str | None = None,
        use_background: bool | None = False,
        use_narration: bool = False,
        use_choice: bool = False,
        use_stat: bool = False,
        use_cg: bool | None = False,
        use_effect: bool | None = False,
        use_cot: bool = False,
    ) -> SessionPresentationProfile: ...

    def parse_dialog_output(
        self,
        raw_text: str,
        *,
        format_id: str | None = None,
    ) -> tuple[LLMDialogMessage, ...]: ...

    def create_dialog_stream_parser(
        self,
        *,
        format_id: str | None = None,
    ) -> DialogStreamParser: ...

    def open_dialog_stream(self) -> DialogStreamSession: ...

    def set_busy(self, text: str | None = None, *, kind: str = "reply") -> None: ...


@dataclass(frozen=True)
class SessionBehaviorInitContext:
    """Construction parameters passed to a registered ``SessionBehaviorFactory``."""

    behavior_id: str
    plugin_id: str
    config: dict[str, Any] = field(default_factory=dict)
    character_names: tuple[str, ...] = ()
    runtime: SessionRuntimePort | None = None
    launch: SessionLaunchContext = field(default_factory=SessionLaunchContext)


class SessionBehavior(Protocol):
    """Public plugin/host protocol driving stage policies, commands, and compaction."""

    @property
    def behavior_id(self) -> str: ...

    def describe_state(
        self, state: Mapping[str, Any], state_version: int
    ) -> BehaviorStateEnvelope: ...

    def handle_command(
        self,
        command: BehaviorCommand,
        *,
        state: Mapping[str, Any],
        state_version: int,
        branch_id: str,
    ) -> BehaviorTransition | CommandResolution: ...

    def on_playback_idle(
        self,
        *,
        state: Mapping[str, Any],
        state_version: int,
        branch_id: str,
    ) -> BehaviorTransition | None: ...

    def on_before_compact(
        self,
        context: BeforeCompactContext,
        *,
        state: Mapping[str, Any],
    ) -> None: ...

    def get_casting_map(self, state: Mapping[str, Any]) -> CastingMap | None: ...

    def on_state_restored(
        self,
        snapshot: BehaviorStateSnapshotLike | None,
    ) -> None: ...


class BaseSessionBehavior:
    """Convenience base class implementing default optional SessionBehavior hooks."""

    behavior_id: str = ""

    def build_initial_state(
        self, context: SessionBehaviorInitContext
    ) -> Mapping[str, Any]:
        del context
        return {}

    def on_runtime_bound(self, runtime: SessionRuntimePort) -> None:
        del runtime

    def on_session_ready(
        self,
        *,
        state: Mapping[str, Any],
        state_version: int,
        branch_id: str,
        runtime: SessionRuntimePort,
    ) -> BehaviorTransition | None:
        del state, state_version, branch_id, runtime
        return None

    def on_user_input(
        self,
        text: str,
        *,
        attachments: Sequence[Mapping[str, Any]] = (),
        state: Mapping[str, Any],
        state_version: int,
        branch_id: str,
        runtime: SessionRuntimePort,
    ) -> UserInputInterceptResult | None:
        del text, attachments, state, state_version, branch_id, runtime
        return None

    def describe_state(
        self, state: Mapping[str, Any], state_version: int
    ) -> BehaviorStateEnvelope:
        del state
        return BehaviorStateEnvelope(
            behavior_id=self.behavior_id,
            state_version=state_version,
        )

    def handle_command(
        self,
        command: BehaviorCommand,
        *,
        state: Mapping[str, Any],
        state_version: int,
        branch_id: str,
    ) -> BehaviorTransition | CommandResolution:
        del command, state, state_version, branch_id
        return CommandResolution(
            status="rejected",
            error_code="behavior.command.unsupported",
            error_message="Unsupported behavior command.",
        )

    def on_playback_idle(
        self,
        *,
        state: Mapping[str, Any],
        state_version: int,
        branch_id: str,
    ) -> BehaviorTransition | None:
        del state, state_version, branch_id
        return None

    def on_before_compact(
        self,
        context: BeforeCompactContext,
        *,
        state: Mapping[str, Any],
    ) -> None:
        del context, state

    def get_casting_map(self, state: Mapping[str, Any]) -> CastingMap | None:
        del state
        return None

    def on_state_restored(
        self,
        snapshot: BehaviorStateSnapshotLike | None,
    ) -> None:
        del snapshot

    def on_shutdown(self) -> None:
        return None


SessionBehaviorFactory = Callable[[SessionBehaviorInitContext], SessionBehavior]


@dataclass(frozen=True)
class SessionBehaviorContribution:
    """Declarative SessionBehavior registration submitted by a plugin."""

    behavior_id: str
    factory: SessionBehaviorFactory
    plugin_id: str = ""
    plugin_version: str = ""
    name: str = ""
    description: str = ""
    default_config: dict[str, Any] = field(default_factory=dict)
    order: int = 100
    i18n: Mapping[str, Mapping[str, Any]] = field(default_factory=dict)
    setup: SessionSetupSpec | None = None


__all__ = [
    "BackgroundMediaView",
    "BaseSessionBehavior",
    "BehaviorCommand",
    "BehaviorOption",
    "BehaviorStateEnvelope",
    "BehaviorStateSnapshotLike",
    "BehaviorTransition",
    "CharacterSelectionConstraints",
    "CharacterSummaryView",
    "CommandIdempotencyCache",
    "CommandResolution",
    "DialogStreamSession",
    "EffectGroupView",
    "EffectItemView",
    "InteractionPolicy",
    "PlaybackEndAction",
    "SessionBehavior",
    "SessionBehaviorContribution",
    "SessionBehaviorFactory",
    "SessionBehaviorInitContext",
    "SessionLaunchContext",
    "SessionPresentationProfile",
    "SessionRuntimePort",
    "SessionSetupSpec",
    "SetupBlockRef",
    "UserInputInterceptResult",
    "WindowTopBarPolicy",
    "parse_behavior_command",
]
