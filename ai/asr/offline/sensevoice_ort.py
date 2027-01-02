"""Pure ONNX Runtime inference engine for SenseVoiceSmall (ASR + emotion + lang + event)."""

from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
import threading
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    import numpy as np

_EMOTION_TOKENS: dict[str, str] = {
    "<|HAPPY|>": "happy",
    "<|SAD|>": "sad",
    "<|ANGRY|>": "angry",
    "<|NEUTRAL|>": "neutral",
    "<|FEARFUL|>": "fearful",
    "<|DISGUSTED|>": "disgusted",
    "<|SURPRISED|>": "surprised",
    "<|EMO_UNKNOWN|>": "unknown",
}

_LANGUAGE_TOKENS: dict[str, str] = {
    "<|zh|>": "zh",
    "<|en|>": "en",
    "<|ja|>": "ja",
    "<|ko|>": "ko",
    "<|yue|>": "yue",
    "<|nospeech|>": "nospeech",
}

_EVENT_TOKENS: dict[str, str] = {
    "<|Speech|>": "speech",
    "<|BGM|>": "bgm",
    "<|Laughter|>": "laughter",
    "<|Crying|>": "crying",
    "<|Applause|>": "applause",
    "<|Cough|>": "cough",
    "<|Sneeze|>": "sneeze",
    "<|Event_UNK|>": "unknown",
}


@dataclass(frozen=True, slots=True)
class SenseVoiceOrtPrediction:
    """Structured multi-task output from one SenseVoice ONNX forward pass."""

    transcript: str
    language: str
    emotion: str
    emotion_confidence: float
    emotion_scores: dict[str, float]
    audio_event: str


def _parse_tokens_file(tokens_path: Path) -> dict[int, str]:
    id_to_token: dict[int, str] = {}
    for raw_line in tokens_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.rstrip("\r\n")
        if not line.strip():
            continue
        parts = line.rsplit(" ", 1)
        if len(parts) != 2:
            continue
        token, raw_id = parts
        try:
            id_to_token[int(raw_id)] = token
        except ValueError:
            continue
    return id_to_token


def _kaldi_mel_filterbank(
    np: Any,
    *,
    num_bins: int = 80,
    fft_size: int = 512,
    sample_rate: int = 16000,
    low_freq: float = 20.0,
    high_freq: float = 8000.0,
) -> np.ndarray:
    num_fft_bins = fft_size // 2 + 1
    mel_low = 1127.0 * math.log(1.0 + low_freq / 700.0)
    mel_high = 1127.0 * math.log(1.0 + high_freq / 700.0)
    mel_step = (mel_high - mel_low) / float(num_bins + 1)
    fft_bin_width = float(sample_rate) / float(fft_size)
    bin_freqs = np.arange(num_fft_bins, dtype=np.float32) * fft_bin_width
    bin_mels = 1127.0 * np.log(1.0 + bin_freqs / 700.0)

    filters = np.zeros((num_bins, num_fft_bins), dtype=np.float32)
    for m in range(num_bins):
        left_mel = mel_low + m * mel_step
        center_mel = mel_low + (m + 1) * mel_step
        right_mel = mel_low + (m + 2) * mel_step
        up_slope = (bin_mels - left_mel) / max(1e-6, center_mel - left_mel)
        down_slope = (right_mel - bin_mels) / max(1e-6, right_mel - center_mel)
        filters[m] = np.maximum(0.0, np.minimum(up_slope, down_slope))
    return filters


