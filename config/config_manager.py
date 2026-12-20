"""Thin configuration manager facade delegating persistence to ``ConfigBackendPort`` or YAML."""

from __future__ import annotations

from collections.abc import Callable
import os
from pathlib import Path
import threading
import traceback
from typing import Any, Dict, List, Optional, Union
from uuid import uuid4

from pydantic import ValidationError

from config.backend_port import ConfigBackendPort
from config.env.feature_flags import FeatureFlagConfigManager
from config.env.mirror import apply_mirror_environment
from config.env.proxy import apply_network_proxy_environment
from config.models import (
    AppConfig, Background, Character, Effect,
    build_default_self_persona, find_self_persona, is_self_persona, is_self_persona_name,
)
from config.providers.llm import extract_llm_api_credentials, merge_llm_factory_kwargs, resolve_llm_base_url
from config.providers.t2i import merge_t2i_factory_kwargs
from config.providers.tts_cloud import merge_tts_factory_kwargs
from config.providers.tts_server import resolve_active_tts_server_config
from config.yaml_fallback import (
    dump_backgrounds_for_yaml, dump_characters_for_yaml, dump_effects_for_yaml,
    load_backgrounds_yaml_data, load_characters_yaml_data, load_effects_yaml_data,
    load_yaml_app_config, load_yaml_file, normalize_root_key as _normalize_root_key,
    read_app_version, save_yaml_file,
)
from sdk.host.file_io import durable_rename


def character_name_key(name: str) -> str:
    """Return the case-insensitive identity key used for character lookup."""
    return name.lower()


