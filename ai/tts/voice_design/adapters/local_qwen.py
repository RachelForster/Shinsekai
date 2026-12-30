"""Optional offline Qwen3 VoiceDesign runtime, separate from GGUF chat TTS."""

from importlib.util import find_spec
import io
import os
from pathlib import Path
import wave

from core.adapters import builtin_adapter
from sdk.adapters.voice_design import VoiceDesignPreview, VoiceDesignRequest
from sdk.exception import AppError


def local_model_path() -> str:
    folder = Path(os.environ.get("SHINSEKAI_QWEN_VOICE_DESIGN_DIR", ""))
    if folder.is_absolute() and folder.is_dir() and find_spec("qwen_tts") and find_spec("torch"):
        return str(folder)
    return ""


@builtin_adapter("qwen3-voice-design")
class LocalQwenVoiceDesign:
    def __init__(self, **_kwargs):
        pass

    def design(self, request: VoiceDesignRequest) -> list[VoiceDesignPreview]:
        path = local_model_path()
        if not path:
            raise AppError("voice_design.local_model")
        try:
            import numpy as np
            import torch
            from qwen_tts import Qwen3TTSModel

            model = Qwen3TTSModel.from_pretrained(
                path, local_files_only=True, device_map="cuda:0" if torch.cuda.is_available() else "cpu",
                dtype=torch.float16 if torch.cuda.is_available() else torch.float32,
            )
            wavs, rate = model.generate_voice_design(
                text=request.text, instruct=request.description,
                language={"zh": "Chinese", "en": "English", "ja": "Japanese"}[request.lang],
            )
            audio = np.asarray(wavs[0]).reshape(-1)
            if not 8000 <= rate <= 96000 or audio.size > 60 * rate or not np.isfinite(audio).all():
                raise ValueError()
            buf = io.BytesIO()
            with wave.open(buf, "wb") as dest:
                dest.setparams((1, 2, rate, 0, "NONE", "not compressed"))
                dest.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
            return [VoiceDesignPreview(buf.getvalue())]
        except Exception:
            raise AppError("voice_design.local_model") from None
