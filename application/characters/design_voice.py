"""Design previews scoped to a local bridge, an editor session and a saved character."""

from __future__ import annotations

import base64
from dataclasses import dataclass
import hashlib
import io
import json
import secrets
import time
import wave
from typing import Any

from ai.llm.template.generation.voice_design import render_voice_description_prompts
from ai.llm.template.integrations.localization import resolve_dynamic_locale
from ai.tts.adapters.fish_audio_wire import parse_character_reference_ids
from ai.tts.adapters.bailian_http import bailian_root
from ai.tts.voice_design.adapters.local_qwen import local_model_path
from ai.tts.voice_design.audio import normalize_sample, require_decoder
from ai.tts.voice_design.registry import voice_design_registry
from config.providers.tts_cloud import resolve_cloud_tts_api_key, resolve_cloud_tts_base_url
from config.providers.tts_server import is_loopback_tts_url
from config.specs import get_tts_provider_spec
from config.specs.tts import VOICE_DESIGN_SPECS, SEED_V3_URL
from core.packaging.voice_sample import publish_voice_sample
from application.characters.voice.pipeline.reference_selection import REF_MIN_SECONDS, REF_MAX_SECONDS
from sdk.adapters.voice_design import VoiceDesignRequest
from sdk.exception import AppError


@dataclass(repr=False)
class _Sample:
    owner: tuple[str, str, str]
    request_id: str
    provider: str
    line: VoiceDesignRequest
    audio: bytes
    expiry: float
    voice_id: str
    account: bytes
    preview_id: str = ""
    binding: bool = False
    pending_replace: str | None = None
    pending_reference: tuple[str, str, str] | None = None
    saved_path: str = ""


def _required(body: dict, field: str, limit: int = 128) -> str:
    value = body.get(field)
    if not isinstance(value, str) or not 0 < len(value.strip()) <= limit:
        raise AppError("voice_design.invalid")
    return value.strip()


def _endpoint(api: Any, spec: Any) -> str:
    kind = spec.voice_design.kind
    if kind == "local":
        return "local" if local_model_path() else ""
    url = resolve_cloud_tts_base_url(api, spec.id).rstrip("/")
    if kind == "bailian":
        return bailian_root(url)
    if kind == "seed" and url in (spec.default_cloud_base_url, SEED_V3_URL):
        return SEED_V3_URL
    if url not in (spec.default_cloud_base_url, *spec.voice_design.alternate_urls):
        return ""
    return url


def _model(api, spec) -> str:
    if not spec.voice_design.models:
        return ""
    extra = api.tts_extra_configs.get(spec.id, {})
    return str(extra.get("model") or spec.default_model).strip()


def _options(api, spec) -> dict:
    url = _endpoint(api, spec)
    model = _model(api, spec)
    return {
        "id": spec.id, "url": url, "model": model,
        "ready": bool(url and (spec.voice_design.kind == "local" or resolve_cloud_tts_api_key(api, spec.id))),
    }


def _trial_url(config: Any) -> str:
    getter = getattr(config, "get_gpt_sovits_config", None)
    if not callable(getter):
        return ""
    url, work, provider = getter()
    spec = get_tts_provider_spec(provider)
    if not spec or not spec.reference_trial or not is_loopback_tts_url(url):
        return ""
    kwargs = config.merged_tts_factory_kwargs(
        provider, {"tts_server_url": url, "gpt_sovits_work_path": work}
    )
    return "" if str(kwargs.get("voice") or "").strip() else url


def _previews(items: list[tuple[str, _Sample]]) -> dict:
    return {
        "samples": [
            {"id": key, "audio": base64.b64encode(item.audio).decode("ascii"),
             "canBind": bool(item.voice_id or item.preview_id),
             "requiresCreation": bool(item.preview_id and not item.voice_id)}
            for key, item in items
        ]
    }


def _design_spec(provider: str):
    spec = next((s for s in VOICE_DESIGN_SPECS if s.id == provider), None)
    if not spec:
        raise AppError("voice_design.invalid")
    return spec


def _polish(config: Any, body: dict) -> dict:
    from application.characters.generate_briefs import chat_character_text

    spec = _design_spec(_required(body, "provider"))
    draft = _required(body, "description", spec.voice_design.max_description)
    system, user = render_voice_description_prompts(
        draft, locale=resolve_dynamic_locale(config_manager=config), limit=spec.voice_design.max_description,
    )
    try:
        raw = chat_character_text(config, system, user, tools_enabled=False)
    except Exception as exc:
        if isinstance(exc, ValueError) and str(exc) == "llm_incomplete":
            raise AppError("voice_design.llm_config") from None
        raise AppError("voice_design.polish_failed") from None
    result = " ".join(raw.split())
    if not spec.voice_design.min_description <= len(result) <= spec.voice_design.max_description or "```" in result:
        raise AppError("voice_design.polish_invalid")
    return {"description": result}


