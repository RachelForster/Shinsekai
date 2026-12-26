import threading
import time
from types import SimpleNamespace

from application.chat.host.events import LifecycleEvents
from application.chat.host.session_lifecycle import ChatSessionLifecycle, SessionEffects
from sdk.exception.types import AppError
from application.runtime.state import (
    BridgeState,
    mark_plugin_load_scheduled,
    plugin_load_snapshot,
    set_plugin_load_status,
    wait_for_plugin_load,
)
from application.runtime.tasks import (
    TASK_COMPLETED_FALLBACK_MESSAGE,
    TASK_COMPLETED_MESSAGE_KEY,
    TaskCancelled,
    _append_task_log,
    _create_task,
    _get_task,
    _is_running_task,
    _is_task_cancel_requested,
    _request_task_cancel,
    _run_background_task,
    _update_task,
    register_task_cancel_callback,
    shutdown_background_tasks,
)
from frontend_bridge_core.i18n_helpers import bridge_error, bridge_task_fields, bridge_task_message
from frontend_bridge_core.transport.mobile_access import MobileAccessError


def _state() -> BridgeState:
    return BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=None,
        template_generator=None,
    )


def test_task_lifecycle_tracks_successful_background_work():
    state = _state()
    task = _create_task(state, kind="demo", title="Demo", message="Queued")

    assert task["status"] == "queued"
    assert task["phase"] == "queued"
    assert _is_running_task(task)

    updated = _update_task(state, task["id"], message="Running", progress=0.4)
    assert updated["message"] == "Running"
    assert updated["progress"] == 0.4

    _run_background_task(state, task["id"], lambda: {"ok": True})

    finished = _get_task(state, task["id"])
    assert finished["status"] == "succeeded"
    assert finished["phase"] == "completed"
    assert finished["progress"] == 1
    assert finished["result"] == {"ok": True}
    assert not _is_running_task(finished)


def test_task_cancel_request_only_changes_running_tasks():
    state = _state()
    task = _create_task(state, kind="download", title="Download")

    cancelling = _request_task_cancel(state, task["id"])

    assert cancelling["cancelRequested"] is True
    assert cancelling["phase"] == "cancelling"
    assert _is_task_cancel_requested(state, task["id"]) is True

    _update_task(state, task["id"], status="succeeded", phase="completed")
    unchanged = _request_task_cancel(state, task["id"])

    assert unchanged["phase"] == "completed"
    assert unchanged["status"] == "succeeded"


def test_background_task_records_cancelled_and_failed_states():
    state = _state()
    cancelled = _create_task(state, kind="download", title="Download")
    failed = _create_task(state, kind="download", title="Download")

    def cancel_worker():
        raise TaskCancelled()

    def fail_worker():
        raise RuntimeError("boom")

    _run_background_task(state, cancelled["id"], cancel_worker)
    _run_background_task(state, failed["id"], fail_worker)

    cancelled_task = _get_task(state, cancelled["id"])
    failed_task = _get_task(state, failed["id"])
    assert cancelled_task["status"] == "cancelled"
    assert cancelled_task["phase"] == "cancelled"
    assert cancelled_task["progress"] is None
    assert failed_task["status"] == "failed"
    assert failed_task["phase"] == "failed"
    assert failed_task["error"] == "boom"


def test_plugin_load_status_snapshot_tracks_completion():
    state = _state()

    set_plugin_load_status(state, "loading")
    loading = plugin_load_snapshot(state)

    assert loading["status"] == "loading"
    assert loading["startedAt"] > 0
    assert loading["completedAt"] == 0

    set_plugin_load_status(state, "ready")
    ready = plugin_load_snapshot(state)

    assert ready["status"] == "ready"
    assert ready["completedAt"] >= ready["startedAt"]
    assert ready["elapsedSec"] >= 0


