"""Route model calls to one-api or the ChatGPT subscription provider."""
import json
import os
import urllib.error
import urllib.request
from collections.abc import Callable

from app.cancel import CancelToken, JobCancelledError, open_cancellable
from app.gemini import SCREENSHOT_FALLBACK_MODEL, GeminiClient, is_gemini_model, resolve_gemini_api_model
from app.siwc import ChatGPTPlanClient, MODEL_ALIAS as CHATGPT_ALIAS, is_chatgpt_model

FALLBACK_MODELS = ('gpt-6-luna', 'deepseek-flash')


class LlmClient:
    def __init__(
        self,
        model: str = '',
        on_fallback: Callable[[str, str, str], None] | None = None,
        cancel_token: CancelToken | None = None,
    ):
        self.base = os.environ.get('LLM_BASE_URL', 'http://one-api:3000/v1').rstrip('/')
        self.key = os.environ.get('LLM_API_KEY', '')
        self.model = model or os.environ.get('LLM_MODEL', 'gpt-6-luna') or 'gpt-6-luna'
        self.on_fallback = on_fallback
        self.cancel_token = cancel_token
        self.chatgpt = (
            ChatGPTPlanClient(
                model=None if self.model == CHATGPT_ALIAS else self.model,
                cancel_token=cancel_token,
            )
            if is_chatgpt_model(self.model) else None
        )
        self.gemini = GeminiClient(self.model, cancel_token=cancel_token) if is_gemini_model(self.model) else None

    def configured(self) -> bool:
        return any(self._model_configured(model) for model in self._candidate_models(self.model))

    def _model_configured(self, model: str) -> bool:
        if is_chatgpt_model(model):
            client = self.chatgpt if model == self.model and self.chatgpt else ChatGPTPlanClient(
                model=None if model == CHATGPT_ALIAS else model,
            )
            return client.configured()
        if is_gemini_model(model):
            client = self.gemini if model == self.model and self.gemini else GeminiClient(model)
            return client.configured()
        return bool(self.key)

    @staticmethod
    def _candidate_models(model: str) -> list[str]:
        fallbacks = FALLBACK_MODELS
        if model == CHATGPT_ALIAS and os.environ.get('CHATGPT_PLAN_MODEL', '').strip() == 'gpt-6-luna':
            fallbacks = tuple(candidate for candidate in fallbacks if candidate != 'gpt-6-luna')
        return list(dict.fromkeys((model, *fallbacks)))

    def primary_model(self) -> str:
        if self.gemini:
            return resolve_gemini_api_model(self.model)
        if self.chatgpt:
            return self.chatgpt.model
        return self.model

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
            'primaryModel': self.primary_model(),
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

    def chat_screenshot(self, messages: list[dict], model: str) -> str:
        candidates = list(dict.fromkeys((model, SCREENSHOT_FALLBACK_MODEL, 'deepseek-flash')))
        return self._chat_candidates(messages, candidates)

    def chat(self, messages: list[dict], model: str | None = None, timeout: int | None = None) -> str:
        return self._chat_candidates(messages, self._candidate_models(model or self.model), timeout)

    def _chat_candidates(self, messages: list[dict], candidates: list[str], timeout: int | None = None) -> str:
        errors: list[tuple[str, Exception]] = []
        for index, use in enumerate(candidates):
            if self.cancel_token:
                self.cancel_token.raise_if_cancelled()
            try:
                result = self._chat_with_model(messages, use, timeout)
                if not isinstance(result, str) or not result.strip():
                    raise RuntimeError(f'{use} 返回内容为空')
                return result
            except JobCancelledError:
                raise
            except (RuntimeError, urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
                if self.cancel_token and self.cancel_token.cancelled:
                    raise JobCancelledError('任务已取消') from exc
                errors.append((use, exc))
                if index + 1 >= len(candidates):
                    break
                next_model = candidates[index + 1]
                if self.on_fallback:
                    try:
                        self.on_fallback(use, next_model, str(exc)[:240])
                    except Exception:
                        pass
        if len(errors) == 1:
            raise errors[0][1]
        detail = '；'.join(f'{name}: {str(error)[:300]}' for name, error in errors)
        raise RuntimeError(f'所有候选模型均调用失败（{len(errors)} 个）：{detail}') from errors[-1][1]

    def _chat_with_model(self, messages: list[dict], use: str, timeout: int | None = None) -> str:
        if self.cancel_token:
            self.cancel_token.raise_if_cancelled()
        if is_chatgpt_model(use):
            client = self.chatgpt
            if use == CHATGPT_ALIAS:
                client = client if self.model == CHATGPT_ALIAS else ChatGPTPlanClient(cancel_token=self.cancel_token)
            elif client is None or client.model != use:
                client = ChatGPTPlanClient(model=use, cancel_token=self.cancel_token)
            return client.chat(messages, timeout=timeout)
        if is_gemini_model(use):
            client = self.gemini
            if client is None or client.model != use:
                client = GeminiClient(use, cancel_token=self.cancel_token)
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
            with open_cancellable(
                req,
                timeout=None if timeout == 0 else (timeout or 120),
                cancel_token=self.cancel_token,
            ) as resp:
                payload = json.loads(resp.read().decode())
        except JobCancelledError:
            raise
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
        if self.cancel_token:
            self.cancel_token.raise_if_cancelled()
        use = model or self.model
        if not is_gemini_model(use):
            raise RuntimeError('配图使用 Gemini')
        client = self.gemini
        if client is None or client.model != use:
            client = GeminiClient(use, cancel_token=self.cancel_token)
        return client.generate_image(prompt, background=background)
