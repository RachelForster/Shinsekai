"""Shared, project-scoped defaults. A UI may select only values reported by the local tool."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from core.storage.codecs import PydanticJsonCodec
from core.storage.file_store import FileDocumentStore

KINDS = ("builtin", "claude", "codex", "antigravity", "cursor", "dsh")
Kind = Literal["builtin", "claude", "codex", "antigravity", "cursor", "dsh"]
Text = Annotated[str, StringConstraints(strict=True, max_length=300, pattern=r"^[^\x00-\x1f\x7f]*$")]
Level = Annotated[str, StringConstraints(strict=True, max_length=80, pattern=r"^[^\x00-\x1f\x7f]*$")]
FRESH_SECONDS = 900


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Choice(Record):
    model: Text = ""
    effort: Level = ""

    @model_validator(mode="after")
    def valid(self):
        if (self.effort and not self.model) or self.model.startswith("-") or self.effort.startswith("-"):
            raise ValueError("Invalid model option")
        return self


class ModelOption(Record):
    id: Text
    name: Text
    efforts: dict[Level, Text] = Field(default_factory=dict)
    # Some CLIs expose a separate exact model identifier per reasoning level.
    variants: dict[Level, Text] = Field(default_factory=dict)
    default: bool = False


class Window(Record):
    used: float = Field(ge=0, le=100)
    reset: float | None = None
    scope: Text = ""


class Inventory(Record):
    checked: int = 0
    version: Text = ""
    login: Text = "unknown"
    plan: Text = ""
    limits: list[Window] = Field(default_factory=list)
    credits: float | None = Field(default=None, ge=0)
    unlimited: bool = False
    models: list[ModelOption] = Field(default_factory=list, max_length=1500)

    def fresh(self) -> bool:
        return 0 <= time.time() - self.checked < FRESH_SECONDS

    def resolve(self, choice: Choice) -> Choice | None:
        if not choice.model:
            return choice
        for row in self.models:
            if row.id != choice.model:
                continue
            if choice.effort and choice.effort not in row.efforts:
                return None
            if row.variants:
                native = row.variants.get(choice.effort)
                return Choice(model=native) if native else None
            return choice
        return None


class Preferences(Record):
    primary: Literal["auto", "builtin", "claude", "codex", "antigravity", "cursor", "dsh"] = "auto"
    defaults: dict[Kind, Choice] = Field(default_factory=dict)


class ExecutorSettings:
    """Only sanitized options and account summaries are stored, never prompts or CLI responses."""

    def __init__(self, agent_root: Path):
        folder = Path(agent_root) / "executors"
        self.preferences = FileDocumentStore(
            "executor_preferences", folder / "preferences.json", PydanticJsonCodec(Preferences)
        )
        self.inventory = {
            kind: FileDocumentStore(
                "executor_" + kind, folder / (kind + ".json"), PydanticJsonCodec(Inventory)
            )
            for kind in KINDS
        }

    def read(self) -> dict:
        return {
            "settings": self.preferences.get().model_dump(),
            "revision": self.preferences.revision,
            "catalogs": {k: v.get().model_dump() for k, v in self.inventory.items()},
        }

    def save(self, settings: dict, revision: str) -> dict:
        requested = Preferences.model_validate(settings)
        previous = self.preferences.get()
        if revision != self.preferences.revision:
            return {"error": "conflict"}
        for kind, choice in requested.defaults.items():
            if choice.model and choice != previous.defaults.get(kind):
                catalog = self.inventory[kind].get()
                if not catalog.fresh() or catalog.resolve(choice) is None:
                    return {"error": "unavailableOption"}
        self.preferences.save(requested)
        return self.read()

    def record(self, kind: str, status: dict, models: list[dict]) -> Inventory:
        credits = status.get("credits")
        record = Inventory(
            version=status.get("version", ""), checked=int(status.get("checked") or time.time()),
            login=status.get("login", "unknown"), plan=status.get("plan") or "",
            credits=None if credits in (None, "", "unlimited") else credits,
            unlimited=credits == "unlimited", models=models,
            limits=[Window(used=l["used"], reset=l.get("reset"), scope=l.get("scope") or "")
                    for l in status.get("limits", ()) if isinstance(l, dict) and "used" in l],
        )
        self.inventory[kind].save(record)
        return record
