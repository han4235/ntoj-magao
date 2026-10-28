"""Server-side Sign in with ChatGPT credentials and Responses API client."""
from __future__ import annotations

import base64
import fcntl
import json
import os
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken

AUTH_ISSUER = 'https://auth.openai.com'
TOKEN_URL = AUTH_ISSUER + '/api/accounts/oauth/token'
RESOURCE = 'https://api.openai.com/v1'
RESPONSES_URL = RESOURCE + '/responses'
MODELS_URL = RESOURCE + '/models'
PLAN_SCOPE = 'chatgpt.tokens.use.direct'
MODEL_ALIAS = 'chatgpt-plan'
CHATGPT_PLAN_MODELS = frozenset({'gpt-6-luna'})
REFRESH_MARGIN_SECONDS = 90
REQUEST_TIMEOUT_SECONDS = 180


def is_chatgpt_model(model: str) -> bool:
    return model == MODEL_ALIAS or model in CHATGPT_PLAN_MODELS


class SIWCError(RuntimeError):
    """A safe-to-display SIWC configuration or request error."""


class SIWCUnauthorized(SIWCError):
    """The access token was rejected before a request started streaming."""


def encryption_key() -> bytes:
    value = os.environ.get('CHATGPT_SIWC_ENCRYPTION_KEY', '').strip()
    if not value:
        raise SIWCError('未配置 CHATGPT_SIWC_ENCRYPTION_KEY')
    try:
        Fernet(value.encode('ascii'))
    except (ValueError, UnicodeEncodeError) as exc:
        raise SIWCError('CHATGPT_SIWC_ENCRYPTION_KEY 格式无效') from exc
    return value.encode('ascii')


class CredentialStore:
    def __init__(self, path: str | Path | None = None):
        default = Path(os.environ.get('JOB_DATA_DIR', '/tmp/ai-jobs')) / 'siwc' / 'credentials.fernet'
        configured_path = os.environ.get('CHATGPT_SIWC_CREDENTIALS_FILE', '').strip()
        self.path = Path(path or configured_path or default)

    @property
    def configured(self) -> bool:
        return self.path.is_file() and bool(os.environ.get('CHATGPT_SIWC_ENCRYPTION_KEY', '').strip())

    @contextmanager
    def locked(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        lock_path = self.path.with_suffix(self.path.suffix + '.lock')
        fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
        try:
            os.fchmod(fd, 0o600)
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)

    def _read_unlocked(self) -> dict:
        if not self.path.is_file():
            raise SIWCError('尚未导入 ChatGPT 订阅授权凭证')
        try:
            raw = Fernet(encryption_key()).decrypt(self.path.read_bytes())
            record = json.loads(raw.decode('utf-8'))
        except InvalidToken as exc:
            raise SIWCError('ChatGPT 授权凭证无法解密，请检查加密密钥') from exc
        except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise SIWCError('ChatGPT 授权凭证文件无效') from exc
        if not isinstance(record, dict):
            raise SIWCError('ChatGPT 授权凭证格式无效')
        required = ('client_id', 'host_id', 'access_token', 'refresh_token')
        if any(not isinstance(record.get(key), str) or not record[key] for key in required):
            raise SIWCError('ChatGPT 授权凭证缺少必要字段，请重新登录')
        if record['client_id'] == 'dynamic_agent_client':
            raise SIWCError('ChatGPT 凭证未完成客户端注册，请重新登录')
        scopes = record.get('scopes')
        if not isinstance(scopes, list) or any(not isinstance(scope, str) for scope in scopes):
            raise SIWCError('ChatGPT 授权凭证的 scopes 格式无效')
        if PLAN_SCOPE not in scopes:
            raise SIWCError('ChatGPT 授权未包含套餐用量权限，请重新登录并同意授权')
        return record

    def _write_unlocked(self, record: dict) -> None:
        token = Fernet(encryption_key()).encrypt(
            json.dumps(record, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        )
        fd, temp_name = tempfile.mkstemp(prefix='.credentials-', dir=self.path.parent)
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, 'wb') as stream:
                stream.write(token)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temp_name, self.path)
            os.chmod(self.path, 0o600)
        finally:
            try:
                os.unlink(temp_name)
            except FileNotFoundError:
                pass

    def save(self, record: dict) -> None:
        with self.locked():
            self._write_unlocked(record)

    def access_token(self, force_refresh: bool = False) -> str:
        with self.locked():
            record = self._read_unlocked()
            try:
                expires_at = float(record.get('expires_at', 0))
            except (TypeError, ValueError):
                expires_at = 0
            if not force_refresh and expires_at > time.time() + REFRESH_MARGIN_SECONDS:
                return record['access_token']
            self._refresh_unlocked(record)
            return record['access_token']

    def _refresh_unlocked(self, record: dict) -> None:
        data = urllib.parse.urlencode({
            'grant_type': 'refresh_token',
            'client_id': record['client_id'],
            'refresh_token': record['refresh_token'],
            'resource': RESOURCE,
        }).encode('ascii')
        request = urllib.request.Request(
            TOKEN_URL,
            data=data,
            headers={'Content-Type': 'application/x-www-form-urlencoded'},
            method='POST',
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                payload = json.loads(response.read().decode('utf-8'))
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 401):
                raise SIWCUnauthorized('ChatGPT 授权已失效，请重新登录并导入凭证') from exc
            raise SIWCError(f'ChatGPT 令牌刷新失败（HTTP {exc.code}）') from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise SIWCError(f'ChatGPT 令牌刷新网络失败（{type(exc).__name__}）') from exc
        except (ValueError, json.JSONDecodeError) as exc:
            raise SIWCError('ChatGPT 令牌刷新返回无效数据') from exc
        if not isinstance(payload, dict):
            raise SIWCError('ChatGPT 令牌刷新返回格式无效')
        access = payload.get('access_token')
        refresh = payload.get('refresh_token')
        lifetime = payload.get('expires_in')
        if not isinstance(access, str) or not access:
            raise SIWCError('ChatGPT 刷新结果缺少 access_token')
        if not isinstance(refresh, str) or not refresh:
            raise SIWCError('ChatGPT 刷新结果缺少轮换后的 refresh_token')
        if type(lifetime) is not int or lifetime <= 0:
            raise SIWCError('ChatGPT 刷新结果缺少有效 expires_in')
        if str(payload.get('token_type', '')).lower() != 'bearer':
            raise SIWCError('ChatGPT 返回了不支持的令牌类型')
        scope = payload.get('scope')
        if scope is not None:
            if not isinstance(scope, str):
                raise SIWCError('ChatGPT 刷新结果的 scope 格式无效')
            scopes = scope.split()
            if PLAN_SCOPE not in scopes:
                raise SIWCError('ChatGPT 刷新后的授权不再包含套餐用量权限')
            record['scopes'] = scopes
        record.update(
            access_token=access,
            refresh_token=refresh,
            expires_at=time.time() + lifetime,
            token_type='Bearer',
        )
        if isinstance(payload.get('id_token'), str) and payload['id_token']:
            record['id_token'] = payload['id_token']
        self._write_unlocked(record)


