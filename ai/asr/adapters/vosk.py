"""Vosk offline synchronous PCM streaming ASR adapter."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from config.specs import VOSK_DEFAULT_MODEL_PATH
from core.adapters import builtin_adapter
from core.paths import resource_path
from sdk.adapters.asr import SyncPcmASRAdapter, TranscriptionCallback
from sdk.logging import get_logger

# Vosk 模型默认路径（可按本机下载模型修改）
VOSK_MODEL_PATH = str(resource_path(VOSK_DEFAULT_MODEL_PATH.lstrip("./")))

_log = get_logger("ai.asr.asr_adapter")


@builtin_adapter("vosk", label="Vosk", order=20)
class VoskAdapter(SyncPcmASRAdapter):
    """Vosk 库的同步 PCM 解码适配器。"""

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        return {
            "model_path": {
                "type": "str",
                "label": "Vosk model path",
                "default": VOSK_MODEL_PATH,
            }
        }

    def __init__(
        self,
        language: str,
        callback: TranscriptionCallback,
        model_path: str = VOSK_MODEL_PATH,
    ) -> None:
        super().__init__(language, callback)
        # 禁止在模块顶层 import vosk：会立刻执行其 open_dll/add_dll_directory，冻结时路径常无效。
        from vosk import KaldiRecognizer, Model  # noqa: E402

        self._KaldiRecognizer = KaldiRecognizer
        raw_model_path = Path(model_path).expanduser()
        self.model_path = (
            raw_model_path.resolve(strict=False)
            if raw_model_path.is_absolute()
            else resource_path(raw_model_path)
        ).as_posix()
        self.samplerate = 16000
        self.chunk_size = 8192
        self._recognizer: Any = None

        try:
            self.model = Model(model_path=self.model_path)
        except Exception as e:
            _log.error("Vosk model load failed: %s path=%s", e, self.model_path)
            self.model = None

    def open_stream(self) -> None:
        if self.model is None:
            message = f"Vosk model is unavailable: {self.model_path}"
            _log.error(message)
            raise RuntimeError(message)
        _log.info("Vosk starting…")
        self._recognizer = self._KaldiRecognizer(self.model, self.samplerate)

    def decode_pcm(self, pcm_int16_16k: bytes) -> None:
        recognizer = getattr(self, "_recognizer", None)
        if recognizer is None:
            return
        if recognizer.AcceptWaveform(pcm_int16_16k):
            result_json = json.loads(recognizer.Result())
            if result_json.get("text"):
                self.callback(result_json["text"], is_partial=False)
        else:
            result_json = json.loads(recognizer.PartialResult())
            if result_json.get("partial"):
                self.callback(result_json["partial"], is_partial=True)

    def flush_stream(self, *, emit: bool = True) -> None:
        recognizer = getattr(self, "_recognizer", None)
        if emit and recognizer is not None:
            result_json = json.loads(recognizer.FinalResult())
            if result_json.get("text"):
                self.callback(result_json["text"], is_partial=False)

    def reset_stream(self) -> None:
        if self.model is not None and getattr(self, "_recognizer", None) is not None:
            self._recognizer = self._KaldiRecognizer(self.model, self.samplerate)

    def close_stream(self) -> None:
        self._recognizer = None
        _log.info("Vosk stopped")
