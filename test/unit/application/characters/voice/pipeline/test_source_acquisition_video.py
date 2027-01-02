from __future__ import annotations

from pathlib import Path
import wave

import pytest

from application.characters.voice.pipeline.source_acquisition import (
    FfmpegUnavailableError,
    MissingAudioTrackError,
    VoiceSourceAcquisitionError,
    acquire_voice_sources,
)

_EXTRACT_LABEL = "ffmpeg 音轨提取"
_PROBE_LABEL = "ffmpeg 流探测"


def _write_test_wav(path: Path, seconds: float, rate: int = 32000) -> None:
    """Write a silent mono 16-bit PCM WAV so the pipeline can measure its duration."""
    path.parent.mkdir(parents=True, exist_ok=True)
    frames = int(rate * seconds)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"\x00\x00" * frames)


def _stage_ffmpeg(monkeypatch, *, extraction, container_readable=True, has_audio=True):
    """Simulate ffmpeg: extraction follows `extraction`, stream probes follow the flags."""
    monkeypatch.setattr(
        "application.characters.voice.pipeline.source_acquisition.find_ffmpeg",
        lambda _roots=(): "ffmpeg",
    )
    calls: list[list[str]] = []

    def run(label: str, cmd):
        commands = [str(part) for part in cmd]
        calls.append(commands)
        if label == _PROBE_LABEL:
            streams = commands[commands.index("-map") + 1]
            if streams == "0" and not container_readable:
                raise RuntimeError("Invalid data found when processing input")
            if streams == "0:a:0" and not has_audio:
                raise RuntimeError("Stream map '0:a:0' matches no streams.")
            return
        extraction(cmd)

    return run, calls


def _extract_ok(seconds: float):
    def extraction(cmd):
        _write_test_wav(Path(cmd[-1]), seconds=seconds)

    return extraction


def _extract_fails(exc: Exception):
    def extraction(cmd):
        raise exc

    return extraction


def _acquire(video: Path, *, tmp_path: Path, run_subprocess, **kwargs):
    return acquire_voice_sources(
        sources=[str(video)],
        raw_dir=tmp_path / "raw",
        project_root=tmp_path,
        gsv_root=None,
        allowed_roots=[tmp_path],
        run_subprocess=run_subprocess,
        **kwargs,
    )


def test_extracts_audio_from_local_video(monkeypatch, tmp_path):
    video = tmp_path / "clip.mp4"
    video.write_bytes(b"\x00" * 1024)
    run, calls = _stage_ffmpeg(monkeypatch, extraction=_extract_ok(30.0))

    acquired = _acquire(video, tmp_path=tmp_path, run_subprocess=run)

    # A successful extraction must not trigger the diagnostic probes.
    assert len(calls) == 1
    command = calls[0]
    assert command[0] == "ffmpeg"
    assert "-vn" in command
    assert command[command.index("-ac") + 1] == "1"
    assert command[command.index("-ar") + 1] == "32000"

    assert len(acquired.files) == 1
    extracted = acquired.files[0]
    assert extracted.suffix == ".wav"
    assert extracted.is_file()
    # 30s exceeds the 25s threshold, so UVR5 vocal separation still runs downstream.
    assert acquired.needs_uvr_by_default is True
    assert acquired.yt_dlp_used is False


def test_reports_missing_audio_track_when_container_has_no_audio_stream(monkeypatch, tmp_path):
    video = tmp_path / "mute.mp4"
    video.write_bytes(b"\x00" * 1024)
    run, calls = _stage_ffmpeg(
        monkeypatch,
        extraction=_extract_fails(RuntimeError("Output file #0 does not contain any stream")),
        container_readable=True,
        has_audio=False,
    )

    with pytest.raises(MissingAudioTrackError, match="提取音频总长度为0，请检查视频") as excinfo:
        _acquire(video, tmp_path=tmp_path, run_subprocess=run)

    # Diagnosis comes from probe exit codes, not from parsing ffmpeg's wording.
    probed = [command[command.index("-map") + 1] for command in calls if "-map" in command]
    assert probed == ["0", "0:a:0"]
    assert excinfo.value.error_code == "NO_AUDIO_TRACK"
    assert list((tmp_path / "raw").glob("*.wav")) == []


def test_reports_extraction_failure_when_audio_stream_exceeds_encoding(monkeypatch, tmp_path):
    video = tmp_path / "clip.mp4"
    video.write_bytes(b"\x00" * 1024)
    run, _calls = _stage_ffmpeg(
        monkeypatch,
        extraction=_extract_fails(RuntimeError("No space left on device")),
        container_readable=True,
        has_audio=True,
    )

    with pytest.raises(VoiceSourceAcquisitionError, match="ffmpeg 音轨提取失败") as excinfo:
        _acquire(video, tmp_path=tmp_path, run_subprocess=run)

    # The video does have audio, so this must never be reported as a silent video.
    assert excinfo.value.error_code == "AUDIO_EXTRACTION_FAILED"
    assert "提取音频总长度为0" not in str(excinfo.value)
    assert "No space left on device" in str(excinfo.value)