def test_wait_for_plugin_load_handles_unscheduled_scheduled_and_timeout(monkeypatch):
    from application.runtime import bridge_bootstrap, bridge_lifecycle

    unscheduled = _state()
    started_at = time.monotonic()
    assert wait_for_plugin_load(unscheduled, timeout=5.0) == "idle"
    assert time.monotonic() - started_at < 0.2

    assert wait_for_plugin_load(SimpleNamespace(plugin_load_status="loading"), timeout=5.0) == "loading"

    set_plugin_load_status(unscheduled, "error", error="boom")
    assert wait_for_plugin_load(unscheduled, timeout=5.0) == "error"

    scheduled = _state()
    mark_plugin_load_scheduled(scheduled)
    entered = threading.Event()
    orig_wait = scheduled.plugin_load_done.wait

    def tracked_wait(timeout=None):
        entered.set()
        return orig_wait(timeout=timeout)

    monkeypatch.setattr(scheduled.plugin_load_done, "wait", tracked_wait)
    results: list[str] = []

    waiter = threading.Thread(
        target=lambda: results.append(wait_for_plugin_load(scheduled, timeout=2.0))
    )
    waiter.start()
    assert entered.wait(timeout=2.0)
    set_plugin_load_status(scheduled, "loading")
    set_plugin_load_status(scheduled, "ready")
    waiter.join(timeout=2.0)
    assert results == ["ready"]

    timed_out = _state()
    set_plugin_load_status(timed_out, "loading")
    assert wait_for_plugin_load(timed_out, timeout=0.02) == "loading"

    loader_state = _state()
    loader_state.config_manager = object()
    loaded = threading.Event()

    def fake_load_bridge_plugins(_cfg, **_kwargs):
        time.sleep(0.03)
        loaded.set()

    monkeypatch.setattr(bridge_bootstrap, "load_bridge_plugins", fake_load_bridge_plugins)
    thread = bridge_lifecycle.start_bridge_plugin_loader(
        loader_state,
        logger=SimpleNamespace(exception=lambda *_a, **_kw: None, info=lambda *_a, **_kw: None),
        get_hf_token=lambda: "",
        get_configured_models=lambda: {},
        on_user_input=lambda _event: None,
        on_perception=lambda _payload: None,
        on_ui_event=lambda _event: None,
    )
    assert wait_for_plugin_load(loader_state, timeout=2.0) == "ready"
    assert loaded.is_set()
    thread.join(timeout=2.0)


def test_task_logs_are_trimmed_and_ignore_blank_lines():
    state = _state()
    task = _create_task(state, kind="demo", title="Demo")

    _append_task_log(state, task["id"], "  ")
    for index in range(5):
        _append_task_log(state, task["id"], f"line {index}", limit=3)

    stored = _get_task(state, task["id"])
    assert stored["logs"] == ["line 2", "line 3", "line 4"]


def test_task_cancel_and_bridge_shutdown_invoke_registered_callbacks_and_join_workers():
    state = _state()
    task = _create_task(state, kind="character-voice-prepare", title="Voice")
    started = threading.Event()
    terminated = threading.Event()

    def worker():
        unregister = register_task_cancel_callback(state, task["id"], terminated.set)
        try:
            started.set()
            terminated.wait(timeout=5.0)
            raise TaskCancelled()
        finally:
            unregister()

    thread = threading.Thread(target=_run_background_task, args=(state, task["id"], worker))
    thread.start()
    assert started.wait(timeout=2.0)

    shutdown_background_tasks(state, wait_timeout=3.0)
    assert terminated.is_set()
    assert not thread.is_alive()
    assert _get_task(state, task["id"])["status"] == "cancelled"


def test_task_i18n_keys_clear_stale_message_key_on_raw_updates_and_cancel():
    state = _state()
    task = _create_task(
        state,
        kind="character-voice-annotate",
        title="Annotate",
        message="Queued",
        title_key="character.voiceRefs.taskAnnotateTitle",
        title_params={"name": "Mika"},
        message_key="character.voiceRefs.taskAnnotateQueued",
        message_params={"step": 1},
    )
    assert task["titleKey"] == "character.voiceRefs.taskAnnotateTitle"
    assert task["titleParams"] == {"name": "Mika"}
    assert task["messageKey"] == "character.voiceRefs.taskAnnotateQueued"
    assert task["messageParams"] == {"step": 1}

    updated = _update_task(state, task["id"], message="Raw progress update")
    assert updated["message"] == "Raw progress update"
    assert "messageKey" not in updated
    assert "messageParams" not in updated
    assert updated["titleKey"] == "character.voiceRefs.taskAnnotateTitle"
    assert updated["titleParams"] == {"name": "Mika"}

    rekeyed = _update_task(
        state,
        task["id"],
        message="Queued again",
        messageKey="character.voiceRefs.taskPickQueued",
        messageParams={"count": 2},
    )
    assert rekeyed["messageKey"] == "character.voiceRefs.taskPickQueued"
    assert rekeyed["messageParams"] == {"count": 2}

    cancelled = _request_task_cancel(state, task["id"])
    assert cancelled["phase"] == "cancelling"
    assert "messageKey" not in cancelled
    assert "messageParams" not in cancelled


