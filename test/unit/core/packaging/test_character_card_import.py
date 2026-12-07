from __future__ import annotations

import base64
import json
from pathlib import Path
import struct
import zipfile
import zlib

import pytest

from core.packaging.character_card_import import stage_character_card_import
from core.packaging.character_card_parser import detect_character_import_kind
from core.packaging.png_chunks import PNG_SIGNATURE
from sdk.exception import AppError

# Minimal valid 1x1 RGB PNG CRC chunks helper for tests
def _png_chunk(ctype: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)


def _make_test_png(text_chunks: list[bytes]) -> bytes:
    ihdr_data = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    raw_scanline = b"\x00\xff\x00\x00"
    idat = zlib.compress(raw_scanline)
    parts = [
        PNG_SIGNATURE,
        _png_chunk(b"IHDR", ihdr_data),
        *text_chunks,
        _png_chunk(b"IDAT", idat),
        _png_chunk(b"IEND", b""),
    ]
    return b"".join(parts)


def _b64_json(obj: dict) -> bytes:
    return base64.b64encode(json.dumps(obj, ensure_ascii=False).encode("utf-8"))


def _tEXt(keyword: str, value: bytes) -> bytes:
    return _png_chunk(b"tEXt", keyword.encode("latin-1") + b"\x00" + value)


def _zTXt(keyword: str, value: bytes) -> bytes:
    return _png_chunk(b"zTXt", keyword.encode("latin-1") + b"\x00\x00" + zlib.compress(value))


def _iTXt(keyword: str, value: bytes, *, compressed: bool = False) -> bytes:
    payload = zlib.compress(value) if compressed else value
    comp_flag = b"\x01" if compressed else b"\x00"
    return _png_chunk(
        b"iTXt",
        keyword.encode("latin-1") + b"\x00" + comp_flag + b"\x00" + b"en\x00" + keyword.encode("utf-8") + b"\x00" + payload,
    )


def test_png_v3_prefers_ccv3_over_chara_and_imports_sprite_and_book(tmp_path):
    v2_card = {"spec": "chara_card_v2", "spec_version": "2.0", "data": {"name": "Old V2 Name"}}
    v3_card = {
        "spec": "chara_card_v3",
        "spec_version": "3.0",
        "data": {
            "name": "Seraphina",
            "nickname": "Sera",
            "description": "{{char}} loves ancient books.",
            "personality": "Warm, inquisitive, observant.",
            "scenario": "A quiet academy library.",
            "first_mes": "Welcome! Can {{char}} help you?",
            "alternate_greetings": ["Tea first, or books?"],
            "mes_example": "<START>\n{{user}}: Hi\n{{char}}: Hello there.",
            "system_prompt": "Stay in character as <char>.",
            "post_history_instructions": "Reply softly as <bot>.",
            "character_book": {
                "name": "Eldoria",
                "entries": [
                    {"keys": ["spires"], "content": "The crystal spires shine at dusk.", "enabled": True}
                ],
            },
        },
    }
    png_bytes = _make_test_png([_tEXt("chara", _b64_json(v2_card)), _tEXt("ccv3", _b64_json(v3_card))])
    card_path = tmp_path / "Seraphina.png"
    card_path.write_bytes(png_bytes)

    sprite_dir = tmp_path / "data" / "sprite"
    staged = stage_character_card_import(
        card_path,
        existing_names={"Seraphina"},
        existing_prefixes={"seraphina"},
        sprite_dir=sprite_dir,
        cwd_base=tmp_path,
    )
    assert len(staged.characters) == 1
    char = staged.characters[0]
    assert char.name == "Seraphina（1）"
    assert char.sprite_prefix == "seraphina1"
    assert staged.source_formats[char.id] == "character_card_v3"
    assert len(char.sprites) == 1
    assert Path(char.sprites[0].path).as_posix() == "data/sprite/seraphina1/main.png"
    assert (tmp_path / char.sprites[0].path).read_bytes() == png_bytes
    assert "Seraphina（1） loves ancient books." in char.character_setting
    assert "## Nickname\nSera" in char.character_setting
    assert "## Alternate Greetings\n1. Tea first, or books?" in char.character_setting
    assert "Reply softly as Seraphina（1）." in char.character_setting
    assert char.character_brief == "Warm, inquisitive, observant."
    assert len(staged.embedded_lorebooks) == 1
    assert staged.embedded_lorebooks[0].lorebook.name == "Eldoria"


