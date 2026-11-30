"""Provider, format, model asset, and perception registration mixin."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Type

from sdk.adapters import (
    ASRAdapter,
    AvatarFormatContribution,
    DialogFormatContribution,
    DialogOutputFormat,
    LLMAdapter,
    ModelAssetAdapter,
    T2IAdapter,
    TTSAdapter,
    VisionAdapterFactory,
    VisionAvailabilityProbe,
    VisionFallbackContribution,
)
from sdk.model_assets import (
    ModelAssetContribution,
    ModelAssetsController,
    _controller_for_plugin as _model_assets_controller_for_plugin,
)
from sdk.perception import (
    PerceptionController,
    _controller_for_plugin as _perception_controller_for_plugin,
)


class _ProviderRegistrationMixin:
    """Adapter, format, model asset, and perception registration methods."""

    _llm_adapters: dict[str, Type[LLMAdapter]]
    _tts_adapters: dict[str, Type[TTSAdapter]]
    _asr_adapters: dict[str, Type[ASRAdapter]]
    _t2i_adapters: dict[str, Type[T2IAdapter]]
    _vision_fallbacks: dict[str, VisionFallbackContribution]
    _avatar_formats: dict[str, AvatarFormatContribution]
    _dialog_formats: dict[str, DialogFormatContribution]
    _model_assets: dict[str, ModelAssetContribution]
    _settings_ui_plugin_ctx: tuple[str, str] | None

    def register_llm_adapter(self, provider: str, adapter_cls: Type[LLMAdapter]) -> None:
        self._llm_adapters[provider] = adapter_cls

    def register_tts_adapter(self, provider: str, adapter_cls: Type[TTSAdapter]) -> None:
        self._tts_adapters[provider] = adapter_cls

    def register_asr_adapter(self, provider_slug: str, adapter_cls: Type[ASRAdapter]) -> None:
        """Register heavy / optional ASR backends (e.g. Whisper-family plugin)."""
        self._asr_adapters[provider_slug] = adapter_cls

    def register_t2i_adapter(self, provider: str, adapter_cls: Type[T2IAdapter]) -> None:
        """Register optional T2I backends (slug 建议小写，与 ``T2IAdapterFactory.create_adapter`` 查找一致)。"""
        self._t2i_adapters[provider.strip().lower()] = adapter_cls

    def register_vision_fallback(
        self,
        provider: str,
        factory: VisionAdapterFactory,
        available: VisionAvailabilityProbe,
        *,
        priority: int = 100,
    ) -> None:
        """Register an optional image-understanding backend for text-only LLMs."""
        clean_provider = str(provider or "").strip().lower()
        if not clean_provider:
            raise ValueError("vision fallback provider cannot be empty")
        if not callable(factory) or not callable(available):
            raise TypeError("vision fallback factory and available probe must be callables")
        self._vision_fallbacks[clean_provider] = VisionFallbackContribution(
            provider=clean_provider,
            factory=factory,
            available=available,
            priority=int(priority),
        )

    def register_avatar_format(
        self,
        format_id: str,
        factory: Callable[[], ModelAssetAdapter],
        *,
        label: str = "",
        priority: int = 100,
    ) -> None:
        """Register an optional model avatar format (e.g. a custom live2d/VRM-like loader).

        ``format_id`` becomes a value of ``Character.avatar_type`` and the key under
        ``Character.avatars``. The host invokes ``factory`` while configuring
        plugins; expensive model loading belongs in the adapter's operations.
        """
        clean_id = str(format_id or "").strip().lower()
        if not clean_id:
            raise ValueError("avatar format id cannot be empty")
        if clean_id == "static":
            raise ValueError("'static' is a reserved avatar type")
        if clean_id in self._avatar_formats:
            raise ValueError(f"duplicate avatar format: {clean_id}")
        if not callable(factory):
            raise TypeError("avatar format factory must be callable")
        self._avatar_formats[clean_id] = AvatarFormatContribution(
            format_id=clean_id,
            factory=factory,
            label=str(label or "").strip(),
            priority=int(priority),
        )

    def register_dialog_format(
        self,
        format_or_id: DialogOutputFormat | str,
        factory: Callable[[], DialogOutputFormat] | None = None,
        *,
        label: str = "",
        priority: int = 100,
    ) -> None:
        """Register an optional LLM dialog output format provided by a plugin."""
        if isinstance(format_or_id, DialogOutputFormat):
            if factory is not None:
                raise ValueError(
                    "cannot specify both a DialogOutputFormat instance and factory"
                )
            clean_id = str(getattr(format_or_id, "format_id", "") or "").strip().lower()
            resolved_factory: Callable[[], DialogOutputFormat] = lambda _fmt=format_or_id: _fmt
            resolved_label = str(label or getattr(format_or_id, "label", "") or "").strip()
        else:
            clean_id = str(format_or_id or "").strip().lower()
            if not callable(factory):
                raise TypeError("dialog format factory must be callable")
            resolved_factory = factory
            resolved_label = str(label or "").strip()
        if not clean_id:
            raise ValueError("dialog format id cannot be empty")
        if clean_id in self._dialog_formats:
            raise ValueError(f"duplicate dialog format: {clean_id}")
        ctx = self._settings_ui_plugin_ctx
        self._dialog_formats[clean_id] = DialogFormatContribution(
            format_id=clean_id,
            factory=resolved_factory,
            label=resolved_label or clean_id,
            priority=int(priority),
            plugin_id=ctx[0] if ctx is not None else "",
        )

    def perception(self, plugin_id: str = "") -> PerceptionController:
        """Return a game-state / frame perception controller bound to this plugin."""
        explicit = str(plugin_id or "").strip()
        if explicit:
            return _perception_controller_for_plugin(explicit)
        ctx = self._settings_ui_plugin_ctx
        if ctx is None:
            raise RuntimeError(
                "perception() without plugin_id is only available during PluginBase.initialize"
            )
        return _perception_controller_for_plugin(ctx[0])

    def register_model_asset(
        self,
        contribution_or_asset_id: ModelAssetContribution | str = "",
        *,
        asset_id: str = "",
        repo_id: str = "",
        title: str = "",
        revision: str = "",
        allow_patterns: Sequence[str] = (),
        required_file_groups: Sequence[Sequence[str]] = (),
        aliases: Mapping[str, str] | None = None,
        configured_model_getter: Callable[[], str] | None = None,
        allow_custom_configured_repo: bool = True,
        allow_configured_local_path: bool = False,
        snapshot_validator: Callable[[Path], bool] | None = None,
        plugin_id: str = "",
    ) -> ModelAssetContribution:
        """Register a named Hugging Face model asset owned by this plugin."""
        if isinstance(contribution_or_asset_id, ModelAssetContribution):
            if asset_id:
                raise ValueError(
                    "cannot pass both a ModelAssetContribution and asset_id"
                )
            contribution = contribution_or_asset_id
        else:
            if contribution_or_asset_id and asset_id:
                raise ValueError(
                    "cannot specify asset_id both positionally and by keyword"
                )
            resolved_asset_id = str(asset_id or contribution_or_asset_id or "")
            contribution = ModelAssetContribution(
                asset_id=resolved_asset_id,
                repo_id=repo_id,
                title=title,
                revision=revision,
                allow_patterns=tuple(allow_patterns),
                required_file_groups=tuple(tuple(g) for g in required_file_groups),
                aliases=dict(aliases or {}),
                configured_model_getter=configured_model_getter,
                allow_custom_configured_repo=allow_custom_configured_repo,
                allow_configured_local_path=allow_configured_local_path,
                snapshot_validator=snapshot_validator,
                plugin_id=str(plugin_id or "").strip(),
            )
        ctx = self._settings_ui_plugin_ctx
        if ctx is not None and not contribution.plugin_id:
            contribution = replace(contribution, plugin_id=ctx[0])
        if contribution.asset_id in self._model_assets:
            raise ValueError(f"duplicate model asset: {contribution.asset_id}")
        self._model_assets[contribution.asset_id] = contribution
        return contribution

    def model_assets(self, plugin_id: str = "") -> ModelAssetsController:
        """Return a model-asset status & download controller bound to this plugin."""
        explicit = str(plugin_id or "").strip()
        if explicit:
            return _model_assets_controller_for_plugin(explicit)
        ctx = self._settings_ui_plugin_ctx
        if ctx is None:
            raise RuntimeError(
                "model_assets() without plugin_id is only available during PluginBase.initialize"
            )
        return _model_assets_controller_for_plugin(ctx[0])

    @property
    def llm_adapters(self) -> dict[str, Type[LLMAdapter]]:
        return dict(self._llm_adapters)

    @property
    def tts_adapters(self) -> dict[str, Type[TTSAdapter]]:
        return dict(self._tts_adapters)

    @property
    def asr_adapters(self) -> dict[str, Type[ASRAdapter]]:
        return dict(self._asr_adapters)

    @property
    def t2i_adapters(self) -> dict[str, Type[T2IAdapter]]:
        return dict(self._t2i_adapters)

    @property
    def vision_fallbacks(self) -> list[VisionFallbackContribution]:
        return sorted(
            self._vision_fallbacks.values(),
            key=lambda contribution: (contribution.priority, contribution.provider),
        )

    @property
    def avatar_formats(self) -> list[AvatarFormatContribution]:
        return sorted(
            self._avatar_formats.values(),
            key=lambda contribution: (contribution.priority, contribution.format_id),
        )

    @property
    def dialog_formats(self) -> list[DialogFormatContribution]:
        return sorted(
            self._dialog_formats.values(),
            key=lambda contribution: (contribution.priority, contribution.format_id),
        )

    @property
    def model_assets_contributions(self) -> list[ModelAssetContribution]:
        return sorted(
            self._model_assets.values(),
            key=lambda contribution: contribution.asset_id,
        )
