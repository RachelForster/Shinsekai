"""Shared, project-scoped defaults. A UI may select only values reported by the local tool."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator

from core.agent.external_agents import EXECUTOR_KINDS
from core.storage.codecs import PydanticJsonCodec
from core.storage.file_store import FileDocumentStore


def _known(kind: str) -> str:
    if kind not in EXECUTOR_KINDS:
        raise ValueError("Unknown task executor")
    return kind


Kind = Annotated[str, AfterValidator(_known)]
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
    primary: Literal["auto"] | Kind = "auto"
    defaults: dict[Kind, Choice] = Field(default_factory=dict)


def _drop_unknown(saved):
    """Another version may have saved an executor this one lacks. Keep the user's other choices."""
    if not isinstance(saved, dict):
        return saved
    kept = dict(saved)
    if kept.get("primary") not in EXECUTOR_KINDS:
        kept["primary"] = "auto"
    if isinstance(kept.get("defaults"), dict):
        kept["defaults"] = {kind: choice for kind, choice in kept["defaults"].items() if kind in EXECUTOR_KINDS}
    return kept


class ExecutorSettings:
    """Only sanitized options and account summaries are stored, never prompts or CLI responses."""

    def __init__(self, agent_root: Path):
        folder = Path(agent_root) / "executors"
        self.preferences = FileDocumentStore(
            "executor_preferences", folder / "preferences.json",
            PydanticJsonCodec(Preferences, pre_decode=_drop_unknown),
        )
        self.inventory = {
            kind: FileDocumentStore(
                "executor_" + kind, folder / (kind + ".json"), PydanticJsonCodec(Inventory)
            )
            for kind in EXECUTOR_KINDS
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
        windows = [w for w in status.get("limits", ()) if isinstance(w, dict) and "used" in w]
        # A single shared bucket can have a display name. Distinct named groups,
        # however, must not all be applied to every model in the subscription.
        grouped = len({w.get("group") for w in windows if w.get("group")}) > 1
        record = Inventory(
            version=status.get("version", ""), checked=int(status.get("checked") or time.time()),
            login=status.get("login", "unknown"), plan=status.get("plan") or "",
            credits=None if credits in (None, "", "unlimited") else credits,
            unlimited=credits == "unlimited", models=models,
            limits=[
                Window(used=w["used"], reset=w.get("reset"),
                       scope=w.get("scope") or (w.get("group") if grouped else "") or "")
                for w in windows
            ],
        )
        self.inventory[kind].save(record)
        return record
