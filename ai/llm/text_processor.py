import re
import requests
from html.parser import HTMLParser

name_map = {
}

DEFAULT_TRANSLATE_TIMEOUT = (5, 10)

# A task or question ID such as ``at_59a99daf261b4b839ee89556c2762d3b`` (prefix + uuid4 hex),
# with the backticks a model may put around it.
_MACHINE_ID_RE = re.compile(r'`?\b[a-z]{1,8}_[0-9a-f]{32}\b`?')


class _PlainTextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []

    def handle_data(self, data: str) -> None:
        self.parts.append(data)

class TextProcessor:
    """独立的文本处理工具类"""
    def __init__(self, pronunciation_map=None):
        self.pronunciation_map = pronunciation_map

    def decide_language(self, text: str) -> str:
        """根据文本内容判断语言（日语、中文、英语）"""
        if re.search(r'[\u3040-\u309F\u30A0-\u30FF]', text):
            return 'ja'
        if re.search(r'[\u4e00-\u9fa5]', text):
            return 'zh'
        if re.search(r'[a-zA-Z]', text):
            return 'en'
        return 'ja'

    # deprecated
    def get_emotion_from_text(self, text):
        """从文本中提取情感状态，例如回复里开头的{emotion: NEUTRAL}"""
        pattern = r'^\(emotion:\s*(NEUTRAL|HAPPY|ANGRY|SAD|SURPRISED|SLEEPY|RELAXED)\)'
        match = re.search(pattern, text)
        if match:
            return match.group(1)  # 提取捕获组内容，如 "HAPPY"
        else:
            return 'NEUTRAL'

    # deprecated
    def html_to_plain_qt(self, html):
        """Convert rich text without importing the retired Qt UI runtime."""
        parser = _PlainTextParser()
        parser.feed(str(html or ""))
        parser.close()
        return "".join(parser.parts)

    def remove_parentheses(self, text):
        """移除所有动作描写，以及任务号这类机器编号（这些不念）"""
        text = re.sub(r'\([^()]*\)', '', text)
        text = re.sub(r'（[^（）]*）', '', text)  # 处理中文括号（逐对删除，两对括号之间的台词要保留）
        text = re.sub(r'\*.*?\*', '', text, flags=re.DOTALL)
        text = _MACHINE_ID_RE.sub('', text)
        return text.strip()

    # use replace_names instead of this
    def replace_watashi(self, text):
        '''把watashi 换为boku'''
        replacements = {
            r'私(?!り)': '僕',      # 汉字「私」但不匹配「私立」
            r'わたし': 'ぼく',       # 平假名
            r'ワタシ': 'ボク'        # 片假名
        }
        for pattern, repl in replacements.items():
            text = re.sub(pattern, repl, text)
        return text

    def replace_names(self, text):
        """替换文本中的角色名为对应的日语名"""
        mapping = name_map if self.pronunciation_map is None else self.pronunciation_map
        for name, japanese_name in mapping.items():
            text = text.replace(name, japanese_name)
        return text

    def libre_translate(self, text, source='zh', target='ja', *, timeout=DEFAULT_TRANSLATE_TIMEOUT):
        '''使用LibreTranslate API进行翻译'''
        url = "https://api.mymemory.translated.net/get"
        params = {
            "q": text,
            "langpair": f"{source}|{target}"
        }
        response = requests.get(url, params=params, timeout=timeout)
        response.raise_for_status()
        payload = response.json()
        translated = (
            payload.get("responseData", {}).get("translatedText")
            if isinstance(payload, dict)
            else None
        )
        if not isinstance(translated, str) or not translated.strip():
            raise ValueError("Translation response missing translatedText")
        return translated

    def preprocess_for_tts(self, text):
        """文本预处理流程：移除括号 -> 去除富文本 -> 翻译 -> 替换人称"""
        text = self.remove_parentheses(text)
        text = self.html_to_plain_qt(text)
        language = self.decide_language(text)
        text = self.libre_translate(text, source=language, target='ja')
        return self.replace_watashi(text)
