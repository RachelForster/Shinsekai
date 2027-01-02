import unittest

from application.runtime.shutdown import shutdown_chat_runtime
from sdk.hooks import clear_shutdown_hooks, register_shutdown_hook
from types import SimpleNamespace


class _WorkflowStub:
    def __init__(self, calls):
        self._calls = calls

    def stop(self):
        self._calls.append("workflow_stop")


class RuntimeShutdownTests(unittest.TestCase):
    def test_owned_services_close_even_when_later_shutdown_steps_fail(self):
        calls = []

        def broken():
            calls.append("plugin")
            raise RuntimeError("failure")

        errors = shutdown_chat_runtime(
            services=SimpleNamespace(close=lambda: calls.append("agent")),
            plugin_shutdown=broken,
            close_stream_sink=lambda: calls.append("stream"),
        )
        self.assertEqual(calls, ["agent", "plugin", "stream"])
        self.assertEqual(errors[0][0], "plugin_shutdown")

    def tearDown(self):
        clear_shutdown_hooks()

    def test_shutdown_runs_steps_in_expected_order(self):
        calls = []
        workflow = _WorkflowStub(calls)
        register_shutdown_hook(
            lambda: calls.append("memory_shutdown"), label="memory_shutdown"
        )

        shutdown_chat_runtime(
            workflow=workflow,
            pre_shutdown=lambda: calls.append("pre_shutdown"),
            plugin_shutdown=lambda: calls.append("plugin_shutdown"),
            tts_shutdown=lambda: calls.append("tts_shutdown"),
            save_history=lambda: calls.append("save_history"),
            save_background=lambda: calls.append("save_background"),
            emit_session_closed=lambda: calls.append("emit_session_closed"),
            close_stream_sink=lambda: calls.append("close_stream_sink"),
        )

        self.assertEqual(
            calls,
            [
                "pre_shutdown",
                "emit_session_closed",
                "workflow_stop",
                "save_history",
                "memory_shutdown",
                "plugin_shutdown",
                "tts_shutdown",
                "save_background",
                "close_stream_sink",
            ],
        )

    def test_playback_settles_after_the_workers_stop_and_before_anything_closes_or_saves(self):
        calls = []

        shutdown_chat_runtime(
            workflow=_WorkflowStub(calls),
            services=SimpleNamespace(
                close_runtimes=lambda: calls.append("close_runtimes"), close=lambda: calls.append("close")
            ),
            pre_shutdown=lambda: calls.append("pre_shutdown"),
            settle_playback=lambda: calls.append("settle_playback"),
            save_history=lambda: calls.append("save_history"),
        )

        self.assertEqual(
            calls[:5], ["pre_shutdown", "workflow_stop", "settle_playback", "close_runtimes", "save_history"]
        )

    def test_shutdown_continues_after_failure_and_reports_errors(self):
        calls = []
        errors = []
        workflow = _WorkflowStub(calls)
        register_shutdown_hook(
            lambda: calls.append("memory_shutdown"), label="memory_shutdown"
        )

        def broken_plugin_shutdown():
            calls.append("plugin_shutdown")
            raise RuntimeError("boom")

        result = shutdown_chat_runtime(
            workflow=workflow,
            pre_shutdown=lambda: calls.append("pre_shutdown"),
            plugin_shutdown=broken_plugin_shutdown,
            tts_shutdown=lambda: calls.append("tts_shutdown"),
            save_history=lambda: calls.append("save_history"),
            save_background=lambda: calls.append("save_background"),
            emit_session_closed=lambda: calls.append("emit_session_closed"),
            close_stream_sink=lambda: calls.append("close_stream_sink"),
            on_error=lambda step, exc: errors.append((step, str(exc))),
        )

        self.assertEqual(
            calls,
            [
                "pre_shutdown",
                "emit_session_closed",
                "workflow_stop",
                "save_history",
                "memory_shutdown",
                "plugin_shutdown",
                "tts_shutdown",
                "save_background",
                "close_stream_sink",
            ],
        )
        self.assertEqual(errors, [("plugin_shutdown", "boom")])
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0][0], "plugin_shutdown")
        self.assertEqual(str(result[0][1]), "boom")

    def test_registered_shutdown_hook_failure_is_reported_and_does_not_stop_later_steps(
        self,
    ):
        calls = []
        errors = []

        def broken_memory_shutdown():
            calls.append("memory_shutdown")
            raise RuntimeError("memory boom")

        register_shutdown_hook(broken_memory_shutdown, label="memory_shutdown")

        result = shutdown_chat_runtime(
            plugin_shutdown=lambda: calls.append("plugin_shutdown"),
            on_error=lambda step, exc: errors.append((step, str(exc))),
        )

        self.assertEqual(calls, ["memory_shutdown", "plugin_shutdown"])
        self.assertEqual(errors, [("memory_shutdown", "memory boom")])
        self.assertEqual(result[0][0], "memory_shutdown")

    def test_pre_shutdown_failure_does_not_prevent_session_closed(self):
        calls = []

        def broken_pre_shutdown():
            calls.append("pre_shutdown")
            raise RuntimeError("quiesce failed")

        result = shutdown_chat_runtime(
            pre_shutdown=broken_pre_shutdown,
            emit_session_closed=lambda: calls.append("emit_session_closed"),
        )

        self.assertEqual(calls, ["pre_shutdown", "emit_session_closed"])
        self.assertEqual(result[0][0], "pre_shutdown")

    def test_shutdown_hook_unregister_removes_step(self):
        calls = []
        unregister = register_shutdown_hook(
            lambda: calls.append("removed"), label="removed"
        )
        register_shutdown_hook(lambda: calls.append("kept"), label="kept")

        unregister()
        shutdown_chat_runtime()

        self.assertEqual(calls, ["kept"])

    def test_shutdown_closes_runtimes_early_and_stores_after_saves(self):
        calls = []
        workflow = _WorkflowStub(calls)
        register_shutdown_hook(
            lambda: calls.append("memory_shutdown"), label="memory_shutdown"
        )
        services = SimpleNamespace(
            close_runtimes=lambda: calls.append("close_runtimes"),
            close=lambda: calls.append("close_stores"),
        )

        shutdown_chat_runtime(
            workflow=workflow,
            services=services,
            plugin_shutdown=lambda: calls.append("plugin_shutdown"),
            tts_shutdown=lambda: calls.append("tts_shutdown"),
            save_history=lambda: calls.append("save_history"),
            save_background=lambda: calls.append("save_background"),
            close_stream_sink=lambda: calls.append("close_stream_sink"),
        )

        self.assertEqual(
            calls,
            [
                "workflow_stop",
                "close_runtimes",
                "save_history",
                "memory_shutdown",
                "plugin_shutdown",
                "tts_shutdown",
                "save_background",
                "close_stores",
                "close_stream_sink",
            ],
        )


if __name__ == "__main__":
    unittest.main()
