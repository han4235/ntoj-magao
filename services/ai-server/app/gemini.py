"""Google Gemini via the OpenAI-compatible endpoint (AI Studio free tier)."""
from __future__ import annotations

import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

from app.cancel import CancelToken, JobCancelledError, open_cancellable

MODEL_ALIAS = 'gemini-flash'
LITE_MODEL_ALIAS = 'gemini-flash-lite'
SCREENSHOT_FALLBACK_MODEL = 'gemini-3.8-flash'
HOMEWORK_MODEL_ALIAS = 'gemini-homework-review'
GEMINI_MODELS = frozenset({MODEL_ALIAS, LITE_MODEL_ALIAS})
DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai'

# 主力阶梯：优先试最强的 3.8-flash → 失败切 3.6-flash → 429/503 再切 3-flash-preview 保底
DEFAULT_FLASH_MODEL = 'gemini-4-hydrogen'
FALLBACK_FLASH_MODELS = ('gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3-flash-preview')

# 轻量润色池：默认 3.5-flash-lite，限流时 3.1-flash-lite 兜底
DEFAULT_FLASH_LITE_MODEL = 'gemini-3.5-flash-lite'
FALLBACK_FLASH_LITE_MODELS = ('gemini-3.1-flash-lite',)

REQUEST_TIMEOUT_SECONDS = 180
RETRYABLE_HTTP_CODES = (404, 429, 500, 502, 503, 504)
MODEL_COOLDOWN_SECONDS = 300
_MODEL_COOLDOWN_UNTIL: dict[str, float] = {}
DEFAULT_HOMEWORK_MODEL = 'gemini-3.6-flash'
IMAGE_MODEL = 'gemini-nano-banana-2.1'
IMAGE_FALLBACKS = ('gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image')
REFINE_IMAGE_MODEL = 'gemini-3-pro-image'
NATIVE_BASE = 'https://generativelanguage.googleapis.com/v1beta'


def is_gemini_model(model: str) -> bool:
    return model in GEMINI_MODELS or model in (HOMEWORK_MODEL_ALIAS, SCREENSHOT_FALLBACK_MODEL)


KEY_SWITCH_HTTP_CODES = (401, 403, 429, 500, 502, 503, 504)


def _split_api_keys(raw: str) -> list[str]:
    return [part.strip() for part in re.split(r'[\s,;]+', raw or '') if part.strip()]


def gemini_api_keys() -> list[str]:
    """按优先级返回去重后的 Gemini API Key 列表（主 Key -> 环境变量备用 Key -> 持久化备用 Key 文件）。"""
    keys: list[str] = []
    seen: set[str] = set()

    def add_many(items: list[str]) -> None:
        for item in items:
            if item and item not in seen:
                seen.add(item)
                keys.append(item)

    for env_name in ('GEMINI_API_KEY', 'GEMINI_API_KEY_FALLBACK', 'GEMINI_FALLBACK_API_KEY', 'GEMINI_API_KEYS'):
        add_many(_split_api_keys(os.environ.get(env_name, '')))

    keys_file = os.environ.get('GEMINI_FALLBACK_KEYS_FILE', '').strip()
    if not keys_file:
        job_dir = os.environ.get('JOB_DATA_DIR', '').strip()
        if job_dir:
            keys_file = str(Path(job_dir) / 'gemini-fallback-keys.txt')
    if keys_file:
        try:
            text = Path(keys_file).read_text(encoding='utf-8')
        except OSError:
            text = ''
        for line in text.splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith('#'):
                continue
            add_many(_split_api_keys(stripped))
    return keys


def gemini_api_key() -> str:
    keys = gemini_api_keys()
    return keys[0] if keys else ''


def gemini_base_url() -> str:
    value = os.environ.get('GEMINI_API_BASE_URL', DEFAULT_BASE_URL).strip()
    return value or DEFAULT_BASE_URL


def resolve_gemini_api_model(model: str) -> str:
    if model == HOMEWORK_MODEL_ALIAS:
        value = os.environ.get('GEMINI_HOMEWORK_MODEL', DEFAULT_HOMEWORK_MODEL).strip()
        return value or DEFAULT_HOMEWORK_MODEL
    if model == MODEL_ALIAS:
        value = os.environ.get('GEMINI_FLASH_MODEL', DEFAULT_FLASH_MODEL).strip()
        return value or DEFAULT_FLASH_MODEL
    if model == LITE_MODEL_ALIAS:
        value = os.environ.get('GEMINI_FLASH_LITE_MODEL', DEFAULT_FLASH_LITE_MODEL).strip()
        return value or DEFAULT_FLASH_LITE_MODEL
    return model


def _mark_model_cooldown(api_model: str, seconds: float = MODEL_COOLDOWN_SECONDS) -> None:
    if seconds > 0:
        _MODEL_COOLDOWN_UNTIL[api_model] = time.monotonic() + seconds