def test_reports_extraction_failure_for_unreadable_container(monkeypatch, tmp_path):
    video = tmp_path / "corrupt.mp4"
    video.write_bytes(b"\x00" * 1024)
    run, _calls = _stage_ffmpeg(
        monkeypatch,
        extraction=_extract_fails(RuntimeError("Invalid data found when processing input")),
        container_readable=False,
    )

    with pytest.raises(VoiceSourceAcquisitionError, match="ffmpeg 音轨提取失败") as excinfo:
        _acquire(video, tmp_path=tmp_path, run_subprocess=run)

    assert excinfo.value.error_code == "AUDIO_EXTRACTION_FAILED"
    assert "提取音频总长度为0" not in str(excinfo.value)


def test_reports_unusable_ffmpeg_binary(monkeypatch, tmp_path):
    video = tmp_path / "clip.mp4"
    video.write_bytes(b"\x00" * 1024)
    run, _calls = _stage_ffmpeg(
        monkeypatch,
        extraction=_extract_fails(OSError("Exec format error")),
        container_readable=False,
    )

    with pytest.raises(VoiceSourceAcquisitionError, match="ffmpeg 音轨提取失败") as excinfo:
        _acquire(video, tmp_path=tmp_path, run_subprocess=run)

    assert excinfo.value.error_code == "AUDIO_EXTRACTION_FAILED"


def test_reports_zero_length_when_extracted_wav_is_empty(monkeypatch, tmp_path):
    video = tmp_path / "silent.mp4"
    video.write_bytes(b"\x00" * 1024)
    # ffmpeg succeeds but yields a zero-frame WAV: the stream exists yet holds nothing.
    run, _calls = _stage_ffmpeg(monkeypatch, extraction=_extract_ok(0.0))

    with pytest.raises(MissingAudioTrackError, match="提取音频总长度为0，请检查视频") as excinfo:
        _acquire(video, tmp_path=tmp_path, run_subprocess=run)

    assert excinfo.value.error_code == "NO_AUDIO_TRACK"


def test_raises_when_ffmpeg_is_missing(monkeypatch, tmp_path):
    video = tmp_path / "clip.mp4"
    video.write_bytes(b"\x00" * 1024)
    monkeypatch.setattr(
        "application.characters.voice.pipeline.source_acquisition.find_ffmpeg",
        lambda _roots=(): None,
    )

    with pytest.raises(FfmpegUnavailableError, match="未检测到 ffmpeg") as excinfo:
        _acquire(video, tmp_path=tmp_path, run_subprocess=None)

    assert excinfo.value.error_code == "FFMPEG_NOT_FOUND"


def test_mixes_audio_and_video_in_one_directory(monkeypatch, tmp_path):
    media_dir = tmp_path / "media"
    media_dir.mkdir()
    _write_test_wav(media_dir / "voice.wav", seconds=10.0)
    (media_dir / "clip.mp4").write_bytes(b"\x00" * 1024)
    run, calls = _stage_ffmpeg(monkeypatch, extraction=_extract_ok(5.0))

    acquired = acquire_voice_sources(
        sources=[str(media_dir)],
        raw_dir=tmp_path / "raw",
        project_root=tmp_path,
        gsv_root=None,
        allowed_roots=[tmp_path],
        run_subprocess=run,
    )

    # Only the video goes through ffmpeg; the audio file is copied exactly as before.
    extracted_inputs = [Path(command[command.index("-i") + 1]).name for command in calls]
    assert extracted_inputs == ["clip.mp4"]
    assert len(acquired.files) == 2
    assert {path.suffix for path in acquired.files} == {".wav"}
    # Both clips are under 25s, so UVR5 stays off by default.
    assert acquired.needs_uvr_by_default is False
    # The directory is recorded once as a resolved source, not once per file.
    assert len(acquired.resolved_sources) == 1
    assert Path(acquired.resolved_sources[0]).name == "media"


def test_caps_local_video_extraction_duration(monkeypatch, tmp_path):
    video = tmp_path / "long.mp4"
    video.write_bytes(b"\x00" * 1024)
    run, calls = _stage_ffmpeg(monkeypatch, extraction=_extract_ok(60.0))
    logs: list[str] = []

    _acquire(
        video,
        tmp_path=tmp_path,
        run_subprocess=run,
        max_download_seconds=60,
        on_log=logs.append,
    )

    # The online yt-dlp path bounds extraction the same way, so local video reuses it.
    assert calls[0][calls[0].index("-t") + 1] == "60"
    assert calls[0][-1].endswith(".wav")
    assert any("仅提取前 60 秒音轨" in line for line in logs)


def test_rejects_unsupported_local_suffix(tmp_path):
    bogus = tmp_path / "notes.txt"
    bogus.write_text("x", encoding="utf-8")

    with pytest.raises(ValueError, match="不支持的本地音频/视频格式"):
        acquire_voice_sources(
            sources=[str(bogus)],
            raw_dir=tmp_path / "raw",
            project_root=tmp_path,
            gsv_root=None,
            allowed_roots=[tmp_path],
        )
