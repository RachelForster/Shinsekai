"""Built-in SenseVoiceSmall offline ASR adapter (ASR + emotion + lang + event + prosody)."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
import threading
from typing import Any

from ai.asr.offline.audio_prosody import (
    TARGET_SAMPLE_RATE,
    analyze_audio_prosody,
    decode_audio_to_16k_mono,
)
from core.adapters import builtin_adapter
from sdk.adapters.asr import OfflineASRAdapter, OfflineASRResult

TaskUpdate = Callable[..., None]


def normalize_sensevoice_tag(raw: str | None) -> str:
    """Normalize SenseVoice ``<|HAPPY|>`` / ``<|zh|>`` / ``<|Speech|>`` tags."""
    text = str(raw or "").strip()
    if text.startswith("<|") and text.endswith("|>"):
        text = text[2:-2]
    text = text.strip().lower()
    if text in {"emo_unknown", "event_unk"}:
        return "unknown"
    return text


def _resolve_sensevoice_dir(*, update_task: TaskUpdate | None = None) -> Path:
    from ai.asr.adapters.sherpa_onnx import (
        SHERPA_SENSEVOICE_ASSET,
        _download_snapshot_via_direct_http,
    )
    from core.model_assets.service import (
        download_model_asset,
        find_cached_huggingface_snapshot,
    )

    cached = find_cached_huggingface_snapshot(SHERPA_SENSEVOICE_ASSET)
    if cached is not None:
        return cached

    if update_task is not None:
        update_task(
            phase="download",
            message=f"Downloading {SHERPA_SENSEVOICE_ASSET.title}...",
        )
    try:
        download_model_asset(
            SHERPA_SENSEVOICE_ASSET,
            update_task=update_task or (lambda **_kw: None),
        )
    except Exception:
        _download_snapshot_via_direct_http(SHERPA_SENSEVOICE_ASSET)

    resolved = find_cached_huggingface_snapshot(SHERPA_SENSEVOICE_ASSET)
    if resolved is None:
        raise RuntimeError(
            f"Failed to download {SHERPA_SENSEVOICE_ASSET.title} ({SHERPA_SENSEVOICE_ASSET.repo_id})."
        )
    return resolved


@builtin_adapter("sensevoice", label="SenseVoice", order=10)
class SenseVoiceOfflineASRAdapter(OfflineASRAdapter):
    """Lazy-loaded SenseVoiceSmall ONNX offline ASR adapter."""

    @classmethod
    def get_config_schema(cls) -> dict[str, dict]:
        return {
            "num_threads": {
                "type": "int",
                "label": "CPU threads",
                "default": 2,
                "min": 1,
                "max": 8,
            },
            "use_itn": {
                "type": "bool",
                "label": "Auto punctuation (ITN)",
                "default": True,
            },
        }

    def __init__(
        self,
        model_dir: Path | None = None,
        *,
        num_threads: int = 2,
        use_itn: bool = True,
        update_task: TaskUpdate | None = None,
    ) -> None:
        self._explicit_dir = model_dir
        self._num_threads = max(1, int(num_threads))
        self._use_itn = bool(use_itn)
        self._update_task = update_task
        self._init_lock = threading.Lock()
        self._sherpa_recognizer: Any = None
        self._ort_runner: Any = None
        self._initialized = False

    def _ensure_loaded(self) -> None:
        if self._initialized:
            return
        with self._init_lock:
            if self._initialized:
                return
            from ai.asr.adapters.sherpa_onnx import (
                SENSEVOICE_MODEL,
                SENSEVOICE_TOKENS,
            )

            model_dir = self._explicit_dir or _resolve_sensevoice_dir(
                update_task=self._update_task
            )
            model_path = model_dir / SENSEVOICE_MODEL
            tokens_path = model_dir / SENSEVOICE_TOKENS

            try:
                import sherpa_onnx

                self._sherpa_recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                    model=str(model_path),
                    tokens=str(tokens_path),
                    num_threads=self._num_threads,
                    sample_rate=TARGET_SAMPLE_RATE,
                    use_itn=self._use_itn,
                    language="",
                    provider="cpu",
                )
            except ImportError:
                self._sherpa_recognizer = None

            try:
                from ai.asr.offline.sensevoice_ort import SenseVoiceOrtRunner

                self._ort_runner = SenseVoiceOrtRunner(
                    model_path, tokens_path, num_threads=self._num_threads
                )
            except Exception:
                if self._sherpa_recognizer is None:
                    raise
                self._ort_runner = None

            self._initialized = True

    def transcribe_samples(
        self,
        samples_16k: Any,
        *,
        duration_seconds: float | None = None,
        language: str = "auto",
    ) -> OfflineASRResult:
        """Transcribe and extract emotion/prosody from an in-memory 16kHz mono waveform."""
        self._ensure_loaded()
        prosody = analyze_audio_prosody(samples_16k, TARGET_SAMPLE_RATE)
        eff_duration = (
            round(float(duration_seconds), 3)
            if duration_seconds is not None
            else prosody.duration_seconds
        )

        ort_pred = None
        if self._ort_runner is not None:
            try:
                ort_pred = self._ort_runner.infer(
                    samples_16k, language=language, use_itn=self._use_itn
                )
            except Exception:
                if self._sherpa_recognizer is None:
                    raise

        if self._sherpa_recognizer is not None:
            stream = self._sherpa_recognizer.create_stream()
            stream.accept_waveform(TARGET_SAMPLE_RATE, samples_16k)
            self._sherpa_recognizer.decode_stream(stream)
            res = stream.result
            transcript = str(getattr(res, "text", "") or "").strip()
            lang = normalize_sensevoice_tag(getattr(res, "lang", ""))
            emotion = normalize_sensevoice_tag(getattr(res, "emotion", ""))
            event = normalize_sensevoice_tag(getattr(res, "event", ""))
            scores = dict(ort_pred.emotion_scores) if ort_pred is not None else {}
            conf = float(scores.get(emotion, ort_pred.emotion_confidence if ort_pred else 0.0))
            if not emotion and ort_pred is not None:
                emotion = ort_pred.emotion
            if not transcript and ort_pred is not None:
                transcript = ort_pred.transcript
            if not lang and ort_pred is not None:
                lang = ort_pred.language
            if not event and ort_pred is not None:
                event = ort_pred.audio_event
            return OfflineASRResult(
                transcript=transcript,
                language=lang,
                emotion=emotion or "unknown",
                emotion_confidence=round(conf, 4),
                emotion_scores=scores,
                audio_event=event,
                duration_seconds=eff_duration,
                prosody=prosody,
            )

        assert ort_pred is not None
        return OfflineASRResult(
            transcript=ort_pred.transcript,
            language=ort_pred.language,
            emotion=ort_pred.emotion,
            emotion_confidence=ort_pred.emotion_confidence,
            emotion_scores=dict(ort_pred.emotion_scores),
            audio_event=ort_pred.audio_event,
            duration_seconds=eff_duration,
            prosody=prosody,
        )

    def transcribe_file(
        self,
        path: str | Path,
        *,
        language: str = "auto",
    ) -> OfflineASRResult:
        """Decode an audio file to 16kHz mono and transcribe via SenseVoice."""
        samples_16k, duration = decode_audio_to_16k_mono(path)
        return self.transcribe_samples(
            samples_16k, duration_seconds=duration, language=language
        )


__all__ = [
    "SenseVoiceOfflineASRAdapter",
    "TaskUpdate",
    "normalize_sensevoice_tag",
]