def _clear_model_cooldown(api_model: str) -> None:
    _MODEL_COOLDOWN_UNTIL.pop(api_model, None)


def _prioritize_by_cooldown(candidates: list[str]) -> list[str]:
    now = time.monotonic()
    healthy: list[str] = []
    cooling: list[str] = []
    for m in candidates:
        until = _MODEL_COOLDOWN_UNTIL.get(m, 0.0)
        if until > now:
            cooling.append(m)
        else:
            if until:
                _MODEL_COOLDOWN_UNTIL.pop(m, None)
            healthy.append(m)
    return healthy + cooling


def resolve_gemini_candidate_chain(model: str) -> list[str]:
    """返回按优先级排列的候选模型列表（去重且保持顺序）。"""
    primary = resolve_gemini_api_model(model)
    chain = [primary]
    if model in (MODEL_ALIAS, HOMEWORK_MODEL_ALIAS):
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
    timeout: int | None = REQUEST_TIMEOUT_SECONDS,
    cancel_token: CancelToken | None = None,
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
    with open_cancellable(req, timeout=timeout, cancel_token=cancel_token) as resp:
        return json.loads(resp.read().decode())


class GeminiClient:
    def __init__(self, model: str = MODEL_ALIAS, cancel_token: CancelToken | None = None):
        self.model = model or MODEL_ALIAS
        self.cancel_token = cancel_token

    def configured(self) -> bool:
        return gemini_configured()

    def chat(self, messages: list[dict], model: str | None = None, timeout: int | None = None) -> str:
        keys = gemini_api_keys()
        if not keys:
            raise RuntimeError('未配置 GEMINI_API_KEY')
        use = model or self.model
        candidates = _prioritize_by_cooldown(resolve_gemini_candidate_chain(use))
        base = gemini_base_url().rstrip('/')
        last_err: Exception | None = None
        for idx, api_model in enumerate(candidates):
            has_next_model = idx + 1 < len(candidates)
            model_had_retryable_err = False
            for k_idx, key in enumerate(keys):
                if self.cancel_token:
                    self.cancel_token.raise_if_cancelled()
                has_next_key = k_idx + 1 < len(keys)
                try:
                    payload = _post_chat(
                        base,
                        key,
                        api_model,
                        messages,
                        None if timeout == 0 else (timeout or REQUEST_TIMEOUT_SECONDS),
                        cancel_token=self.cancel_token,
                    )
                    try:
                        content = payload['choices'][0]['message']['content']
                    except (KeyError, IndexError, TypeError):
                        content = None
                    if isinstance(content, str) and content.strip():
                        _clear_model_cooldown(api_model)
                        return content
                    last_err = RuntimeError(f'Gemini ({api_model}) 返回里没有文本')
                    if has_next_key:
                        continue
                    if use in (MODEL_ALIAS, HOMEWORK_MODEL_ALIAS) and has_next_model:
                        break
                    raise last_err
                except JobCancelledError:
                    raise
                except urllib.error.HTTPError as e:
                    detail = e.read().decode('utf-8', 'replace')[:300]
                    last_err = RuntimeError(f'Gemini ({api_model}) HTTP {e.code}: {detail}')
                    if e.code in KEY_SWITCH_HTTP_CODES and has_next_key:
                        continue
                    if e.code in RETRYABLE_HTTP_CODES:
                        model_had_retryable_err = True
                    # Flash 按候选顺序尝试，Lite 保留原有重试条件。
                    if has_next_model and (use in (MODEL_ALIAS, HOMEWORK_MODEL_ALIAS) or idx == 0 or e.code in RETRYABLE_HTTP_CODES):
                        break
                    raise last_err from e
                except (urllib.error.URLError, TimeoutError) as e:
                    if self.cancel_token and self.cancel_token.cancelled:
                        raise JobCancelledError('任务已取消') from e
                    if has_next_key:
                        continue
                    model_had_retryable_err = True
                    reason = getattr(e, 'reason', e)
                    last_err = RuntimeError(f'连不上 Gemini API ({api_model}): {reason}')
                    if has_next_model:
                        break
                    raise last_err from e
            if model_had_retryable_err:
                _mark_model_cooldown(api_model)
        raise last_err or RuntimeError('Gemini 调用失败')

    def generate_image(self, prompt: str, background: str = 'auto', timeout: int | None = None) -> bytes:
        if self.cancel_token:
            self.cancel_token.raise_if_cancelled()
        prompt = (prompt or '').strip()
        if not prompt:
            raise RuntimeError('配图提示不能为空')
        if not gemini_api_key():
            raise RuntimeError('未配置 GEMINI_API_KEY')
        if background == 'transparent':
            prompt += '\n透明背景，不要白底、方框或阴影。'
        limit = timeout or REQUEST_TIMEOUT_SECONDS
        draft, used = _generate_with_fallback([{'text': prompt}], limit, cancel_token=self.cancel_token)
        refine = '在这张图上精修：保持主体和构图，提高清晰度、边缘和细节。'
        if background == 'transparent':
            refine += '保持透明背景。'
        refine += f'原要求：{prompt}'
        encoded = base64.b64encode(draft).decode('ascii')
        parts = [
            {'text': refine},
            {'inline_data': {'mime_type': 'image/png', 'data': encoded}},
        ]
        refine_model = os.environ.get('GEMINI_IMAGE_REFINE_MODEL', REFINE_IMAGE_MODEL).strip() or REFINE_IMAGE_MODEL
        try:
            return _post_image(refine_model, parts, limit, cancel_token=self.cancel_token)
        except JobCancelledError:
            raise
        except RuntimeError:
            if refine_model == used:
                raise
            return _post_image(used, parts, limit, cancel_token=self.cancel_token)