def test_png_itxt_and_ztxt_and_ext_assets(tmp_path):
    tiny_png = _make_test_png([])
    card = {
        "spec": "chara_card_v3",
        "data": {
            "name": "Sakana",
            "personality": "Cheerful assistant",
            "assets": [
                {"type": "emotion", "name": "happy", "uri": "__asset:happy.png", "ext": "png"},
                {"type": "emotion", "name": "blocked", "uri": "https://evil.invalid/x.png", "ext": "png"},
            ],
        },
    }
    card_path = tmp_path / "sakana.png"
    card_path.write_bytes(
        _make_test_png(
            [
                _iTXt("ccv3", _b64_json(card), compressed=True),
                _zTXt("chara-ext-asset_:happy.png", base64.b64encode(tiny_png)),
            ]
        )
    )
    staged = stage_character_card_import(
        card_path,
        existing_names={"sakana"},  # case-insensitive conflict check
        existing_prefixes={"SAKANA"},
        sprite_dir=tmp_path / "data" / "sprite",
        cwd_base=tmp_path,
    )
    char = staged.characters[0]
    assert char.name == "Sakana（1）"
    assert char.sprite_prefix == "sakana1"
    assert len(char.sprites) == 2
    assert "立绘 1：default" in char.emotion_tags
    assert "立绘 2：happy" in char.emotion_tags


def test_json_character_card_v1_and_data_uri(tmp_path):
    tiny_png = _make_test_png([])
    b64_img = base64.b64encode(tiny_png).decode("ascii")
    raw = {
        "name": "Mika",
        "char_persona": "Gentle bookworm who greets everyone.",
        "char_greeting": "Good morning! I am <char>.",
        "assets": [{"type": "icon", "name": "main", "uri": f"data:image/png;base64,{b64_img}", "ext": "png"}],
    }
    json_path = tmp_path / "mika.json"
    json_path.write_text(json.dumps(raw), encoding="utf-8")

    staged = stage_character_card_import(
        json_path,
        existing_names=(),
        existing_prefixes=(),
        sprite_dir=tmp_path / "sprites",
        cwd_base=tmp_path,
    )
    char = staged.characters[0]
    assert staged.source_formats[char.id] == "character_card_v1"
    assert len(char.sprites) == 1
    assert "Good morning! I am Mika." in char.character_setting


def test_charx_import_with_multi_sprites_and_security_guards(tmp_path):
    tiny_png = _make_test_png([])
    charx_path = tmp_path / "alice.charx"
    card_json = {
        "spec": "chara_card_v3",
        "spec_version": "3.0",
        "data": {
            "name": "Alice",
            "description": "Wonderland traveler",
            "assets": [
                {"type": "icon", "name": "main", "uri": "embeded://assets/icon/main.png", "ext": "png"},
                {"type": "emotion", "name": "smile", "uri": "embedded://assets/emotion/smile.png", "ext": "png"},
                {"type": "emotion", "name": "sad", "uri": "__asset:assets/emotion/sad.png", "ext": "png"},
                {"type": "emotion", "name": "remote", "uri": "https://example.com/remote.png", "ext": "png"},
                {"type": "emotion", "name": "traversal", "uri": "embeded://../secret.png", "ext": "png"},
            ],
        },
    }
    with zipfile.ZipFile(charx_path, "w") as zf:
        zf.writestr("card.json", json.dumps(card_json))
        zf.writestr("assets/icon/main.png", tiny_png)
        zf.writestr("assets/emotion/smile.png", tiny_png)
        zf.writestr("assets/emotion/sad.png", tiny_png)

    assert detect_character_import_kind(charx_path) == "charx_card"
    staged = stage_character_card_import(
        charx_path,
        existing_names=(),
        existing_prefixes=(),
        sprite_dir=tmp_path / "sprites",
        cwd_base=tmp_path,
    )
    char = staged.characters[0]
    assert staged.source_formats[char.id] == "character_card_charx"
    assert len(char.sprites) == 3
    assert "立绘 1：default" in char.emotion_tags
    assert "立绘 2：smile" in char.emotion_tags
    assert "立绘 3：sad" in char.emotion_tags


def test_charx_fallback_scans_assets_directory(tmp_path):
    tiny_png = _make_test_png([])
    charx_path = tmp_path / "fallback.charx"
    with zipfile.ZipFile(charx_path, "w") as zf:
        zf.writestr("card.json", json.dumps({"spec": "chara_card_v3", "data": {"name": "FallbackChar"}}))
        zf.writestr("assets/emotion/joy.png", tiny_png)
        zf.writestr("assets/icon/main.png", tiny_png)

    staged = stage_character_card_import(
        charx_path, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "s", cwd_base=tmp_path
    )
    char = staged.characters[0]
    assert [Path(s.path).name for s in char.sprites] == ["main.png", "joy.png"]


def test_charx_rejects_zip_slip_member(tmp_path):
    evil_path = tmp_path / "evil.charx"
    with zipfile.ZipFile(evil_path, "w") as zf:
        zf.writestr("../../evil.png", b"data")
        zf.writestr("card.json", json.dumps({"spec": "chara_card_v3", "data": {"name": "Evil"}}))
    with pytest.raises(AppError) as exc_info:
        stage_character_card_import(
            evil_path, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "s"
        )
    assert exc_info.value.error_code == "character_card_charx_invalid"


