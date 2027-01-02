"""The stage director switch: on by default, also for saved configs from before it existed."""

from __future__ import annotations

import pytest

from config.models.api_settings import ApiConfig
from core.storage.codecs import PydanticYamlCodec

pytestmark = pytest.mark.unit


def test_a_saved_config_without_the_switch_loads_with_the_director_on() -> None:
    codec = PydanticYamlCodec(ApiConfig)

    old = codec.decode(b"llm_provider: Deepseek\ntts_provider: gpt-sovits\n")

    assert old.stage_director_enabled is True
    assert ApiConfig().stage_director_enabled is True
    assert ApiConfig.model_validate({"stage_director_enabled": None}).stage_director_enabled is True


def test_an_explicit_off_survives_a_save_and_reload() -> None:
    codec = PydanticYamlCodec(ApiConfig)
    off = ApiConfig.model_validate({"stage_director_enabled": False})

    reloaded = codec.decode(codec.encode(off))

    assert reloaded.stage_director_enabled is False
    assert b"stage_director_enabled: false" in codec.encode(off)


def test_the_switch_reads_from_a_config_manager_an_api_config_or_nothing() -> None:
    from types import SimpleNamespace

    from config.providers.llm_features import stage_director_enabled

    manager = SimpleNamespace(config=SimpleNamespace(api_config=ApiConfig(stage_director_enabled=False)))

    assert stage_director_enabled(ApiConfig()) is True
    assert stage_director_enabled(manager) is False
    assert stage_director_enabled(None) is False and stage_director_enabled(SimpleNamespace()) is False
