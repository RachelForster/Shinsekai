from __future__ import annotations

import json
from pathlib import Path
import struct
import zipfile
import zlib

import pytest

from core.packaging import charx_card, character_card_parser, png_chunks
from core.packaging.character_card_import import stage_character_card_import
from core.packaging.png_chunks import PNG_SIGNATURE, extract_png_text_chunks
from sdk.exception import AppError


def _png_chunk(ctype: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)


def _make_png(chunks: list[bytes]) -> bytes:
    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    idat = zlib.compress(b"\x00\xff\x00\x00")
    return b"".join([PNG_SIGNATURE, _png_chunk(b"IHDR", ihdr), *chunks, _png_chunk(b"IDAT", idat), _png_chunk(b"IEND", b"")])


def _ztxt(keyword: str, raw_or_compressed: bytes, *, precompressed: bool = False) -> bytes:
    payload = raw_or_compressed if precompressed else zlib.compress(raw_or_compressed)
    return _png_chunk(b"zTXt", keyword.encode("latin-1") + b"\x00\x00" + payload)


def _itxt(keyword: str, raw_or_compressed: bytes, *, compressed: bool = True, precompressed: bool = False) -> bytes:
    payload = raw_or_compressed if (precompressed or not compressed) else zlib.compress(raw_or_compressed)
    flag = b"\x01" if compressed else b"\x00"
    return _png_chunk(
        b"iTXt",
        keyword.encode("latin-1") + b"\x00" + flag + b"\x00" + b"en\x00\x00" + payload,
    )


def _text(keyword: str, value: bytes) -> bytes:
    return _png_chunk(b"tEXt", keyword.encode("latin-1") + b"\x00" + value)


def test_charx_total_cap_skips_opening_excess_members(tmp_path, monkeypatch):
    monkeypatch.setattr(charx_card, "MAX_CHARX_TOTAL_BYTES", 1024)
    monkeypatch.setattr(character_card_parser, "MAX_CHARX_TOTAL_BYTES", 1024)

    charx_path = tmp_path / "capped.charx"
    img_600 = b"\x89PNG" + (b"a" * 596)
    img_200 = b"\x89PNG" + (b"c" * 196)
    card_json = {
        "spec": "chara_card_v3",
        "data": {
            "name": "CappedChar",
            "assets": [
                {"type": "icon", "name": "main", "uri": "embeded://assets/icon/main.png", "ext": "png"},
                {"type": "emotion", "name": "big_skip", "uri": "embeded://assets/emotion/big.png", "ext": "png"},
                {"type": "emotion", "name": "small_fit", "uri": "embeded://assets/emotion/small.png", "ext": "png"},
                {"type": "emotion", "name": "after_budget", "uri": "embeded://assets/emotion/tail.png", "ext": "png"},
            ],
        },
    }
    with zipfile.ZipFile(charx_path, "w") as zf:
        zf.writestr("card.json", json.dumps(card_json))
        zf.writestr("assets/icon/main.png", img_600)
        zf.writestr("assets/emotion/big.png", img_600)
        zf.writestr("assets/emotion/small.png", img_200)
        zf.writestr("assets/emotion/tail.png", img_600)

    opened_members: list[str] = []
    real_open = zipfile.ZipFile.open

    def _spy_open(self, name, *args, **kwargs):
        member_name = name.filename if isinstance(name, zipfile.ZipInfo) else str(name)
        opened_members.append(member_name)
        return real_open(self, name, *args, **kwargs)

    monkeypatch.setattr(zipfile.ZipFile, "open", _spy_open)
    staged = stage_character_card_import(
        charx_path, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "sprites"
    )
    assert [Path(s.path).name for s in staged.characters[0].sprites] == ["main.png", "small_fit.png"]
    assert "assets/emotion/big.png" not in opened_members
    assert "assets/emotion/tail.png" not in opened_members


def test_charx_fallback_total_cap_and_member_count_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(charx_card, "MAX_CHARX_TOTAL_BYTES", 1000)
    monkeypatch.setattr(character_card_parser, "MAX_CHARX_TOTAL_BYTES", 1000)

    fallback_path = tmp_path / "fallback_capped.charx"
    img_600 = b"\x89PNG" + (b"x" * 596)
    with zipfile.ZipFile(fallback_path, "w") as zf:
        zf.writestr("card.json", json.dumps({"spec": "chara_card_v3", "data": {"name": "FallbackCap"}}))
        zf.writestr("assets/icon/main.png", img_600)
        zf.writestr("assets/emotion/extra.png", img_600)

    opened_members: list[str] = []
    real_open = zipfile.ZipFile.open

    def _spy_open(self, name, *args, **kwargs):
        member_name = name.filename if isinstance(name, zipfile.ZipInfo) else str(name)
        opened_members.append(member_name)
        return real_open(self, name, *args, **kwargs)

    monkeypatch.setattr(zipfile.ZipFile, "open", _spy_open)
    staged = stage_character_card_import(
        fallback_path, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "s_fb"
    )
    assert [Path(s.path).name for s in staged.characters[0].sprites] == ["main.png"]
    assert "assets/emotion/extra.png" not in opened_members

    monkeypatch.setattr(charx_card, "MAX_CHARX_ARCHIVE_ENTRIES", 3)
    many_path = tmp_path / "many.charx"
    with zipfile.ZipFile(many_path, "w") as zf:
        zf.writestr("card.json", json.dumps({"spec": "chara_card_v3", "data": {"name": "Many"}}))
        for i in range(4):
            zf.writestr(f"assets/emotion/e{i}.png", b"png")
    with pytest.raises(AppError) as exc_info:
        stage_character_card_import(many_path, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / "s_many")
    assert exc_info.value.error_code == "character_card_charx_invalid"


