"""The user's own role skills: one Markdown file each in ``data/skills``.

The file name is the skill's name and ``description`` in the front matter says when
to use it. The folder is read afresh each time, so a new or edited file counts from
the next message on. Text here is the user's own and is never used as a format string.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import yaml

from sdk.logging import get_logger

logger = get_logger(__name__)

MAX_SKILL_FILES = 30
MAX_DESCRIPTION_CHARS = 200
MAX_SKILL_CHARS = 5000
"""Below the default limit of one tool result, which would cut the middle out."""
_MAX_FILE_BYTES = 64 * 1024


@dataclass(frozen=True)
class SkillFile:
    name: str
    description: str
    text: str


def _split(source: str) -> tuple[str, str]:
    """Front matter and body; a file without front matter is all body."""
    lines = source.splitlines()
    if lines and lines[0].strip() == "---":
        for index in range(1, len(lines)):
            if lines[index].strip() == "---":
                return "\n".join(lines[1:index]), "\n".join(lines[index + 1 :])
    return "", source


def _description(header: str, body: str) -> str:
    value = None
    try:
        parsed = yaml.safe_load(header) if header else None
        value = parsed.get("description") if isinstance(parsed, dict) else None
    except yaml.YAMLError:  # typically an unquoted colon in the sentence
        for line in header.splitlines():
            key, separator, rest = line.partition(":")
            if separator and key.strip() == "description":
                value = rest.strip().strip("\"'")
                break
    if not value:
        value = next((line.strip().lstrip("#") for line in body.splitlines() if line.strip()), "")
    return " ".join(str(value).split())[:MAX_DESCRIPTION_CHARS]


def read_skill_body(path: Path) -> str:
    """The text of one skill file that ships with the app, without its front matter."""
    return _split(path.read_text(encoding="utf-8-sig"))[1].strip()


class SkillFolder:
    def __init__(self, folder: Path) -> None:
        self.folder = folder

    def read_all(self) -> tuple[SkillFile, ...]:
        """Every usable skill by name; a file that cannot be read is left out."""
        try:
            paths = sorted(
                path for path in self.folder.iterdir() if path.suffix.lower() == ".md" and path.is_file()
            )
        except OSError:  # no folder yet
            return ()
        skills = (self._read(path) for path in paths[:MAX_SKILL_FILES])
        return tuple(skill for skill in skills if skill is not None)

    @staticmethod
    def _read(path: Path) -> SkillFile | None:
        try:
            if path.stat().st_size > _MAX_FILE_BYTES:
                raise ValueError("file too large")
            header, body = _split(path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError) as error:  # ValueError covers a wrong encoding
            logger.warning("Skill file skipped", extra={
                "event": "skills.file.skipped", "file": path.name, "reason": type(error).__name__})
            return None
        text = body.strip()
        name = " ".join(path.stem.split())
        if not text or not name:
            return None
        return SkillFile(name, _description(header, body), text[:MAX_SKILL_CHARS])


__all__ = ["MAX_DESCRIPTION_CHARS", "MAX_SKILL_CHARS", "MAX_SKILL_FILES", "SkillFile", "SkillFolder", "read_skill_body"]
