"""Controlled Scene LLM loop with deterministic story-tool adjudication."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
import hashlib
import json
from types import MappingProxyType
from typing import Any, Protocol

from ai.llm.template.core import TemplateContext
from ai.llm.template.integrations.localization import (
    LocaleInput,
    resolve_dynamic_locale,
    resolve_template_locale,
)
from ai.llm.template.story import (
    STORY_SCENE_SPEC,
    StoryRequestContext,
    render_scene_degraded_fallback,
)
from ai.tools.story_tools import (
    openai_tools_from_protocol,
    scene_tool_protocol_definitions,
)
from config.env.feature_flags import FeatureFlag, FeatureFlagConfigManager
from config.providers.llm import resolve_llm_api_credentials, resolve_llm_factory_kwargs
from core.story import (
    AdvanceStoryTurn,
    ApplySemanticSignals,
    CastResolutionContext,
    ConditionEvaluator,
    PerformIntent,
    RequestCharacterEntry,
    RequestCharacterExit,
    RequestCharacterReplace,
    SemanticSignalCandidate,
    SemanticSignalContext,
    SignalStrength,
    SpeechAct,
    StoryProgram,
    StoryNodeType,
)

from .characters import ActorContext, StoryCastApplicationService
from .idempotency import StoryCommandConflictError
from .session import (
    SceneTurnCommand,
    SceneTurnScope,
    StorySession,
    StoryTurnCancelledError,
)
from sdk.adapters.usage import usage_feature


MAX_SCENE_TOOL_ROUNDS = 6
MAX_SCENE_TOOL_CALLS = 12
MAX_DIALOGUE_ITEMS = 32
MAX_DIALOGUE_TEXT_CHARS = 4000
_NATIVE_TOOL_ADAPTERS = frozenset({"DeepSeekAdapter", "OpenAIAdapter", "ClaudeAdapter"})


class SceneProtocolError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


class SceneModelPort(Protocol):
    def complete(self, request: Mapping[str, Any]) -> Mapping[str, Any]: ...


@dataclass(frozen=True, slots=True)
class SceneDialogueItem:
    character_id: str
    text: str
    emotion: str = ""

    def to_payload(self) -> dict[str, str]:
        return {
            "characterId": self.character_id,
            "text": self.text,
            **({"emotion": self.emotion} if self.emotion else {}),
        }


@dataclass(frozen=True, slots=True)
class SceneTurnResult:
    command_id: str
    revision: int
    dialogue: tuple[SceneDialogueItem, ...]
    tool_results: tuple[Mapping[str, Any], ...]
    degraded: bool = False
    diagnostic: str = ""
    duplicate: bool = False
    presentation_events: tuple[Mapping[str, Any], ...] = ()
    next_node_id: str | None = None

    def to_payload(self) -> dict[str, Any]:
        return {
            "commandId": self.command_id,
            "revision": self.revision,
            "dialogue": [item.to_payload() for item in self.dialogue],
            "toolResults": [dict(item) for item in self.tool_results],
            "degraded": self.degraded,
            "diagnostic": self.diagnostic,
            "duplicate": self.duplicate,
            "presentationEvents": [dict(item) for item in self.presentation_events],
            "nextNodeId": self.next_node_id,
        }

    @classmethod
    def from_payload(
        cls,
        raw: Mapping[str, Any],
        *,
        duplicate: bool = False,
    ) -> SceneTurnResult:
        dialogue_raw = raw.get("dialogue")
        tool_results_raw = raw.get("toolResults")
        events_raw = raw.get("presentationEvents")
        if not isinstance(dialogue_raw, Sequence) or isinstance(
            dialogue_raw, (str, bytes, bytearray)
        ):
            raise SceneProtocolError(
                "scene.turn_payload", "stored scene turn is invalid"
            )
        if not isinstance(tool_results_raw, Sequence) or isinstance(
            tool_results_raw, (str, bytes, bytearray)
        ):
            tool_results_raw = ()
        if not isinstance(events_raw, Sequence) or isinstance(
            events_raw, (str, bytes, bytearray)
        ):
            events_raw = ()
        dialogue = []
        for item in dialogue_raw:
            if not isinstance(item, Mapping):
                continue
            dialogue.append(
                SceneDialogueItem(
                    character_id=str(item.get("characterId") or ""),
                    text=str(item.get("text") or ""),
                    emotion=str(item.get("emotion") or ""),
                )
            )
        return cls(
            command_id=str(raw.get("commandId") or ""),
            revision=int(raw.get("revision") or 0),
            dialogue=tuple(dialogue),
            tool_results=tuple(
                MappingProxyType(dict(item))
                for item in tool_results_raw
                if isinstance(item, Mapping)
            ),
            degraded=bool(raw.get("degraded")),
            diagnostic=str(raw.get("diagnostic") or ""),
            duplicate=duplicate,
            presentation_events=tuple(
                MappingProxyType(dict(item))
                for item in events_raw
                if isinstance(item, Mapping)
            ),
            next_node_id=_optional_node_id(raw.get("nextNodeId")),
        )


@dataclass(frozen=True, slots=True)
class AuthorContext:
    """Compiler-only material that must never cross the scene-model firewall."""

    requirements: Mapping[str, Any]
    story_bible: Mapping[str, Any]
    hidden_constraints: Mapping[str, Any]


@dataclass(frozen=True, slots=True)
class CastSelectionContext:
    candidate_ids: tuple[str, ...]
    required_ids: tuple[str, ...]
    maximum_active: int
    public_reasons: Mapping[str, str]


@dataclass(frozen=True, slots=True)
class SceneContexts:
    scene_understanding: Mapping[str, Any]
    actor: Mapping[str, Any]
    tools: tuple[Mapping[str, Any], ...]


@dataclass(frozen=True, slots=True)
class _ToolRecord:
    payload_hash: str
    result: Mapping[str, Any]


class ConfigSceneModel:
    """Lazy adapter from the existing configured LLM to the scene JSON protocol."""

    def __init__(
        self,
        flags: FeatureFlagConfigManager,
        config_manager: Any,
    ) -> None:
        flags.require(FeatureFlag.STORY_SYSTEM)
        self.flags = flags
        self.config_manager = config_manager
        self._manager: Any = None
        self._signature: tuple[tuple[str, str], ...] = ()

    def complete(self, request: Mapping[str, Any]) -> Mapping[str, Any]:
        self.flags.require(FeatureFlag.STORY_SYSTEM)
        manager = self._llm_manager()
        protocol_tools = request.get("tools")
        if not isinstance(protocol_tools, Sequence) or isinstance(
            protocol_tools, (str, bytes, bytearray)
        ):
            protocol_tools = ()
        openai_tools = openai_tools_from_protocol(protocol_tools)
        locale = resolve_template_locale(self.config_manager)
        prompt = STORY_SCENE_SPEC.render_user(
            StoryRequestContext(request, locale=locale)
        )
        system_prompt = STORY_SCENE_SPEC.render_system(
            TemplateContext(locale=locale)
        )
        adapter = getattr(manager, "llm_adapter", None)
        adapter_name = type(adapter).__name__
        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": prompt},
        ]
        chat_kwargs: dict[str, Any] = {}
        native_tools = bool(openai_tools and adapter_name in _NATIVE_TOOL_ADAPTERS)
        if native_tools:
            chat_kwargs["tools"] = openai_tools
        elif adapter_name in _NATIVE_TOOL_ADAPTERS:
            chat_kwargs["response_format"] = {"type": "json_object"}
        if adapter is None or not hasattr(adapter, "chat"):
            raise SceneProtocolError(
                "scene.model_not_configured",
                "scene LLM adapter is missing",
            )
        with usage_feature("story"):
            response = adapter.chat(messages, stream=False, **chat_kwargs)
        if response is None:
            raise SceneProtocolError(
                "scene.model_json",
                "scene model did not return a response",
            )
        if native_tools:
            return _parse_adapter_scene_response(response)
        return _parse_json_mapping(_adapter_text_content(response))

    def _llm_manager(self) -> Any:
        provider, model, base_url, api_key = resolve_llm_api_credentials(
            self.config_manager
        )
        if not provider or not model or not api_key:
            raise SceneProtocolError(
                "scene.model_not_configured",
                "scene LLM provider, model, or API key is missing",
            )
        factory_kwargs = resolve_llm_factory_kwargs(
            self.config_manager,
            provider,
            {
                "llm_provider": provider,
                "api_key": api_key,
                "base_url": base_url,
                "model": model,
            },
        )
        signature = tuple(
            sorted((str(key), repr(value)) for key, value in factory_kwargs.items())
        )
        if self._manager is None or signature != self._signature:
            from ai.llm.llm_manager import LLMAdapterFactory, LLMManager

            adapter = LLMAdapterFactory.create_adapter(**factory_kwargs)
            self._manager = LLMManager(
                adapter=adapter,
                user_template="",
            )
            self._signature = signature
        return self._manager


class SceneContextBuilder:
    def __init__(self, flags: FeatureFlagConfigManager) -> None:
        flags.require(FeatureFlag.STORY_SYSTEM)
        self.flags = flags

    def build(
        self,
        program: StoryProgram,
        session: StorySession,
        actor_context: ActorContext,
        *,
        user_text: str,
        message_id: str,
    ) -> SceneContexts:
        self.flags.require(FeatureFlag.STORY_SYSTEM)
        state = session.active_branch.state
        node = program.nodes_by_id[state.current_node_id]
        scene_payload: dict[str, Any] = {
            "storyId": program.story_id,
            "storyVersion": program.story_version,
            "nodeId": node.id,
            "nodeTitle": node.title,
            "revision": state.revision,
            "userInput": {"messageId": message_id, "text": user_text},
        }
        simple_node = node.type in {
            StoryNodeType.LIMITED_TURN.value,
            StoryNodeType.FREE_CHAT.value,
            StoryNodeType.ENDING.value,
        }
        intents: list[dict[str, Any]] = []
        if simple_node:
            scene_payload.update(
                {
                    "nodeType": node.type,
                    "instruction": node.instruction,
                    "completedRounds": state.node_turn_count,
                    "currentRound": state.node_turn_count + 1,
                    "maxRounds": node.max_rounds,
                    "transitions": [
                        {"to": transition.to_node_id, "when": transition.when}
                        for transition in node.transitions
                    ],
                    "defaultTo": node.default_to,
                }
            )
        else:
            variables = {
                **session.global_progress.variables,
                **state.variables,
            }
            evaluator = ConditionEvaluator()
            intents = [
                {"id": intent.id, "examples": list(intent.examples)}
                for intent in node.freeform_intents
                if evaluator.evaluate(
                    intent.when,
                    variables=variables,
                    completed_node_ids=state.completed_node_ids,
                )
            ]
            scene_payload.update(
                {
                    "publicContext": _protocol_value(node.exposed_context),
                    "completedNodeIds": sorted(state.completed_node_ids),
                    "canon": [fact.text for fact in state.canon],
                    "visibleVariables": {
                        definition.id: _protocol_value(variables[definition.id])
                        for definition in program.variables
                        if definition.visible
                    },
                    "availableIntentIds": intents,
                    "publishedSignalIds": [
                        definition.id for definition in program.semantic_signals
                    ],
                }
            )
        scene_context = MappingProxyType(scene_payload)
        actor = MappingProxyType(
            {
                "speakerAllowlist": list(actor_context.speaker_allowlist),
                "characters": [
                    {
                        "id": character_id,
                        "name": profile.name,
                        "setting": profile.setting,
                        "toolPermissions": list(profile.tool_permissions),
                    }
                    for character_id, profile in actor_context.profiles.items()
                ],
            }
        )
        return SceneContexts(
            scene_understanding=scene_context,
            actor=actor,
            tools=(
                ()
                if simple_node
                else scene_tool_protocol_definitions(
                    program,
                    node.id,
                    state.revision,
                    node.exposed_context,
                    allowed_intent_ids=tuple(item["id"] for item in intents),
                    allowed_character_ids_by_action=_character_tool_allowlists(
                        program,
                        session,
                        node,
                    ),
                )
            ),
        )


class ValidatedCastPlanner:
    """Accept model proposals only inside a deterministic candidate envelope."""

    def __init__(self, flags: FeatureFlagConfigManager) -> None:
        flags.require(FeatureFlag.STORY_SYSTEM)
        self.flags = flags

    def validate(
        self,
        proposal: Sequence[str],
        *,
        candidate_ids: Sequence[str],
        required_ids: Sequence[str] = (),
        maximum_active: int,
    ) -> tuple[str, ...]:
        self.flags.require(FeatureFlag.STORY_SYSTEM)
        candidates = set(candidate_ids)
        proposed = tuple(dict.fromkeys(str(item) for item in proposal))
        if not set(proposed).issubset(candidates):
            raise SceneProtocolError(
                "scene.cast_proposal_id",
                "cast proposal contains an ineligible character ID",
            )
        combined = tuple(dict.fromkeys((*required_ids, *proposed)))
        if len(combined) > maximum_active:
            raise SceneProtocolError(
                "scene.cast_proposal_size",
                "cast proposal exceeds maxActive",
            )
        return combined


class SceneOrchestrator:
    """Run a bounded proposal loop; only StorySession may mutate story state."""

    def __init__(
        self,
        flags: FeatureFlagConfigManager,
        *,
        program: StoryProgram,
        session: StorySession,
        cast_service: StoryCastApplicationService,
        model: SceneModelPort,
        context_builder: SceneContextBuilder | None = None,
        max_rounds: int = MAX_SCENE_TOOL_ROUNDS,
        max_tool_calls: int = MAX_SCENE_TOOL_CALLS,
        repair_attempts: int = 1,
        locale: LocaleInput = None,
    ) -> None:
        flags.require(FeatureFlag.STORY_SYSTEM)
        self.flags = flags
        self.program = program
        self.session = session
        self.cast_service = cast_service
        self.model = model
        self.context_builder = context_builder or SceneContextBuilder(flags)
        self.max_rounds = max(1, min(MAX_SCENE_TOOL_ROUNDS, int(max_rounds)))
        self.max_tool_calls = max(1, min(MAX_SCENE_TOOL_CALLS, int(max_tool_calls)))
        self.repair_attempts = max(0, min(2, int(repair_attempts)))
        self.locale = locale
        self._tool_records: dict[str, _ToolRecord] = {}
        self._scope: SceneTurnScope | None = None
        self._presentation_events: list[Mapping[str, Any]] = []

    def handle_free_text(
        self,
        text: str,
        *,
        command_id: str,
        message_id: str,
        user_name: str = "你",
    ) -> SceneTurnResult:
        self.flags.require(FeatureFlag.STORY_SYSTEM)
        user_text = str(text).strip()
        if not user_text:
            raise ValueError("scene input cannot be empty")
        command = SceneTurnCommand(
            command_id=command_id,
            message_id=message_id,
            text=user_text,
        )
        try:
            existing = self.session.lookup_recorded_command(command)
        except StoryCommandConflictError as error:
            raise SceneProtocolError(
                "scene.command_id_conflict",
                "scene command ID was reused with different input",
            ) from error
        if existing is not None:
            payload = existing.ack.get("sceneTurn")
            if not isinstance(payload, Mapping):
                raise SceneProtocolError(
                    "scene.turn_payload",
                    "stored scene turn is invalid",
                )
            return SceneTurnResult.from_payload(payload, duplicate=True)
        scope = self.session.begin_scene_turn()
        self._scope = scope
        self._presentation_events = []
        actor_context = self.cast_service.resources.actor_context()
        contexts = self.context_builder.build(
            self.program,
            self.session,
            actor_context,
            user_text=user_text,
            message_id=message_id,
        )
        try:
            result = self._generate_turn(command, contexts, actor_context)
            # Persistence errors are not model failures. Keep them outside the
            # repair/fallback loop so a saved reply can be retried unchanged.
            return self._persist_turn(command, result, user_name=user_name)
        finally:
            self.session.end_scene_turn(scope)
            self._scope = None

    def _generate_turn(
        self,
        command: SceneTurnCommand,
        contexts: SceneContexts,
        actor_context: ActorContext,
    ) -> SceneTurnResult:
        command_id = command.command_id
        message_id = command.message_id
        user_text = command.text
        tool_results: list[Mapping[str, Any]] = []
        total_calls = 0
        try:
            for round_index in range(self.max_rounds):
                self._require_active_scope()
                request = self._request_payload(
                    contexts,
                    command_id=command_id,
                    round_index=round_index,
                    tool_results=tool_results,
                )
                response = self.model.complete(request)
                self._require_active_scope()
                raw_calls = response.get("toolCalls")
                if (
                    isinstance(raw_calls, Sequence)
                    and not isinstance(raw_calls, (str, bytes, bytearray))
                    and raw_calls
                ):
                    if total_calls + len(raw_calls) > self.max_tool_calls:
                        raise SceneProtocolError(
                            "scene.tool_limit",
                            "scene model exceeded the tool-call limit",
                        )
                    for raw_call in raw_calls:
                        result = self._execute_tool_call(
                            raw_call,
                            turn_command_id=command_id,
                            message_id=message_id,
                        )
                        tool_results.append(MappingProxyType(result))
                        total_calls += 1
                    actor_context = self.cast_service.resources.actor_context()
                    contexts = self.context_builder.build(
                        self.program,
                        self.session,
                        actor_context,
                        user_text=user_text,
                        message_id=message_id,
                    )
                    continue
                dialogue = self._validated_dialogue(response, actor_context)
                next_node_id = self._validated_next_node(response)
                return SceneTurnResult(
                    command_id=command_id,
                    revision=self.session.active_branch.state.revision,
                    dialogue=dialogue,
                    next_node_id=next_node_id,
                    tool_results=tuple(tool_results),
                    presentation_events=tuple(self._presentation_events),
                )
            raise SceneProtocolError(
                "scene.round_limit",
                "scene model did not finish within the bounded tool loop",
            )
        except StoryTurnCancelledError:
            raise
        except Exception as error:
            if isinstance(error, SceneProtocolError) and error.code.startswith(
                ("scene.dialogue_", "scene.transition_")
            ):
                repaired = self._repair_response(
                    contexts,
                    actor_context,
                    command_id=command_id,
                    tool_results=tool_results,
                    error=error,
                )
                if repaired is not None:
                    repaired_dialogue, repaired_next_node_id = repaired
                    return SceneTurnResult(
                        command_id=command_id,
                        revision=self.session.active_branch.state.revision,
                        dialogue=repaired_dialogue,
                        next_node_id=repaired_next_node_id,
                        tool_results=tuple(tool_results),
                        diagnostic=error.code,
                        presentation_events=tuple(self._presentation_events),
                    )
            return self._fallback(
                command_id,
                tool_results,
                getattr(error, "code", type(error).__name__),
            )

    def _require_active_scope(self) -> None:
        scope = self._scope
        if scope is None:
            raise StoryTurnCancelledError(
                "scene.session_invalid",
                "scene turn is no longer bound to this session",
            )
        self._scope = self.session.validate_scene_scope(scope)

    def _persist_turn(
        self,
        command: SceneTurnCommand,
        result: SceneTurnResult,
        *,
        user_name: str,
    ) -> SceneTurnResult:
        advance = (
            None
            if result.degraded
            else self._simple_node_command(
                result.next_node_id, command_id=command.command_id
            )
        )
        if advance is not None:
            result = replace(result, next_node_id=advance.next_node_id)
        ack = self.session.record_scene_turn(
            command,
            result_payload=result.to_payload(),
            scene_scope=self._scope,
            advance_command=advance,
            user_name=user_name,
        )
        payload = ack.get("sceneTurn")
        if isinstance(payload, Mapping):
            return SceneTurnResult.from_payload(payload, duplicate=result.duplicate)
        return result

    def _execute_story_command(self, command: Any) -> Any:
        self._require_active_scope()
        ack = self.session.execute(command, scene_scope=self._scope)
        if self._scope is not None:
            self._scope = replace(self._scope, generation=ack.generation)
        self._presentation_events.extend(ack.presentation_events)
        return ack

    def _execute_tool_call(
        self,
        raw_call: Any,
        *,
        turn_command_id: str,
        message_id: str,
    ) -> dict[str, Any]:
        if not isinstance(raw_call, Mapping):
            raise SceneProtocolError(
                "scene.tool_schema",
                "tool call must be an object",
            )
        tool_call_id = str(raw_call.get("id") or "").strip()
        name = str(raw_call.get("name") or "").strip()
        arguments = raw_call.get("arguments")
        if not tool_call_id or not name or not isinstance(arguments, Mapping):
            raise SceneProtocolError(
                "scene.tool_schema",
                "tool call id, name, and arguments are required",
            )
        record_key = f"{turn_command_id}:{tool_call_id}"
        payload_hash = hashlib.sha256(
            json.dumps(
                {"name": name, "arguments": _protocol_value(arguments)},
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            ).encode("utf-8")
        ).hexdigest()
        existing = self._tool_records.get(record_key)
        if existing is not None:
            if existing.payload_hash != payload_hash:
                raise SceneProtocolError(
                    "scene.tool_id_conflict",
                    "tool-call ID was reused with different arguments",
                )
            return {**dict(existing.result), "duplicate": True}
        try:
            result = self._dispatch_tool(
                name,
                arguments,
                command_id=record_key,
                message_id=message_id,
            )
        except Exception as error:
            result = {
                "toolCallId": tool_call_id,
                "name": name,
                "ok": False,
                "errorCode": getattr(error, "code", type(error).__name__),
                "error": str(error)[:500],
            }
        frozen = MappingProxyType(result)
        self._tool_records[record_key] = _ToolRecord(payload_hash, frozen)
        while len(self._tool_records) > 512:
            self._tool_records.pop(next(iter(self._tool_records)))
        return dict(result)

    def _dispatch_tool(
        self,
        name: str,
        arguments: Mapping[str, Any],
        *,
        command_id: str,
        message_id: str,
    ) -> dict[str, Any]:
        state = self.session.active_branch.state
        expected_node_id, expected_revision = _request_boundary(arguments)
        if name == "perform_intent":
            ack = self._execute_story_command(
                PerformIntent(
                    command_id=command_id,
                    expected_revision=expected_revision,
                    intent_id=str(arguments.get("intentId") or ""),
                    expected_node_id=expected_node_id,
                )
            )
        elif name == "apply_semantic_signal":
            signal_id = str(arguments.get("signalId") or "")
            if signal_id not in self.program.semantic_signals_by_id:
                raise SceneProtocolError(
                    "scene.signal_id",
                    "semantic signal ID is not published",
                )
            strength = SignalStrength(str(arguments.get("strength") or ""))
            speech_act = SpeechAct(str(arguments.get("speechAct") or ""))
            confidence = float(arguments.get("confidence"))
            fingerprint = hashlib.sha256(
                f"{signal_id}\0{message_id}".encode("utf-8")
            ).hexdigest()
            ack = self._execute_story_command(
                ApplySemanticSignals(
                    command_id=command_id,
                    expected_revision=expected_revision,
                    candidates=(
                        SemanticSignalCandidate(
                            signal_id=signal_id,
                            strength=strength,
                            confidence=confidence,
                            speech_act=speech_act,
                            fingerprint=fingerprint,
                            source_message_id=message_id,
                            cause_group=f"{message_id}:{signal_id}",
                        ),
                    ),
                    context=SemanticSignalContext(
                        turn_id=message_id,
                        scene_id=state.current_node_id,
                        chapter_id=f"story:{self.program.story_version}",
                    ),
                )
            )
        elif name == "request_character_entry":
            ack = self._execute_story_command(
                RequestCharacterEntry(
                    command_id=command_id,
                    expected_revision=expected_revision,
                    character_id=str(arguments.get("characterId") or ""),
                    reason_id=str(arguments.get("reasonId") or ""),
                    expected_node_id=expected_node_id,
                )
            )
        elif name == "request_character_exit":
            ack = self._execute_story_command(
                RequestCharacterExit(
                    command_id=command_id,
                    expected_revision=expected_revision,
                    character_id=str(arguments.get("characterId") or ""),
                    reason_id=str(arguments.get("reasonId") or ""),
                    expected_node_id=expected_node_id,
                )
            )
        elif name == "request_character_replace":
            ack = self._execute_story_command(
                RequestCharacterReplace(
                    command_id=command_id,
                    expected_revision=expected_revision,
                    outgoing_character_id=str(
                        arguments.get("outgoingCharacterId") or ""
                    ),
                    incoming_character_id=str(
                        arguments.get("incomingCharacterId") or ""
                    ),
                    reason_id=str(arguments.get("reasonId") or ""),
                    expected_node_id=expected_node_id,
                )
            )
        else:
            raise SceneProtocolError(
                "scene.tool_name",
                f"tool {name!r} is not available",
            )
        return {
            "toolCallId": command_id.rpartition(":")[2],
            "name": name,
            "ok": True,
            "revision": ack.revision,
            "eventIds": list(ack.event_ids),
        }

    def _validated_dialogue(
        self,
        response: Mapping[str, Any],
        actor_context: ActorContext,
    ) -> tuple[SceneDialogueItem, ...]:
        raw_dialogue = response.get("dialogue")
        if not isinstance(raw_dialogue, Sequence) or isinstance(
            raw_dialogue, (str, bytes, bytearray)
        ):
            raise SceneProtocolError(
                "scene.dialogue_schema",
                "dialogue must be a list",
            )
        if not raw_dialogue or len(raw_dialogue) > MAX_DIALOGUE_ITEMS:
            raise SceneProtocolError(
                "scene.dialogue_size",
                "dialogue item count is invalid",
            )
        allowed = set(actor_context.speaker_allowlist)
        dialogue = []
        for raw_item in raw_dialogue:
            if not isinstance(raw_item, Mapping):
                raise SceneProtocolError(
                    "scene.dialogue_schema",
                    "dialogue item must be an object",
                )
            speaker = str(raw_item.get("characterId") or "").strip()
            text = str(raw_item.get("text") or "").strip()
            if speaker not in allowed:
                raise SceneProtocolError(
                    "scene.dialogue_speaker",
                    f"speaker {speaker!r} is not active",
                )
            if not text or len(text) > MAX_DIALOGUE_TEXT_CHARS:
                raise SceneProtocolError(
                    "scene.dialogue_text",
                    "dialogue text is empty or too long",
                )
            dialogue.append(
                SceneDialogueItem(
                    character_id=speaker,
                    text=text,
                    emotion=str(raw_item.get("emotion") or "")[:100],
                )
            )
        return tuple(dialogue)

    def _validated_next_node(self, response: Mapping[str, Any]) -> str | None:
        node = self.program.nodes_by_id[
            self.session.active_branch.state.current_node_id
        ]
        simple_types = {
            StoryNodeType.LIMITED_TURN.value,
            StoryNodeType.FREE_CHAT.value,
        }
        raw_target = response.get("nextNodeId")
        if raw_target is None or raw_target == "":
            target = None
        elif not isinstance(raw_target, str):
            raise SceneProtocolError(
                "scene.transition_schema",
                "nextNodeId must be a string or null",
            )
        else:
            target = raw_target.strip()
        if node.type not in simple_types:
            if target is not None:
                raise SceneProtocolError(
                    "scene.transition_unexpected",
                    "this node does not accept nextNodeId",
                )
            return None
        allowed = {transition.to_node_id for transition in node.transitions}
        if target is not None and target not in allowed:
            raise SceneProtocolError(
                "scene.transition_target",
                f"nextNodeId {target!r} is not allowed from this node",
            )
        reaches_limit = (
            node.type == StoryNodeType.LIMITED_TURN.value
            and node.max_rounds is not None
            and self.session.active_branch.state.node_turn_count + 1 >= node.max_rounds
        )
        if reaches_limit and target is None and node.default_to is None:
            raise SceneProtocolError(
                "scene.transition_required",
                "nextNodeId is required on the final round",
            )
        return target

    def _simple_node_command(
        self,
        next_node_id: str | None,
        *,
        command_id: str,
    ) -> AdvanceStoryTurn | None:
        state = self.session.active_branch.state
        node = self.program.nodes_by_id[state.current_node_id]
        if node.type not in {
            StoryNodeType.LIMITED_TURN.value,
            StoryNodeType.FREE_CHAT.value,
        }:
            return None
        effective_target = next_node_id
        if (
            effective_target is None
            and node.type == StoryNodeType.LIMITED_TURN.value
            and node.max_rounds is not None
            and state.node_turn_count + 1 >= node.max_rounds
        ):
            effective_target = node.default_to
        return AdvanceStoryTurn(
            command_id=f"{command_id}:advance",
            expected_revision=state.revision,
            expected_node_id=node.id,
            next_node_id=effective_target,
        )

    def _repair_response(
        self,
        contexts: SceneContexts,
        actor_context: ActorContext,
        *,
        command_id: str,
        tool_results: Sequence[Mapping[str, Any]],
        error: SceneProtocolError,
    ) -> tuple[tuple[SceneDialogueItem, ...], str | None] | None:
        for attempt in range(self.repair_attempts):
            try:
                response = self.model.complete(
                    {
                        **self._request_payload(
                            contexts,
                            command_id=command_id,
                            round_index=self.max_rounds + attempt,
                            tool_results=tool_results,
                        ),
                        "mode": "repair-scene-response",
                        "validationError": {
                            "code": error.code,
                            "message": str(error),
                        },
                        "tools": [],
                    }
                )
                return (
                    self._validated_dialogue(response, actor_context),
                    self._validated_next_node(response),
                )
            except Exception:
                continue
        return None

    def _request_payload(
        self,
        contexts: SceneContexts,
        *,
        command_id: str,
        round_index: int,
        tool_results: Sequence[Mapping[str, Any]],
    ) -> dict[str, Any]:
        return {
            "protocol": "shinsekai.scene.v1",
            "commandId": command_id,
            "round": round_index,
            "scene": dict(contexts.scene_understanding),
            "actorContext": dict(contexts.actor),
            "tools": [dict(item) for item in contexts.tools],
            "toolResults": [dict(item) for item in tool_results],
            "responseSchema": {
                "oneOf": [
                    {"required": ["toolCalls"]},
                    {"required": ["dialogue"]},
                ],
                "dialogueItem": {
                    "required": ["characterId", "text"],
                    "speakerAllowlist": list(
                        contexts.actor.get("speakerAllowlist", ())
                    ),
                },
                "nextNodeId": {
                    "type": ["string", "null"],
                    "allowed": [
                        transition["to"]
                        for transition in contexts.scene_understanding.get(
                            "transitions", ()
                        )
                    ],
                    "requiredOnFinalRound": bool(
                        contexts.scene_understanding.get("nodeType")
                        == StoryNodeType.LIMITED_TURN.value
                        and contexts.scene_understanding.get("maxRounds")
                        == contexts.scene_understanding.get("currentRound")
                        and contexts.scene_understanding.get("defaultTo") is None
                    ),
                },
            },
        }

    def _fallback(
        self,
        command_id: str,
        tool_results: Sequence[Mapping[str, Any]],
        diagnostic: str,
    ) -> SceneTurnResult:
        node = self.program.nodes_by_id[
            self.session.active_branch.state.current_node_id
        ]
        fallback_locale = resolve_dynamic_locale(
            self.locale,
            config_manager=getattr(self.model, "config_manager", None),
        )
        return SceneTurnResult(
            command_id=command_id,
            revision=self.session.active_branch.state.revision,
            dialogue=(
                SceneDialogueItem(
                    character_id="NARR",
                    text=render_scene_degraded_fallback(
                        node.title,
                        locale=fallback_locale,
                    ),
                ),
            ),
            tool_results=tuple(tool_results),
            degraded=True,
            diagnostic=str(diagnostic),
            presentation_events=tuple(self._presentation_events),
        )


def _optional_node_id(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _character_tool_allowlists(
    program: StoryProgram,
    session: StorySession,
    node: Any,
) -> dict[str, tuple[str, ...]]:
    state = session.active_branch.state
    active = tuple(state.cast_state.active_character_ids)
    context = CastResolutionContext(current_cast=active)
    entry_ids = session.runtime.cast_resolver.optional_candidate_ids(
        program.character_registry,
        node.cast_policy,
        context,
        exclude_ids=active,
    )
    protected = set(node.cast_policy.required) | set(
        state.cast_state.role_bindings.values()
    )
    exit_ids = tuple(
        character_id for character_id in active if character_id not in protected
    )
    return {
        "entry": entry_ids,
        "exit": exit_ids,
        "replace": tuple(dict.fromkeys((*exit_ids, *entry_ids))),
    }


def _parse_adapter_scene_response(response: Any) -> Mapping[str, Any]:
    native_calls = _native_tool_calls(response)
    if native_calls:
        return {"toolCalls": native_calls}
    return _parse_json_mapping(_adapter_text_content(response))


def _native_tool_calls(response: Any) -> list[dict[str, Any]]:
    content = getattr(response, "content", None)
    if isinstance(content, list):
        calls: list[dict[str, Any]] = []
        for block in content:
            block_type = getattr(block, "type", None)
            if block_type is None and isinstance(block, Mapping):
                block_type = block.get("type")
            if block_type != "tool_use":
                continue
            if isinstance(block, Mapping):
                calls.append(
                    {
                        "id": str(block.get("id") or ""),
                        "name": str(block.get("name") or ""),
                        "arguments": _as_argument_mapping(block.get("input")),
                    }
                )
                continue
            calls.append(
                {
                    "id": str(getattr(block, "id", "") or ""),
                    "name": str(getattr(block, "name", "") or ""),
                    "arguments": _as_argument_mapping(getattr(block, "input", None)),
                }
            )
        if calls:
            return calls
    choices = getattr(response, "choices", None)
    if not choices:
        return []
    message = choices[0].message
    raw_calls = getattr(message, "tool_calls", None) or []
    parsed: list[dict[str, Any]] = []
    for tool_call in raw_calls:
        function = getattr(tool_call, "function", None)
        if function is not None:
            name = getattr(function, "name", "")
            arguments = getattr(function, "arguments", {})
        else:
            name = getattr(tool_call, "name", "")
            arguments = getattr(tool_call, "input", {})
        parsed.append(
            {
                "id": str(getattr(tool_call, "id", "") or ""),
                "name": str(name or ""),
                "arguments": _as_argument_mapping(arguments),
            }
        )
    return parsed


def _adapter_text_content(response: Any) -> Any:
    if isinstance(response, (str, Mapping)):
        return response
    text = getattr(response, "text", None)
    if isinstance(text, str) and text.strip():
        return text
    content = getattr(response, "content", None)
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        texts = []
        for block in content:
            if getattr(block, "type", None) == "text":
                texts.append(getattr(block, "text", "") or "")
            elif isinstance(block, Mapping) and block.get("type") == "text":
                texts.append(str(block.get("text") or ""))
        if texts:
            return "".join(texts)
    choices = getattr(response, "choices", None)
    if choices:
        return getattr(choices[0].message, "content", None) or ""
    return response


def _as_argument_mapping(value: Any) -> dict[str, Any]:
    if isinstance(value, Mapping):
        return dict(value)
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return {}
        if isinstance(parsed, Mapping):
            return dict(parsed)
    return {}


def _request_boundary(arguments: Mapping[str, Any]) -> tuple[str, int]:
    node_id = str(arguments.get("expectedNodeId") or "").strip()
    try:
        revision = int(arguments.get("expectedRevision"))
    except (TypeError, ValueError) as error:
        raise SceneProtocolError(
            "scene.tool_revision",
            "tool expectedRevision is invalid",
        ) from error
    if not node_id:
        raise SceneProtocolError(
            "scene.tool_node",
            "tool expectedNodeId is empty",
        )
    return node_id, revision


def _parse_json_mapping(value: Any) -> Mapping[str, Any]:
    if isinstance(value, Mapping):
        return value
    text = str(value or "").strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as error:
        raise SceneProtocolError(
            "scene.model_json",
            "scene model did not return a JSON object",
        ) from error
    if not isinstance(parsed, Mapping):
        raise SceneProtocolError(
            "scene.model_schema",
            "scene model response must be an object",
        )
    return parsed


def _protocol_value(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {str(key): _protocol_value(item) for key, item in value.items()}
    if isinstance(value, (set, frozenset)):
        return sorted(_protocol_value(item) for item in value)
    if isinstance(value, (tuple, list)):
        return [_protocol_value(item) for item in value]
    return value
