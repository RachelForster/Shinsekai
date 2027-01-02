"""Thread-backed nodes used by the application runtime workflow."""

from .base import ThreadDagNode, getCharacter
from .headless_sink import HeadlessSinkNode
from .llm_worker import LLMWorker
from .dialog_media_worker import DialogMediaWorker

# Keep existing Python imports valid while the node is renamed.
TTSWorker = DialogMediaWorker

__all__ = [
    "HeadlessSinkNode",
    "LLMWorker",
    "PresentationWorker",
    "DialogMediaWorker",
    "ThreadDagNode",
    "TTSWorker",
    "getCharacter",
]


def __getattr__(name: str):
    # Defer PresentationWorker's import: it loads the whole presentation handler
    # chain, which the headless worker set never needs at module load time.
    if name == "PresentationWorker":
        from .presentation_worker import PresentationWorker

        return PresentationWorker
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
