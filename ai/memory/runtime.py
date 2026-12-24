"""Hybrid memory engine runtime loading and status management."""

from __future__ import annotations

from collections.abc import Callable
import importlib.util
import logging
import os
from pathlib import Path
import sys
import threading
import time
from typing import Any

from core.model_assets.service import download_model_asset
from sdk.adapters.storage import ManagedBackend
from sdk.exception.types import (
    download_error_from_exception,
    runtime_dependency_error_from_exception,
    runtime_dependency_error_from_module,
)
from sdk.tool_registry import ToolNotReady

from ai.memory.config import (
    EMBEDDING_MODEL_ASSET,
    build_mem0_config,
    is_embedding_model_cached,
)
from ai.memory.constants import EMBEDDING_MODEL
from ai.memory.tasks import current_mem0_task, set_mem0_task

logger = logging.getLogger(__name__)
_REQUIRED_RUNTIME_MODULE = "onnxruntime"
_SAFE_LLM_PROVIDER_NAMES = {
    "openai": "openai",
    "anthropic": "anthropic",
}
_SAFE_EMBEDDER_PROVIDER_NAMES = {
    "onnxruntime": "onnxruntime",
}


def _configure_mem0_environment() -> None:
    """Keep legacy telemetry opt-out variable set for backward compatibility."""
    os.environ.setdefault("MEM0_TELEMETRY", "False")


_configure_mem0_environment()

_mem0: Any = None
_mem0_load_error: BaseException | None = None
_mem0_loading = False
_loading_started_at: float = 0.0
_runtime_generation: int = 0
_store_observer: Callable[[ManagedBackend | None], None] | None = None
_lock = threading.Lock()


def set_memory_store_observer(
    observer: Callable[[ManagedBackend | None], None] | None,
) -> None:
    """Register or clear a lifecycle observer receiving ``SqliteHybridStore`` updates."""
    with _lock:
        global _store_observer
        _store_observer = observer
        instance = _mem0
    if observer is not None and instance is not None:
        backend = getattr(instance, "store", None)
        if isinstance(backend, ManagedBackend):
            observer(backend)

_LOADING_FIRST_MSG = (
    "记忆系统正在后台初始化（ONNX embedding + 混合检索库），首次约需 1-3 分钟，后续约 1-3 秒。"
    "请直接告诉用户「记忆系统正在初始化，请稍等片刻」，不要重复调用本工具。"
)


def _preload_embedding_model() -> str:
    result = download_model_asset(EMBEDDING_MODEL_ASSET, update_task=set_mem0_task)
    snapshot_path = result.get("path")
    if not snapshot_path:
        raise RuntimeError("The memory embedding model snapshot could not be located after download.")
    return str(snapshot_path)


def _dependency_from_error(error: BaseException) -> dict[str, Any]:
    return (
        runtime_dependency_error_from_exception(error)
        or runtime_dependency_error_from_module(_REQUIRED_RUNTIME_MODULE)
    )


def _missing_dependency_status(dependency: dict[str, Any]) -> dict[str, Any]:
    task = current_mem0_task()
    return {
        "status": "missing_dependency",
        "message": dependency["message"],
        "moduleName": dependency["moduleName"],
        "packageName": dependency["packageName"],
        **({"task": task} if task else {}),
    }


def _module_is_available(module_name: str) -> bool:
    try:
        return importlib.util.find_spec(module_name) is not None
    except (AttributeError, ImportError, ValueError):
        return False


def _create_mem0_instance(engine_type: Any, snapshot_path: str) -> Any:
    config = build_mem0_config()
    llm_provider_log = _SAFE_LLM_PROVIDER_NAMES.get(
        str(config.get("llm", {}).get("provider", "")),
        "other",
    )
    embedder_provider_log = _SAFE_EMBEDDER_PROVIDER_NAMES.get(
        str(config.get("embedder", {}).get("provider", "")),
        "other",
    )
    logger.info(
        "混合记忆引擎后台初始化: llm.provider=%s embedder.provider=%s",
        llm_provider_log,
        embedder_provider_log,
    )
    config["embedder"]["config"]["model"] = snapshot_path
    return engine_type.from_config(config)


def _loading_status_message() -> str:
    if _loading_started_at > 0:
        elapsed = int(time.time() - _loading_started_at)
        if elapsed < 60:
            return (
                f"记忆系统仍在加载中（已等待 {elapsed} 秒）。"
                "请直接告诉用户「记忆系统正在初始化，预计还需片刻」，不要重复调用本工具。"
            )
        minutes = elapsed // 60
        seconds = elapsed % 60
        return (
            f"记忆系统仍在加载中（已等待 {minutes} 分 {seconds} 秒），"
            "还在下载/加载模型。请告诉用户再等 1-2 分钟，不要重复调用本工具。"
        )
    return _LOADING_FIRST_MSG


