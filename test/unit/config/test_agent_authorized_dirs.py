"""SystemConfig.agent_authorized_dirs: empty by default, only clean folder strings."""

from config.models.system_settings import SystemConfig


def test_authorized_dirs_default_to_empty_and_drop_blank_or_duplicate_entries():
    assert SystemConfig().agent_authorized_dirs == []
    assert SystemConfig(agent_authorized_dirs=None).agent_authorized_dirs == []
    config = SystemConfig(agent_authorized_dirs=[" D:/Work ", "", "D:/Work", 3, "E:/Notes"])
    assert config.agent_authorized_dirs == ["D:/Work", "E:/Notes"]
    assert SystemConfig.model_validate(config.model_dump()).agent_authorized_dirs == ["D:/Work", "E:/Notes"]