def _extract_kaldi_fbank(
    samples_16k: Any,
    *,
    scale_pcm: bool = True,
) -> np.ndarray:
    """Compute 80-dim Kaldi log-mel filterbank features (25ms frame, 10ms hop)."""
    import numpy as np

    wav = np.asarray(samples_16k, dtype=np.float32).reshape(-1)
    if scale_pcm:
        wav = wav * 32768.0
    frame_len = 400
    hop_len = 160
    fft_size = 512
    if wav.size < frame_len:
        wav = np.pad(wav, (0, frame_len - wav.size))

    num_frames = 1 + (wav.size - frame_len) // hop_len
    stride = wav.strides[0]
    frames = np.lib.stride_tricks.as_strided(
        wav,
        shape=(num_frames, frame_len),
        strides=(hop_len * stride, stride),
    ).copy()

    frames -= frames.mean(axis=1, keepdims=True)
    frames[:, 1:] -= 0.97 * frames[:, :-1]
    frames[:, 0] *= 0.03

    window = (
        0.54 - 0.46 * np.cos((2.0 * math.pi * np.arange(frame_len)) / (frame_len - 1))
    ).astype(np.float32)
    frames *= window[None, :]

    spec = np.abs(np.fft.rfft(frames, n=fft_size, axis=1)) ** 2
    mel_fb = _kaldi_mel_filterbank(np)
    energies = np.maximum(spec.astype(np.float32) @ mel_fb.T, 1e-10)
    return np.log(energies).astype(np.float32)


def _apply_lfr_and_cmvn(
    fbank: Any,
    *,
    lfr_m: int,
    lfr_n: int,
    neg_mean: Any | None,
    inv_stddev: Any | None,
) -> np.ndarray:
    import numpy as np

    num_frames, feat_dim = fbank.shape
    pad_left = (lfr_m - 1) // 2
    if pad_left > 0:
        left = np.repeat(fbank[:1], pad_left, axis=0)
        padded = np.concatenate([left, fbank], axis=0)
    else:
        padded = fbank

    t_lfr = max(1, int(math.ceil(num_frames / float(lfr_n))))
    stacked = np.empty((t_lfr, lfr_m * feat_dim), dtype=np.float32)
    for idx in range(t_lfr):
        start = idx * lfr_n
        chunk = padded[start : start + lfr_m]
        if chunk.shape[0] < lfr_m:
            tail = np.repeat(padded[-1:], lfr_m - chunk.shape[0], axis=0)
            chunk = np.concatenate([chunk, tail], axis=0)
        stacked[idx] = chunk.reshape(-1)

    if neg_mean is not None and inv_stddev is not None:
        if neg_mean.size == stacked.shape[1] and inv_stddev.size == stacked.shape[1]:
            stacked = (stacked + neg_mean[None, :]) * inv_stddev[None, :]
    return stacked


def _softmax_scores(np: Any, logits_vec: Any, id_to_label: dict[int, str]) -> tuple[str, float, dict[str, float]]:
    if not id_to_label:
        return "unknown", 0.0, {}
    ordered = sorted(id_to_label.items(), key=lambda pair: pair[0])
    indices = [idx for idx, _ in ordered if 0 <= idx < logits_vec.shape[0]]
    if not indices:
        return "unknown", 0.0, {}
    sub = logits_vec[indices].astype(np.float64)
    sub -= np.max(sub)
    exp = np.exp(sub)
    probs = exp / np.maximum(np.sum(exp), 1e-12)
    scores = {
        id_to_label[idx]: round(float(prob), 4)
        for idx, prob in zip(indices, probs)
    }
    best_idx = int(np.argmax(probs))
    best_label = id_to_label[indices[best_idx]]
    return best_label, round(float(probs[best_idx]), 4), scores


def _decode_ctc_tokens(token_ids: Any, id_to_token: dict[int, str]) -> str:
    pieces: list[str] = []
    prev_id = -1
    for raw_id in token_ids:
        tid = int(raw_id)
        if tid == 0 or tid == prev_id:
            prev_id = tid
            continue
        prev_id = tid
        tok = id_to_token.get(tid, "")
        if not tok or (tok.startswith("<|") and tok.endswith("|>")):
            continue
        if tok in {"<blank>", "<unk>", "<s>", "</s>"}:
            continue
        pieces.append(tok)
    return "".join(pieces).replace("\u2581", " ").strip()


