"""Plan names as each vendor shows them, from the codes its program returns (checked 2026-12-20).

Codex:  codex-rs/tui/src/subscription.rs in openai/codex. "team" is sold as Business and
        "business" as Enterprise, so the codes must not be shown as they are.
Claude: claude.com/pricing and claude.com/changelog/ultra-plan. Max 20x is called Ultra since 2026-10-30.
Google: tier ids in agy 1.6.1, multiples from support.google.com/googleone/answer/16286513.
"""

from __future__ import annotations

import re

CODEX_PLANS = {
    "free": "Free",
    "go": "Go",
    "plus": "Plus",
    "prolite": "Pro 100",
    "pro": "Pro 200",
    "promax": "Pro 500",
    "team": "Business",
    "self_serve_business_usage_based": "Business",
    "self_serve_business_prolite": "Business Premium",
    "business": "Enterprise",
    "ent26": "Enterprise",
    "enterprise": "Enterprise",
    "hc": "Enterprise",
    "enterprise_cbp_usage_based": "Enterprise",
    "hc_consumption": "Enterprise",
    "law": "Enterprise",
    "finserv": "Enterprise",
    "enterprise_cbp_automation": "Enterprise (Automation)",
    "edu": "Edu",
    "education": "Edu",
    "edu_plus": "Edu Plus",
    "edu_pro": "Edu Pro",
    "sci": "Academic Researchers",
    "sci_plus": "Academic Researchers Plus",
}
GOOGLE_PLANS = {
    "free-tier": "Free",
    "g1-plus-tier": "AI Plus",
    "g1-pro-tier": "AI Pro",
    "g1-ultra-lite-tier": "AI Ultra 5x",
    "g1-ultra-tier": "AI Ultra 20x",
    "ws-gemini-teams-standard-tier": "Team Standard",
    "ws-gemini-teams-premium-tier": "Team Premium",
    "ws-paygo-starter-tier": "Pay-As-You-Go",
    "ws-paygo-standard-tier": "Pay-As-You-Go",
}


def plan_name(value: object) -> str:
    """A printable name, or ``""`` when there is none."""
    if not isinstance(value, str) or not re.fullmatch(r"[\w +.,:&()\-]{1,64}", value):
        return ""
    if value.lower() in ("unknown", "none", "null", "n/a"):
        return ""
    value = value.replace("_", " ")
    return value[:1].upper() + value[1:]


def codex_plan(code: object) -> str:
    return CODEX_PLANS.get(code.lower()) or plan_name(code) if isinstance(code, str) else ""


def claude_plan(subscription: object, tier: object) -> str:
    """The tier alone is not enough: a Premium team seat has the same 5x allowance as Max."""
    sub, level = (value.lower() if isinstance(value, str) else "" for value in (subscription, tier))
    if "enterprise" in sub:
        return "Enterprise"
    if "team" in sub or level.startswith("team"):
        if re.search("5x|premium", level):
            return "Team Premium"
        return "Team Standard" if "standard" in level else "Team"
    if "ultra" in sub + level or "20x" in level:
        return "Ultra"
    return plan_name(tier) or plan_name(subscription)


def google_plan(tier: object) -> str:
    if isinstance(tier, str):
        return GOOGLE_PLANS.get(tier, "")
    if not isinstance(tier, dict):
        return ""
    name = tier.get("name")
    known = GOOGLE_PLANS.get(str(tier.get("id")))
    return known or (plan_name(name.removeprefix("Google ")) if isinstance(name, str) else "")


__all__ = ["claude_plan", "codex_plan", "google_plan", "plan_name"]
