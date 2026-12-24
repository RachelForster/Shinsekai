"""Built-in concrete text-to-image adapter implementations."""

from ai.t2i.adapters.comfyui import ComfyUIT2IAdapter
from ai.t2i.adapters.doubao_seedream import DoubaoSeedreamT2IAdapter
from ai.t2i.adapters.gemini_image import GeminiImageT2IAdapter
from ai.t2i.adapters.minimax_image import MiniMaxImageT2IAdapter
from ai.t2i.adapters.openai_images import OpenAIImageT2IAdapter
from ai.t2i.adapters.siliconflow import SiliconFlowT2IAdapter
from ai.t2i.adapters.stable_diffusion import StableDiffusionAdapter

__all__ = [
    "ComfyUIT2IAdapter",
    "DoubaoSeedreamT2IAdapter",
    "GeminiImageT2IAdapter",
    "MiniMaxImageT2IAdapter",
    "OpenAIImageT2IAdapter",
    "SiliconFlowT2IAdapter",
    "StableDiffusionAdapter",
]
