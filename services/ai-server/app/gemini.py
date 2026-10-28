"""Google Gemini via the OpenAI-compatible endpoint (AI Studio free tier)."""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

MODEL_ALIAS = 'gemini-flash'
LITE_MODEL_ALIAS = 'gemini-flash-lite'
GEMINI_MODELS = frozenset({MODEL_ALIAS, LITE_MODEL_ALIAS})
DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai'

# 主力阶梯：优先试最强的 3.8-flash → 失败切 3.6-flash → 429/503 再切 3-flash-preview 保底
DEFAULT_FLASH_MODEL = 'gemini-3.8-flash'
FALLBACK_FLASH_MODELS = ('gemini-3.6-flash', 'gemini-3-flash-preview')

# 轻量润色池：默认 3.5-flash-lite，限流时 3.1-flash-lite 兜底
DEFAULT_FLASH_LITE_MODEL = 'gemini-3.5-flash-lite'
FALLBACK_FLASH_LITE_MODELS = ('gemini-3.1-flash-lite',)

REQUEST_TIMEOUT_SECONDS = 180
RETRYABLE_HTTP_CODES = (404, 429, 500, 502, 503, 504)


def is_gemini_model(model: str) -> bool:
    return model in GEMINI_MODELS


def gemini_api_key() -> str:
    return os.environ.get('GEMINI_API_KEY', '').strip()


def gemini_base_url() -> str:
    value = os.environ.get('GEMINI_API_BASE_URL', DEFAULT_BASE_URL).strip()
    return value or DEFAULT_BASE_URL


def resolve_gemini_api_model(model: str) -> str:
    if model == MODEL_ALIAS:
        value = os.environ.get('GEMINI_FLASH_MODEL', DEFAULT_FLASH_MODEL).strip()
        return value or DEFAULT_FLASH_MODEL
    if model == LITE_MODEL_ALIAS:
        value = os.environ.get('GEMINI_FLASH_LITE_MODEL', DEFAULT_FLASH_LITE_MODEL).strip()
        return value or DEFAULT_FLASH_LITE_MODEL
    return model


def resolve_gemini_candidate_chain(model: str) -> list[str]:
    """返回按优先级排列的候选模型列表（去重且保持顺序）。"""
    primary = resolve_gemini_api_model(model)
    chain = [primary]
    if model == MODEL_ALIAS:
        for m in FALLBACK_FLASH_MODELS:
            if m not in chain:
                chain.append(m)
    elif model == LITE_MODEL_ALIAS:
        for m in FALLBACK_FLASH_LITE_MODELS:
            if m not in chain:
                chain.append(m)
    return chain


def gemini_configured() -> bool:
    return bool(gemini_api_key())


def _post_chat(
    base: str,
    key: str,
    api_model: str,
    messages: list[dict],
    timeout: int = REQUEST_TIMEOUT_SECONDS,
) -> dict:
    body = json.dumps({
        'model': api_model,
        'messages': messages,
        'temperature': 0,
    }).encode()
    req = urllib.request.Request(
        base + '/chat/completions',
        data=body,
        method='POST',
        headers={
            'Authorization': 'Bearer ' + key,
            'Content-Type': 'application/json',
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode())


class GeminiClient:
    def __init__(self, model: str = MODEL_ALIAS):
        self.model = model or MODEL_ALIAS

    def configured(self) -> bool:
        return gemini_configured()

    def chat(self, messages: list[dict], model: str | None = None) -> str:
        key = gemini_api_key()
        if not key:
            raise RuntimeError('未配置 GEMINI_API_KEY')
        use = model or self.model
        candidates = resolve_gemini_candidate_chain(use)
        base = gemini_base_url().rstrip('/')
        last_err: Exception | None = None
        payload: dict | None = None
        for idx, api_model in enumerate(candidates):
            has_next = idx + 1 < len(candidates)
            try:
                payload = _post_chat(base, key, api_model, messages)
                break
            except urllib.error.HTTPError as e:
                detail = e.read().decode('utf-8', 'replace')[:300]
                last_err = RuntimeError(f'Gemini ({api_model}) HTTP {e.code}: {detail}')
                # 首选 gemini-3.8-flash 失败，或后续候选遇 429/503 等可重试状态码时，继续切下一级
                if has_next and (idx == 0 or e.code in RETRYABLE_HTTP_CODES):
                    continue
                raise last_err from e
            except (urllib.error.URLError, TimeoutError) as e:
                reason = getattr(e, 'reason', e)
                last_err = RuntimeError(f'连不上 Gemini API ({api_model}): {reason}')
                if has_next:
                    continue
                raise last_err from e
        if payload is None:
            raise last_err or RuntimeError('Gemini 调用失败')
        try:
            return payload['choices'][0]['message']['content']
        except (KeyError, IndexError, TypeError) as e:
            raise RuntimeError('Gemini 返回里没有文本') from e