def test_charx_aborts_spoofed_zipinfo_size_and_unsupported_ext(tmp_path, monkeypatch):
    monkeypatch.setattr(charx_card, "MAX_CHARX_TOTAL_BYTES", 200)
    monkeypatch.setattr(character_card_parser, "MAX_CHARX_TOTAL_BYTES", 200)

    spoof_path = tmp_path / "spoof.charx"
    with zipfile.ZipFile(spoof_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "card.json",
            json.dumps(
                {
                    "spec": "chara_card_v3",
                    "data": {
                        "name": "Spoof",
                        "assets": [
                            {"type": "emotion", "name": "skip_svg", "uri": "embeded://assets/e/bad.svg", "ext": "svg"},
                            {"type": "icon", "name": "main", "uri": "embeded://assets/icon/main.png", "ext": "png"},
                        ],
                    },
                }
            ),
        )
        zf.writestr("assets/e/bad.svg", b"<svg/>")
        zf.writestr("assets/icon/main.png", b"\x89PNG" + (b"z" * 400))

    real_infolist = zipfile.ZipFile.infolist

    def _spoof_infolist(self):
        infos = real_infolist(self)
        for info in infos:
            if info.filename == "assets/icon/main.png":
                info.file_size = 10
        return infos

    monkeypatch.setattr(zipfile.ZipFile, "infolist", _spoof_infolist)
    with pytest.raises(AppError) as spoof_exc:
        charx_card.parse_charx_character_card(spoof_path)
    assert spoof_exc.value.error_code == "character_card_charx_invalid"


def test_png_filters_unrelated_chunks_and_enforces_size_and_count_limits(monkeypatch):
    valid_card = json.dumps({"spec": "chara_card_v3", "data": {"name": "Safe"}}).encode("utf-8")
    png_with_noise = _make_png(
        [
            _ztxt("Comment", b"not-valid-zlib-and-ignored", precompressed=True),
            _itxt("Software", b"also-ignored", compressed=True, precompressed=True),
            _itxt("ccv3", valid_card, compressed=True),
        ]
    )
    chunks = extract_png_text_chunks(png_with_noise, filename="noise.png")
    assert set(chunks.keys()) == {"ccv3"}

    monkeypatch.setattr(png_chunks, "MAX_PNG_TEXT_DECOMPRESSED_BYTES", 256)
    oversized_png = _make_png([_ztxt("ccv3", b"{" + (b"a" * 512) + b"}")])
    with pytest.raises(AppError) as size_exc:
        extract_png_text_chunks(oversized_png, filename="oversized.png")
    assert size_exc.value.error_code == "character_card_invalid_png"

    monkeypatch.setattr(png_chunks, "MAX_PNG_TEXT_DECOMPRESSED_BYTES", 600)
    monkeypatch.setattr(png_chunks, "MAX_PNG_TOTAL_TEXT_BYTES", 900)
    agg_png = _make_png(
        [
            _itxt("ccv3", b"a" * 500, compressed=True),
            _ztxt("chara-ext-asset_:a.png", b"b" * 500),
        ]
    )
    with pytest.raises(AppError) as agg_exc:
        extract_png_text_chunks(agg_png, filename="aggregate.png")
    assert agg_exc.value.error_code == "character_card_invalid_png"

    zero_left_png = _make_png(
        [
            _text("ccv3", valid_card),
            _text("chara", b"a" * (900 - len(valid_card))),
            _ztxt("chara-ext-asset_:overflow.png", b"x"),
        ]
    )
    with pytest.raises(AppError) as zero_exc:
        extract_png_text_chunks(zero_left_png, filename="zero_left.png")
    assert zero_exc.value.error_code == "character_card_invalid_png"

    monkeypatch.setattr(png_chunks, "MAX_PNG_TEXT_CHUNKS", 2)
    many_chunks_png = _make_png(
        [
            _text("chara-ext-asset_:1.png", b"AA=="),
            _text("chara-ext-asset_:2.png", b"AA=="),
            _text("ccv3", valid_card),
        ]
    )
    with pytest.raises(AppError) as count_exc:
        extract_png_text_chunks(many_chunks_png, filename="many_chunks.png")
    assert count_exc.value.error_code == "character_card_invalid_png"


@pytest.mark.parametrize("encoding", ["utf-16-le", "utf-16-be", "gb18030"])
def test_json_and_charx_text_encodings_parity(tmp_path, encoding):
    payload = {"spec": "chara_card_v3", "data": {"name": "星野测试"}}
    raw_text = json.dumps(payload, ensure_ascii=False)
    if encoding == "utf-16-le":
        encoded = b"\xff\xfe" + raw_text.encode("utf-16-le")
    elif encoding == "utf-16-be":
        encoded = b"\xfe\xff" + raw_text.encode("utf-16-be")
    else:
        encoded = raw_text.encode("gb18030")

    json_file = tmp_path / f"card_{encoding}.json"
    json_file.write_bytes(encoded)
    staged_json = stage_character_card_import(
        json_file, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / f"s_json_{encoding}"
    )
    assert staged_json.characters[0].name == "星野测试"

    charx_file = tmp_path / f"card_{encoding}.charx"
    with zipfile.ZipFile(charx_file, "w") as zf:
        zf.writestr("card.json", encoded)
    staged_charx = stage_character_card_import(
        charx_file, existing_names=(), existing_prefixes=(), sprite_dir=tmp_path / f"s_charx_{encoding}"
    )
    assert staged_charx.characters[0].name == "星野测试"
