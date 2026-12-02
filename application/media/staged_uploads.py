"""Application facade for staging user-selected file uploads."""

from core.media.staged_uploads import stage_uploaded_files

__all__ = ["stage_uploaded_files"]
