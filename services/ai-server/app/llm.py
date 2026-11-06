"""Route model calls to one-api or the ChatGPT subscription provider."""
import json
import os
import urllib.error
import urllib.request

from app.gemini import GeminiClient, MODEL_ALIAS as GEMINI_ALIAS, is_gemini_model
from app.siwc import ChatGPTPlanClient, MODEL_ALIAS as CHATGPT_ALIAS, is_chatgpt_model


class LlmClient:
    def __init__(self, model: str = ''):
        self.base = os.environ.get('LLM_BASE_URL', 'http://one-api:3000/v1').rstrip('/')
        self.key = os.environ.get('LLM_API_KEY', '')
        self.model = model or os.environ.get('LLM_MODEL', GEMINI_ALIAS) or GEMINI_ALIAS
        self.chatgpt = (
            ChatGPTPlanClient(model=None if self.model == CHATGPT_ALIAS else self.model)
            if is_chatgpt_model(self.model) else None
        )
        self.gemini = GeminiClient(self.model) if is_gemini_model(self.model) else None

    def configured(self) -> bool:
        if self.chatgpt:
            return self.chatgpt.configured()
        if self.gemini:
            return self.gemini.configured()
        return bool(self.key)

    def status(self) -> dict:
        if self.chatgpt:
            provider = 'chatgpt-plan'
        elif self.gemini:
            provider = 'gemini'
        else:
            provider = 'openai-compatible'
        return {
            'configured': self.configured(),
            'reachable': self.reachable(),
            'model': self.model,
            'provider': provider,
        }

    def reachable(self) -> bool:
        if self.chatgpt:
            return self.chatgpt.configured()
        if self.gemini:
            return self.gemini.configured()
        if 'api.deepseek.com' in self.base:
            return self.configured()
        origin = self.base
        if origin.endswith('/v1'):
            origin = origin[:-3]
        req = urllib.request.Request(origin + '/api/status', method='GET')
        try:
            with urllib.request.urlopen(req, timeout=3) as resp:
                return 200 <= resp.status < 300
        except Exception:
            return False

    def chat(self, messages: list[dict], model: str | None = None, timeout: int | None = None) -> str:
        use = model or self.model
        if is_chatgpt_model(use):
            client = self.chatgpt
            if use == CHATGPT_ALIAS:
                client = client if self.model == CHATGPT_ALIAS else ChatGPTPlanClient()
            elif client is None or client.model != use:
                client = ChatGPTPlanClient(model=use)
            return client.chat(messages, timeout=timeout)
        if is_gemini_model(use):
            client = self.gemini
            if client is None or client.model != use:
                client = GeminiClient(use)
            return client.chat(messages, model=use, timeout=timeout)
        if not self.key:
            raise RuntimeError('未配置 LLM_API_KEY')
        if not use:
            raise RuntimeError('未配置 LLM_MODEL，先在 one-api 里添加渠道')
        body = json.dumps({
            'model': use,
            'messages': messages,
            'temperature': 0,
        }).encode()
        req = urllib.request.Request(
            self.base + '/chat/completions',
            data=body,
            method='POST',
            headers={
                'Authorization': 'Bearer ' + self.key,
                'Content-Type': 'application/json',
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=None if timeout == 0 else (timeout or 120)) as resp:
                payload = json.loads(resp.read().decode())
        except urllib.error.HTTPError as e:
            detail = e.read().decode('utf-8', 'replace')[:300]
            raise RuntimeError(f'one-api HTTP {e.code}: {detail}') from e
        except urllib.error.URLError as e:
            raise RuntimeError(f'连不上 one-api: {e.reason}') from e
        try:
            return payload['choices'][0]['message']['content']
        except (KeyError, IndexError, TypeError) as e:
            raise RuntimeError('one-api 返回里没有文本') from e

    def image(self, prompt: str, model: str | None = None, image_model: str = '', background: str = 'auto') -> bytes:
        use = model or self.model
        if not is_gemini_model(use):
            raise RuntimeError('配图使用 Gemini')
        client = self.gemini
        if client is None or client.model != use:
            client = GeminiClient(use)
        return client.generate_image(prompt, background=background)
