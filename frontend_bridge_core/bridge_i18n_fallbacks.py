"""English diagnostic fallback templates for bridge errors and background tasks.

User-facing three-locale translations live in ``frontend/src/shared/i18n/messages/``
under ``error.<code>`` and ``task.bridge.<key>``. These English templates provide
readable logs and non-localized HTTP fallbacks without reading ``i18n/locales``.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

BRIDGE_TASK_KEY_PREFIX = "task.bridge."

BRIDGE_ERROR_FALLBACKS: dict[str, str] = {
    "character_name_required": "Character name is required.",
    "background_name_required": "Background name is required.",
    "chat_not_ready": "Launch failed: live chat session is not ready. Please try again later.",
    "chat_closing": "Chat session is closing. Please wait before starting again.",
    "chat_history_missing": "No chat history (*.json) found. Start a conversation first.",
    "chat_template_missing": "No usable template (.txt) found. Generate, save, or launch a template first.",
    "theme_id_invalid": "Invalid theme ID.",
    "theme_id_missing": "Theme ID is required.",
    "theme_base_outside_root": "Base theme path is outside the themes directory.",
    "theme_exists": "Theme already exists: {id}",
    "theme_exists_overwrite_hint": "Theme already exists: {id} (pass overwrite=true to overwrite)",
    "theme_manifest_invalid": "Theme not found or invalid theme.json: {id}",
    "theme_not_found": "Theme not found: {id}",
    "theme_zip_missing_manifest": "{manifest} not found in archive",
    "theme_validation_failed": "Theme validation failed:\n{errors}",
    "theme_manifest_validation_failed": "Theme manifest validation failed:\n{errors}",
    "theme_asset_validation_failed": "Theme asset validation failed:\n{errors}",
    "theme_builtin_readonly": "Built-in theme cannot be edited: {id}",
    "theme_builtin_undeletable": "Built-in theme cannot be deleted: {id}",
    "theme_not_directory": "Theme path is not a directory: {id}",
    "theme_base_not_found": "Base theme not found: {id}",
    "theme_base_invalid": "Base theme not found or invalid: {id}",
    "theme_saved_invalid": "Saved theme is invalid: {id}",
    "theme_asset_missing": "No theme asset file uploaded.",
    "theme_asset_type_unsupported": "Unsupported theme asset format: {filename}",
    "theme_asset_path_invalid": "Invalid theme asset path: {path}",
    "theme_asset_not_found": "Theme asset not found: {path}",
    "theme_asset_protected": "Protected theme file cannot be deleted: {path}",
    "theme_asset_too_large": "Theme asset file exceeds the 20 MB size limit.",
    "llm_fields_required": "Provider, base URL, API key, and model ID are all required.",
    "llm_base_url_quotes": "LLM API base URL must not contain quotes.",
    "vision_fields_required": "Vision adapter base URL and model ID are required; remote providers also require an API key.",
    "vision_base_url_invalid": "Vision service base URL must be a valid http(s) URL without quotes.",
    "tts_url_required": "The selected TTS engine requires a URL.",
    "tts_quotes_invalid": "TTS URL and server launch path must not contain quotes.",
    "tts_url_invalid": "TTS URL must be a valid http(s) URL.",
    "tts_work_path_required": "Local TTS engines require a server launch path.",
    "tts_work_path_not_dir": "TTS server launch path must be an existing directory.",
    "llm_base_and_key_required": "Please enter the LLM base URL and API key first.",
    "llm_model_required": "Please enter the LLM model ID first.",
    "plugin_slot_display_only": "This plugin slot is display-only and has no executable action.",
    "voice_segment_not_found": "Voice segment not found.",
    "theme_zip_missing": "No theme archive uploaded.",
    "path_not_found": "Path does not exist: {path}",
    "path_not_directory": "Not a directory: {path}",
    "directory_read_failed": "Failed to read directory: {path}: {error}",
    "mobile_no_lan_ipv4": "No usable LAN IPv4 address detected. Connect to Wi-Fi or Ethernet and try again.",
    "mobile_qrcode_missing": "QR code component is not installed. Re-run the installer or execute `pip install qrcode`.",
    "mobile_pillow_missing": "QR code component or Pillow is not installed. Please re-run the installer.",
    "mobile_lan_unavailable": "Detected LAN address is unavailable.",
    "mobile_port_open_failed": "Failed to open mobile access port. Check firewall or port conflicts{detail}",
}

BRIDGE_TASK_FALLBACKS: dict[str, str] = {
    "bg_auto_label_title": "Auto-label background images for {name}",
    "image_auto_label_queued": "Image auto-labeling task queued.",
    "char_auto_label_title": "Auto-label sprites for {name}",
    "plan_sprites_title": "Plan sprite prompts",
    "plan_sprites_preparing": "Preparing sprite plan.",
    "render_sprite_title": "Generate character sprite",
    "render_sprite_preparing": "Preparing image generation.",
    "capture_frame_title": "Capture sprite frame",
    "capture_frame_preparing": "Preparing video frame capture.",
    "cutout_sprite_title": "Remove sprite background",
    "cutout_sprite_preparing": "Preparing background removal.",
    "animate_sprite_title": "Generate transparent animated sprite",
    "animate_sprite_preparing": "Preparing H3 animation and frame-by-frame cutout.",
    "transition_sprite_title": "Generate sprite transition",
    "transition_sprite_preparing": "Preparing 22-frame transparent transition.",
    "analyze_transitions_title": "Analyze frequent sprite transitions",
    "analyze_transitions_preparing": "Preparing recent chat analysis.",
    "mouth_sync_title": "Generate sprite lip-sync",
    "mouth_sync_preparing": "Preparing lip-sync generation and matching.",
    "mouth_setup_title": "Prepare lip-sync runtime resources",
    "mouth_setup_preparing": "Preparing recognition resources.",
    "char_voice_prepare_title": "Prepare voice assets for {name}",
    "char_voice_prepare_queued": "Character voice preparation queued.",
    "music_cover_title": "Music cover pipeline",
    "music_cover_queued": "Music cover pipeline queued.",
    "music_cover_running": "Running music cover pipeline.",
    "tts_bundle_title": "TTS bundle download",
    "tts_bundle_queued": "TTS bundle download queued.",
    "tools_prompts_title": "Generate sprite prompts",
    "tools_prompts_queued": "Sprite prompt generation queued.",
    "tools_prompts_running": "Generating sprite prompts.",
    "tools_prompts_done": "Prompts generated.",
    "tools_sprites_title": "Batch generate sprites",
    "tools_sprites_queued": "Batch sprite generation queued.",
    "tools_sprites_running": "Generating sprites in batch.",
    "tools_sprites_done": "Generated {count} sprites (output directory: {dir})",
    "tools_crop_title": "Batch crop sprites",
    "tools_crop_queued": "Sprite cropping task queued.",
    "tools_crop_running": "Cropping sprites in batch.",
    "tools_rmbg_title": "Batch remove sprite backgrounds",
    "tools_rmbg_queued": "Sprite background removal queued.",
    "tools_rmbg_running": "Removing sprite backgrounds in batch.",
    "mcp_apply_title": "Save and apply MCP configuration",
    "mcp_apply_queued": "MCP save-and-apply task queued.",
    "mcp_preview_title": "Refresh MCP tool list",
    "mcp_preview_queued": "MCP tool preview task queued.",
    "plugin_install_title": "Install plugin {id}",
    "plugin_install_queued": "Plugin installation task queued.",
    "app_update_title": "Update application",
    "app_update_queued": "Application update task queued.",
    "story_edit_title": "Edit story",
    "story_edit_running": "Generating candidate edits.",
    "memory_import_title": "Import long-term memories for {name}",
    "memory_import_title_default": "Import long-term memories for character",
    "memory_import_queued": "Long-term memory import queued.",
    "knowledge_import_title": "Import knowledge for {name}",
    "knowledge_import_title_default": "Import knowledge",
    "knowledge_import_queued": "Knowledge import queued.",
}


def format_bridge_fallback(
    templates: Mapping[str, str],
    key: str,
    params: Mapping[str, Any] | None = None,
) -> str:
    """Format an English diagnostic fallback string for ``key`` with safe interpolation."""
    template = templates.get(key, key)
    if params:
        try:
            return template.format(**params)
        except (KeyError, ValueError):
            return template
    return template