def _generate(state, api, owner, body, samples):
    provider = _required(body, "provider")
    spec = _design_spec(provider)
    limits = spec.voice_design
    model = _model(api, spec)
    if limits.models and (model not in limits.models or body.get("model") != model):
        raise AppError("voice_design.model")
    speaker = _required(body, "speakerId") if limits.kind == "seed" else ""
    remaining = body.get("remaining") if speaker else None
    if speaker and (type(remaining) is not int or remaining <= 0 or body.get("confirmed") is not True):
        raise AppError("voice_design.slot")
    line = VoiceDesignRequest(
        _required(body, "description", limits.max_description), _required(body, "text", limits.max_text),
        _required(body, "lang", 3), model, speaker, remaining,
    )
    if (
        len(line.description) < limits.min_description
        or len(line.text) < limits.min_text
        or line.lang not in limits.languages
    ):
        raise AppError("voice_design.invalid")
    url = _endpoint(api, spec)
    key = resolve_cloud_tts_api_key(api, provider)
    if limits.kind == "local":
        if not url:
            raise AppError("voice_design.local_model")
    elif not key or not url:
        raise AppError("voice_design.config")
    account = _fingerprint(url, key, api, provider)
    request_id = _required(body, "requestId")
    with state.voice_design_lock:
        owned = [(k, v) for k, v in samples.items() if v.owner == owner]
        previous = [(k, v) for k, v in owned if v.request_id == request_id]
        if previous:
            if any(v.provider != provider or v.line != line or v.account != account for _, v in previous):
                raise AppError("voice_design.invalid")
            return _previews(previous)
        if state.voice_design_busy or len(samples) + limits.max_previews > 12:
            raise AppError("voice_design.busy")
        slots = 3 - len(owned)
        if slots < 1:
            raise AppError("voice_design.full")
        state.voice_design_busy = owner
    try:
        require_decoder()
        adapter = voice_design_registry.create(provider, api_key=key, base_url=url)
        clips = adapter.design(line)[:min(slots, limits.max_previews)]
        if not clips:
            raise AppError("voice_design.audio")
        created = [
            (
                secrets.token_hex(24),
                _Sample(owner, request_id, provider, line, normalize_sample(clip.audio),
                        time.monotonic() + 1800, clip.voice_id, account, clip.preview_id),
            )
            for clip in clips
        ]
        with state.voice_design_lock:
            if state.voice_design_cancelled:
                raise AppError("voice_design.expired")
            samples.update(created)
        return _previews(created)
    finally:
        with state.voice_design_lock:
            state.voice_design_busy = None
            state.voice_design_cancelled = False


def _fingerprint(url: str, key: str, api: Any, provider: str) -> bytes:
    group = api.tts_extra_configs.get(provider, {}).get("group_id", "")
    return hashlib.sha256(json.dumps([url, key, group]).encode()).digest()


def _voice_map(raw: Any) -> dict[str, str]:
    """Refuse a lossy rewrite if a legacy map cannot be completely parsed."""
    if raw is None or raw == "":
        return {}
    if isinstance(raw, str) and raw.lstrip().startswith("{"):
        try:
            raw = json.loads(raw)
        except (ValueError, RecursionError):
            raise AppError("voice_design.mapping") from None
    if isinstance(raw, str):
        entries = raw.replace(";", "\n").replace(",", "\n").splitlines()
        count = sum(bool(entry.strip()) for entry in entries)
    elif isinstance(raw, dict) and all(isinstance(v, (str, int, float)) for v in raw.values()):
        count = len(raw)
    else:
        raise AppError("voice_design.mapping")
    parsed = parse_character_reference_ids(raw)
    if len(parsed) != count:
        raise AppError("voice_design.mapping")
    return parsed


class _ConfirmReplacement(Exception):
    """Abort the store update without writing a draft or touching other settings."""


def _bind(state, use_case, name: str, sample: _Sample, replace: bool, create: bool) -> dict:
    provider = sample.provider
    if not sample.voice_id and not sample.preview_id:
        raise AppError("voice_design.invalid")

    spec = _design_spec(provider)

    def verify(api):
        if _model(api, spec) != sample.line.model:
            raise AppError("voice_design.model")
        url = _endpoint(api, spec)
        key = resolve_cloud_tts_api_key(api, provider)
        if sample.account != _fingerprint(url, key, api, provider):
            raise AppError("voice_design.account_changed")
        return url, key

    def update(api):
        verify(api)
        extra = api.tts_extra_configs.setdefault(provider, {})
        voices = _voice_map(extra.get("character_voices"))
        matches = [k for k in voices if k.casefold() == name.casefold()]
        if len(matches) > 1:
            raise AppError("voice_design.mapping")
        previous = voices.get(matches[0]) if matches else None
        if previous and previous != sample.voice_id and not (replace and sample.pending_replace == previous):
            sample.pending_replace = previous
            raise _ConfirmReplacement()
        if matches:
            del voices[matches[0]]
        voices[name] = sample.voice_id
        extra["character_voices"] = json.dumps(voices, ensure_ascii=False)
        return api

    if sample.preview_id and not sample.voice_id:
        if not create:
            return {"status": "create"}
        url, key = verify(state.config_manager.config.api_config)
        adapter = voice_design_registry.create(provider, api_key=key, base_url=url)
        # Keep the new ID on the candidate even if the local settings write fails.
        sample.voice_id = adapter.create_voice(sample.preview_id, sample.line.description)
    if sample.line.speaker_id:
        url, key = verify(state.config_manager.config.api_config)
        voice_design_registry.create(provider, api_key=key, base_url=url).check_ready(sample.voice_id)

    with use_case._mutation_lock:
        if str(use_case._character(name).id) != sample.owner[1]:
            raise AppError("voice_design.expired")
        try:
            updated = state.stores.api_settings.update(update)
        except _ConfirmReplacement:
            return {"status": "confirm"}
        except AppError:
            raise
        except Exception:
            raise AppError("voice_design.bind_failed") from None
        state.config_manager.config.api_config = updated
        sample.pending_replace = None
        return {"status": "bound", "active": updated.tts_provider == provider}