def peek_mem0() -> Any | None:
    """Return the initialized memory engine if ready, without starting loading."""
    with _lock:
        return _mem0


def start_mem0_loading() -> None:
    """Start hybrid memory engine initialization in a background thread."""
    global _mem0_loading, _loading_started_at, _mem0_load_error
    with _lock:
        if _mem0 is not None or _mem0_loading:
            return
        _mem0_loading = True
        _mem0_load_error = None
        _loading_started_at = time.time()
        load_generation = _runtime_generation

    cached = is_embedding_model_cached()
    set_mem0_task(
        error="",
        errorCode="",
        errorUserMessage="",
        httpStatus=None,
        phase="reload" if cached else "download",
        notice="",
        noticeKind="info",
        status="running",
        message="Loading cached ONNX embedding model." if cached else "Downloading ONNX embedding model.",
        progress=None,
    )

    def _load() -> None:
        global _mem0, _mem0_loading, _mem0_load_error
        stage = "dependency"
        published = False
        try:
            import onnxruntime  # noqa: F401

            stage = "download"
            snapshot_path = _preload_embedding_model()
            stage = "initialize"
            set_mem0_task(
                phase="initialize",
                status="running",
                message="Initializing long-term memory.",
                progress=0.96,
            )
            from ai.memory.engine import HybridMemoryEngine

            mem = _create_mem0_instance(HybridMemoryEngine, snapshot_path)
            observer = None
            with _lock:
                if _runtime_generation == load_generation:
                    _mem0 = mem
                    observer = _store_observer
                    published = True
            if not published:
                if hasattr(mem, "close"):
                    try:
                        mem.close()
                    except Exception:
                        pass
                return
            if observer is not None:
                backend = getattr(mem, "store", None)
                if isinstance(backend, ManagedBackend):
                    try:
                        observer(backend)
                    except Exception:
                        logger.exception("Memory store observer registration failed")
            set_mem0_task(
                phase="completed",
                status="succeeded",
                message="ONNX embedding model is ready.",
                progress=1,
            )
            logger.info("混合记忆引擎后台加载完成")
        except ModuleNotFoundError as exc:
            dependency = _dependency_from_error(exc)
            package_name = str(dependency["packageName"])
            logger.exception("混合记忆引擎加载失败: 缺少运行时依赖 %s", package_name)
            with _lock:
                if _runtime_generation != load_generation:
                    return
                _mem0_load_error = exc
            user_message = f"长期记忆缺少 {package_name}，请先安装运行时依赖。"
            set_mem0_task(
                error=str(exc),
                errorCode="missing_dependency",
                errorUserMessage=user_message,
                message=str(dependency["message"]),
                notice=user_message,
                noticeKind="error",
                phase="failed",
                progress=None,
                status="failed",
            )
        except Exception as exc:
            logger.exception("混合记忆引擎加载失败")
            with _lock:
                if _runtime_generation != load_generation:
                    return
                _mem0_load_error = exc
            if stage == "download":
                presented_error = download_error_from_exception(
                    exc,
                    source="huggingface",
                    url=EMBEDDING_MODEL,
                )
                error_code = presented_error["errorType"]
                user_message = presented_error["userMessage"]
                notice = presented_error["message"]
                http_status = presented_error["statusCode"]
            else:
                error_code = "memory_initialization_failed"
                user_message = f"长期记忆初始化失败：{exc}"
                notice = str(exc)
                http_status = None
            set_mem0_task(
                error=str(exc),
                errorCode=error_code,
                errorUserMessage=user_message,
                httpStatus=http_status,
                message=user_message,
                notice=notice,
                noticeKind="error",
                phase="failed",
                progress=None,
                status="failed",
            )
        else:
            if published:
                try:
                    from sdk.tool_registry import notify_tool_ready

                    notify_tool_ready("memory", "记忆系统已就绪，可以继续使用。")
                except Exception:
                    logger.exception("记忆引擎就绪通知失败")
        finally:
            with _lock:
                if _runtime_generation == load_generation:
                    _mem0_loading = False

    t = threading.Thread(target=_load, name="memory-engine-loader", daemon=True)
    t.start()
    logger.info("混合记忆引擎后台加载线程已启动")


_GET_MEM0_TIMEOUT_SEC = 600


