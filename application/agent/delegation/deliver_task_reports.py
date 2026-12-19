"""Reports owed to the role chat: results, questions and approval reminders.

Each delivery is written in the same transaction as the task change that causes
it, with an ID derived from that change, so a restart neither loses nor repeats
one. The chat reads the pending deliveries of its own context and acknowledges
each by ``deliveryId``; reading alone changes nothing, and a repeated
acknowledgement is harmless. A question or reminder goes stale once its input
is answered, expires or the task moves on; a closed context's deliveries are
voided. Settled deliveries leave the pending set and keep only a small receipt.
"""

from __future__ import annotations

from core.agent.ipc import fault
from sdk.agent import (
    AgentDelivery,
    AgentInputRequest,
    AgentOrigin,
    AgentTask,
    AgentTaskCompletion,
)
from application.agent.execution.record_task_events import AgentTaskRecords, _fingerprint, _now

MAX_DELIVERY_PAGE = 100
_PENDING = "delivery"
_SETTLED = "delivery_settled"


def _context(origin: AgentOrigin) -> tuple:
    return (
        origin.caller_id,
        origin.conversation_id,
        origin.branch_id,
        origin.chat_instance_id,
    )


class AgentTaskDeliveries(AgentTaskRecords):
    """Creates, lists, acknowledges and voids the role chat's deliveries."""

    def _on_task_finished(self, task: AgentTask, completion: AgentTaskCompletion) -> None:
        if task.origin.kind != "roleplay" or not self.origin_valid(task.origin):
            return
        if completion.error is not None and completion.error.code == "ESCALATED":
            return  # The successor reports when it ends.
        self._deliver(task, "result", completion=completion)

    def _on_input_requested(self, task: AgentTask, request: AgentInputRequest) -> None:
        if task.origin.kind != "roleplay" or not self.origin_valid(task.origin):
            return
        self._deliver(task, request.kind, input_request=request)

    def _deliver(
        self,
        task: AgentTask,
        kind: str,
        *,
        completion: AgentTaskCompletion | None = None,
        input_request: AgentInputRequest | None = None,
    ) -> None:
        cause = input_request.input_request_id if input_request else "completed"
        delivery_id = "ad_" + _fingerprint(
            {"taskId": task.task_id, "kind": kind, "cause": cause}
        )[:32]
        if self._store.get(_PENDING, delivery_id) or self._store.get(_SETTLED, delivery_id):
            return
        root_id = task.root_task_id or task.task_id
        root = task if root_id == task.task_id else self._task(root_id)
        delivery = AgentDelivery(
            delivery_id=delivery_id,
            task_id=task.task_id,
            origin=task.origin,
            kind=kind,
            completion=completion,
            input_request=input_request,
            request_text=root.input.text,
            root_task_id=root_id,
            created_at=_now(),
        )
        self._store.put(_PENDING, delivery_id, {"delivery": delivery.to_wire()})

    def _settle(self, delivery: AgentDelivery, state: str) -> None:
        caller, conversation, branch, instance = _context(delivery.origin)
        self._store.delete(_PENDING, delivery.delivery_id)
        self._store.put(
            _SETTLED,
            delivery.delivery_id,
            {
                "state": state,
                "callerId": caller,
                "conversationId": conversation,
                "branchId": branch,
                "chatInstanceId": instance,
                "settledAt": _now().isoformat(),
            },
        )

    def _pending_deliveries(self) -> list[AgentDelivery]:
        return [
            AgentDelivery.model_validate(record["delivery"])
            for record in self._store.records(_PENDING)
        ]

    def _still_waiting(self, delivery: AgentDelivery) -> bool:
        if delivery.kind == "result":
            return True
        pending = self._pending_input(self._task(delivery.task_id))
        return (
            pending is not None
            and pending.input_request_id == delivery.input_request.input_request_id
        )

    @staticmethod
    def _require_role(client) -> None:
        if client.origin.kind != "roleplay":
            raise fault("AUTH_REQUIRED", "Only the role chat reads task deliveries")

    def read_deliveries(self, client, *, limit: int = MAX_DELIVERY_PAGE) -> tuple[AgentDelivery, ...]:
        """Unacknowledged deliveries of the client's current context, oldest first."""
        if type(limit) is not int or not 1 <= limit <= MAX_DELIVERY_PAGE:
            raise fault("INVALID_REQUEST", "Page size must be between 1 and 100")
        self._require_role(client)
        with self._cv, self._store.transaction():
            self._ensure_open()
            if not self.origin_valid(client.origin):
                return ()
            found = []
            for delivery in self._pending_deliveries():
                if (
                    _context(delivery.origin) != _context(client.origin)
                    or delivery.origin.context_epoch != client.origin.context_epoch
                ):
                    continue
                if not self._still_waiting(delivery):
                    self._settle(delivery, "stale")
                    continue
                found.append(delivery)
                if len(found) == limit:
                    break
            return tuple(found)

    def ack_delivery(self, client, delivery_id: str) -> None:
        """Mark a delivery received; repeating it, or acking a dropped one, is a no-op."""
        self._require_role(client)
        with self._cv, self._store.transaction():
            self._ensure_open()
            record = self._store.get(_PENDING, delivery_id)
            if record is not None:
                delivery = AgentDelivery.model_validate(record["delivery"])
                if _context(delivery.origin) != _context(client.origin):
                    raise fault("AUTH_REQUIRED", "Delivery belongs to another chat")
                self._settle(delivery, "acked")
                return
            settled = self._store.get(_SETTLED, delivery_id)
            if settled is None:
                raise fault("INVALID_REQUEST", "Agent delivery was not found")
            owner = (
                settled["callerId"],
                settled["conversationId"],
                settled["branchId"],
                settled["chatInstanceId"],
            )
            if owner != _context(client.origin):
                raise fault("AUTH_REQUIRED", "Delivery belongs to another chat")

    def _void_deliveries(
        self, conversation_id: str, branch_id: str, chat_instance_id: str
    ) -> None:
        for delivery in self._pending_deliveries():
            origin = delivery.origin
            if (origin.conversation_id, origin.branch_id, origin.chat_instance_id) == (
                conversation_id,
                branch_id,
                chat_instance_id,
            ):
                self._settle(delivery, "void")