@pytest.mark.parametrize(
    ("filename", "content", "expected_code"),
    [
        ("bad.png", b"not a png", "character_card_invalid_png"),
        ("plain.png", _make_test_png([]), "character_card_missing_metadata"),
        ("lorebook.json", b'{"name": "Book", "entries": []}', "character_card_invalid_payload"),
        ("broken.charx", b"not a zip", "character_card_charx_invalid"),
        ("empty.txt", b"hello", "character_card_unsupported_format"),
    ],
)
def test_character_card_error_codes(tmp_path, filename, content, expected_code):
    path = tmp_path / filename
    path.write_bytes(content)
    with pytest.raises(AppError) as exc_info:
        stage_character_card_import(
            path, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "sprites"
        )
    assert exc_info.value.error_code == expected_code


def test_png_and_json_edge_cases_and_charx_data_uri(tmp_path):
    from core.packaging.png_chunks import (
        decode_card_json_payload,
        decode_data_image_uri,
        decode_text_file,
        extract_png_text_chunks,
    )

    # Raw JSON in PNG chunk + UTF-16 & GB18030 text decoding + bad data URIs
    raw_card = {"spec": "chara_card_v2", "data": {"name": "RawUtf8", "creator_notes_multilingual": {"ja": "メモ"}}}
    assert decode_card_json_payload(json.dumps(raw_card).encode("utf-8"))["spec"] == "chara_card_v2"
    assert decode_text_file('{"a": 1}'.encode("utf-16"), filename="u16.json") == '{"a": 1}'
    assert decode_text_file("测试".encode("gb18030"), filename="gb.json") == "测试"
    with pytest.raises(AppError):
        decode_card_json_payload(b"\xff\xfe", filename="bad.png")
    with pytest.raises(AppError):
        decode_card_json_payload(b"{broken", filename="bad.png")
    with pytest.raises(AppError):
        decode_text_file(b"\xff\xfe\x00\xd8", filename="bad_u16.json")

    assert decode_data_image_uri("not-a-data-uri") is None
    assert decode_data_image_uri("data:image/svg+xml;base64,AAAA") is None
    assert decode_data_image_uri("data:image/png;base64,!!!invalid!!!") is None

    # Truncated PNG & missing IEND & bad zTXt
    truncated = PNG_SIGNATURE + _png_chunk(b"IHDR", b"\x00" * 13)
    with pytest.raises(AppError):
        extract_png_text_chunks(truncated, filename="no_iend.png")
    with pytest.raises(AppError):
        extract_png_text_chunks(PNG_SIGNATURE + b"\x00\x00", filename="short.png")
    bad_ztxt = _make_test_png([_png_chunk(b"zTXt", b"ccv3\x00\x00not_zlib")])
    with pytest.raises(AppError):
        extract_png_text_chunks(bad_ztxt, filename="badz.png")

    # .zip disguised charx & missing card.json & bad card.json & data URI in .charx
    tiny_png = _make_test_png([])
    b64_img = base64.b64encode(tiny_png).decode("ascii")
    zip_charx = tmp_path / "bundled.zip"
    with zipfile.ZipFile(zip_charx, "w") as zf:
        zf.writestr(
            "card.json",
            json.dumps(
                {
                    "spec": "chara_card_v3",
                    "data": {
                        "name": "ZipBundled",
                        "assets": [{"type": "icon", "name": "main", "uri": f"data:image/png;base64,{b64_img}", "ext": "png"}],
                    },
                }
            ),
        )
    assert detect_character_import_kind(zip_charx) == "charx_card"
    staged_zip = stage_character_card_import(
        zip_charx, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "zip_s"
    )
    assert staged_zip.characters[0].name == "ZipBundled"
    assert len(staged_zip.characters[0].sprites) == 1

    # Extensionless PNG magic detection & data URI asset inside PNG card
    magic_png = tmp_path / "extensionless_card"
    png_with_data_asset = _make_test_png(
        [
            _tEXt(
                "ccv3",
                _b64_json(
                    {
                        "spec": "chara_card_v3",
                        "data": {
                            "name": "PngDataUri",
                            "assets": [
                                {"type": "emotion", "name": "wink", "uri": f"data:image/png;base64,{b64_img}", "ext": "png"}
                            ],
                        },
                    }
                ),
            )
        ]
    )
    magic_png.write_bytes(png_with_data_asset)
    assert detect_character_import_kind(magic_png) == "png_card"
    staged_magic = stage_character_card_import(
        magic_png, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "magic_s"
    )
    assert len(staged_magic.characters[0].sprites) == 2

    # Missing/corrupt card.json in .charx + invalid JSON card file
    missing_card_charx = tmp_path / "nocard.charx"
    with zipfile.ZipFile(missing_card_charx, "w") as zf:
        zf.writestr("readme.txt", "hi")
    with pytest.raises(AppError) as missing_exc:
        stage_character_card_import(
            missing_card_charx, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "m"
        )
    assert missing_exc.value.error_code == "character_card_charx_missing_card"

    bad_json_file = tmp_path / "broken.json"
    bad_json_file.write_text("{not json", encoding="utf-8")
    with pytest.raises(AppError) as bad_json_exc:
        stage_character_card_import(bad_json_file, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "bj")
    assert bad_json_exc.value.error_code == "character_card_invalid_payload"

