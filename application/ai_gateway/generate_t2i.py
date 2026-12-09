"""Host text-to-image generation use case for the HTTP AI gateway."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
import inspect
from pathlib import Path
import tempfile
import threading
from typing import Any

from application.ai_gateway.describe_vision import sniff_image_mime_type
from application.runtime.provider_bindings import configure_builtin_runtime_adapters
from config.providers.t2i import is_cloud_t2i_provider
from core.storage.layout import StorageLayout
from sdk.exception import AppError

MAX_T2I_REFERENCE_BYTES = 16 * 1024 * 1024
_MAX_PROMPT_LENGTH = 4000
_T2I_LOCK = threading.Lock()
_EXT_BY_IMAGE_MIME = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
}


@dataclass(frozen=True, slots=True)
class GatewayT2IResult:
    """Generated image bytes and metadata returned by the T2I gateway."""

    image_bytes: bytes
    mime_type: str
    provider: str


def _validate_int_range(value: int | None, *, field: str, minimum: int, maximum: int) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": field},
            fallback_message=f"{field} must be an integer.",
            http_status=400,
        )
    if value < minimum or value > maximum:
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": field, "min": minimum, "max": maximum},
            fallback_message=f"{field} must be between {minimum} and {maximum}.",
            http_status=400,
        )
    return value


_ALLOWED_EXTRA_T2I_PARAMS: frozenset[str] = frozenset(
    {
        "aspect_ratio",
        "area",
        "background",
        "cfg_scale",
        "denoising_strength",
        "image_size",
        "model",
        "num_inference_steps",
        "quality",
        "reference_background_color",
        "sampler_name",
        "size",
    }
)


def _sanitize_extra_t2i_params(extra_params: Mapping[str, Any] | None) -> dict[str, Any]:
    """Allow only scalar non-path generation options from caller extraParams."""
    if not isinstance(extra_params, Mapping):
        return {}
    return {
        key: value
        for key, value in extra_params.items()
        if key in _ALLOWED_EXTRA_T2I_PARAMS and isinstance(value, (str, int, float, bool))
    }


def _filter_generate_kwargs(adapter: Any, raw_kwargs: dict[str, Any]) -> dict[str, Any]:
    if not raw_kwargs:
        return {}
    fn = getattr(adapter, "generate_image", None)
    if not callable(fn):
        return {}
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return raw_kwargs
    if any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()):
        return raw_kwargs
    accepted = set(sig.parameters.keys()) - {"self", "prompt", "file_path"}
    return {k: v for k, v in raw_kwargs.items() if k in accepted}


def generate_gateway_t2i(
    *,
    config: Any,
    prompt: str,
    negative_prompt: str = "",
    provider: str | None = None,
    width: int | None = None,
    height: int | None = None,
    steps: int | None = None,
    seed: int | None = None,
    reference_image_bytes: bytes | None = None,
    reference_image_mime: str = "",
    extra_params: Mapping[str, Any] | None = None,
    project_root: str | Path | None = None,
    adapter_factory: Any = None,
) -> GatewayT2IResult:
    """Generate an image using the host's configured T2I backend."""
    clean_prompt = str(prompt or "").strip()
    if not clean_prompt:
        raise AppError(
            "ai_gateway.invalid_prompt",
            fallback_message="prompt is required for image generation.",
            http_status=400,
        )
    if len(clean_prompt) > _MAX_PROMPT_LENGTH:
        raise AppError(
            "ai_gateway.invalid_prompt",
            params={"maxLength": _MAX_PROMPT_LENGTH},
            fallback_message=f"prompt exceeds maximum length of {_MAX_PROMPT_LENGTH} characters.",
            http_status=400,
        )

    valid_width = _validate_int_range(width, field="width", minimum=64, maximum=4096)
    valid_height = _validate_int_range(height, field="height", minimum=64, maximum=4096)
    valid_steps = _validate_int_range(steps, field="steps", minimum=1, maximum=150)

    if reference_image_bytes is not None and len(reference_image_bytes) > MAX_T2I_REFERENCE_BYTES:
        raise AppError(
            "ai_gateway.payload_too_large",
            params={"maxBytes": MAX_T2I_REFERENCE_BYTES},
            fallback_message="Reference image exceeds maximum allowed size (16 MiB).",
            http_status=413,
        )

    api_config = getattr(getattr(config, "config", None), "api_config", None)
    adapter_name = str(provider or getattr(api_config, "t2i_provider", "") or "").strip()
    if not adapter_name or adapter_name.casefold() == "none":
        raise AppError(
            "ai_gateway.t2i_not_configured",
            fallback_message="No T2I provider is configured.",
            http_status=503,
        )

    factory = adapter_factory
    if factory is None:
        configure_builtin_runtime_adapters()
        from ai.t2i.t2i_manager import T2IAdapterFactory

        factory = T2IAdapterFactory

    base_kwargs = {
        "work_path": getattr(api_config, "t2i_work_path", ""),
        "api_url": getattr(api_config, "t2i_api_url", ""),
        "workflow_path": getattr(api_config, "t2i_default_workflow_path", ""),
        "prompt_node_id": getattr(api_config, "t2i_prompt_node_id", "6"),
        "output_node_id": getattr(api_config, "t2i_output_node_id", "17"),
    }
    merger = getattr(config, "merged_t2i_factory_kwargs", None)
    factory_kwargs = merger(adapter_name, base_kwargs) if callable(merger) else base_kwargs
    is_cloud = is_cloud_t2i_provider(adapter_name)
    if is_cloud and not str(factory_kwargs.get("api_key") or "").strip():
        raise AppError(
            "ai_gateway.t2i_api_key_required",
            params={"provider": adapter_name},
            fallback_message=f"Cloud T2I provider {adapter_name!r} requires an API key.",
            http_status=503,
        )

    try:
        adapter = factory.create_adapter(adapter_name=adapter_name, **factory_kwargs)
    except (KeyError, ValueError) as exc:
        raise AppError(
            "ai_gateway.t2i_provider_not_found",
            params={"provider": adapter_name},
            fallback_message=str(exc) or f"Unknown T2I provider: {adapter_name}",
            http_status=400,
        ) from exc

    layout = (
        StorageLayout(project_root)
        if project_root is not None and str(project_root).strip()
        else StorageLayout.from_env()
    )
    layout.runtime_dir.mkdir(parents=True, exist_ok=True)

    from filelock import FileLock

    file_lock = None if is_cloud else FileLock(str(layout.runtime_dir / "ai_gateway_t2i.lock"))

    with tempfile.TemporaryDirectory(prefix="shinsekai_t2i_") as tmpdir:
        tmp_root = Path(tmpdir)
        out_path = tmp_root / "generated.png"
        call_kwargs: dict[str, Any] = _sanitize_extra_t2i_params(extra_params)
        if str(negative_prompt or "").strip():
            call_kwargs["negative_prompt"] = str(negative_prompt).strip()
        if valid_width is not None:
            call_kwargs["width"] = valid_width
        if valid_height is not None:
            call_kwargs["height"] = valid_height
        if valid_steps is not None:
            call_kwargs["steps"] = valid_steps
        if seed is not None and not isinstance(seed, bool):
            call_kwargs["seed"] = int(seed)
        if reference_image_bytes:
            ref_mime = str(reference_image_mime or "").strip() or sniff_image_mime_type(
                reference_image_bytes
            )
            ref_ext = _EXT_BY_IMAGE_MIME.get(ref_mime, ".png")
            ref_path = tmp_root / f"reference{ref_ext}"
            ref_path.write_bytes(reference_image_bytes)
            call_kwargs["reference_image_path"] = str(ref_path)

        filtered = _filter_generate_kwargs(adapter, call_kwargs)
        with _T2I_LOCK:
            lock_ctx = file_lock if file_lock is not None else threading.Lock()
            with lock_ctx:
                generated = adapter.generate_image(
                    prompt=clean_prompt,
                    file_path=out_path.as_posix(),
                    **filtered,
                )

        candidate = Path(generated) if generated else out_path
        if not candidate.is_file():
            raise AppError(
                "ai_gateway.t2i_generation_failed",
                fallback_message="T2I adapter returned no generated image.",
                http_status=502,
            )
        image_bytes = candidate.read_bytes()
        if not image_bytes:
            raise AppError(
                "ai_gateway.t2i_generation_failed",
                fallback_message="Generated image file is empty.",
                http_status=502,
            )
        # Clean up if adapter wrote outside tmpdir (e.g. a custom fake adapter path).
        if candidate.resolve().parent != tmp_root.resolve():
            try:
                candidate.unlink(missing_ok=True)
            except OSError:
                pass

    return GatewayT2IResult(
        image_bytes=image_bytes,
        mime_type=sniff_image_mime_type(image_bytes),
        provider=adapter_name,
    )


__all__ = [
    "GatewayT2IResult",
    "MAX_T2I_REFERENCE_BYTES",
    "generate_gateway_t2i",
]
