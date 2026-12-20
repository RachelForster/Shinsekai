"""DSH: whether its DeepSeek account is signed in, what is left on it, what was spent, and signing out.

DSH has no command for any of this, so for one moment it runs with a plug-in that asks
its own account service. When the server refuses the saved sign-in, that
service would also delete it. A query must not sign anybody out, so the plug-in turns
this off in its own process first, and asks for no balance if it could not. The
money spent so far is in the same answer, but DSH passes on only the balance.
"""

from __future__ import annotations

import json
import os
import tempfile
from decimal import Decimal, InvalidOperation
from pathlib import Path

from core.agent.subscriptions.model import Balance, Subscription
from core.agent.subscriptions.programs import json_object, run

_STATE_PLUGIN = """\
export const name = "shinsekai-account-state"
export const inject = ["deepseekAccount"]
export function apply(ctx) {
  const account = ctx.deepseekAccount
  const say = (reply) => process.stdout.write(JSON.stringify({ dshAccount: reply }) + "\\n", () => process.exit(0))
  const keepSignIn = async () => {
    let kept = 0
    Object.getPrototypeOf(account).expireCredential = async () => void kept++
    // The original does nothing for a token that is not the saved one.
    await account.expireCredential("not-the-saved-token")
    return kept === 1
  }
  const fetchIt = globalThis.fetch
  let costs
  globalThis.fetch = async (...request) => {
    const response = await fetchIt(...request)
    if (String(request[0]).endsWith("/users/get_user_summary")) {
      costs = await response.clone().json().then((answer) => answer?.data?.biz_data?.total_costs, () => undefined)
    }
    return response
  }
  const ask = async () => {
    const { status } = await account.getState()
    if (status !== "credential-stored" || !(await keepSignIn())) return { status }
    const timezoneOffsetSeconds = -new Date().getTimezoneOffset() * 60
    const balance = await account.getBalance({ version: "VERSION", locale: "en-US", timezoneOffsetSeconds })
    return { status, balance, costs }
  }
  ask().then(say, () => say({ status: "unknown" }))
}
"""
_SIGN_OUT_PLUGIN = """\
export const name = "shinsekai-account-state"
export const inject = ["deepseekAccount"]
export function apply(ctx) {
  const account = ctx.deepseekAccount
  const say = (reply) => process.stdout.write(JSON.stringify({ dshAccount: reply }) + "\\n", () => process.exit(0))
  const leave = async () => {
    const timezoneOffsetSeconds = -new Date().getTimezoneOffset() * 60
    const { status } = await account.signOut({ version: "VERSION", locale: "en-US", timezoneOffsetSeconds })
    // The sign-in is gone from this computer; give DeepSeek a moment to end it on its side too.
    const ended = Promise.allSettled([...(account.revocations ?? [])])
    await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 8000))])
    return { status }
  }
  leave().then(say, () => say({ status: "unknown" }))
}
"""
_ROW = {"id": "shinsekai-account-state", "name": "./account-state.mjs"}


def _sums(rows: object, field: str) -> dict[str, Decimal]:
    total: dict[str, Decimal] = {}
    for row in rows if isinstance(rows, list) else []:
        try:
            total[row["currency"]] = total.get(row["currency"], Decimal(0)) + Decimal(row[field])
        except (InvalidOperation, KeyError, TypeError):
            continue
    return total


def balances(reply: dict) -> list[Balance]:
    """Paid in and given money added up per currency; currencies that were never used are left out."""
    wallets = reply.get("balance") or {}
    left = _sums([*(wallets.get("value") or []), *(wallets.get("bonusWallets") or [])], "balance")
    spent = _sums(reply.get("costs"), "amount")
    rows = [
        Balance(currency, f"{amount:.2f}", f"{spent[currency]:.2f}" if currency in spent else "")
        for currency, amount in left.items()
    ]
    return [row for row in rows if float(row.amount) or float(row.spent or 0)] or rows[:1]


def _ask(program: str, plugin: str, version: str) -> dict:
    with tempfile.TemporaryDirectory(prefix="dsh-account-", ignore_cleanup_errors=True) as folder:
        overlay = Path(folder) / "overlay.yml"
        overlay.write_text(json.dumps([{"insert": [_ROW]}]), encoding="utf-8")
        (Path(folder) / "account-state.mjs").write_text(plugin.replace("VERSION", version), encoding="utf-8")
        _, out, _ = run([program, "--profile", "acp", "--patch", overlay], 25, keep_input=True)
    replies = (json_object(line).get("dshAccount") for line in out.splitlines())
    return next((item for item in replies if isinstance(item, dict)), {})


def read(program: str, found: Subscription) -> None:
    reply = _ask(program, _STATE_PLUGIN, found.version)
    if reply.get("status") == "credential-stored":
        found.login = "yes"
        found.balances = balances(reply)
        found.problem = "" if found.balances else "failed"
    elif os.environ.get("DEEPSEEK_API_KEY"):
        found.login = "api"
    elif reply.get("status") == "signed-out":
        found.login = "no"


def sign_out(program: str) -> bool:
    return _ask(program, _SIGN_OUT_PLUGIN, "1.0.0").get("status") == "signed-out"


__all__ = ["balances", "read", "sign_out"]