class ConfigManager:
    """
    配置管理器（薄兼容门面）：
    优先委托给通过 ``bind_backend()`` 注入的 ``ConfigBackendPort``（SQLite + DocumentStore），
    未绑定或单测覆写实例文件路径时自动回退至原子 YAML 读写。
    """

    _instance: Optional["ConfigManager"] = None
    _config: Optional[AppConfig] = None
    _characters_revision: str = ""

    _backends_lock = threading.RLock()
    _backends_by_root: Dict[str, ConfigBackendPort] = {}

    _API_CONFIG_PATH = Path("data/config/api.yaml")
    _CHARACTERS_CONFIG_PATH = Path("data/config/characters.yaml")
    _SYSTEM_CONFIG_PATH = Path("data/config/system_config.yaml")
    _BACKGOUND_CONFIG_PATH = Path("data/config/background.yaml")
    _EFFECT_CONFIG_PATH = Path("data/config/effect.yaml")
    _VERSION_PATH = Path("VERSION")

    _YAML_OVERRIDE_ATTRS = (
        "_API_CONFIG_PATH",
        "_CHARACTERS_CONFIG_PATH",
        "_SYSTEM_CONFIG_PATH",
        "_BACKGOUND_CONFIG_PATH",
        "_EFFECT_CONFIG_PATH",
    )
    _EXTRA_CONFIG_ATTRS: Dict[str, str] = {
        "llm": "llm_extra_configs",
        "tts": "tts_extra_configs",
        "asr": "asr_extra_configs",
        "t2i": "t2i_extra_configs",
        "vision": "vision_extra_configs",
    }

    def __new__(cls, *args, **kwargs):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
            cls._instance._load_all_configs()
        return cls._instance

    @classmethod
    def bind_backend(cls, project_root: str | os.PathLike[str], backend: ConfigBackendPort) -> None:
        """Bind a unified storage backend for ``project_root``."""
        root_key = _normalize_root_key(project_root)
        with cls._backends_lock:
            cls._backends_by_root[root_key] = backend
            if cls._instance is not None and _normalize_root_key() == root_key:
                cls._instance._config = None

    @classmethod
    def unbind_backend(cls, project_root: str | os.PathLike[str]) -> None:
        """Remove a previously bound backend for ``project_root``."""
        root_key = _normalize_root_key(project_root)
        with cls._backends_lock:
            cls._backends_by_root.pop(root_key, None)

    def _has_custom_yaml_paths(self) -> bool:
        return any(attr in self.__dict__ for attr in self._YAML_OVERRIDE_ATTRS)

    @property
    def active_backend(self) -> ConfigBackendPort | None:
        """Return bound storage backend unless instance paths were overridden for YAML tests."""
        if self._has_custom_yaml_paths():
            return None
        direct = self.__dict__.get("_backend")
        if direct is not None:
            return direct
        root_key = _normalize_root_key()
        with self._backends_lock:
            return self._backends_by_root.get(root_key)

    @property
    def version(self) -> str:
        """读取项目根目录 VERSION 文件，缺失时返回占位字符串。"""
        return read_app_version(self._VERSION_PATH)

    @property
    def config(self) -> AppConfig:
        if self._config is None:
            self._load_all_configs()
            if self._config is None:
                raise RuntimeError("配置加载失败，无法访问配置数据。")
        return self._config

    @property
    def characters_revision(self) -> str:
        """Opaque catalog version, changed only after a save or changed reload."""
        backend = self.active_backend
        return backend.characters_revision if backend is not None else self._characters_revision

    def _mark_characters_changed(self) -> None:
        self._characters_revision = uuid4().hex

    @property
    def feature_flags(self) -> FeatureFlagConfigManager:
        """Return the centralized flag view for the current system config."""
        return FeatureFlagConfigManager(self.config.system_config)

    # --- 内部加载/合并逻辑 ---
    def _load_yaml(self, file_path: Path) -> Dict[str, Any]:
        return load_yaml_file(file_path)

    def _load_all_configs(self) -> None:
        backend = self.active_backend
        if backend is not None:
            system_config = backend.load_system_config()
            self._config = AppConfig(
                api_config=backend.load_api_config(),
                system_config=system_config,
                characters=backend.list_characters(),
                background_list=backend.list_backgrounds(),
                effect_list=backend.list_effects(),
            )
            self._characters_revision = backend.characters_revision
            apply_network_proxy_environment(system_config)
            apply_mirror_environment(system_config)
            return

        try:
            previous_config = self._config
            loaded = load_yaml_app_config(
                self._load_yaml,
                api_path=self._API_CONFIG_PATH,
                system_path=self._SYSTEM_CONFIG_PATH,
                characters_path=self._CHARACTERS_CONFIG_PATH,
                background_path=self._BACKGOUND_CONFIG_PATH,
                effect_path=self._EFFECT_CONFIG_PATH,
            )
            self._config = loaded
            if previous_config is None or previous_config.characters != loaded.characters:
                self._mark_characters_changed()
            apply_network_proxy_environment(loaded.system_config)
            apply_mirror_environment(loaded.system_config)
            print("配置加载成功！")
        except ValidationError as exc:
            self._config = None
            traceback.print_exc()
            raise ValidationError(f"配置验证失败，请检查配置文件格式: \n {exc.json()}")
        except Exception as exc:
            self._config = None
            raise Exception(f"初始化配置管理器时发生错误: {exc}")

    # --- 公共刷新与保存方法 ---
    def reload(self) -> None:
        self._load_all_configs()

    def _with_updated_config(self, **updates: Any) -> None:
        current = self._config
        if current is None:
            self._load_all_configs()
            return
        model_copy = getattr(current, "model_copy", None)
        if callable(model_copy):
            self._config = model_copy(update=updates)
        else:
            for key, value in updates.items():
                setattr(current, key, value)

    def _refresh_catalog(
        self, attr: str, list_method: str, yaml_path: Path,
        loader: Callable[[Any], list[Any]], *, track_revision: bool = False,
    ) -> None:
        backend = self.active_backend
        if backend is not None:
            items = getattr(backend, list_method)()
            if self._config is None:
                self._load_all_configs()
            else:
                self._with_updated_config(**{attr: items})
            if track_revision:
                self._characters_revision = backend.characters_revision
            return
        items = loader(self._load_yaml(yaml_path))
        changed = track_revision and getattr(self.config, attr) != items
        self._with_updated_config(**{attr: items})
        if changed:
            self._mark_characters_changed()

    def refresh_characters(self) -> None:
        """Reload only the character catalog without touching settings or other YAML files."""
        self._refresh_catalog(
            "characters", "list_characters", self._CHARACTERS_CONFIG_PATH,
            load_characters_yaml_data, track_revision=True,
        )

    def refresh_backgrounds(self) -> None:
        """Reload only the background catalog."""
        self._refresh_catalog(
            "background_list", "list_backgrounds", self._BACKGOUND_CONFIG_PATH,
            load_backgrounds_yaml_data,
        )

    def refresh_effects(self) -> None:
        """Reload only the effect catalog."""
        self._refresh_catalog(
            "effect_list", "list_effects", self._EFFECT_CONFIG_PATH, load_effects_yaml_data,
        )

    def refresh_media_catalogs(self) -> None:
        """Reload editable character/background assets without resetting runtime config."""
        backend = self.active_backend
        if backend is not None:
            characters = backend.list_characters()
            backgrounds = backend.list_backgrounds()
            self._with_updated_config(characters=characters, background_list=backgrounds)
            self._characters_revision = backend.characters_revision
            return

        characters = load_characters_yaml_data(self._load_yaml(self._CHARACTERS_CONFIG_PATH))
        backgrounds = load_backgrounds_yaml_data(self._load_yaml(self._BACKGOUND_CONFIG_PATH))
        changed = self.config.characters != characters
        self._with_updated_config(characters=characters, background_list=backgrounds)
        if changed:
            self._mark_characters_changed()

    def save_api_config(self) -> None:
        if self._config is None:
            print("警告：配置未加载或加载失败，无法保存 API 配置。")
            return
        backend = self.active_backend
        if backend is not None:
            backend.save_api_config(self.config.api_config)
            return
        self._save_single_config(
            self._API_CONFIG_PATH, self.config.api_config.model_dump(mode="json", by_alias=True),
        )

    def save_system_config(self) -> None:
        if self._config is None:
            print("警告：配置未加载或加载失败，无法保存系统配置。")
            return
        backend = self.active_backend
        if backend is not None:
            backend.save_system_config(self.config.system_config)
        else:
            self._save_single_config(
                self._SYSTEM_CONFIG_PATH,
                self.config.system_config.model_dump(mode="json", by_alias=True),
            )
        apply_network_proxy_environment(self.config.system_config)
        apply_mirror_environment(self.config.system_config)

    def set_ui_language(self, code: str) -> None:
        if self._config is None:
            return
        from sdk.lang import normalize_lang

        sc = self.config.system_config.model_copy(deep=True)
        sc.ui_language = normalize_lang(code)
        self.config.system_config = sc
        self.save_system_config()

    def update_llm_info(self, llm_provider: str) -> tuple[str, str, str]:
        if self._config is None:
            raise RuntimeError("配置未加载，无法获取 LLM 信息。")
        api_config = self.config.api_config
        return (
            resolve_llm_base_url(api_config, llm_provider),
            api_config.llm_model.get(llm_provider, ""),
            api_config.llm_api_key.get(llm_provider, ""),
        )

    def _save_catalog(
        self, attr: str, save_method: str, list_method: str, yaml_path: Path,
        dumper: Callable[[Any], list[dict[str, Any]]], *,
        missing_error: str | None = None, warning_msg: str | None = None, track_revision: bool = False,
    ) -> None:
        if self._config is None:
            if missing_error:
                raise RuntimeError(missing_error)
            if warning_msg:
                print(warning_msg)
            return
        items = getattr(self.config, attr)
        backend = self.active_backend
        if backend is not None:
            rev = getattr(backend, save_method)(items)
            setattr(self._config, attr, getattr(backend, list_method)())
            if track_revision:
                self._characters_revision = rev
            return
        self._save_single_config(yaml_path, dumper(items))
        if track_revision:
            self._mark_characters_changed()

    def save_characters_config(self) -> None:
        self._save_catalog(
            "characters", "save_characters", "list_characters", self._CHARACTERS_CONFIG_PATH,
            dump_characters_for_yaml, missing_error="配置未加载或加载失败，无法保存角色配置。",
            track_revision=True,
        )

    def save_background_config(self) -> None:
        self._save_catalog(
            "background_list", "save_backgrounds", "list_backgrounds", self._BACKGOUND_CONFIG_PATH,
            dump_backgrounds_for_yaml, warning_msg="警告：配置未加载或加载失败，无法保存背景配置。",
        )

    def save_effect_config(self) -> None:
        self._save_catalog(
            "effect_list", "save_effects", "list_effects", self._EFFECT_CONFIG_PATH,
            dump_effects_for_yaml, warning_msg="警告：配置未加载或加载失败，无法保存特效配置。",
        )

    def _save_single_config(self, file_path: Path, data: Union[Dict, List]) -> None:
        """Atomically save YAML; callers must observe failures to roll back changes."""
        save_yaml_file(file_path, data, rename_fn=durable_rename)

    def get_background_by_name(self, name: str) -> Optional[Background]:
        return next((bg for bg in self.config.background_list if bg.name.lower() == name.lower()), None)

    def get_effect_by_name(self, name: str) -> Optional[Effect]:
        return next((ef for ef in self.config.effect_list if ef.name.lower() == name.lower()), None)

    def list_effects(self) -> tuple[Effect, ...]:
        """Return a stable read-only snapshot for application use cases."""
        return tuple(self.config.effect_list)

    def get_self_persona(self) -> Character:
        """返回内置自设人物实体（按稳定 ID 识别，缺失时构造默认实例）。"""
        found = find_self_persona(self.config.characters)
        return found if found is not None else build_default_self_persona()

    def list_characters_catalog(self) -> List[Character]:
        """返回面向界面的完整人物目录（始终将内置自设槽位置顶，不破坏原始未保存列表）。"""
        self_char: Optional[Character] = None
        others: List[Character] = []
        for char in self.config.characters:
            if is_self_persona(char) and self_char is None:
                self_char = char
            else:
                others.append(char)
        return [self_char or build_default_self_persona(), *others]

    def ensure_self_persona_persisted(self) -> Character:
        """确保内置自设存在于内存 ``config.characters`` 首位，供编辑或立绘变更持久化使用。"""
        for idx, char in enumerate(self.config.characters):
            if is_self_persona(char):
                if idx != 0:
                    self.config.characters.pop(idx)
                    self.config.characters.insert(0, char)
                return char
        created = build_default_self_persona()
        self.config.characters.insert(0, created)
        return created

    def get_character_by_name(self, name: str) -> Optional[Character]:
        """根据角色名称获取角色配置实体"""
        name_key = character_name_key(name)
        for char in self.config.characters:
            if character_name_key(char.name) == name_key:
                return char
        # A line may name the character by its display name (the model reads it in the prompt).
        shown = [
            char
            for char in self.config.characters
            if character_name_key(str(char.display_name or "").strip()) == name_key.strip()
        ]
        if len(shown) == 1:
            return shown[0]
        return self.get_self_persona() if is_self_persona_name(name) else None

    def get_llm_api_config(self):
        return extract_llm_api_credentials(self.config.api_config)

    def get_gpt_sovits_config(self):
        return resolve_active_tts_server_config(self.config.api_config)

    def get_adapter_extra_config(self, kind: str, provider_key: str) -> Dict[str, Any]:
        """读取某类适配器在指定 provider/slug 下的扩展配置（扁平 dict）。"""
        attr = self._EXTRA_CONFIG_ATTRS.get(kind)
        if self._config is None or attr is None:
            return {}
        src = getattr(self.config.api_config, attr, None) or {}
        return dict(src.get((provider_key or "").strip(), {}) or {})

    def set_adapter_extra_config(self, kind: str, provider_key: str, data: Dict[str, Any]) -> None:
        """写入扩展配置到内存中的 ApiConfig（需配合 save_api_config 持久化）。"""
        attr = self._EXTRA_CONFIG_ATTRS.get(kind)
        if self._config is None or attr is None:
            return
        ac = self.config.api_config.model_copy(deep=True)
        current = dict(getattr(ac, attr, None) or {})
        current[(provider_key or "").strip()] = dict(data)
        setattr(ac, attr, current)
        self.config.api_config = ac

    def merged_llm_factory_kwargs(self, llm_provider: str, base_kwargs: Dict[str, Any]) -> Dict[str, Any]:
        if self._config is None:
            return dict(base_kwargs)
        return merge_llm_factory_kwargs(self.config.api_config, llm_provider, base_kwargs)

    def merged_tts_factory_kwargs(self, adapter_name: str, base_kwargs: Dict[str, Any]) -> Dict[str, Any]:
        if self._config is None:
            return dict(base_kwargs)
        return merge_tts_factory_kwargs(self.config.api_config, adapter_name, base_kwargs)

    def merged_t2i_factory_kwargs(self, adapter_name: str, base_kwargs: Dict[str, Any]) -> Dict[str, Any]:
        if self._config is None:
            return dict(base_kwargs)
        return merge_t2i_factory_kwargs(self.config.api_config, adapter_name, base_kwargs)

    def get_base_font_size(self) -> int:
        return self.config.system_config.base_font_size_px

    def save_music_cover_config(
        self, work_dir: str, yt_dlp_exe: str, ffmpeg_exe: str,
        uvr_cmd_template: str, rvc_cmd_template: str, rvc_model_path: str,
        rvc_index_path: str, rvc_device: str, rvc_model_version: str,
        rvc_f0_method: str, rvc_pitch: float, rvc_index_rate: float,
        rvc_filter_radius: int, rvc_resample_sr: int, rvc_rms_mix_rate: float,
        rvc_protect: float,
    ) -> str:
        """保存音乐翻唱流水线相关系统配置。"""
        if self._config is None:
            return "错误：配置未加载，无法保存。"
        sc = self.config.system_config.model_copy(
            deep=True,
            update={
                "music_cover_work_dir": work_dir or "./data/music_cover",
                "music_cover_yt_dlp_exe": yt_dlp_exe or "",
                "music_cover_ffmpeg_exe": ffmpeg_exe or "",
                "music_cover_uvr_cmd_template": uvr_cmd_template or "",
                "music_cover_rvc_cmd_template": rvc_cmd_template or "",
                "music_cover_rvc_model_path": rvc_model_path or "",
                "music_cover_rvc_index_path": rvc_index_path or "",
                "music_cover_rvc_device": rvc_device or "cuda:0",
                "music_cover_rvc_model_version": rvc_model_version or "v2",
                "music_cover_rvc_f0_method": rvc_f0_method or "rmvpe",
                "music_cover_rvc_pitch": float(rvc_pitch),
                "music_cover_rvc_index_rate": float(rvc_index_rate),
                "music_cover_rvc_filter_radius": int(rvc_filter_radius),
                "music_cover_rvc_resample_sr": int(rvc_resample_sr),
                "music_cover_rvc_rms_mix_rate": float(rvc_rms_mix_rate),
                "music_cover_rvc_protect": float(rvc_protect),
            },
        )
        self.config.system_config = sc
        self.save_system_config()
        return "音乐翻唱配置已保存。"
