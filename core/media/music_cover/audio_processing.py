"""UVR vocal separation, RVC conversion, and pydub mixing stages."""

from __future__ import annotations

import inspect
import subprocess
from pathlib import Path
from typing import Optional, Tuple

from config.schema import SystemConfig
from core.media.music_cover.sources import LogFn


def _apply_ffmpeg_path(system_config: SystemConfig) -> None:
    ff = (system_config.music_cover_ffmpeg_exe or "").strip()
    if not ff:
        return
    try:
        from pydub import AudioSegment

        AudioSegment.converter = ff
    except ImportError:
        pass


def _find_vocals_instrumental(search_dir: Path) -> Tuple[Path, Path]:
    wavs = list(search_dir.rglob("*.wav"))
    if not wavs:
        raise FileNotFoundError(f"在 {search_dir} 未找到分离后的 wav")

    def score_vocals(path: Path) -> bool:
        name = path.name.lower()
        if "vocals" in name or "vocal" in name:
            if "instrumental" in name or "instrum" in name:
                return False
            if "no_vocals" in name or "novocal" in name:
                return False
            return True
        return False

    def score_inst(path: Path) -> bool:
        name = path.name.lower()
        return (
            "instrumental" in name
            or "instrum" in name
            or "no_vocals" in name
            or "novocal" in name
            or "karaoke" in name
            or "backing" in name
        )

    vocals = next((path for path in wavs if score_vocals(path)), None)
    inst = next((path for path in wavs if score_inst(path)), None)
    if vocals and inst:
        return vocals, inst
    for path in wavs:
        if vocals is None and "(vocals)" in path.name.lower():
            vocals = path
        if inst is None and "(instrumental)" in path.name.lower():
            inst = path
    if vocals and inst:
        return vocals, inst
    raise FileNotFoundError(
        "无法自动识别分离后人声/伴奏文件，请确认 UVR 输出文件名包含 Vocals / Instrumental 等关键字"
    )


def _run_shell(cmd: str, cwd: Optional[Path], log: LogFn) -> None:
    log(cmd)
    proc = subprocess.run(cmd, shell=True, cwd=str(cwd) if cwd else None)
    if proc.returncode != 0:
        raise RuntimeError(f"命令退出码 {proc.returncode}")


def _separate_audio_separator(input_wav: Path, out_dir: Path, log: LogFn) -> Tuple[Path, Path]:
    try:
        from audio_separator.separator import Separator
    except ImportError as exc:
        raise RuntimeError(
            "未配置 UVR 命令且未安装 audio-separator。请配置 music_cover_uvr_cmd_template 或 pip install audio-separator"
        ) from exc
    out_dir.mkdir(parents=True, exist_ok=True)
    log("使用 audio-separator (MDX) 分离人声…")
    sep = Separator(output_dir=str(out_dir))
    sep.separate(str(input_wav))
    return _find_vocals_instrumental(out_dir)


def run_uvr_separation(
    system_config: SystemConfig,
    input_wav: Path,
    sep_out_dir: Path,
    log: LogFn,
) -> Tuple[Path, Path]:
    """Separate vocals and instrumental tracks via configured CLI template or audio-separator."""

    sep_out_dir.mkdir(parents=True, exist_ok=True)
    tpl = (system_config.music_cover_uvr_cmd_template or "").strip()
    if tpl:
        cmd = tpl.format(input_wav=str(input_wav.resolve()), out_dir=str(sep_out_dir.resolve()))
        _run_shell(cmd, cwd=sep_out_dir.parent, log=log)
        return _find_vocals_instrumental(sep_out_dir)
    return _separate_audio_separator(input_wav, sep_out_dir, log)


def _filter_kwargs_for_callable(fn, candidates: dict) -> dict:
    """Filter candidate kwargs to those accepted by *fn* (or pass all if **kwargs exists)."""

    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        return {}
    if any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()):
        return dict(candidates)
    return {key: value for key, value in candidates.items() if key in params}


