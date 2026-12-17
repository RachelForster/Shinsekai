"""Registry for the built-in chat UI themes.

Theme manifest content lives exclusively in ``assets/chat_ui_themes``.  This
module only keeps the stable IDs that the bridge needs for default selection
and built-in deletion protection.
"""

from __future__ import annotations


DEFAULT_BUILTIN_CHAT_THEME_ID = "windborne-adventure"
NEON_NIGHT_CITY_THEME_ID = "neon-night-city"
SPIRITRON_COMMAND_THEME_ID = "spiritron-command"
RAGING_LOOP_SIMPLE_THEME_ID = "raging-loop-simple"
HYDROGEN_STARGLASS_THEME_ID = "gemini-hydrogen-starglass"
KACHOU_FUUGETSU_THEME_ID = "kachou-fuugetsu"
WEREWOLF_MYSTERY_THEME_ID = "werewolf-mystery"

# Shown first in the theme list, in this order, whoever owns the directory.
FEATURED_THEME_ORDER = (HYDROGEN_STARGLASS_THEME_ID, KACHOU_FUUGETSU_THEME_ID, WEREWOLF_MYSTERY_THEME_ID)

# These themes were already built in before per-directory ownership markers
# existed, so an unmarked directory with either ID is still managed by the
# application.  ``sakura-dream`` (built in until it was dropped) was never on
# this list: older releases let users install that ID, so those directories
# stay user-owned.
LEGACY_UNMARKED_BUILTIN_THEME_IDS = frozenset(
    {
        DEFAULT_BUILTIN_CHAT_THEME_ID,
        NEON_NIGHT_CITY_THEME_ID,
    }
)

BUILTIN_THEME_IDS = frozenset(
    {
        DEFAULT_BUILTIN_CHAT_THEME_ID,
        NEON_NIGHT_CITY_THEME_ID,
        SPIRITRON_COMMAND_THEME_ID,
        RAGING_LOOP_SIMPLE_THEME_ID,
        HYDROGEN_STARGLASS_THEME_ID,
        KACHOU_FUUGETSU_THEME_ID,
        WEREWOLF_MYSTERY_THEME_ID,
    }
)
