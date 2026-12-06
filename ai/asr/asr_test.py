from pathlib import Path
import sys

current_script = Path(__file__).resolve()
project_root = current_script.parents[2]
print("project_root", project_root)
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

from config.config_manager import ConfigManager
from plugin_system.host import ensure_plugins_loaded

ensure_plugins_loaded(ConfigManager())

from ai.asr.asr_adapter import create_default_asr_adapter
from ai.asr.audio_input import LocalMicAudioInput
from ai.asr.decode_worker import PcmDecodeWorker


def asr_callback(text: str, is_partial: bool):
    """用于接收 ASR 识别结果的回调函数，用于实时更新命令行输出。"""
    sys.stdout.write(f"\r[识别中] {text}")
    sys.stdout.flush()
    if not is_partial:
        print(f"\n[识别完成] {text}")


def main():
    adapter = create_default_asr_adapter(asr_callback)
    runner = PcmDecodeWorker(adapter) if adapter.requires_decode_worker() else adapter
    mic = (
        LocalMicAudioInput(on_chunk=runner.feed_audio)
        if runner.accepts_audio_stream()
        else None
    )
    runner.start()
    if mic is not None:
        mic.start()
    try:
        input("按回车停止…\n")
    finally:
        if mic is not None:
            mic.stop()
        if isinstance(runner, PcmDecodeWorker):
            runner.close()
        else:
            runner.stop()


if __name__ == "__main__":
    main()
