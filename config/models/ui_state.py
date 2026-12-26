"""Pure UI runtime state model stored in ``data/state/ui_state.json``."""

from __future__ import annotations

from typing import Any, Dict, Optional

from pydantic import BaseModel, Field

from config.models.common import DefaultIfNone


class UiRuntimeState(BaseModel):
    """High-frequency UI window geometry and last template launch state."""

    version: DefaultIfNone[int] = Field(default=1, ge=1)
    chat_window_geometry_b64: DefaultIfNone[str] = Field(
        default="",
        description="聊天主窗口上次关闭时的 saveGeometry Base64",
    )
    template_last_launch: Optional[Dict[str, Any]] = Field(
        default=None,
        description="上次启动聊天时的模板与角色选项快照",
    )
    template_setup_draft: Optional[Dict[str, Any]] = Field(
        default=None,
        description="新建聊天页最后一次的选项；与上次启动分开保存，未启动的改动不影响继续上次聊天",
    )
    starter_preset_seeded: DefaultIfNone[bool] = Field(
        default=False,
        description="是否已完成一次性内置示例角色（星奈）初始化（防止用户删除后重复写入）",
    )
    starter_scenes_seeded: DefaultIfNone[bool] = Field(
        default=False,
        description="是否已写入一次性内置默认背景组，并替换掉旧版的星海观测台（防止用户删除后重复写入）",
    )


__all__ = ["UiRuntimeState"]
