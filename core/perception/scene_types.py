"""Canonical scene types, moods, visual-change labels, and alias normalizers."""

from __future__ import annotations

from typing import Any, Literal

SCENE_TYPES = (
    "auto",
    "story_media",
    "casual_media",
    "knowledge_video",
    "video_call",
    "camera_call",
    "combat",
    "exploration",
    "reading_work",
    "idle",
)
SceneType = Literal[
    "auto",
    "story_media",
    "casual_media",
    "knowledge_video",
    "video_call",
    "camera_call",
    "combat",
    "exploration",
    "reading_work",
    "idle",
]
SCENE_MOODS = ("calm", "serious", "sad", "tense", "joyful", "hyped", "unclear")
VISUAL_CHANGES = ("none", "detail", "cut")


def normalize_scene_type(raw: Any) -> str:
    value = str(raw or "").strip().casefold().replace("-", "_").replace(" ", "_")
    if not value:
        return ""
    alias_map = {
        "auto": "auto",
        "story": "story_media",
        "drama": "story_media",
        "movie": "story_media",
        "anime": "story_media",
        "cutscene": "story_media",
        "narrative": "story_media",
        "dialogue": "story_media",
        "剧情": "story_media",
        "看剧": "story_media",
        "番剧": "story_media",
        "动画": "story_media",
        "动漫": "story_media",
        "电影": "story_media",
        "影视": "story_media",
        "过场": "story_media",
        "casual": "casual_media",
        "video": "casual_media",
        "stream": "casual_media",
        "livestream": "casual_media",
        "variety": "casual_media",
        "vlog": "casual_media",
        "comedy": "casual_media",
        "talk": "casual_media",
        "轻松视频": "casual_media",
        "直播": "casual_media",
        "综艺": "casual_media",
        "视频": "casual_media",
        "knowledge": "knowledge_video",
        "lecture": "knowledge_video",
        "tutorial": "knowledge_video",
        "podcast": "knowledge_video",
        "course": "knowledge_video",
        "science": "knowledge_video",
        "知识视频": "knowledge_video",
        "科普": "knowledge_video",
        "课程": "knowledge_video",
        "教程": "knowledge_video",
        "网课": "knowledge_video",
        "讲座": "knowledge_video",
        "播客": "knowledge_video",
        "video_meeting": "video_call",
        "视频通话": "video_call",
        "视频会议": "video_call",
        "camera": "camera_call",
        "webcam": "camera_call",
        "face_call": "camera_call",
        "character_call": "camera_call",
        "面对面视频": "camera_call",
        "摄像头通话": "camera_call",
        "battle": "combat",
        "boss": "combat",
        "fight": "combat",
        "action": "combat",
        "战斗": "combat",
        "交火": "combat",
        "explore": "exploration",
        "gameplay": "exploration",
        "game": "exploration",
        "puzzle": "exploration",
        "strategy": "exploration",
        "menu": "exploration",
        "探索": "exploration",
        "游戏": "exploration",
        "整备": "exploration",
        "reading": "reading_work",
        "work": "reading_work",
        "coding": "reading_work",
        "code": "reading_work",
        "document": "reading_work",
        "doc": "reading_work",
        "web": "reading_work",
        "browser": "reading_work",
        "article": "reading_work",
        "阅读": "reading_work",
        "办公": "reading_work",
        "代码": "reading_work",
        "写代码": "reading_work",
        "文档": "reading_work",
        "网页": "reading_work",
        "static": "idle",
        "pause": "idle",
        "paused": "idle",
        "loading": "idle",
        "desktop": "idle",
        "afk": "idle",
        "静止": "idle",
        "挂机": "idle",
        "暂停": "idle",
    }
    mapped = alias_map.get(value, value)
    return mapped if mapped in SCENE_TYPES else ""


def normalize_scene_mood(raw: Any) -> str:
    value = str(raw or "").strip().casefold()
    if not value:
        return ""
    alias_map = {
        "neutral": "calm",
        "peaceful": "calm",
        "平静": "calm",
        "heavy": "serious",
        "solemn": "serious",
        "严肃": "serious",
        "沉重": "sad",
        "悲伤": "sad",
        "难过": "sad",
        "nervous": "tense",
        "紧张": "tense",
        "happy": "joyful",
        "funny": "joyful",
        "开心": "joyful",
        "轻松": "joyful",
        "excited": "hyped",
        "激动": "hyped",
        "高燃": "hyped",
    }
    mapped = alias_map.get(value, value)
    return mapped if mapped in SCENE_MOODS else "unclear"


def normalize_visual_change(raw: Any, *, has_digest: bool = True) -> str:
    value = str(raw or "").strip().casefold()
    alias_map = {
        "same": "none",
        "unchanged": "none",
        "static": "none",
        "无变化": "none",
        "action": "detail",
        "minor": "detail",
        "motion": "detail",
        "细节": "detail",
        "scene": "cut",
        "new": "cut",
        "switch": "cut",
        "切镜": "cut",
    }
    mapped = alias_map.get(value, value)
    if mapped in VISUAL_CHANGES:
        return mapped
    return "cut" if has_digest else "none"


__all__ = [
    "SCENE_MOODS",
    "SCENE_TYPES",
    "SceneType",
    "VISUAL_CHANGES",
    "normalize_scene_mood",
    "normalize_scene_type",
    "normalize_visual_change",
]
