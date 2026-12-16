"""Worker that turns user input into streamed dialog messages."""

import re
from queue import Queue
from uuid import uuid4

from ai.llm.template.integrations.localization import resolve_template_locale
from application.chat.capabilities import (
    TurnAdmissionRequest,
    get_turn_context_pipeline,
)
from core.chat_history.identity import CHAT_OUTPUT_FORMAT, CHAT_TURN_ID, DialogIdentities
from core.chat_history.playback_marks import PLAYBACK_PENDING
from core.media.chat_attachments import resolve_chat_attachments
from core.messaging.dialog_output import is_silent_dialog_output
from core.messaging.dialog_reconciliation import reconcile_dialog_repair
from core.messaging.turn_lifecycle import TurnOutcome
from core.messaging.turn_schedule import is_quiet_sensitive
from ai.llm.formats import resolve_dialog_format
from core.messaging.stream_events import (
    STREAM_DIALOG_REPAIR_KEY,
    STREAM_REASONING_DELTA_KEY,
)
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID
from i18n import tr, tr_in_bundle
from sdk.exception.presenter import format_llm_exception_message
from sdk.exception.types import classify_exception
from sdk.graph import Port
from sdk.logging import get_logger, log_context, new_log_id
from sdk.logging.timing import tracker
from sdk.messages import LLMDialogMessage, UserInputMessage

from ..context import get_app_runtime, try_get_app_runtime
from ..turn_latency import latency_probe
from .base import ThreadDagNode

from application.chat.dialog_media.stage_director import stored_reply_marks
from application.chat.runtime.feature_llm_adapters import turn_llm_adapter

logger = get_logger(__name__)


def _busy_preview_reasoning(raw: str, max_len: int = 200) -> str:
    """压成单行摘要供底栏显示（与 ui_message_handler 中 COT 预览一致）。"""
    s = re.sub(r"<[^>]+>", " ", raw or "")
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > max_len:
        s = s[: max_len - 1] + "…"
    return s


def _format_llm_worker_error(exc: BaseException) -> str:
    return format_llm_exception_message(
        exc, fallback_message=tr("desktop.llm_parse_empty")
    )


def _note_outcome(turn, outcome: TurnOutcome) -> None:
    """How ``turn`` ends once it goes idle, when it is not a normal completion."""
    service = getattr(try_get_app_runtime(), "chat_turn_service", None)
    note = getattr(service, "note_outcome", None)
    if turn is not None and callable(note):
        note(turn, outcome)