def _save(use_case, name, sample, body):
    # A profile containing a reference outside this range cannot be edited later.
    with wave.open(io.BytesIO(sample.audio)) as wav:
        seconds = wav.getnframes() / wav.getframerate()
    if not REF_MIN_SECONDS <= seconds <= REF_MAX_SECONDS:
        raise AppError("voice_design.duration")
    with use_case._mutation_lock:
        character = use_case._character(name)
        if str(character.id) != sample.owner[1]:
            raise AppError("voice_design.expired")
        current = (character.refer_audio_path or "", character.prompt_text or "", character.prompt_lang or "")
        if sample.saved_path:
            if current[0] != sample.saved_path:
                raise AppError("voice_design.expired")
        else:
            confirmed = body.get("replace") is True and sample.pending_reference == current
            if (any(current) or body.get("hasDraft") is True) and not confirmed:
                sample.pending_reference = current
                return {"status": "confirm"}
            with publish_voice_sample(use_case._media_dir("speech"), character.sprite_prefix, sample.audio) as path:
                updated = character.model_copy(update={
                    "refer_audio_path": path.as_posix(),
                    "prompt_text": sample.line.text,
                    "prompt_lang": sample.line.lang,
                })
                use_case._persistence_target().save_character(updated)
                sample.saved_path = path.as_posix()
                sample.pending_reference = None
        return {"status": "saved", "character": use_case._after_reload(name)}


def design_voice(state: Any, action: str, body: dict) -> dict:
    from application.characters.management import CharacterUseCase

    config = state.config_manager
    if action == "polish":
        return _polish(config, body)
    api = config.config.api_config
    if action == "options":
        return {
            "providers": [
                _options(api, spec) for spec in VOICE_DESIGN_SPECS
            ],
            "canTrial": bool(_trial_url(config)),
        }
    if action == "check-slot":
        spec = _design_spec(_required(body, "provider"))
        if spec.voice_design.kind != "seed" or _model(api, spec) not in spec.voice_design.models:
            raise AppError("voice_design.model")
        url = _endpoint(api, spec)
        key = resolve_cloud_tts_api_key(api, spec.id)
        if not key or not url:
            raise AppError("voice_design.config")
        adapter = voice_design_registry.create(spec.id, api_key=key, base_url=url)
        return {"remaining": adapter.check_slot(_required(body, "speakerId"))}
    if action not in {"generate", "save", "trial", "discard", "bind"}:
        raise AppError("voice_design.invalid")
    name = _required(body, "name", 512)
    use_case = CharacterUseCase(state)
    owner = (_required(body, "session"), str(use_case._character(name).id), name)
    samples = state.voice_design_samples
    with state.voice_design_lock:
        for key, sample in list(samples.items()):
            if sample.expiry <= time.monotonic():
                del samples[key]
        if action == "discard":
            for key, sample in list(samples.items()):
                if sample.owner == owner and (not body.get("id") or body["id"] == key):
                    del samples[key]
            if not body.get("id") and state.voice_design_busy == owner:
                state.voice_design_cancelled = True
            return {}
        if action in ("save", "trial", "bind"):
            sample = samples.get(_required(body, "id"))
            if not sample or sample.owner != owner:
                raise AppError("voice_design.expired")
            if action == "bind":
                if sample.binding:
                    raise AppError("voice_design.busy")
                sample.binding = True
            if action == "save":
                return _save(use_case, name, sample, body)
    if action == "bind":
        try:
            return _bind(state, use_case, name, sample, body.get("replace") is True, body.get("create") is True)
        finally:
            with state.voice_design_lock:
                sample.binding = False
    if action == "generate":
        return _generate(state, api, owner, body, samples)
    if action == "trial":
        url = _trial_url(config)
        if not url:
            raise AppError("voice_design.trial")
        from ai.tts.voice_design.trial import trial_reference

        text = _required(body, "text", 200)
        if text == sample.line.text:
            raise AppError("voice_design.invalid")
        audio = trial_reference(url, sample.audio, text, sample.line.lang)
        return {"audio": base64.b64encode(audio).decode("ascii")}
    raise AppError("voice_design.invalid")
