"""Declarative session setup & launch context contracts for SessionBehavior plugins."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any, Literal

SETUP_BLOCK_IDS = frozenset(
    {
        "characters",
        "preset-prompts",
        "system-prompt",
        "output-format",
        "user-prompt",
        "stage",
        "runtime",
        "behavior-config",
    }
)
SETUP_MODES = frozenset({"composed", "custom_page"})
SETUP_SLOTS = frozenset({"main", "sidebar"})
_MAX_ID_LEN = 128

_DEFAULT_KEY_MAP = {
    "auto_outfit_switch": "autoOutfitSwitch",
    "autoOutfitSwitch": "autoOutfitSwitch",
    "background": "background",
    "background_name": "background",
    "backgroundName": "background",
    "base_scenario": "baseScenario",
    "baseScenario": "baseScenario",
    "media_selection_mode": "mediaSelectionMode",
    "mediaSelectionMode": "mediaSelectionMode",
    "memory_mode": "memoryMode",
    "memoryMode": "memoryMode",
    "output_format": "outputFormat",
    "outputFormat": "outputFormat",
    "show_initial_sprite": "showInitialSprite",
    "showInitialSprite": "showInitialSprite",
    "system_prompt": "systemPrompt",
    "systemPrompt": "systemPrompt",
    "template_id": "templateId",
    "templateId": "templateId",
    "use_cg": "useCg",
    "useCg": "useCg",
}


def _clean_page_id(raw: object) -> str:
    cleaned = str(raw or "").strip()
    if len(cleaned) > _MAX_ID_LEN:
        raise ValueError(f"SessionSetupSpec.page_id cannot exceed {_MAX_ID_LEN} characters")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        raise ValueError("SessionSetupSpec.page_id cannot contain control characters")
    return cleaned


def _str_tuple(raw: Any) -> tuple[str, ...]:
    if raw is None or isinstance(raw, (str, bytes)):
        return ()
    if not isinstance(raw, Sequence):
        return ()
    return tuple(str(item).strip() for item in raw if str(item).strip())


def _pick_str(raw: Mapping[str, Any], *keys: str, default: str = "") -> str:
    for key in keys:
        if key in raw and raw[key] is not None:
            return str(raw[key])
    return default


@dataclass(frozen=True)
class SessionLaunchContext:
    """Immutable snapshot of template, scenario, and runtime choices at launch."""

    template_id: str = ""
    template_name: str = ""
    system_prompt: str = ""
    base_scenario: str = ""
    user_scenario: str = ""
    selected_preset_ids: tuple[str, ...] = ()
    character_names: tuple[str, ...] = ()
    primary_character_names: tuple[str, ...] = ()
    player_character: str = ""
    background: str = ""
    output_format: str = "json_v1"
    media_selection_mode: str = "indexed"
    use_cg: bool = False
    voice_language: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "templateId": self.template_id,
            "templateName": self.template_name,
            "systemPrompt": self.system_prompt,
            "baseScenario": self.base_scenario,
            "userScenario": self.user_scenario,
            "selectedPresetIds": list(self.selected_preset_ids),
            "characterNames": list(self.character_names),
            "primaryCharacterNames": list(self.primary_character_names),
            "playerCharacter": self.player_character,
            "background": self.background,
            "outputFormat": self.output_format,
            "mediaSelectionMode": self.media_selection_mode,
            "useCg": self.use_cg,
            "voiceLanguage": self.voice_language,
        }

    @classmethod
    def from_mapping(cls, raw: Mapping[str, Any] | None) -> "SessionLaunchContext":
        if not isinstance(raw, Mapping):
            return cls()
        raw_use_cg = raw.get("useCg", raw.get("use_cg", False))
        return cls(
            template_id=_pick_str(raw, "templateId", "template_id").strip(),
            template_name=_pick_str(raw, "templateName", "template_name").strip(),
            system_prompt=_pick_str(raw, "systemPrompt", "system_prompt", "system"),
            base_scenario=_pick_str(raw, "baseScenario", "base_scenario"),
            user_scenario=_pick_str(raw, "userScenario", "user_scenario", "scenario"),
            selected_preset_ids=_str_tuple(
                raw.get("selectedPresetIds", raw.get("selected_preset_ids"))
            ),
            character_names=_str_tuple(
                raw.get("characterNames", raw.get("character_names"))
            ),
            primary_character_names=_str_tuple(
                raw.get("primaryCharacterNames", raw.get("primary_character_names"))
            ),
            player_character=_pick_str(raw, "playerCharacter", "player_character").strip(),
            background=_pick_str(raw, "background", "backgroundName", "background_name"),
            output_format=_pick_str(
                raw, "outputFormat", "output_format", default="json_v1"
            ).strip()
            or "json_v1",
            media_selection_mode=_pick_str(
                raw, "mediaSelectionMode", "media_selection_mode", default="indexed"
            ).strip()
            or "indexed",
            use_cg=bool(raw_use_cg),
            voice_language=_pick_str(raw, "voiceLanguage", "voice_language").strip(),
        )


@dataclass(frozen=True)
class CharacterSelectionConstraints:
    """Character count & player-role rules enforced before launching a behavior."""

    min_count: int = 0
    max_count: int | None = None
    allow_player_character: bool = True

    def __post_init__(self) -> None:
        if isinstance(self.min_count, bool) or self.min_count < 0:
            raise ValueError("CharacterSelectionConstraints.min_count must be >= 0")
        if self.max_count is not None:
            if isinstance(self.max_count, bool) or self.max_count < max(1, self.min_count):
                raise ValueError(
                    "CharacterSelectionConstraints.max_count must be >= max(1, min_count)"
                )

    def to_camel_dict(self) -> dict[str, Any]:
        return {
            "minCount": self.min_count,
            "maxCount": self.max_count,
            "allowPlayerCharacter": self.allow_player_character,
        }


@dataclass(frozen=True)
class SetupBlockRef:
    """Reference and display overrides for one composable host setup block."""

    block_id: str
    slot: Literal["main", "sidebar"] | None = None
    order: float | None = None
    title: str = ""
    placeholder: str = ""
    i18n: Mapping[str, Mapping[str, str]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        clean_id = str(self.block_id or "").strip()
        if clean_id not in SETUP_BLOCK_IDS:
            raise ValueError(f"Unsupported setup block_id: {clean_id!r}")
        object.__setattr__(self, "block_id", clean_id)
        if self.slot is not None:
            clean_slot = str(self.slot).strip()
            if clean_slot not in SETUP_SLOTS:
                raise ValueError(f"Unsupported setup block slot: {clean_slot!r}")
            object.__setattr__(self, "slot", clean_slot)


@dataclass(frozen=True)
class SessionSetupSpec:
    """Declarative pre-launch setup layout for a plugin SessionBehavior."""

    mode: Literal["composed", "custom_page"] = "composed"
    page_id: str = ""
    blocks: tuple[SetupBlockRef | str, ...] = ()
    exclude_blocks: tuple[str, ...] = ()
    show_template_header: bool = True
    show_sidebar: bool = True
    show_launch_footer: bool = True
    config_schema: Sequence[Mapping[str, Any]] = ()
    config_i18n: Mapping[str, Mapping[str, Any]] = field(default_factory=dict)
    defaults: Mapping[str, Any] = field(default_factory=dict)
    character_constraints: CharacterSelectionConstraints | None = None
    min_height: int = 560


def validate_session_setup_spec(spec: SessionSetupSpec) -> SessionSetupSpec:
    """Validate and normalize a plugin SessionSetupSpec declaration."""
    if not isinstance(spec, SessionSetupSpec):
        raise TypeError("SessionBehaviorContribution.setup must be a SessionSetupSpec")
    clean_mode = str(spec.mode or "composed").strip().lower()
    if clean_mode not in SETUP_MODES:
        raise ValueError(f"Unsupported SessionSetupSpec.mode: {clean_mode!r}")

    clean_page_id = _clean_page_id(spec.page_id)
    if clean_mode == "custom_page" and not clean_page_id:
        raise ValueError("SessionSetupSpec with mode='custom_page' requires a non-empty page_id")

    normalized_blocks: list[SetupBlockRef] = []
    seen_blocks: set[str] = set()
    for entry in spec.blocks or ():
        ref = SetupBlockRef(block_id=entry) if isinstance(entry, str) else entry
        if not isinstance(ref, SetupBlockRef):
            raise TypeError("SessionSetupSpec.blocks entries must be SetupBlockRef or str")
        if ref.block_id in seen_blocks:
            raise ValueError(f"Duplicate setup block_id: {ref.block_id!r}")
        seen_blocks.add(ref.block_id)
        normalized_blocks.append(ref)

    normalized_excludes: list[str] = []
    seen_excludes: set[str] = set()
    for raw_exclude in spec.exclude_blocks or ():
        clean_ex = str(raw_exclude or "").strip()
        if clean_ex not in SETUP_BLOCK_IDS:
            raise ValueError(f"Unsupported exclude_blocks entry: {clean_ex!r}")
        if clean_ex not in seen_excludes:
            seen_excludes.add(clean_ex)
            normalized_excludes.append(clean_ex)

    constraints = spec.character_constraints
    if constraints is not None and not isinstance(constraints, CharacterSelectionConstraints):
        raise TypeError(
            "SessionSetupSpec.character_constraints must be a CharacterSelectionConstraints instance"
        )

    clamped_height = max(240, min(1600, int(spec.min_height or 560)))
    return replace(
        spec,
        mode=clean_mode,  # type: ignore[arg-type]
        page_id=clean_page_id,
        blocks=tuple(normalized_blocks),
        exclude_blocks=tuple(normalized_excludes),
        show_template_header=bool(spec.show_template_header),
        show_sidebar=bool(spec.show_sidebar),
        show_launch_footer=bool(spec.show_launch_footer),
        config_schema=tuple(dict(group) for group in (spec.config_schema or ())),
        config_i18n={str(k): dict(v) for k, v in (spec.config_i18n or {}).items()},
        defaults=dict(spec.defaults or {}),
        character_constraints=constraints,
        min_height=clamped_height,
    )


def _serialize_block_ref(ref: SetupBlockRef) -> dict[str, Any]:
    out: dict[str, Any] = {"blockId": ref.block_id}
    if ref.slot is not None:
        out["slot"] = ref.slot
    if ref.order is not None:
        out["order"] = float(ref.order)
    if ref.title:
        out["title"] = ref.title
    if ref.placeholder:
        out["placeholder"] = ref.placeholder
    if ref.i18n:
        out["i18n"] = {str(lang): dict(entry) for lang, entry in ref.i18n.items()}
    return out


def serialize_session_setup_spec(spec: SessionSetupSpec) -> dict[str, Any]:
    """Serialize a validated SessionSetupSpec to a camelCase bridge payload."""
    validated = validate_session_setup_spec(spec)
    defaults_out: dict[str, Any] = {}
    for raw_key, raw_val in validated.defaults.items():
        mapped = _DEFAULT_KEY_MAP.get(str(raw_key))
        if mapped:
            defaults_out[mapped] = raw_val
    payload: dict[str, Any] = {
        "mode": validated.mode,
        "blocks": [
            _serialize_block_ref(item)  # type: ignore[arg-type]
            for item in validated.blocks
        ],
        "excludeBlocks": list(validated.exclude_blocks),
        "showTemplateHeader": validated.show_template_header,
        "showSidebar": validated.show_sidebar,
        "showLaunchFooter": validated.show_launch_footer,
        "configSchema": [dict(group) for group in validated.config_schema],
        "defaults": defaults_out,
        "minHeight": validated.min_height,
    }
    if validated.page_id:
        payload["pageId"] = validated.page_id
    if validated.config_i18n:
        payload["configI18n"] = {str(k): dict(v) for k, v in validated.config_i18n.items()}
    if validated.character_constraints is not None:
        payload["characterConstraints"] = validated.character_constraints.to_camel_dict()
    return payload


__all__ = [
    "CharacterSelectionConstraints",
    "SETUP_BLOCK_IDS",
    "SETUP_MODES",
    "SETUP_SLOTS",
    "SessionLaunchContext",
    "SessionSetupSpec",
    "SetupBlockRef",
    "serialize_session_setup_spec",
    "validate_session_setup_spec",
]