class LLMWorker(ThreadDagNode):
    PORT_USER_INPUT = "user_input"
    PORT_DIALOG = "dialog"

    def __init__(
        self,
        input_queue: Queue[UserInputMessage] | None = None,
        output_queue: Queue[LLMDialogMessage] | None = None,
        parent=None,
        *,
        name: str = "llm_worker",
    ):
        super().__init__(name, parent=parent)
        self._app_inited = False
        self.config_manager = None
        self.chat_vision_service = None
        self.user_input_queue = input_queue
        self.dialog_queue = output_queue
        if input_queue is not None:
            self.bind_input(self.PORT_USER_INPUT, input_queue)
        if output_queue is not None:
            self.bind_output(self.PORT_DIALOG, output_queue)

    def _init_app(self):
        if self._app_inited:
            return
        rt = get_app_runtime()
        self.config_manager = getattr(rt, "config_manager", None) or getattr(rt, "config", None)
        self.ui_update_manager = rt.ui_update_manager
        self.llm_manager = rt.llm_manager
        self.user_input_queue = self.inq(self.PORT_USER_INPUT)
        self.dialog_queue = self.outq(self.PORT_DIALOG)
        self._app_inited = True

    def inputs(self) -> dict[str, Port]:
        return {self.PORT_USER_INPUT: Port(self.PORT_USER_INPUT)}

    def outputs(self) -> dict[str, Port]:
        return {self.PORT_DIALOG: Port(self.PORT_DIALOG)}

    def run(self):
        self._init_app()
        while self.running:
            got_item = False
            turn_scope = None
            adapter_scope = None
            turn = refused_by = None
            try:
                message: UserInputMessage = self.user_input_queue.get()
                got_item = True
                if message is None:
                    break

                rt = get_app_runtime()
                message_source = (
                    str(getattr(message, "source", "user") or "user").strip() or "user"
                )
                expires_at = getattr(message, "expires_at", None)
                # Optional chatter that went stale, or met do-not-disturb, in the queue stops here.
                if not rt.chat_turn_service.admit_dequeued(
                    source=message_source,
                    expires_at=expires_at,
                    ticket_id=getattr(message, "ticket_id", None),
                ):
                    refused_by = rt.chat_turn_service
                    continue
                # Still presenting the previous turn: its leftover voice may play first.
                pipeline_busy = rt.chat_turn_service.is_active()
                turn = rt.chat_turn_service.begin_turn(
                    source=message_source, expires_at=expires_at
                )

                if turn.is_cancelled():
                    continue

                turn_scope = log_context(turn_id=new_log_id("turn_"))
                turn_scope.__enter__()
                attachments = resolve_chat_attachments(message.attachments)
                cfg_mgr = (
                    getattr(self, "config_manager", None)
                    or getattr(rt, "config_manager", None)
                    or getattr(rt, "config", None)
                )
                turn_locale = resolve_template_locale(cfg_mgr)
                if attachments:
                    if self.chat_vision_service is None:
                        from ai.vision.service import ChatVisionService

                        self.chat_vision_service = ChatVisionService()
                    prepared_input = self.chat_vision_service.prepare(
                        message.text,
                        attachments,
                        adapter=self.llm_manager.llm_adapter,
                        locale=turn_locale,
                    )
                else:
                    from ai.vision.prepared_input import prepare_text_chat_input

                    prepared_input = prepare_text_chat_input(
                        message.text,
                        locale=turn_locale,
                    )
                logger.info(
                    "LLM worker processing user message",
                    extra={
                        "event": "chat.turn.started",
                        "input_chars": len(message.text or ""),
                        "attachment_count": len(attachments),
                        "vision_mode": prepared_input.mode,
                    },
                )
                if turn.is_cancelled():
                    continue
                history_turn_id = uuid4().hex
                turn_pipeline = get_turn_context_pipeline(rt)
                turn_request = TurnAdmissionRequest(
                    history_turn_id=history_turn_id,
                    source=message_source,
                    text=str(message.text or ""),
                    attachment_count=len(attachments),
                    runtime=rt,
                    turn_id=turn.id,
                    turn_key=getattr(message, "turn_key", None),
                )
                admission = turn_pipeline.admit_turn(turn_request)
                if not admission.admitted:
                    _note_outcome(turn, TurnOutcome.REJECTED)
                    rt.chat_turn_service.mark_generation_complete(turn)
                    rt.chat_turn_service.mark_idle(turn)
                    turn = None
                    continue
                latency_probe.begin_turn(turn.id, source=message_source, overlapped=pipeline_busy)
                tracker.start_cross("e2e")
                if admission.record_user_message:
                    self.ui_update_manager.post_notification(
                        tr_in_bundle("desktop.sending", turn_locale)
                    )

                    if hasattr(self.ui_update_manager, "record_user_message"):
                        self.ui_update_manager.record_user_message(
                            prepared_input.display_text
                        )
                    else:
                        formatted_user_message = (
                            "<p style='line-height: 135%; letter-spacing: 2px; color:white;'>"
                            f"<b style='color:white;'>你</b>: {prepared_input.display_text}</p>"
                        )
                        self.ui_update_manager.chat_history.append(formatted_user_message)

                dialog_identities = DialogIdentities(history_turn_id)
                settlement = getattr(rt, "playback", None)
                reply_marks = stored_reply_marks(rt)
                if settlement is not None and settlement.bound:  # only a live stage confirms what was heard
                    settlement.open_turn(turn.id, history_turn_id)
                    reply_marks |= {CHAT_TURN_ID: history_turn_id, PLAYBACK_PENDING: True}
                # Host-initiated turns may use their own model (the secondary model serving "proactive");
                # the scope stays open until the stream below is fully consumed.
                adapter_scope = turn_llm_adapter(self.llm_manager, message_source)
                adapter_scope.__enter__()
                is_streaming = get_app_runtime().config.config.api_config.is_streaming
                with tracker.track("LLM chat total"):
                    chat_kwargs = {
                        "stream": is_streaming,
                        "dialog_output_required": True,
                        "history_turn_id": history_turn_id,
                        "user_input_text": message.text,
                        "user_attachments": [
                            attachment.to_payload() for attachment in attachments
                        ],
                    }
                    if reply_marks:
                        chat_kwargs["assistant_metadata"] = reply_marks
                    if message_source != "user":
                        chat_kwargs["user_source"] = message_source
                    silence_allowed = is_quiet_sensitive(message_source)
                    if silence_allowed:
                        chat_kwargs["dialog_silence_allowed"] = True
                    prompt_envelope = turn_pipeline.collect_user_prompt(turn_request)
                    if attachments or prompt_envelope.has_enrichment:
                        chat_kwargs["user_display_text"] = prepared_input.display_text
                    render_kwargs: dict[str, object] = {
                        "background": prompt_envelope.background,
                        "locale": resolve_template_locale(
                            getattr(self, "config_manager", None)
                        ),
                    }
                    if prompt_envelope.prefix:
                        render_kwargs["prefix"] = prompt_envelope.prefix
                    if prompt_envelope.suffix:
                        render_kwargs["suffix"] = prompt_envelope.suffix
                    latency_probe.mark_submitted(turn.id, streamed=bool(is_streaming))
                    raw_response = self.llm_manager.chat(
                        prepared_input.render_content(**render_kwargs),
                        **chat_kwargs,
                    )

                if turn.is_cancelled():
                    # chat() returned early due to cancel — skip parse / persist
                    continue

                if is_streaming:
                    response_stream = raw_response
                else:
                    response_stream = [raw_response]

                dialog_format = resolve_dialog_format(
                    getattr(self.llm_manager, "output_format", DEFAULT_DIALOG_FORMAT_ID)
                )
                parser = dialog_format.create_stream_parser()
                reasoning_shown = ""
                message_count = 0
                delivered_dialogs: list[LLMDialogMessage] = []
                raw_chunks: list = []

                with tracker.track("LLM stream parse"):
                    for chunk in response_stream:
                        latency_probe.mark_first_token(turn.id)  # only the first chunk counts
                        if turn.is_cancelled():
                            break
                        if (
                            isinstance(chunk, dict)
                            and STREAM_REASONING_DELTA_KEY in chunk
                        ):
                            reasoning_shown += chunk[STREAM_REASONING_DELTA_KEY]
                            preview = _busy_preview_reasoning(reasoning_shown)
                            label = tr("desktop.thinking_busy_prefix")
                            bar_text = f"{label} · {preview}" if preview else label
                            self.ui_update_manager.post_busy_bar(bar_text, 0.0)
                            continue
                        if (
                            isinstance(chunk, dict)
                            and STREAM_DIALOG_REPAIR_KEY in chunk
                        ):
                            repaired_parser = dialog_format.create_stream_parser()
                            repaired_messages = list(
                                repaired_parser.feed(chunk[STREAM_DIALOG_REPAIR_KEY])
                            )
                            repaired_flush = getattr(repaired_parser, "flush", None)
                            if callable(repaired_flush):
                                repaired_messages.extend(repaired_flush())
                            delivered_before_repair = message_count
                            reconciliation = reconcile_dialog_repair(
                                delivered_dialogs,
                                repaired_messages,
                            )
                            appended_messages = 0
                            for llm_dialog in reconciliation.messages_to_append:
                                message_count += 1
                                appended_messages += 1
                                delivered_dialogs.append(llm_dialog)
                                latency_probe.mark_dialog_item(turn.id, llm_dialog)
                                self.dialog_queue.put(
                                    llm_dialog.model_copy(update={
                                        "turn_id": turn.id,
                                        "dialog_id": dialog_identities.next(llm_dialog.model_dump(by_alias=True)),
                                    })
                                )
                            logger.info(
                                "Reconciled repaired dialogue with streamed messages",
                                extra={
                                    "event": "llm.dialog_format.repair_reconciled",
                                    "streamed_messages": delivered_before_repair,
                                    "repaired_messages": len(repaired_messages),
                                    "appended_messages": appended_messages,
                                    "streamed_prefix_matched": reconciliation.prefix_matched,
                                },
                            )
                            continue
                        chunk_message = (
                            chunk
                            if isinstance(chunk, str)
                            else str(chunk)
                            if chunk is not None
                            else ""
                        )
                        raw_chunks.append(chunk_message)
                        for llm_dialog in parser.feed(chunk_message):
                            message_count += 1
                            delivered_dialogs.append(llm_dialog)
                            latency_probe.mark_dialog_item(turn.id, llm_dialog)
                            self.dialog_queue.put(
                                llm_dialog.model_copy(update={
                                    "turn_id": turn.id,
                                    "dialog_id": dialog_identities.next(llm_dialog.model_dump(by_alias=True)),
                                })
                            )
                    if not turn.is_cancelled():
                        flush_fn = getattr(parser, "flush", None)
                        if callable(flush_fn):
                            for llm_dialog in flush_fn():
                                message_count += 1
                                delivered_dialogs.append(llm_dialog)
                                latency_probe.mark_dialog_item(turn.id, llm_dialog)
                                self.dialog_queue.put(
                                    llm_dialog.model_copy(update={
                                        "turn_id": turn.id,
                                        "dialog_id": dialog_identities.next(llm_dialog.model_dump(by_alias=True)),
                                    })
                                )

                # --- Interrupted: write committed context, discard the rest ---
                # A turn the scheduler discarded showed nothing, so none of it is committed.
                if turn.is_cancelled() and turn.is_discarded():
                    continue
                if turn.is_cancelled():
                    total_raw = "".join(raw_chunks)
                    buf: str = getattr(parser, "buffer", "") or ""
                    buf = buf.strip()
                    if buf and total_raw.endswith(buf):
                        committed_raw = total_raw[: len(total_raw) - len(buf)]
                    else:
                        committed_raw = total_raw
                    if committed_raw.strip():
                        try:
                            self.llm_manager.add_message(
                                "assistant", committed_raw.strip(),
                                **({**reply_marks, CHAT_OUTPUT_FORMAT: dialog_format.format_id} if reply_marks else {}),
                            )
                        except Exception:
                            pass
                    continue

                if message_count == 0 and silence_allowed and is_silent_dialog_output(
                    "".join(raw_chunks), format_id=dialog_format.format_id
                ):
                    # Optional chatter may decide there is nothing worth saying.
                    _note_outcome(turn, TurnOutcome.SILENT)
                    logger.info(
                        "Optional turn ended without a reply",
                        extra={"event": "chat.turn.silent", "source": message_source},
                    )
                    continue
                if message_count == 0:
                    _note_outcome(turn, TurnOutcome.FAILED)
                    turn_locale = resolve_template_locale(cfg_mgr)
                    _msg = tr_in_bundle("desktop.llm_parse_empty", turn_locale)
                    if parser.has_errors:
                        format_err = getattr(parser, "format_last_error", None)
                        err_text = (
                            format_err(locale=turn_locale)
                            if callable(format_err)
                            else parser.last_error
                        )
                        if err_text:
                            _msg += "\n" + err_text
                    elif parser.unparsed_remainder:
                        _msg += "\n" + tr_in_bundle(
                            "desktop.llm_parse_remainder",
                            turn_locale,
                            text=parser.unparsed_remainder,
                        )
                    logger.error(
                        "LLM response contained no valid dialogue messages",
                        extra={
                            "event": "llm.dialog_format.invalid",
                            "parse_failures": parser.parse_failures,
                            "raw_chars": len(parser.accumulated_text),
                            "raw_preview": parser.accumulated_text[:500],
                            "unparsed_remainder": parser.unparsed_remainder,
                        },
                    )
                    self.ui_update_manager.post_busy_bar(_msg, 0.0, kind="error")
                    from sdk.messages import PresentationMessage

                    get_app_runtime().presentation_queue.put(
                        PresentationMessage(
                            audio_path="",
                            name="system",
                            asset_id="-1",
                            text=_msg,
                            is_system_message=True,
                            effect="",
                        )
                    )
                elif parser.has_errors:
                    _warn = tr("desktop.llm_parse_partial", n=parser.parse_failures)
                    print(f"LLMWorker: {_warn}")

            except Exception as e:
                _note_outcome(turn, TurnOutcome.FAILED)
                error_info = classify_exception(e)
                logger.exception(
                    "LLM worker task failed",
                    extra={
                        "event": "llm.worker.failed",
                        "error_kind": error_info["kind"] if error_info else "",
                        "http_status_code": error_info.get("statusCode")
                        if error_info
                        else None,
                        "http_url": error_info.get("url", "") if error_info else "",
                        "http_timeout": error_info.get("timeout")
                        if error_info
                        else None,
                    },
                )
                try:
                    from sdk.messages import PresentationMessage

                    _err = _format_llm_worker_error(e)
                    get_app_runtime().presentation_queue.put(
                        PresentationMessage(
                            audio_path="",
                            name="system",
                            asset_id="-1",
                            text=_err,
                            is_system_message=True,
                            effect="",
                        )
                    )
                except Exception:
                    pass
            finally:
                if adapter_scope is not None:
                    adapter_scope.__exit__(None, None, None)
                if turn is not None:
                    get_app_runtime().chat_turn_service.mark_generation_complete(turn)
                    if getattr(get_app_runtime(), "playback", None) is not None:
                        get_app_runtime().playback.generation_done(turn.id)
                if turn_scope is not None:
                    turn_scope.__exit__(None, None, None)
                if got_item:
                    self.user_input_queue.task_done()
                if refused_by is not None:  # a turn refused at the claim waits again: hand out the next one
                    refused_by.poll()

    def stop(self):
        self.running = False
        self.user_input_queue.put(None)
        super().stop()