class SenseVoiceOrtRunner:
    """Thread-safe ONNX Runtime runner for SenseVoiceSmall int8 ONNX."""

    def __init__(
        self,
        model_path: Path,
        tokens_path: Path,
        *,
        num_threads: int = 2,
    ) -> None:
        import numpy as np
        import onnxruntime as ort

        self._np = np
        self._lock = threading.Lock()
        self._id_to_token = _parse_tokens_file(tokens_path)

        self._emotion_ids = {
            tid: label
            for tid, tok in self._id_to_token.items()
            if (label := _EMOTION_TOKENS.get(tok)) is not None
        }
        self._language_ids = {
            tid: label
            for tid, tok in self._id_to_token.items()
            if (label := _LANGUAGE_TOKENS.get(tok)) is not None
        }
        self._event_ids = {
            tid: label
            for tid, tok in self._id_to_token.items()
            if (label := _EVENT_TOKENS.get(tok)) is not None
        }

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = max(1, int(num_threads))
        opts.inter_op_num_threads = 1
        self._session = ort.InferenceSession(
            str(model_path),
            sess_options=opts,
            providers=["CPUExecutionProvider"],
        )
        meta = dict(self._session.get_modelmeta().custom_metadata_map or {})
        self._lfr_m = int(meta.get("lfr_window_size", 7) or 7)
        self._lfr_n = int(meta.get("lfr_window_shift", 6) or 6)
        self._scale_pcm = str(meta.get("normalize_samples", "0") or "0") == "0"
        self._with_itn = int(meta.get("with_itn", 14) or 14)
        self._without_itn = int(meta.get("without_itn", 15) or 15)
        self._lang_map = {
            "auto": int(meta.get("lang_auto", 0) or 0),
            "zh": int(meta.get("lang_zh", 3) or 3),
            "en": int(meta.get("lang_en", 4) or 4),
            "yue": int(meta.get("lang_yue", 7) or 7),
            "ja": int(meta.get("lang_ja", 11) or 11),
            "ko": int(meta.get("lang_ko", 12) or 12),
        }
        self._neg_mean = self._parse_float_vector(meta.get("neg_mean"))
        self._inv_stddev = self._parse_float_vector(meta.get("inv_stddev"))

    def _parse_float_vector(self, raw: str | None) -> Any | None:
        if not raw:
            return None
        values = [float(item) for item in str(raw).split(",") if item.strip()]
        return self._np.array(values, dtype=self._np.float32) if values else None

    def infer(
        self,
        samples_16k: Any,
        *,
        language: str = "auto",
        use_itn: bool = True,
    ) -> SenseVoiceOrtPrediction:
        np = self._np
        fbank = _extract_kaldi_fbank(samples_16k, scale_pcm=self._scale_pcm)
        feats = _apply_lfr_and_cmvn(
            fbank,
            lfr_m=self._lfr_m,
            lfr_n=self._lfr_n,
            neg_mean=self._neg_mean,
            inv_stddev=self._inv_stddev,
        )
        lang_key = str(language or "auto").strip().lower() or "auto"
        lang_id = self._lang_map.get(lang_key, self._lang_map["auto"])
        itn_id = self._with_itn if use_itn else self._without_itn

        inputs = {
            "x": feats[None, :, :].astype(np.float32),
            "x_length": np.array([feats.shape[0]], dtype=np.int32),
            "language": np.array([lang_id], dtype=np.int32),
            "text_norm": np.array([itn_id], dtype=np.int32),
        }
        with self._lock:
            outputs = self._session.run(None, inputs)

        logits = outputs[0][0]
        lang_label, _lang_conf, _ = _softmax_scores(np, logits[0], self._language_ids)
        emo_label, emo_conf, emo_scores = _softmax_scores(
            np, logits[1], self._emotion_ids
        )
        event_label, _event_conf, _ = _softmax_scores(np, logits[2], self._event_ids)
        text_token_ids = np.argmax(logits[4:], axis=-1) if logits.shape[0] > 4 else []
        transcript = _decode_ctc_tokens(text_token_ids, self._id_to_token)
        return SenseVoiceOrtPrediction(
            transcript=transcript,
            language=lang_label if lang_label != "unknown" else "",
            emotion=emo_label,
            emotion_confidence=emo_conf,
            emotion_scores=emo_scores,
            audio_event=event_label,
        )


__all__ = ["SenseVoiceOrtPrediction", "SenseVoiceOrtRunner"]
