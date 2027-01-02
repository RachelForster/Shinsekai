"""Template persistence, user prompt presets, launch session reconciliation, and runtime composition."""

from __future__ import annotations

from ai.llm.template.integrations.localization import translate_template
from ai.llm.template_generator import (
    NoValidCharactersError,
    json_format_reminder,
    normalize_selected_backgrounds,
)

from .catalog import (
    _generate_template_summary,
    _list_templates,
    _resolve_launch_primary_characters,
    _resolve_template_character_names,
    _save_template_summary,
)
from .presets import (
    _MAX_FALLBACK_PRESET_STORES,
    _fallback_preset_stores,
    _fallback_presets_lock,
    _load_user_prompt_presets,
    _normalize_applied_presets,
    _normalize_user_prompt_presets,
    _prompt_preset_store,
    _save_user_prompt_presets,
    _user_prompt_presets_file,
)
from .runtime import (
    DEFAULT_EMPTY_SCENARIO,
    _compose_for_llm,
    _compose_runtime_template,
    _default_json_format_reminder,
    _default_translate_template,
    _effective_user_scenario,
    _history_id_from_scenario,
    _latest_history_json,
    _localized_user_scenario,
    _normalize_hash_character_names,
)
from .serialization import (
    MARK_METADATA,
    MARK_SCENARIO,
    MARK_SYSTEM,
    TEMP_SPLIT_META,
    _compose_stored_template,
    _normalize_media_selection_mode,
    _parse_stored_template,
    _parse_stored_template_metadata,
    _read_split_meta,
    _safe_session_int,
    _scenario_from_template_like,
    _session_string_list,
    _template_dir,
    _template_id,
)
from .session_payload import (
    _has_untranslated_template_keys,
    _load_template_session_payload,
    _repair_template_parts_from_session_if_needed,
    _repair_template_session_if_needed,
    _resume_template_parts,
    _save_template_session_payload,
    _template_session_to_frontend,
)
from .session_reconcile import (
    _persist_template_session_repair,
    _reconcile_template_session_characters,
    _regenerate_template_session_system,
    _rename_template_session_character,
)
from .session_setup import (
    _load_template_setup_payload,
    _save_template_setup_draft_payload,
)

__all__ = [
    "DEFAULT_EMPTY_SCENARIO", "MARK_METADATA", "MARK_SCENARIO", "MARK_SYSTEM",
    "NoValidCharactersError", "TEMP_SPLIT_META", "_MAX_FALLBACK_PRESET_STORES",
    "_compose_for_llm", "_compose_runtime_template", "_compose_stored_template",
    "_default_json_format_reminder", "_default_translate_template",
    "_effective_user_scenario", "_fallback_preset_stores", "_fallback_presets_lock",
    "_generate_template_summary", "_has_untranslated_template_keys",
    "_history_id_from_scenario", "_latest_history_json", "_list_templates",
    "_load_template_session_payload", "_load_template_setup_payload",
    "_load_user_prompt_presets",
    "_localized_user_scenario", "_normalize_applied_presets",
    "_normalize_hash_character_names", "_normalize_media_selection_mode",
    "_normalize_user_prompt_presets", "_parse_stored_template",
    "_parse_stored_template_metadata", "_persist_template_session_repair",
    "_prompt_preset_store", "_read_split_meta",
    "_reconcile_template_session_characters", "_regenerate_template_session_system",
    "_rename_template_session_character", "_repair_template_parts_from_session_if_needed",
    "_repair_template_session_if_needed", "_resolve_launch_primary_characters",
    "_resolve_template_character_names", "_resume_template_parts",
    "_safe_session_int", "_save_template_session_payload",
    "_save_template_setup_draft_payload", "_save_template_summary",
    "_save_user_prompt_presets", "_scenario_from_template_like", "_session_string_list",
    "_template_dir", "_template_id", "_template_session_to_frontend",
    "_user_prompt_presets_file", "json_format_reminder", "translate_template",
]
