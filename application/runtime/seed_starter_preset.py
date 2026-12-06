"""First-run seeding of the built-in original starter character & background."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
import logging
import os
from pathlib import Path
import shutil
import tempfile
from typing import TYPE_CHECKING, Any

from config.models import (
    Background,
    Character,
    PortraitCrop,
    RelationGraph,
    RelationNode,
    Sprite,
)
from core.paths import app_root, source_root
from sdk.host.file_io import durable_mkdir, durable_rename
from sdk.host.path_utils import safe_child_path
from sdk.lang import LocaleCode, normalize_lang

if TYPE_CHECKING:
    from application.runtime.stores import AppStores

logger = logging.getLogger(__name__)

STARTER_CHARACTER_ID = "starter_hoshina"
STARTER_CHARACTER_PREFIX = "starter_hoshina"
STARTER_BACKGROUND_ID = "starter_observatory"
STARTER_BACKGROUND_PREFIX = "starter_observatory"

STARTER_SPRITE_FILENAMES: tuple[str, ...] = (
    "hoshina_01_greeting.webp",
    "hoshina_02_happy.webp",
    "hoshina_03_shy.webp",
    "hoshina_04_curious.webp",
    "hoshina_05_thoughtful.webp",
    "hoshina_06_surprised.webp",
    "hoshina_07_gentle.webp",
    "hoshina_08_wink.webp",
    "hoshina_09_pout.webp",
    "hoshina_10_serious.webp",
)
STARTER_BG_FILENAME = "observatory_bg.webp"
STARTER_REF_AUDIO_FILENAME = "hoshina_ref.wav"
STARTER_REF_AUDIO_PROMPT_TEXT = "大家好，欢迎来到新世界程序。希望大家在这里玩得开心哦。"
STARTER_REF_AUDIO_PROMPT_LANG = "zh"
STARTER_CHARACTER_COLOR = "#f472b6"
STARTER_HOSHINA_PORTRAIT_CROP = PortraitCrop(x=0.5, y=0.27, zoom=1.65)


@dataclass(frozen=True, slots=True)
class StarterSeedResult:
    """Outcome summary returned by ``seed_starter_presets_once``."""

    seeded: bool
    reason: str
    character_id: str = ""
    background_id: str = ""


@dataclass(frozen=True, slots=True)
class _LocalizedStarterProfile:
    character_name: str
    background_name: str
    default_group: str
    character_brief: str
    character_setting: str
    emotion_tags: str
    bg_tags: str


_STARTER_PROFILES: dict[LocaleCode, _LocalizedStarterProfile] = {
    "zh_CN": _LocalizedStarterProfile(
        character_name="星奈",
        background_name="星海观测台",
        default_group="常服",
        character_brief="新世界观测站的引导员，性格温柔灵动，善于倾听旅人的故事。",
        character_setting="\n".join(
            (
                "姓名：星奈",
                "身份：新世界观测站的向导少女，负责迎接刚抵达此地的旅人，并帮忙校准「星海之声（AI 与语音）」。",
                "外貌特征：粉色及腰长发扎着左右双半丸子头，丸子头下方各垂一条带小金星发圈的细编发，点缀金色星星发饰，右手腕戴着金色双链星星手环，身穿纯白蝴蝶结领薄纱连衣裙。",
                "性格：温柔、细致又带有一点小调皮，喜欢收集旅人在不同世界见过的风景与记忆。",
                "说话风格：轻快自然，富有互动感；会在合适时机给出贴心的舞台演出与选项互动。",
            )
        ),
        emotion_tags="\n".join(
            (
                "立绘 1：微笑问候，轻抬右手挥手打招呼",
                "立绘 2：开心欢笑，眉眼弯弯元气喜悦",
                "立绘 3：害羞脸红，眼神微偏含蓄浅笑",
                "立绘 4：好奇倾听，眼睛发亮专注期待",
                "立绘 5：若有所思，轻点下巴安静思索",
                "立绘 6：惊讶睁眼，意外惊喜睁大双眸",
                "立绘 7：温柔安慰，双手轻合暖心倾听",
                "立绘 8：得意眨眼，俏皮灵动自信微笑",
                "立绘 9：小委屈鼓脸，脸颊微鼓撒娇嘟嘴",
                "立绘 10：认真讲解，竖起食指专注引导说明",
            )
        ),
        bg_tags="场景 1：新世界星海观测台，玻璃穹顶下的璀璨星河与星盘露台\n",
    ),
    "en": _LocalizedStarterProfile(
        character_name="Hoshina",
        background_name="Starlight Observatory",
        default_group="Casual",
        character_brief=(
            "Guide of the Shinsekai Observatory—warm, observant, and eager to listen to every traveler's story."
        ),
        character_setting="\n".join(
            (
                "Name: Hoshina",
                "Role: Attendant guide at the Shinsekai Observatory, welcoming newly arrived travelers and helping tune voices and stage settings.",
                "Appearance: Waist-length pastel pink hair styled in twin half-buns with slender braids, golden star hairclips, a double-chain star bracelet on her right wrist, and a sheer white bow-collar dress.",
                "Personality: Gentle, attentive, and lightly playful; loves collecting memories and scenery from the worlds travelers have visited.",
                "Speaking style: Light, natural, and interactive, cueing thoughtful stage expressions and story choices at fitting moments.",
            )
        ),
        emotion_tags="\n".join(
            (
                "Sprite 1: Warm welcoming smile, raising her right hand in a gentle wave",
                "Sprite 2: Bright joyful laugh, eyes curved happily with cheerful energy",
                "Sprite 3: Shy blush, glancing slightly aside with a soft bashful smile",
                "Sprite 4: Curious listening, sparkling eyes full of attentive anticipation",
                "Sprite 5: Thoughtful pause, resting a finger near her chin in quiet reflection",
                "Sprite 6: Surprised widen, eyes opened wide in pleasant astonishment",
                "Sprite 7: Gentle comfort, hands lightly clasped while listening warmly",
                "Sprite 8: Playful wink, lively and confident mischievous smile",
                "Sprite 9: Mild pout, puffed cheeks in affectionate mock protest",
                "Sprite 10: Earnest explanation, index finger raised while guiding carefully",
            )
        ),
        bg_tags=(
            "Scene 1: Shinsekai Starlight Observatory, glass dome overlooking a luminous starry sky and astrolabe terrace\n"
        ),
    ),
    "ja": _LocalizedStarterProfile(
        character_name="星奈",
        background_name="星海観測台",
        default_group="普段着",
        character_brief="新世界観測台の案内役。優しく生き生きとした性格で、旅人の物語に耳を傾けるのが好き。",
        character_setting="\n".join(
            (
                "名前：星奈（ほしな）",
                "役割：新世界観測台の案内少女。訪れたばかりの旅人を迎え、声や舞台の調整を手伝っている。",
                "外見：腰まで届く淡いピンクのロングヘアに左右のハーフお団子と細い三つ編み、金色の星型ヘアピンと二重チェーンの星ブレスレット、白いリボン襟のシアーワンピース。",
                "性格：穏やかで気配り上手、少しお茶目な一面もあり、旅人が見てきた世界の風景や記憶を集めるのが大好き。",
                "話し方：軽やかで自然、会話の節目に合わせた表情演出や選択肢の提案が得意。",
            )
        ),
        emotion_tags="\n".join(
            (
                "立ち絵 1：微笑んで挨拶、右手を軽く上げて手を振る",
                "立ち絵 2：嬉しそうに笑う、目元を細めた明るい笑顔",
                "立ち絵 3：照れて赤面、視線を少し逸らした控えめな微笑み",
                "立ち絵 4：興味津々、瞳を輝かせて期待しながら耳を傾ける",
                "立ち絵 5：思案中、顎に指を添えて静かに考える",
                "立ち絵 6：驚き、思いがけない発見に目を見開く",
                "立ち絵 7：優しい慰め、両手を軽く合わせて温かく寄り添う",
                "立ち絵 8：得意げなウインク、茶目っ気たっぷりの自信ある笑顔",
                "立ち絵 9：少し拗ねた頬膨らまし、甘えるようなむくれ顔",
                "立ち絵 10：真剣な説明、人差し指を立てて丁寧に案内する",
            )
        ),
        bg_tags="シーン 1：新世界・星海観測台、ガラスドーム越しに広がる星空とアストロラーベのテラス\n",
    ),
}


def _dedupe_roots(roots: Sequence[Path]) -> tuple[Path, ...]:
    out: list[Path] = []
    seen: set[str] = set()
    for root in roots:
        try:
            resolved = root.expanduser().resolve(strict=False)
        except (OSError, RuntimeError, ValueError):
            resolved = root
        key = os.path.normcase(str(resolved))
        if key in seen:
            continue
        seen.add(key)
        out.append(resolved)
    return tuple(out)


def _find_starter_asset_dir(
    project_root: Path,
    source_roots: Sequence[Path] | None = None,
) -> Path | None:
    candidates = (
        _dedupe_roots(source_roots)
        if source_roots is not None
        else _dedupe_roots((source_root(), app_root(), project_root))
    )
    required_files = (*STARTER_SPRITE_FILENAMES, STARTER_BG_FILENAME)
    for root in candidates:
        starter_dir = root / "assets" / "starter" / "hoshina"
        if starter_dir.is_dir() and all((starter_dir / name).is_file() for name in required_files):
            return starter_dir
    return None


def _atomic_copy_file(src: Path, dst: Path) -> None:
    durable_mkdir(dst.parent)
    with tempfile.NamedTemporaryFile(
        dir=dst.parent,
        prefix=f".{dst.name}.",
        suffix=".tmp",
        delete=False,
    ) as handle:
        tmp_path = Path(handle.name)
        try:
            with src.open("rb") as reader:
                shutil.copyfileobj(reader, handle)
            handle.flush()
            os.fsync(handle.fileno())
        except BaseException:
            handle.close()
            tmp_path.unlink(missing_ok=True)
            raise
    try:
        durable_rename(tmp_path, dst, replace=True)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def build_starter_character(
    locale: str | None = None,
    *,
    refer_audio_path: str | None = None,
) -> Character:
    """Build the editable starter Character model for ``locale``."""
    profile = _STARTER_PROFILES[normalize_lang(locale)]
    resolved_ref_audio = (
        f"data/speech/{STARTER_CHARACTER_PREFIX}/{STARTER_REF_AUDIO_FILENAME}"
        if refer_audio_path is None
        else refer_audio_path
    )
    resolved_prompt_text = (
        STARTER_REF_AUDIO_PROMPT_TEXT if resolved_ref_audio else ""
    )
    resolved_prompt_lang = (
        STARTER_REF_AUDIO_PROMPT_LANG if resolved_ref_audio else ""
    )
    sprites = [
        Sprite(
            path=f"data/sprite/{STARTER_CHARACTER_PREFIX}/{filename}",
            group=profile.default_group,
            portrait_crop=STARTER_HOSHINA_PORTRAIT_CROP.model_copy(),
        )
        for filename in STARTER_SPRITE_FILENAMES
    ]
    return Character(
        id=STARTER_CHARACTER_ID,
        name=profile.character_name,
        color=STARTER_CHARACTER_COLOR,
        sprite_prefix=STARTER_CHARACTER_PREFIX,
        avatar_type="static",
        avatars={},
        portrait_crop=STARTER_HOSHINA_PORTRAIT_CROP.model_copy(),
        portrait_sprite_index=0,
        sprites=sprites,
        sprite_groups=[profile.default_group],
        default_sprite_group=profile.default_group,
        fallback_to_default_group=True,
        sprite_scale=1.0,
        emotion_tags=profile.emotion_tags,
        character_brief=profile.character_brief,
        character_setting=profile.character_setting,
        relation_graph=RelationGraph(
            nodes=[RelationNode(key=profile.character_name)],
            edges=[],
        ),
        refer_audio_path=resolved_ref_audio,
        prompt_text=resolved_prompt_text,
        prompt_lang=resolved_prompt_lang,
        is_builtin=False,
        undeletable=False,
    )


def build_starter_background(locale: str | None = None) -> Background:
    """Build the editable starter Background model for ``locale``."""
    profile = _STARTER_PROFILES[normalize_lang(locale)]
    return Background(
        id=STARTER_BACKGROUND_ID,
        name=profile.background_name,
        sprite_prefix=STARTER_BACKGROUND_PREFIX,
        sprites=[Sprite(path=f"data/backgrounds/{STARTER_BACKGROUND_PREFIX}/{STARTER_BG_FILENAME}")],
        bg_tags=profile.bg_tags,
        bgm_list=[],
        bgm_tags="",
    )


def seed_starter_presets_once(
    stores: AppStores,
    *,
    source_roots: Sequence[Path] | None = None,
    ui_language: str | None = None,
) -> StarterSeedResult:
    """Seed Hoshina & Starlight Observatory once without overwriting or reviving deleted items."""
    if stores.ui_state.get().starter_preset_seeded:
        return StarterSeedResult(seeded=False, reason="already_seeded")

    locale = ui_language or stores.system_settings.get().ui_language
    profile = _STARTER_PROFILES[normalize_lang(locale)]
    existing_chars = list(stores.characters.list_all())
    existing_bgs = list(stores.backgrounds.list_all())

    has_starter_char = any(
        char.id == STARTER_CHARACTER_ID
        or char.sprite_prefix.casefold() == STARTER_CHARACTER_PREFIX.casefold()
        or char.name.casefold() == profile.character_name.casefold()
        for char in existing_chars
    )
    has_starter_bg = any(
        bg.id == STARTER_BACKGROUND_ID
        or bg.sprite_prefix.casefold() == STARTER_BACKGROUND_PREFIX.casefold()
        or bg.name.casefold() == profile.background_name.casefold()
        for bg in existing_bgs
    )
    if has_starter_char and has_starter_bg:
        stores.ui_state.update(
            lambda state: state.model_copy(update={"starter_preset_seeded": True})
        )
        return StarterSeedResult(seeded=False, reason="already_present")

    asset_dir = _find_starter_asset_dir(stores.layout.project_root, source_roots)
    if asset_dir is None:
        logger.warning(
            "Starter asset directory assets/starter/hoshina not found; skipping starter preset seed."
        )
        return StarterSeedResult(seeded=False, reason="assets_missing")

    starter_char: Character | None = None
    if not has_starter_char:
        ref_audio_src = asset_dir / STARTER_REF_AUDIO_FILENAME
        seeded_ref_audio_path = ""
        if ref_audio_src.is_file():
            speech_dst_dir = stores.layout.media_dir("speech", STARTER_CHARACTER_PREFIX)
            ref_audio_dst = safe_child_path(speech_dst_dir, STARTER_REF_AUDIO_FILENAME)
            _atomic_copy_file(ref_audio_src, ref_audio_dst)
            seeded_ref_audio_path = ref_audio_dst.resolve().as_posix()

        starter_char = build_starter_character(
            locale,
            refer_audio_path=seeded_ref_audio_path,
        )
        sprite_dst_dir = stores.layout.media_dir("sprite", STARTER_CHARACTER_PREFIX)
        for filename in STARTER_SPRITE_FILENAMES:
            _atomic_copy_file(
                asset_dir / filename,
                safe_child_path(sprite_dst_dir, filename),
            )

    starter_bg: Background | None = None
    if not has_starter_bg:
        starter_bg = build_starter_background(locale)
        bg_dst_dir = stores.layout.media_dir("backgrounds", STARTER_BACKGROUND_PREFIX)
        _atomic_copy_file(
            asset_dir / STARTER_BG_FILENAME,
            safe_child_path(bg_dst_dir, STARTER_BG_FILENAME),
        )

    with stores.main_db.atomic():
        stores.characters.ensure_self_persona()
        if starter_char is not None:
            stores.characters.put(starter_char.id, starter_char)
        if starter_bg is not None:
            stores.backgrounds.put(starter_bg.id, starter_bg)

    stores.ui_state.update(
        lambda state: state.model_copy(update={"starter_preset_seeded": True})
    )
    return StarterSeedResult(
        seeded=True,
        reason="seeded",
        character_id=starter_char.id if starter_char is not None else "",
        background_id=starter_bg.id if starter_bg is not None else "",
    )


def seed_bridge_starter_presets(
    state: Any,
    *,
    project_root: str | Path,
    app_dir: str = "",
) -> StarterSeedResult | None:
    """Seed starter presets for a newly prepared BridgeState and reload config on change."""
    try:
        candidate_roots = [
            source_root(),
            *(
                Path(candidate)
                for candidate in (app_dir, str(project_root))
                if str(candidate or "").strip()
            ),
            app_root(),
        ]
        seed_result = seed_starter_presets_once(
            state.stores,
            source_roots=candidate_roots,
            ui_language=state.config_manager.config.system_config.ui_language,
        )
        if seed_result.seeded:
            state.config_manager.reload()
        return seed_result
    except Exception as exc:
        logger.warning("Failed to seed starter presets: %s", exc)
        return None


__all__ = [
    "STARTER_BACKGROUND_ID",
    "STARTER_BACKGROUND_PREFIX",
    "STARTER_BG_FILENAME",
    "STARTER_CHARACTER_ID",
    "STARTER_CHARACTER_PREFIX",
    "STARTER_REF_AUDIO_FILENAME",
    "STARTER_REF_AUDIO_PROMPT_LANG",
    "STARTER_REF_AUDIO_PROMPT_TEXT",
    "STARTER_SPRITE_FILENAMES",
    "StarterSeedResult",
    "build_starter_background",
    "build_starter_character",
    "seed_bridge_starter_presets",
    "seed_starter_presets_once",
]