def test_background_task_records_structured_app_error_and_redacts_unstructured_errors():
    state = _state()
    structured = _create_task(state, kind="character-sprite-render", title="Render")
    unstructured = _create_task(state, kind="character-sprite-render", title="Render")

    def fail_structured():
        raise AppError(
            "t2i_auth_failed",
            params={"provider": "OpenAI", "status": 401},
            fallback_message="OpenAI T2I authentication failed (HTTP 401).",
            http_status=502,
        )

    def fail_unstructured():
        raise RuntimeError("Upstream failed: Bearer top-secret-token sk-abcd1234efgh5678")

    _run_background_task(state, structured["id"], fail_structured)
    _run_background_task(state, unstructured["id"], fail_unstructured)

    structured_snapshot = _get_task(state, structured["id"])
    assert structured_snapshot["status"] == "failed"
    assert structured_snapshot["errorCode"] == "t2i_auth_failed"
    assert structured_snapshot["errorParams"] == {"provider": "OpenAI", "status": 401}
    assert structured_snapshot["messageKey"] == "error.t2i_auth_failed"
    assert structured_snapshot["messageParams"] == {"provider": "OpenAI", "status": 401}
    assert structured_snapshot["httpStatus"] == 502

    unstructured_snapshot = _get_task(state, unstructured["id"])
    assert unstructured_snapshot["status"] == "failed"
    assert "top-secret-token" not in unstructured_snapshot["error"]
    assert "sk-abcd1234efgh5678" not in unstructured_snapshot["error"]
    assert "<redacted>" in unstructured_snapshot["error"]


def test_chat_start_task_keeps_the_error_code_of_a_failed_phone_connection():
    def configure_mobile(_state, **_options):
        raise bridge_error(MobileAccessError, None, "mobile_port_open_failed", detail=": port taken")

    owner = ChatSessionLifecycle(
        SimpleNamespace(chat_session={"sessionId": "session-A"}, chat_stream=None),
        LifecycleEvents(),
        SessionEffects(
            configure_mobile=configure_mobile,
            stop_mobile=lambda _state: None,
            remember_history=lambda _state, _path: True,
            clear_story=lambda _state: None,
        ),
    )
    owner.begin("session-A", mobile_enabled=True)
    state = _state()
    task = _create_task(state, kind="chat-start", title="Start")

    _run_background_task(state, task["id"], owner.ready)

    snapshot = _get_task(state, task["id"])
    assert snapshot["status"] == "failed"
    assert snapshot["errorCode"] == "mobile_port_open_failed"
    assert snapshot["messageKey"] == "error.mobile_port_open_failed"
    assert snapshot["messageParams"] == {"detail": ": port taken"}


def test_background_task_completion_preserves_worker_structured_completion_message():
    state = _state()
    task = _create_task(
        state,
        kind="tools-sprites",
        **bridge_task_fields("task.bridge.tools_sprites_title", "task.bridge.tools_sprites_queued"),
    )

    def worker():
        done_msg = bridge_task_message("task.bridge.tools_sprites_done", count=3, dir="data/sprite/demo")
        result = {"files": ["a.png", "b.png", "c.png"], **done_msg, "outputDir": "data/sprite/demo"}
        _update_task(state, task["id"], **done_msg, phase="completed", progress=1, result=result)
        return result

    _run_background_task(state, task["id"], worker)

    finished = _get_task(state, task["id"])
    assert finished["status"] == "succeeded"
    assert finished["phase"] == "completed"
    assert finished["progress"] == 1
    assert finished["messageKey"] == "task.bridge.tools_sprites_done"
    assert finished["messageParams"] == {"count": 3, "dir": "data/sprite/demo"}
    assert "3" in finished["message"]
    assert finished["result"]["messageKey"] == "task.bridge.tools_sprites_done"


def test_background_task_completion_sets_localized_default_and_preserves_plain_completion_message():
    state = _state()
    default_task = _create_task(
        state,
        kind="plugin-install",
        **bridge_task_fields(
            "task.bridge.plugin_install_title",
            "task.bridge.plugin_install_queued",
            title_params={"id": "demo"},
        ),
    )
    _update_task(
        state,
        default_task["id"],
        message="Running step",
        messageKey="task.bridge.tools_sprites_done",
        messageParams={"count": 1, "dir": "tmp"},
        phase="install",
    )

    _run_background_task(state, default_task["id"], lambda: {"installed": True})

    finished_default = _get_task(state, default_task["id"])
    assert finished_default["status"] == "succeeded"
    assert finished_default["phase"] == "completed"
    assert finished_default["messageKey"] == TASK_COMPLETED_MESSAGE_KEY
    assert finished_default["message"] == TASK_COMPLETED_FALLBACK_MESSAGE
    assert "messageParams" not in finished_default

    custom_task = _create_task(state, kind="tools-crop", title="Crop")

    def custom_worker():
        result = {"message": "Cropped 5 sprites."}
        _update_task(state, custom_task["id"], message=result["message"], phase="completed", progress=1, result=result)
        return result

    _run_background_task(state, custom_task["id"], custom_worker)

    finished_custom = _get_task(state, custom_task["id"])
    assert finished_custom["status"] == "succeeded"
    assert finished_custom["message"] == "Cropped 5 sprites."
    assert "messageKey" not in finished_custom
