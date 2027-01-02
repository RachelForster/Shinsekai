"""``python -m core.agent.subscriptions [claude codex ...]``: print subscriptions as JSON."""

from __future__ import annotations

import json
import sys
from concurrent.futures import ThreadPoolExecutor

from core.agent.subscriptions.query import SUBSCRIPTION_KINDS, query_subscription


def main(arguments: list[str]) -> int:
    kinds = arguments or list(SUBSCRIPTION_KINDS)
    unknown = [kind for kind in kinds if kind not in SUBSCRIPTION_KINDS]
    if unknown:
        print(f"Unknown: {', '.join(unknown)}. Known: {', '.join(SUBSCRIPTION_KINDS)}", file=sys.stderr)
        return 2
    with ThreadPoolExecutor(len(kinds)) as pool:
        found = [item.to_wire() for item in pool.map(query_subscription, kinds)]
    print(json.dumps(found, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
