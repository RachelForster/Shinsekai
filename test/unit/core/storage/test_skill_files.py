"""Role skills the user drops into ``data/skills``."""

from __future__ import annotations

import pytest

from core.storage.layout import StorageLayout
from core.storage.skill_files import MAX_DESCRIPTION_CHARS, MAX_SKILL_CHARS, SkillFolder


@pytest.fixture
def folder(tmp_path):
    path = StorageLayout(tmp_path).skills_dir
    path.mkdir(parents=True)
    return path


def test_no_folder_means_no_skills(tmp_path):
    assert SkillFolder(StorageLayout(tmp_path).skills_dir).read_all() == ()


@pytest.mark.parametrize(("source", "description", "text"), [
    ("---\ndescription: 写周报时\n---\n正文", "写周报时", "正文"),
    ("\ufeff---\r\ndescription: '写周报时'\r\n---\r\n正文\r\n", "写周报时", "正文"),
    ("---\ndescription: use it when: writing\n---\nbody", "use it when: writing", "body"),
    ("# 写周报\n正文", "写周报", "# 写周报\n正文"),
    ("---\ndescription: |\n  two\n  lines\n---\nbody", "two lines", "body"),
    ("---\nnever closed\nbody", "---", "---\nnever closed\nbody"),
])
def test_name_comes_from_the_file_and_the_description_from_the_front_matter(folder, source, description, text):
    (folder / "周报.md").write_bytes(source.encode("utf-8"))
    (skill,) = SkillFolder(folder).read_all()
    assert (skill.name, skill.description, skill.text) == ("周报", description, text)


def test_unusable_files_are_left_out_and_the_rest_still_load(folder):
    (folder / "empty.md").write_text("---\ndescription: x\n---\n", encoding="utf-8")
    (folder / "gbk.md").write_bytes("中文正文".encode("gbk"))
    (folder / "huge.md").write_text("x" * 70_000, encoding="utf-8")
    (folder / "notes.txt").write_text("x", encoding="utf-8")
    (folder / "sub.md").mkdir()
    (folder / "good.md").write_text("body", encoding="utf-8")
    assert [skill.name for skill in SkillFolder(folder).read_all()] == ["good"]


def test_long_texts_are_cut_to_what_one_tool_result_can_carry(folder):
    (folder / "long.md").write_text(f"---\ndescription: {'d' * 500}\n---\n{'b' * 9000}", encoding="utf-8")
    (skill,) = SkillFolder(folder).read_all()
    assert len(skill.description) == MAX_DESCRIPTION_CHARS and len(skill.text) == MAX_SKILL_CHARS
