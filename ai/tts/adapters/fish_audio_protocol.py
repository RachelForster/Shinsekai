"""Protocol encoding, endpoint normalization, and local server discovery for Fish Audio S2 Pro."""

from __future__ import annotations

from collections.abc import Mapping
import os
from pathlib import Path
import shlex
import shutil
import sys
from typing import Any
from urllib.parse import urlparse

from ai.tts.adapters.fish_audio_llama import build_fish_audio_llama_config_schema
from ai.tts.adapters.fish_audio_wire import (
    DEFAULT_FISH_AUDIO_MODEL,
    DEFAULT_FISH_AUDIO_URL,
    FISH_AUDIO_CLOUD_HOSTS,
    normalize_prosody_speed,
    pack_msgpack,
    parse_character_reference_ids,
    resolve_fish_audio_endpoints,
)
from core.storage.layout import StorageLayout

DEFAULT_FISH_AUDIO_DECODER_CONFIG = "modded_dac_vq"


def _looks_like_checkpoint_dir(directory: Path) -> bool:
    if not directory.is_dir():
        return False
    if (directory / "config.json").is_file():
        return True
    return any(directory.glob("*.safetensors")) or any(directory.glob("*.pth"))


def _resolve_python_executable(explicit: str, work_dir: Path) -> str:
    clean = str(explicit or "").strip()
    if clean:
        path = Path(clean).expanduser()
        if path.is_file():
            return str(path.resolve())
        if path.is_dir():
            for candidate in (
                path / "Scripts" / "python.exe",
                path / "bin" / "python",
                path / "python.exe",
                path / "python",
            ):
                if candidate.is_file():
                    return str(candidate.resolve())
        which_hit = shutil.which(clean)
        if which_hit:
            return str(Path(which_hit).resolve())
        raise FileNotFoundError(f"Fish Speech python executable not found: {explicit}")

    for candidate in (
        work_dir / ".venv" / "Scripts" / "python.exe",
        work_dir / ".venv" / "bin" / "python",
        work_dir / "venv" / "Scripts" / "python.exe",
        work_dir / "venv" / "bin" / "python",
        work_dir / "runtime" / "python.exe",
        work_dir / "runtime" / "bin" / "python",
    ):
        if candidate.is_file():
            return str(candidate.resolve())
    return sys.executable


def find_fish_speech_server_script(work_dir: Path) -> Path | None:
    """Locate ``tools/api_server.py`` or ``api_server.py`` under ``work_dir``."""
    for candidate in (work_dir / "tools" / "api_server.py", work_dir / "api_server.py"):
        if candidate.is_file():
            return candidate.resolve()
    return None


def resolve_local_fish_speech_launch(
    *,
    work_path: str | Path | None = None,
    llama_checkpoint_path: str = "",
    decoder_checkpoint_path: str = "",
    python_path: str = "",
    project_root: str | os.PathLike[str] | None = None,
) -> tuple[str, Path, Path, Path | None, Path]:
    """Resolve ``(python_exe, api_script, llama_ckpt, decoder_ckpt, work_dir)``."""
    layout = StorageLayout.from_env(project_root)
    raw_work = str(work_path or "").strip()
    work_dir = (
        Path(raw_work).expanduser().resolve()
        if raw_work
        else layout.model_dir("fish-audio-s2-pro").resolve()
    )
    if not work_dir.is_dir():
        raise FileNotFoundError(f"Fish Speech directory not found: {work_dir}")

    api_script = find_fish_speech_server_script(work_dir)
    if api_script is None:
        raise FileNotFoundError(
            f"Fish Speech tools/api_server.py not found under {work_dir}."
        )

    python_exe = _resolve_python_executable(python_path, work_dir)

    raw_llama = str(llama_checkpoint_path or "").strip()
    if raw_llama:
        llama_ckpt = Path(raw_llama).expanduser().resolve()
        if not llama_ckpt.is_dir():
            raise FileNotFoundError(
                f"Fish Audio S2 Pro checkpoint directory not found: {llama_ckpt}"
            )
    else:
        candidates = (
            work_dir / "checkpoints" / "s2-pro",
            layout.model_dir("fish-audio-s2-pro"),
        )
        found_ckpt = next(
            (cand.resolve() for cand in candidates if _looks_like_checkpoint_dir(cand)),
            None,
        )
        if found_ckpt is None or not found_ckpt.is_dir():
            raise FileNotFoundError(
                f"Fish Audio S2 Pro weights not found (checked {candidates[0]} and {candidates[1]})."
            )
        llama_ckpt = found_ckpt

    raw_decoder = str(decoder_checkpoint_path or "").strip()
    decoder_ckpt: Path | None = None
    if raw_decoder:
        decoder_path = Path(raw_decoder).expanduser().resolve()
        if not decoder_path.is_file():
            raise FileNotFoundError(
                f"Fish Audio S2 Pro decoder checkpoint not found: {decoder_path}"
            )
        decoder_ckpt = decoder_path
    else:
        for candidate in (
            llama_ckpt / "codec.pth",
            work_dir / "checkpoints" / "s2-pro" / "codec.pth",
        ):
            if candidate.is_file():
                decoder_ckpt = candidate.resolve()
                break

    return python_exe, api_script, llama_ckpt, decoder_ckpt, work_dir


