"""Page text on a shared screen is read at full size and told apart from subtitles."""

from __future__ import annotations

from PIL import Image

from core.perception.models import ScreenOcrScope
from core.perception.policy import DEFAULT_SCREEN_OCR_POLICY, ScreenOcrPolicy, is_page_text
from tools import perception_screen_ocr
from tools.perception_screen_ocr import ScreenOcr
from tools.perception_subtitles import is_text_page, select_screen_text

WIDTH, HEIGHT = 1280, 800


def _box(left: float, top: float, width: float = 300):
    right, bottom = left + width, top + 20
    return [[left, top], [right, top], [right, bottom], [left, bottom]]


def _page() -> dict[str, list]:
    body = {f"第{index}段正文写着不同的内容": _box(40, 60 + index * 45) for index in range(14)}
    sidebar = {f"侧栏{index}": _box(900, 80 + index * 45, 80) for index in range(6)}
    return {**body, **sidebar}


class _Engine:
    """Find the given lines on any picture and read them in the order they are asked for."""

    def __init__(self, lines: dict[str, list]) -> None:
        self.lines = lines
        self.sizes: list[tuple[int, int]] = []
        self.read: list[str] = []
        self._pending: list[str] = []

    def __call__(self, image, *, use_det: bool, use_cls: bool, use_rec: bool):
        assert use_cls is False
        if use_det:
            assert use_rec is False, "reading every line at once takes too long"
            self.sizes.append(image.size)
            return list(self.lines.values()), None
        text = self.next_line()
        self.read.append(text)
        return [[text, 0.95]], None

    def next_line(self) -> str:
        return self._pending.pop(0)


def _recognize(lines: dict[str, list], mode: str, monkeypatch, *, size=(WIDTH, HEIGHT)) -> tuple[str, _Engine]:
    engine = _Engine(lines)
    ocr = ScreenOcr()
    ocr._engine = engine
    texts = {id(box): text for text, box in lines.items()}
    original = ocr._read_lines

    def read_lines(image, boxes):
        engine._pending = [texts[id(box)] for box in boxes]
        return original(image, boxes)

    monkeypatch.setattr(ocr, "_read_lines", read_lines)
    return ocr.recognize(Image.new("RGB", size), ScreenOcrScope(mode=mode)), engine


def test_the_picture_is_not_shrunk_below_the_uploaded_size(monkeypatch) -> None:
    """The client uploads 1280 px for recognition; the server used to shrink it to 512 first."""
    _text, engine = _recognize(_page(), "full", monkeypatch)
    assert engine.sizes == [(WIDTH, HEIGHT)]
    _text, engine = _recognize(_page(), "full", monkeypatch, size=(2560, 1600))
    assert engine.sizes == [(WIDTH, HEIGHT)]


def test_auto_reads_the_whole_page_but_only_the_subtitle_of_a_video(monkeypatch) -> None:
    page, _engine = _recognize(_page(), "auto", monkeypatch)
    assert page.splitlines()[0] == "第0段正文写着不同的内容"
    assert "第13段" in page and "侧栏5" in page
    assert is_page_text(page)

    video = {"某某电视台": _box(30, 20, 120), "我们今晚就出发": _box(500, 680, 280)}
    text, engine = _recognize(video, "auto", monkeypatch)
    assert text == "我们今晚就出发"
    assert engine.read == ["我们今晚就出发"], "lines outside the subtitle area are not read at all"
    assert not is_page_text(text)


def test_floating_comments_do_not_turn_a_video_into_a_page(monkeypatch) -> None:
    comments = {f"飘过的评论{index}": _box((index * 173) % 1000, 20 + index * 18, 160) for index in range(16)}
    lines = {**comments, "你终于来了": _box(520, 690, 240)}
    assert not is_text_page(list(lines.values()), width=WIDTH, height=HEIGHT)
    assert _recognize(lines, "auto", monkeypatch)[0] == "你终于来了"


def test_a_slow_computer_still_gets_the_body_text(monkeypatch) -> None:
    now = [100.0]

    class _Clock:
        @staticmethod
        def monotonic() -> float:
            now[0] += 0.5
            return now[0]

    monkeypatch.setattr(perception_screen_ocr, "time", _Clock)
    text, engine = _recognize(_page(), "full", monkeypatch)
    assert 0 < len(engine.read) < 14
    assert all("正文" in line for line in engine.read), "wide body lines come before narrow labels"
    assert text.startswith("第0段正文")


def test_a_crowded_page_keeps_its_body_text_and_drops_short_labels() -> None:
    labels = [(_box(10, index * 5, 30), f"菜{index}", 0.95) for index in range(60)]
    body = [(_box(300, 100 + index * 15), f"第{index:02d}段：" + "正文" * 20, 0.95) for index in range(26)]
    text = select_screen_text([*labels, *body])
    assert len(text) <= DEFAULT_SCREEN_OCR_POLICY.page_text_max_chars
    assert all(f"第{index:02d}段" in text for index in range(26))
    assert "菜1\n" not in text


def test_the_thread_count_leaves_room_for_the_game() -> None:
    assert (
        DEFAULT_SCREEN_OCR_POLICY.min_threads
        <= perception_screen_ocr._thread_count()
        <= DEFAULT_SCREEN_OCR_POLICY.max_threads
    )


def test_custom_screen_ocr_policy_controls_frame_size_and_budget(monkeypatch) -> None:
    custom = ScreenOcrPolicy(frame_max_side=640, page_text_max_chars=180, page_min_rows=25)
    engine = _Engine(_page())
    ocr = ScreenOcr(policy=custom)
    ocr._engine = engine
    texts = {id(box): text for text, box in _page().items()}
    original = ocr._read_lines

    def read_lines(image, boxes):
        engine._pending = [texts.get(id(box), "正文内容") for box in boxes]
        return original(image, boxes)

    monkeypatch.setattr(ocr, "_read_lines", read_lines)
    text = ocr.recognize(Image.new("RGB", (WIDTH, HEIGHT)), ScreenOcrScope(mode="full"))
    assert engine.sizes == [(640, 400)]
    assert len(text) <= 180
    assert not is_text_page(list(_page().values()), width=WIDTH, height=HEIGHT, policy=custom)