def gemini_native_base() -> str:
    base = gemini_base_url().rstrip('/')
    if base.endswith('/openai'):
        return base[:-len('/openai')]
    return NATIVE_BASE


def image_bytes_from_payload(payload: dict) -> bytes:
    for candidate in payload.get('candidates') or []:
        content = candidate.get('content') if isinstance(candidate, dict) else None
        for part in (content or {}).get('parts') or []:
            if not isinstance(part, dict):
                continue
            inline = part.get('inlineData') or part.get('inline_data') or {}
            data = inline.get('data') if isinstance(inline, dict) else None
            if not isinstance(data, str) or not data:
                continue
            try:
                raw = base64.b64decode(data)
            except (ValueError, TypeError):
                continue
            if raw.startswith(b'\x89PNG\r\n\x1a\n'):
                return raw
    raise RuntimeError('Gemini 没有返回 PNG')


def _image_models() -> list[str]:
    primary = os.environ.get('GEMINI_IMAGE_MODEL', IMAGE_MODEL).strip() or IMAGE_MODEL
    models = [primary]
    for model in IMAGE_FALLBACKS:
        if model not in models:
            models.append(model)
    return models


def _generate_with_fallback(
    parts: list[dict],
    timeout: int,
    cancel_token: CancelToken | None = None,
) -> tuple[bytes, str]:
    last: Exception | None = None
    models = _image_models()
    for idx, model in enumerate(models):
        if cancel_token:
            cancel_token.raise_if_cancelled()
        try:
            return _post_image(model, parts, timeout, cancel_token=cancel_token), model
        except JobCancelledError:
            raise
        except RuntimeError as exc:
            last = exc
            code = getattr(exc, 'code', None)
            if code == 429:
                raise
            retry = idx + 1 < len(models) and (
                idx == 0 or code in RETRYABLE_HTTP_CODES or '没有返回 PNG' in str(exc)
            )
            if retry:
                continue
            raise
    raise last or RuntimeError('Gemini 出图失败')


def _post_image(
    model: str,
    parts: list[dict],
    timeout: int,
    cancel_token: CancelToken | None = None,
) -> bytes:
    keys = gemini_api_keys()
    if not keys:
        raise RuntimeError('未配置 GEMINI_API_KEY')
    body = json.dumps({
        'contents': [{'role': 'user', 'parts': parts}],
        'generationConfig': {'responseModalities': ['IMAGE']},
    }).encode()
    url = gemini_native_base().rstrip('/') + f'/models/{model}:generateContent'
    last_err: Exception | None = None
    for k_idx, key in enumerate(keys):
        has_next_key = k_idx + 1 < len(keys)
        request = urllib.request.Request(
            url,
            data=body,
            method='POST',
            headers={
                'x-goog-api-key': key,
                'Content-Type': 'application/json',
            },
        )
        try:
            with open_cancellable(request, timeout=timeout, cancel_token=cancel_token) as response:
                payload = json.loads(response.read().decode())
            return image_bytes_from_payload(payload)
        except JobCancelledError:
            raise
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode('utf-8', 'replace')[:200]
            if exc.code == 429:
                error = RuntimeError('Gemini 出图额度用完了，请等额度恢复或在 Google AI Studio 开通计费。')
            else:
                error = RuntimeError(f'Gemini ({model}) HTTP {exc.code}: {detail}')
            error.code = exc.code
            last_err = error
            if exc.code in KEY_SWITCH_HTTP_CODES and has_next_key:
                continue
            raise error from exc
        except (urllib.error.URLError, TimeoutError) as exc:
            if cancel_token and cancel_token.cancelled:
                raise JobCancelledError('任务已取消') from exc
            reason = getattr(exc, 'reason', exc)
            last_err = RuntimeError(f'连不上 Gemini API ({model}): {reason}')
            if has_next_key:
                continue
            raise last_err from exc
    raise last_err or RuntimeError('Gemini 出图失败')