def build_fish_speech_server_cmd(
    *,
    python_exe: str,
    api_script: Path,
    server_url: str,
    llama_ckpt: Path,
    decoder_ckpt: Path | None,
    decoder_config_name: str,
    compile_model: bool = False,
    half_precision: bool = False,
    api_key: str = "",
    extra_args: str = "",
) -> list[str]:
    """Assemble the subprocess command line for ``tools/api_server.py``."""
    parsed = urlparse(server_url)
    host = (parsed.hostname or "").strip().strip("[]").lower()
    port = int(parsed.port or 8080)
    if host == "0.0.0.0":
        listen_addr = f"0.0.0.0:{port}"
    elif ":" in host:
        listen_addr = f"[{host}]:{port}"
    else:
        listen_addr = f"127.0.0.1:{port}"
    cmd = [
        python_exe,
        str(api_script),
        "--listen",
        listen_addr,
        "--llama-checkpoint-path",
        str(llama_ckpt),
    ]
    if decoder_ckpt is not None:
        cmd.extend(["--decoder-checkpoint-path", str(decoder_ckpt)])
        if decoder_config_name:
            cmd.extend(["--decoder-config-name", decoder_config_name])
    if compile_model:
        cmd.append("--compile")
    if half_precision:
        cmd.append("--half")
    if api_key:
        cmd.extend(["--api-key", api_key])
    if extra_args:
        cmd.extend(shlex.split(extra_args, posix=(os.name != "nt")))
    return cmd


def _schema_option(
    field_type: str,
    label: str,
    label_key: str,
    default: Any,
    **extra: Any,
) -> dict[str, Any]:
    return {
        "type": field_type,
        "label": label,
        "labelKey": label_key,
        "default": default,
        **extra,
    }


def build_fish_audio_config_schema() -> dict[str, dict[str, Any]]:
    """Return configurable Fish Audio S2 Pro adapter fields for API settings."""
    p = "ops.api.tts.fishAudio.extra"
    llama_schema = build_fish_audio_llama_config_schema()
    schema: dict[str, dict[str, Any]] = {
        "backend": llama_schema["backend"],
        "base_url": _schema_option(
            "str", "Fish Audio API / Local Server URL", f"{p}.baseUrl", DEFAULT_FISH_AUDIO_URL
        ),
        "api_key": _schema_option(
            "str", "Fish Audio API Key", f"{p}.apiKey", "", secret=True
        ),
        "model": _schema_option(
            "str", "Fish Audio Model (e.g. s2-pro)", f"{p}.model", DEFAULT_FISH_AUDIO_MODEL
        ),
        "reference_id": _schema_option(
            "str",
            "Default Reference Voice ID (leave blank for character audio cloning)",
            f"{p}.referenceId",
            "",
        ),
        "character_reference_ids": _schema_option(
            "str",
            "Per-character Reference IDs (JSON or Name=ID lines, optional)",
            f"{p}.characterReferenceIds",
            "",
        ),
        "enable_inline_tags": _schema_option(
            "bool",
            "Enable Inline Voice Tags (e.g. [laugh], [soft whisper])",
            f"{p}.enableInlineTags",
            True,
        ),
        "latency": _schema_option(
            "str", "Latency Mode", f"{p}.latency", "normal", choices=["normal", "balanced"]
        ),
        "chunk_length": _schema_option(
            "int", "Chunk Length", f"{p}.chunkLength", 200, min=100, max=300, step=10
        ),
        "temperature": _schema_option(
            "float", "Temperature", f"{p}.temperature", 0.7, min=0.1, max=1.0, step=0.05
        ),
        "top_p": _schema_option(
            "float", "Top-P", f"{p}.topP", 0.7, min=0.1, max=1.0, step=0.05
        ),
        "normalize": _schema_option("bool", "Normalize Text", f"{p}.normalize", True),
        "request_timeout": _schema_option(
            "float",
            "Request Timeout (seconds)",
            f"{p}.requestTimeout",
            120.0,
            min=5.0,
            max=600.0,
            step=5.0,
        ),
        "fish_speech_dir": _schema_option(
            "str",
            "Local fish-speech Directory (optional, for localhost auto-start)",
            f"{p}.fishSpeechDir",
            "",
        ),
        "llama_checkpoint_path": _schema_option(
            "str", "Local S2 Pro Checkpoint Dir (optional)", f"{p}.llamaCheckpointPath", ""
        ),
        "decoder_checkpoint_path": _schema_option(
            "str", "Local Codec Checkpoint (optional)", f"{p}.decoderCheckpointPath", ""
        ),
        "python_path": _schema_option(
            "str", "Local Python Executable (optional)", f"{p}.pythonPath", ""
        ),
        "extra_args": _schema_option(
            "str", "Extra Local api_server.py Arguments", f"{p}.extraArgs", ""
        ),
    }
    for key, meta in llama_schema.items():
        if key != "backend":
            schema[key] = meta
    return schema
