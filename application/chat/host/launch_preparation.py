"""Prepare templates, configuration and a trusted child launch plan."""

from __future__ import annotations
from typing import Any
from pathlib import Path
from collections.abc import Callable
import json
import os
import sys
from sdk.desktop_only import is_mobile
from application.chat.host.ports import LaunchPlan, LaunchRejected
from application.chat.build_effect_context import SelectedEffectContext
from ai.llm.template.integrations.localization import (
    resolve_template_locale,
    translate_template,
)
from config.models import (
    SELF_PERSONA_NAME,
    find_self_persona,
    is_self_persona,
    is_self_persona_id,
    is_self_persona_name,
)
from application.chat.templates import (
    TEMP_SPLIT_META,
    _compose_runtime_template,
    _history_id_from_scenario,
    _template_dir,
)
from application.chat.dialog_formats import normalize_output_format
from application.chat.history.paths import is_unc_history_path
from application.chat.runtime.launch_args import CHAT_LAUNCH_CONFIG_ENV
from core.chat_history.storage import chat_history_session_dir, register_session_history_path
from core.media.chat_attachments import CHAT_ATTACHMENTS_ROOT_ENV


class ChatLaunchPreparation:
    def __init__(
        self,
        *,
        project_root: Callable[[], Path],
        app_root: Callable[[Any], Path],
        exe_candidates: Callable[[Any], list[Path]],
        main_py: Callable[[], Path],
        mobile_launcher_ready: Callable[[], bool] | None = None,
    ) -> None:
        self.project_root, self.app_root = project_root, app_root
        self.exe_candidates, self.main_py = exe_candidates, main_py
        self.mobile_launcher_ready = mobile_launcher_ready

    def prepare(
        self,
        state: Any,
        *,
        character_names: list[str] | None = None,
        primary_character_names: list[str] | None = None,
        effect_names: str = "",
        effect_context: SelectedEffectContext | None = None,
        history_file: str,
        init_sprite_path: str,
        show_initial_sprite: bool = True,
        room_id: str,
        selected_bg: str,
        selected_backgrounds: list[str] | None = None,
        system_template: str,
        use_cg: bool,
        user_scenario: str,
        stream_endpoint: str = "",
        init_stream_endpoint: str = "",
        workflow_path: str = "",
        media_selection_mode: str = "indexed",
        output_format: str = "json_v1",
        use_current_template_for_history: bool = False,
    ) -> LaunchPlan | LaunchRejected:
        raw_user_scenario = (user_scenario or "").strip()
        chat_session = getattr(state, "chat_session", {}) or {}
        player_name = str(chat_session.get("playerCharacter") or "")
        read_player_speech = bool(chat_session.get("readPlayerSpeech", False))
        from ai.llm.template.dialog.sections.player import (
            player_runtime_prompt,
            strip_self_persona_block,
        )

        locale = resolve_template_locale(
            getattr(state, "stores", None) or state.config_manager
        )
        getter_self = getattr(state.config_manager, "get_self_persona", None)
        self_char = (
            getter_self()
            if callable(getter_self)
            else (
                find_self_persona(getattr(getattr(state.config_manager, "config", None), "characters", ()) or ())
                or (
                    state.config_manager.get_character_by_name(SELF_PERSONA_NAME)
                    if callable(getattr(state.config_manager, "get_character_by_name", None))
                    else None
                )
            )
        )
        self_char_name = str(getattr(self_char, "name", "") or "").strip()

        def _is_self_ref(ref_name: str) -> bool:
            cleaned = str(ref_name or "").strip()
            if not cleaned:
                return False
            if is_self_persona_name(cleaned) or is_self_persona_id(cleaned):
                return True
            if self_char_name and cleaned.casefold() == self_char_name.casefold():
                return True
            getter = getattr(state.config_manager, "get_character_by_name", None)
            candidate = getter(cleaned) if callable(getter) else None
            return candidate is not None and is_self_persona(candidate)

        has_self_in_cast = any(_is_self_ref(ch) for ch in (character_names or ()))
        self_as_player = _is_self_ref(player_name)
        self_as_npc_cast = has_self_in_cast and not self_as_player
        resolved_output_format = normalize_output_format(output_format)
        player_rules = player_runtime_prompt(
            state.config_manager,
            player_name,
            allow_dialogue=bool(chat_session.get("allowPlayerDialogue", True)),
            read_speech=read_player_speech,
            media_selection_mode=media_selection_mode,
            character_names=character_names,
            output_format=resolved_output_format,
        )
        effective_system = system_template or ""
        # Old generated templates may contain a background persona even with no player.
        stripped_system = strip_self_persona_block(effective_system)
        if stripped_system != effective_system:
            effective_system = stripped_system
            if self_as_npc_cast and self_char is not None:
                self_label = self_char_name or SELF_PERSONA_NAME
                setting = str(getattr(self_char, "character_setting", "") or "").strip()
                identity_note = translate_template(
                    "self_persona_identity_note",
                    locale=locale,
                ).strip()
                if (setting and setting not in effective_system) or (
                    not setting and identity_note and identity_note not in effective_system
                ):
                    body_lines = [identity_note] if identity_note else []
                    if setting:
                        body_lines.append(setting)
                    profile_header = (
                        translate_template(
                            "profile_for",
                            locale=locale,
                            name=self_label,
                        )
                        + "\n".join(body_lines)
                    )
                    effective_system = (
                        f"{effective_system}\n\n{profile_header}"
                        if effective_system
                        else profile_header
                    )
        if player_rules and player_rules.strip() not in effective_system:
            effective_system = effective_system + "\n" + player_rules
        template = _compose_runtime_template(
            effective_system,
            user_scenario,
            effect_context,
            locale=locale,
            output_format=resolved_output_format,
        )
        template_dir = _template_dir(state)
        split_meta_path = template_dir / TEMP_SPLIT_META
        selected_presets = list(chat_session.get("selectedPresetIds") or ())
        template_id_meta = str(chat_session.get("templateId") or "")
        template_name_meta = str(chat_session.get("templateName") or "")
        raw_base_scenario = chat_session.get("baseScenario")
        split_meta_payload: dict[str, Any] = {
            "scenario": raw_user_scenario,
            "system": system_template,
        }
        if isinstance(raw_base_scenario, str) and (
            raw_base_scenario != raw_user_scenario or bool(selected_presets)
        ):
            split_meta_payload["baseScenario"] = raw_base_scenario
        if template_id_meta:
            split_meta_payload["templateId"] = template_id_meta
        if template_name_meta:
            split_meta_payload["templateName"] = template_name_meta
        if selected_presets:
            split_meta_payload["selectedPresetIds"] = selected_presets
        (template_dir / "_temp.txt").write_text(template, encoding="utf-8")
        split_meta_path.write_text(
            json.dumps(split_meta_payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        sc = state.config_manager.config.system_config.model_copy(deep=True)
        sc.live_room_id = room_id
        state.config_manager.config.system_config = sc
        state.config_manager.save_system_config()
        template_hash = _history_id_from_scenario(user_scenario, character_names)
        history_path = (
            Path(history_file)
            if history_file
            else Path(state.history_dir) / template_hash
        )
        history_argument = str(history_path)
        if not is_unc_history_path(history_path):
            if (
                history_path.suffix.lower() == ".json"
                and history_path.exists()
                and history_path.is_file()
            ):
                history_path.parent.mkdir(parents=True, exist_ok=True)
            else:
                chat_history_session_dir(history_path).mkdir(
                    parents=True, exist_ok=True
                )
            history_argument = str(history_path.resolve())
        project_root = self.project_root()
        app_root = self.app_root(state)
        tts_slug = (
            str(
                state.config_manager.config.api_config.tts_provider or "gpt-sovits"
            ).strip()
            or "gpt-sovits"
        )
        launch_config = {
            "template": "_temp",
            "init_sprite_path": init_sprite_path or "",
            "show_initial_sprite": show_initial_sprite,
            "history": history_argument,
            "bg": selected_bg,
            "background_names": json.dumps(
                selected_backgrounds or [selected_bg],
                ensure_ascii=False,
            ),
            "effect_names": effect_names,
            "t2i": "ComfyUI" if use_cg else "",
            "room_id": room_id,
            "tts": tts_slug,
            "media_selection_mode": (
                "semantic" if media_selection_mode == "semantic" else "indexed"
            ),
            "output_format": resolved_output_format,
        }
        if character_names:
            launch_config["characters"] = json.dumps(
                character_names, ensure_ascii=False
            )
        if primary_character_names is not None:
            launch_config["primary_characters"] = json.dumps(
                list(primary_character_names), ensure_ascii=False
            )
        user_display_name = str(chat_session.get("userDisplayName") or "").strip()
        if user_display_name:
            launch_config["user_display_name"] = user_display_name
        if player_name:
            launch_config["player_character"] = player_name
            launch_config["read_player_speech"] = read_player_speech
            launch_config["allow_player_dialogue"] = bool(
                chat_session.get("allowPlayerDialogue", True)
            )
        memory_mode = str(chat_session.get("memoryMode") or "").strip()
        if memory_mode:
            launch_config["memory_mode"] = memory_mode
        if "autoOutfitSwitch" in chat_session and isinstance(
            chat_session.get("autoOutfitSwitch"), bool
        ):
            launch_config["auto_outfit_switch"] = bool(
                chat_session["autoOutfitSwitch"]
            )
        initial_outfits = chat_session.get("initialOutfits")
        if isinstance(initial_outfits, dict) and initial_outfits:
            launch_config["initial_outfits"] = json.dumps(
                initial_outfits, ensure_ascii=False
            )
        if stream_endpoint:
            launch_config["stream_endpoint"] = stream_endpoint
        if init_stream_endpoint:
            launch_config["init_stream_endpoint"] = init_stream_endpoint
        if workflow_path:
            launch_config["workflow"] = workflow_path
        behavior_id = str(chat_session.get("behaviorId") or "").strip()
        if behavior_id:
            launch_config["behavior_id"] = behavior_id
            behavior_config = chat_session.get("behaviorConfig")
            if isinstance(behavior_config, dict) and behavior_config:
                launch_config["behavior_config"] = json.dumps(
                    behavior_config, ensure_ascii=False
                )
            elif isinstance(behavior_config, str) and behavior_config.strip():
                launch_config["behavior_config"] = behavior_config.strip()
            behavior_launch_meta: dict[str, Any] = {
                "metaPath": str(split_meta_path.resolve()),
                "templateId": template_id_meta,
                "templateName": template_name_meta,
                "selectedPresetIds": selected_presets,
                "useCg": bool(use_cg),
                "voiceLanguage": str(chat_session.get("voiceLanguage") or ""),
            }
            if isinstance(raw_base_scenario, str):
                behavior_launch_meta["baseScenario"] = raw_base_scenario
            launch_config["behavior_launch_context"] = json.dumps(
                behavior_launch_meta,
                ensure_ascii=False,
            )
        env = os.environ.copy()
        if use_current_template_for_history or player_name:
            launch_config["use_current_template_for_history"] = True
        env[CHAT_LAUNCH_CONFIG_ENV] = json.dumps(launch_config, ensure_ascii=False)
        env["SHINSEKAI_PROJECT_ROOT"] = str(project_root)
        env["EASYAI_PROJECT_ROOT"] = str(project_root)
        env["SHINSEKAI_APP_ROOT"] = str(app_root)
        attachment_root = os.environ.get(CHAT_ATTACHMENTS_ROOT_ENV, "").strip() or str(
            project_root
        )
        os.environ.setdefault(CHAT_ATTACHMENTS_ROOT_ENV, attachment_root)
        env[CHAT_ATTACHMENTS_ROOT_ENV] = attachment_root
        env["SHINSEKAI_SUPPRESS_MAIN_ERROR_DIALOG"] = "1"
        api_config = state.config_manager.config.api_config
        env["SHINSEKAI_KNOWLEDGE_SEARCH_LIMIT"] = str(
            max(1, min(20, int(getattr(api_config, "knowledge_search_limit", 5) or 5)))
        )
        env["SHINSEKAI_MEMORY_AUTO_ENABLED"] = (
            "1" if bool(getattr(api_config, "memory_auto_enabled", False)) else "0"
        )
        env["SHINSEKAI_MEMORY_EXTRACT_INTERVAL_TURNS"] = str(
            max(1, int(getattr(api_config, "memory_extract_interval_turns", 5) or 5))
        )
        env["SHINSEKAI_MEMORY_SEARCH_LIMIT"] = str(
            max(1, int(getattr(api_config, "memory_search_limit", 5) or 5))
        )
        env["SHINSEKAI_MEMORY_RECENT_BUFFER_MESSAGES"] = str(
            max(2, int(getattr(api_config, "memory_recent_buffer_messages", 16) or 16))
        )
        chat_stream = getattr(state, "chat_stream", None)
        memory_service_base = str(getattr(chat_stream, "http_base", "") or "").strip()
        if memory_service_base:
            if not is_unc_history_path(history_path):
                register_session_history_path(history_argument)
            env["SHINSEKAI_MEMORY_SERVICE_URL"] = (
                f"{memory_service_base.rstrip('/')}/api/memory"
            )
            env["SHINSEKAI_KNOWLEDGE_SERVICE_URL"] = (
                f"{memory_service_base.rstrip('/')}/api/knowledge"
            )
            env["SHINSEKAI_MEMORY_SERVICE_OWNER"] = "0"
            env["SHINSEKAI_KNOWLEDGE_SERVICE_OWNER"] = "0"
        if str(getattr(state, "auth_token", "") or "").strip():
            env["SHINSEKAI_MEMORY_SERVICE_TOKEN"] = str(state.auth_token)
        if is_mobile():
            if self.mobile_launcher_ready is not None and not self.mobile_launcher_ready():
                return LaunchRejected(
                    "Embedded mobile chat launcher is not configured."
                )
            command = ["in-process-mobile-chat"]
        elif getattr(sys, "frozen", False):
            candidates = self.exe_candidates(state)
            exe = next((item for item in candidates if item.is_file()), None)
            if exe is None:
                checked = " 与 ".join((str(item) for item in candidates))
                return LaunchRejected(
                    f"启动失败: 未找到 main.exe（已检查 {checked}）。"
                )
            command = [str(exe)]
        else:
            main_py = self.main_py()
            if not main_py.is_file():
                return LaunchRejected(f"启动失败: 未找到 main.py（已检查 {main_py}）。")
            command = [sys.executable, str(main_py)]
        return LaunchPlan(command=command, cwd=project_root, environment=env)