class ChatGPTPlanClient:
    def __init__(self, store: CredentialStore | None = None, model: str | None = None):
        self.store = store or CredentialStore()
        self.model = (model or os.environ.get('CHATGPT_PLAN_MODEL', '')).strip()
        self.reasoning_effort = (
            os.environ.get('CHATGPT_PLAN_REASONING_EFFORT', 'high').strip() or 'high'
        )

    def configured(self) -> bool:
        return self.store.configured and bool(self.model)

    def list_models(self) -> list[dict]:
        token = self.store.access_token()
        request = urllib.request.Request(
            MODELS_URL,
            headers={'Authorization': f'Bearer {token}'},
            method='GET',
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                payload = json.loads(response.read().decode('utf-8'))
        except urllib.error.HTTPError as exc:
            if exc.code == 401:
                token = self.store.access_token(force_refresh=True)
                request = urllib.request.Request(
                    MODELS_URL,
                    headers={'Authorization': f'Bearer {token}'},
                    method='GET',
                )
                try:
                    with urllib.request.urlopen(request, timeout=30) as response:
                        payload = json.loads(response.read().decode('utf-8'))
                except urllib.error.HTTPError as retry:
                    raise SIWCError(f'ChatGPT 模型列表请求失败（HTTP {retry.code}）') from retry
            else:
                raise SIWCError(f'ChatGPT 模型列表请求失败（HTTP {exc.code}）') from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise SIWCError(f'ChatGPT 模型列表网络失败（{type(exc).__name__}）') from exc
        except (ValueError, json.JSONDecodeError) as exc:
            raise SIWCError('ChatGPT 模型列表返回无效数据') from exc
        rows = payload.get('models') if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            raise SIWCError('ChatGPT 模型列表缺少 models')
        return [
            {'slug': str(row['slug']), 'display_name': str(row.get('display_name') or row['slug'])}
            for row in rows
            if isinstance(row, dict) and row.get('visibility') == 'list' and row.get('slug')
        ]

    def chat(self, messages: list[dict]) -> str:
        if not self.model:
            raise SIWCError('未配置 CHATGPT_PLAN_MODEL，请先查看账户可用模型并设置')
        token = self.store.access_token()
        try:
            return self._responses(messages, token)
        except SIWCUnauthorized:
            token = self.store.access_token(force_refresh=True)
            return self._responses(messages, token)

    def _responses(self, messages: list[dict], token: str) -> str:
        instructions, input_items = _to_responses_input(messages)
        body = {
            'model': self.model,
            'input': input_items,
            'store': False,
            'stream': True,
            'reasoning': {'effort': self.reasoning_effort},
        }
        if instructions:
            body['instructions'] = instructions
        request = urllib.request.Request(
            RESPONSES_URL,
            data=json.dumps(body, ensure_ascii=False).encode('utf-8'),
            headers={
                'Authorization': f'Bearer {token}',
                'Content-Type': 'application/json',
                'Accept': 'text/event-stream',
            },
            method='POST',
        )
        try:
            with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
                return _read_response_stream(response)
        except urllib.error.HTTPError as exc:
            if exc.code == 401:
                raise SIWCUnauthorized('ChatGPT access token 被拒绝') from exc
            code = _http_error_code(exc)
            if code:
                raise SIWCError(f'ChatGPT Responses API 请求失败（{code}）') from exc
            raise SIWCError(f'ChatGPT Responses API 请求失败（HTTP {exc.code}）') from exc
        except SIWCError:
            raise
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise SIWCError(f'ChatGPT Responses API 网络失败（{type(exc).__name__}）') from exc


def _to_responses_input(messages: list[dict]) -> tuple[str, list[dict]]:
    instructions: list[str] = []
    result: list[dict] = []
    for message in messages:
        if not isinstance(message, dict):
            raise SIWCError('ChatGPT 请求消息格式无效')
        role = message.get('role')
        content = message.get('content')
        if role in ('system', 'developer'):
            text = _message_text(content)
            if text:
                instructions.append(text)
            continue
        if role not in ('user', 'assistant'):
            raise SIWCError(f'ChatGPT Responses API 不支持消息角色：{role}')
        if isinstance(content, str):
            converted = content
        elif isinstance(content, list):
            converted = []
            for item in content:
                if not isinstance(item, dict):
                    raise SIWCError('ChatGPT 多模态消息格式无效')
                kind = item.get('type')
                if kind in ('text', 'input_text'):
                    converted.append({'type': 'input_text', 'text': str(item.get('text') or '')})
                elif kind in ('image_url', 'input_image'):
                    image = item.get('image_url')
                    if isinstance(image, dict):
                        image_url = image.get('url')
                        detail = image.get('detail', 'auto')
                    else:
                        image_url = image
                        detail = 'auto'
                    if not isinstance(image_url, str) or not image_url:
                        raise SIWCError('ChatGPT 图片消息缺少 image_url')
                    converted.append({
                        'type': 'input_image',
                        'image_url': image_url,
                        'detail': detail,
                    })
                else:
                    raise SIWCError(f'ChatGPT Responses API 不支持消息内容类型：{kind}')
        else:
            raise SIWCError('ChatGPT 消息 content 必须是字符串或数组')
        result.append({'role': role, 'content': converted})
    if not result:
        raise SIWCError('ChatGPT 请求没有可发送的 user/assistant 消息')
    return '\n\n'.join(instructions), result


def _message_text(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return '\n'.join(
            str(item.get('text') or '')
            for item in content
            if isinstance(item, dict) and item.get('type') in ('text', 'input_text')
        )
    raise SIWCError('ChatGPT system/developer content 格式无效')


def _http_error_code(exc: urllib.error.HTTPError) -> str:
    try:
        payload = json.loads(exc.read().decode('utf-8', 'replace'))
        error = payload.get('error', {}) if isinstance(payload, dict) else {}
        return str(error.get('code') or error.get('type') or '')
    except (ValueError, AttributeError):
        return ''


def _read_response_stream(response) -> str:
    parts: list[str] = []
    completed = False
    for raw_line in response:
        line = raw_line.decode('utf-8', 'replace').strip()
        if not line.startswith('data:'):
            continue
        data = line[5:].strip()
        if not data or data == '[DONE]':
            continue
        try:
            event = json.loads(data)
        except json.JSONDecodeError as exc:
            raise SIWCError('ChatGPT Responses API 返回无效 SSE 数据') from exc
        if not isinstance(event, dict):
            continue
        kind = event.get('type')
        if kind == 'response.output_text.delta':
            parts.append(str(event.get('delta') or ''))
        elif kind in ('response.failed', 'response.incomplete', 'error'):
            response_data = event.get('response') or {}
            error = response_data.get('error') or event.get('error') or {}
            code = error.get('code') or error.get('type') or kind
            raise SIWCError(f'ChatGPT Responses API 未完成（{code}）')
        elif kind == 'response.completed':
            completed = True
    if not completed:
        raise SIWCError('ChatGPT Responses API 流中断，未收到 response.completed')
    text = ''.join(parts)
    if not text:
        raise SIWCError('ChatGPT Responses API 完成但没有文本输出')
    return text