def run_rvc_with_rvc_python(
    system_config: SystemConfig,
    input_vocals_wav: Path,
    output_wav: Path,
    log: LogFn,
) -> None:
    """Convert isolated vocals with rvc-python's ``RVCInference`` API."""

    try:
        from rvc_python.infer import RVCInference
    except ImportError as exc:
        raise RuntimeError(
            "未安装 rvc-python。请 pip install rvc-python，或在配置中填写 RVC 命令模板以使用外部 CLI。"
        ) from exc

    model = (system_config.music_cover_rvc_model_path or "").strip()
    if not model:
        raise RuntimeError("未配置 music_cover_rvc_model_path")
    index = (system_config.music_cover_rvc_index_path or "").strip()
    device = (system_config.music_cover_rvc_device or "cuda:0").strip() or "cuda:0"
    version = (system_config.music_cover_rvc_model_version or "v2").strip().lower()
    if version not in ("v1", "v2"):
        version = "v2"
    f0_method = (system_config.music_cover_rvc_f0_method or "rmvpe").strip().lower() or "rmvpe"
    pitch = float(system_config.music_cover_rvc_pitch)
    index_rate = float(system_config.music_cover_rvc_index_rate)
    filter_radius = int(system_config.music_cover_rvc_filter_radius)
    resample_sr = int(system_config.music_cover_rvc_resample_sr)
    rms_mix_rate = float(system_config.music_cover_rvc_rms_mix_rate)
    protect = float(system_config.music_cover_rvc_protect)

    output_wav.parent.mkdir(parents=True, exist_ok=True)
    in_path = str(input_vocals_wav.resolve())
    out_path = str(output_wav.resolve())

    rvc = RVCInference(device=device)
    load_fn = rvc.load_model
    load_sig = inspect.signature(load_fn)
    name_set = {name for name in load_sig.parameters if name != "self"}
    load_kw: dict = {}
    if "model_path" in name_set:
        load_kw["model_path"] = model
    elif "pth_path" in name_set:
        load_kw["pth_path"] = model
    elif "path" in name_set:
        load_kw["path"] = model
    else:
        non_self = [name for name in load_sig.parameters if name != "self"]
        if len(non_self) == 1:
            load_kw[non_self[0]] = model
        elif any(p.kind == inspect.Parameter.VAR_KEYWORD for p in load_sig.parameters.values()):
            load_kw["model_path"] = model
        else:
            raise RuntimeError("无法匹配 rvc-python load_model 参数，请检查库版本或使用 RVC 命令模板")

    for alias in ("index_path", "index", "index_file", "feature_index_path"):
        if alias in name_set and index:
            load_kw[alias] = index
    for alias in ("version", "model_version", "rvc_version"):
        if alias in name_set:
            load_kw[alias] = version

    log(
        f"rvc-python: load_model device={device} version={version} model={model}"
        + (f" index={index}" if index else "")
    )
    load_fn(**load_kw)

    infer_candidates = {
        "pitch": pitch,
        "f0_method": f0_method,
        "method": f0_method,
        "index_rate": index_rate,
        "filter_radius": filter_radius,
        "resample_sr": resample_sr if resample_sr > 0 else None,
        "rms_mix_rate": rms_mix_rate,
        "protect": protect,
        "version": version,
    }
    infer_candidates = {k: v for k, v in infer_candidates.items() if v is not None}
    infer_kw = _filter_kwargs_for_callable(rvc.infer_file, infer_candidates)
    log(f"rvc-python: infer_file → {out_path} kwargs={infer_kw!r}")
    rvc.infer_file(in_path, out_path, **infer_kw)


def run_rvc(
    system_config: SystemConfig,
    input_vocals_wav: Path,
    output_wav: Path,
    log: LogFn,
) -> None:
    """Convert vocals using configured external CLI template or rvc-python."""

    tpl = (system_config.music_cover_rvc_cmd_template or "").strip()
    model = (system_config.music_cover_rvc_model_path or "").strip()
    index = (system_config.music_cover_rvc_index_path or "").strip()
    if not model:
        raise RuntimeError("未配置 music_cover_rvc_model_path")
    output_wav.parent.mkdir(parents=True, exist_ok=True)
    if tpl:
        cmd = tpl.format(
            input_wav=str(input_vocals_wav.resolve()),
            output_wav=str(output_wav.resolve()),
            model_pth=model,
            index_file=index,
        )
        _run_shell(cmd, cwd=None, log=log)
        return
    run_rvc_with_rvc_python(system_config, input_vocals_wav, output_wav, log)


def mix_vocals_and_instrumental(
    vocals_wav: Path,
    instrumental_wav: Path,
    output_wav: Path,
    system_config: SystemConfig,
    log: LogFn,
) -> None:
    """Align sample rate/channels/duration and overlay converted vocals onto instrumental."""

    _apply_ffmpeg_path(system_config)
    from pydub import AudioSegment

    vocals = AudioSegment.from_file(str(vocals_wav))
    instrumental = AudioSegment.from_file(str(instrumental_wav))
    if instrumental.frame_rate != vocals.frame_rate:
        instrumental = instrumental.set_frame_rate(vocals.frame_rate)
    if instrumental.channels != vocals.channels:
        instrumental = instrumental.set_channels(vocals.channels)
    diff = len(instrumental) - len(vocals)
    if diff > 0:
        vocals = vocals + AudioSegment.silent(duration=diff)
    elif diff < 0:
        instrumental = instrumental + AudioSegment.silent(duration=-diff)
    mixed = instrumental.overlay(vocals)
    output_wav.parent.mkdir(parents=True, exist_ok=True)
    mixed.export(str(output_wav), format="wav")
    log(f"已合成: {output_wav}")
