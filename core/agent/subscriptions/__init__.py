"""Sign-in, plan and remaining quota of the coding agents installed on this computer.

Each agent is asked through its own read-only commands; Shinsekai never sees a key or
a token, and no model is called. The package needs only Python's standard library and
``core.agent.external_agents``, so it also works on its own:
``python -m core.agent.subscriptions`` prints everything as JSON.
"""

from core.agent.subscriptions.model import Subscription, UsageLimit
from core.agent.subscriptions.query import SUBSCRIPTION_KINDS, query_subscription

__all__ = ["SUBSCRIPTION_KINDS", "Subscription", "UsageLimit", "query_subscription"]
