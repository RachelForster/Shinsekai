import threading

from sdk.exception.types import AppError
from application.runtime.state import BridgeState, plugin_load_snapshot, set_plugin_load_status
from application.runtime.tasks import (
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
