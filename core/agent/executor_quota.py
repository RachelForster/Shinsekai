"""Provider refusals for automatic dispatch. Task budgets are independent."""

from __future__ import annotations

import re
from time import monotonic

from core.agent.ipc import fault
from sdk.agent import AgentRequestError, AgentTaskCompletion

# A refusal without a reported reset is temporary evidence, not a permanent ban.
RETRY_SECONDS = 300
PROVIDER_QUOTA = "provider_quota"
Binding = tuple[str, str]


def quota_fault(message: str) -> AgentRequestError:
    return fault("LIMIT_EXCEEDED", message, details={"reason": PROVIDER_QUOTA})


def payment_refused(text: str) -> bool:
    """Only inspect provider errors, never normal replies, output or task input."""
    return bool(re.search(
        r"(?im)(?:^\s*402\b|\b402\s+payment required\b"
        r"""|\b(?:status(?: code)?|http(?:/\d(?:\.\d)?)?|error(?: code)?|code)["'\s:=]+402\b"""
        r"|\b(?:resource_exhausted|insufficient_quota|insufficient_balance|billing_hard_limit_reached)\b"
        r"|\bcredit balance is too low\b|\binsufficient (?:credits|account balance)\b)",
        text,
    ))


class QuotaBackoff:
    """Local to a running registry. Only keep model references and slot names."""

    def __init__(self, options: dict):
        self._models = options.get("profileModels", {})
        self._slots = options.get("profileKeys", {})
        self._model_slots = options.get("modelKeys", {})
        self._until: dict[Binding, float] = {}

    def builtin(self, profile: str, model: str = "") -> Binding:
        # Mirror Pi's selection: a profile override may use a different credential slot.
        own = self._models.get(profile)
        model = model or own or self._models.get("basic", "")
        slot = self._slots.get(profile) if own in (None, model) else None
        return ("builtin:" + (slot or self._model_slots.get(model) or ""), model)

    def observe(self, binding: Binding, completion: AgentTaskCompletion) -> None:
        error = completion.error
        if completion.status == "succeeded":
            self._until.pop(binding, None)
        elif error and error.code == "LIMIT_EXCEEDED" and error.details.get("reason") == PROVIDER_QUOTA:
            now = monotonic()
            self._until = {key: end for key, end in self._until.items() if end > now}
            self._until[binding] = now + RETRY_SECONDS

    def blocked(self, binding: Binding) -> bool:
        # Only the completion handler mutates state. A concurrent read must not
        # remove a newer refusal while expiring an earlier one.
        end = self._until.get(binding)
        return end is not None and monotonic() < end