def get_mem0() -> Any:
    """Return the memory engine instance, waiting for background initialization."""
    global _mem0, _mem0_load_error
    if _mem0 is not None:
        return _mem0

    start_mem0_loading()

    waited = 0.0
    while _mem0 is None and _mem0_loading:
        time.sleep(0.05)
        waited += 0.05
        if waited >= _GET_MEM0_TIMEOUT_SEC:
            raise TimeoutError(
                f"记忆引擎加载超时（已等待 {int(waited)} 秒 / {_GET_MEM0_TIMEOUT_SEC} 秒上限）。"
                "请检查网络连接和 HuggingFace 模型下载是否正常。"
            )

    if _mem0 is None:
        if isinstance(_mem0_load_error, ModuleNotFoundError):
            raise _mem0_load_error
        raise RuntimeError(f"记忆引擎加载失败: {_mem0_load_error}" if _mem0_load_error else "记忆引擎加载失败")
    return _mem0


def ensure_mem0() -> Any:
    """Return memory engine if ready; otherwise start loading and raise ToolNotReady."""
    if _mem0 is not None:
        return _mem0
    start_mem0_loading()
    raise ToolNotReady(_loading_status_message())


def check_mem0_status(*, start_loading: bool = True) -> dict[str, Any]:
    """Return the current memory engine availability and model loading status."""
    global _mem0, _mem0_loading, _mem0_load_error
    if _mem0 is not None:
        task = current_mem0_task()
        return {
            "status": "ready",
            "modelCached": True,
            "engine": "onnx_sqlite_hybrid",
            **({"task": task} if task else {}),
        }
    if _mem0_loading:
        task = current_mem0_task()
        return {
            "status": "loading",
            "modelCached": is_embedding_model_cached(),
            "engine": "onnx_sqlite_hybrid",
            **({"task": task} if task else {}),
        }
    load_error = _mem0_load_error
    if isinstance(load_error, ModuleNotFoundError):
        dependency = _dependency_from_error(load_error)
        if not _module_is_available(str(dependency["moduleName"])):
            return _missing_dependency_status(dependency)

        with _lock:
            recovered = _mem0_load_error is load_error
            if recovered:
                _mem0_load_error = None
        if not recovered:
            return check_mem0_status(start_loading=start_loading)
    if _mem0_load_error is not None:
        task = current_mem0_task()
        result: dict[str, Any]
        if task and task.get("errorUserMessage"):
            result = {"status": "error", "message": str(task["errorUserMessage"]), "task": task}
        else:
            result = {"status": "error", "message": str(_mem0_load_error), **({"task": task} if task else {})}
        if not start_loading:
            return result
        start_mem0_loading()
        task = current_mem0_task()
        return {
            "status": "loading",
            "modelCached": is_embedding_model_cached(),
            **({"task": task} if task else {}),
        }
    try:
        import onnxruntime  # noqa: F401

        if not start_loading:
            return {
                "status": "not_started",
                "modelCached": is_embedding_model_cached(),
            }
        start_mem0_loading()
        task = current_mem0_task()
        return {
            "status": "loading",
            "modelCached": is_embedding_model_cached(),
            **({"task": task} if task else {}),
        }
    except ImportError as exc:
        dependency = runtime_dependency_error_from_exception(exc)
        if dependency is None:
            task = current_mem0_task()
            return {"status": "error", "message": str(exc), **({"task": task} if task else {})}
        return _missing_dependency_status(dependency)


def shutdown_memory_runtime() -> None:
    """Close the global memory engine and release SQLite / embedder resources."""
    global _mem0, _mem0_loading, _mem0_load_error, _loading_started_at, _runtime_generation
    with _lock:
        _runtime_generation += 1
        instance = _mem0
        observer = _store_observer
        _mem0 = None
        _mem0_loading = False
        _mem0_load_error = None
        _loading_started_at = 0.0
    if observer is not None:
        try:
            observer(None)
        except Exception:
            logger.exception("Memory store observer cleanup failed")
    if instance is not None and hasattr(instance, "close"):
        try:
            instance.close()
        except Exception:
            logger.exception("混合记忆引擎关闭失败")
    engine_module = sys.modules.get("ai.memory.engine")
    if engine_module is not None:
        clear_fn = getattr(engine_module, "clear_shared_onnx_embedders", None)
        if callable(clear_fn):
            clear_fn()


def reset_memory_runtime_for_tests() -> None:
    """Reset global singleton state for isolated unit tests."""
    shutdown_memory_runtime()


start_memory_loading = start_mem0_loading
get_memory_engine = get_mem0
ensure_memory_engine = ensure_mem0
check_memory_status = check_mem0_status
