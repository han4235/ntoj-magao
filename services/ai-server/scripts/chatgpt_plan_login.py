#!/usr/bin/env python3
"""Authorize a ChatGPT plan account locally and save encrypted VM credentials."""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import jwt

from app.siwc import (
    AUTH_ISSUER,
    PLAN_SCOPE,
    RESOURCE,
    TOKEN_URL,
    CredentialStore,
    SIWCError,
)

APP_NAME = 'Magao OJ AI Server'
SCOPES = f'openid profile email offline_access resource.invoke {PLAN_SCOPE}'
CALLBACK_PATH = '/auth/callback'


def _receive_code(host_id: str, timeout: int = 300) -> tuple[str, str, str, str, str]:
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode('ascii')).digest()
    ).rstrip(b'=').decode('ascii')
    result: dict[str, list[str]] = {}
    expected_state = state

    class CallbackHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            return

        def do_GET(self):
            parsed = urllib.parse.urlsplit(self.path)
            if parsed.path != CALLBACK_PATH:
                self.send_error(404)
                return
            query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
            returned_state = query.get('state', [])
            if len(returned_state) != 1 or not hmac.compare_digest(returned_state[0], expected_state):
                self.send_error(400, 'Authorization state mismatch')
                return
            result.update(query)
            body = '授权回调已收到，请回到终端查看验证结果。'.encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with HTTPServer(('127.0.0.1', 0), CallbackHandler) as server:
        server.timeout = 1
        callback = f'http://127.0.0.1:{server.server_port}{CALLBACK_PATH}'
        params = {
            'client_id': 'dynamic_agent_client',
            'ext_agent_host_id': host_id,
            'agent_name_hint': APP_NAME,
            'response_type': 'code',
            'redirect_uri': callback,
            'scope': SCOPES,
            'resource': RESOURCE,
            'state': state,
            'nonce': nonce,
            'code_challenge_method': 'S256',
            'code_challenge': challenge,
        }
        url = AUTH_ISSUER + '/api/accounts/authorize?' + urllib.parse.urlencode(params)
        print('正在打开 ChatGPT 授权页面。请确认应用名称和套餐用量权限。')
        webbrowser.open(url)
        deadline = time.monotonic() + timeout
        while not result and time.monotonic() < deadline:
            server.handle_request()

    if not result:
        raise SIWCError('等待 ChatGPT 登录回调超时')
    if result.get('error'):
        raise SIWCError('ChatGPT 登录未完成或授权被拒绝')
    code = result.get('code', [])
    clients = result.get('client_id', [])
    if len(code) != 1 or not code[0] or len(clients) != 1 or not clients[0]:
        raise SIWCError('授权回调缺少 code 或注册后的 client_id')
    if clients[0] == 'dynamic_agent_client':
        raise SIWCError('ChatGPT 没有返回正式 client_id，注册未完成')
    return code[0], clients[0], callback, verifier, nonce


def _post_form(url: str, fields: dict[str, str]) -> dict:
    request = urllib.request.Request(
        url,
        data=urllib.parse.urlencode(fields).encode('ascii'),
        headers={'Content-Type': 'application/x-www-form-urlencoded'},
        method='POST',
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.loads(response.read().decode('utf-8'))
    except urllib.error.HTTPError as exc:
        raise SIWCError(f'ChatGPT OAuth 请求失败（HTTP {exc.code}）') from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise SIWCError(f'ChatGPT OAuth 网络请求失败（{type(exc).__name__}）') from exc
    except (ValueError, json.JSONDecodeError) as exc:
        raise SIWCError('ChatGPT OAuth 返回无效数据') from exc
    if not isinstance(payload, dict):
        raise SIWCError('ChatGPT OAuth 返回格式无效')
    return payload


def _verify_identity(token: str, client_id: str, nonce: str) -> dict:
    try:
        with urllib.request.urlopen(AUTH_ISSUER + '/.well-known/jwks.json', timeout=20) as response:
            jwks = json.loads(response.read().decode('utf-8'))
        header = jwt.get_unverified_header(token)
        if header.get('alg') != 'RS256':
            raise SIWCError('ChatGPT ID token 使用了不支持的签名算法')
        matching = [
            key for key in jwt.PyJWKSet.from_dict(jwks).keys
            if key.key_id == header.get('kid')
        ]
        if len(matching) != 1:
            raise SIWCError('无法验证 ChatGPT ID token 签名')
        identity = jwt.decode(
            token,
            matching[0].key,
            algorithms=['RS256'],
            audience=client_id,
            issuer=AUTH_ISSUER,
            options={'require': ['exp', 'iat', 'iss', 'aud', 'sub', 'nonce']},
        )
    except SIWCError:
        raise
    except Exception as exc:
        raise SIWCError('ChatGPT ID token 验证失败') from exc
    if not hmac.compare_digest(str(identity.get('nonce', '')), nonce):
        raise SIWCError('ChatGPT ID token nonce 不匹配')
    audience = identity.get('aud')
    if ((isinstance(audience, list) and len(audience) > 1) or 'azp' in identity) \
            and identity.get('azp') != client_id:
        raise SIWCError('ChatGPT ID token 授权方不匹配')
    return identity


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host-id', required=True, help='服务器固定 host ID，例如 urn:uuid:<UUIDv4>')
    parser.add_argument(
        '--out',
        default=str(CredentialStore().path),
        help='加密凭证输出路径',
    )
    args = parser.parse_args()
    host_id = args.host_id.strip()
    if not host_id.startswith(('urn:uuid:', 'urn:ietf:params:oauth:jwk-thumbprint:', 'did:key:')):
        parser.error('--host-id 必须使用官方支持的稳定 host ID 格式')
    output = Path(args.out).expanduser()
    store = CredentialStore(output)

    try:
        code, client_id, callback, verifier, nonce = _receive_code(host_id)
        tokens = _post_form(TOKEN_URL, {
            'grant_type': 'authorization_code',
            'client_id': client_id,
            'code': code,
            'code_verifier': verifier,
            'redirect_uri': callback,
            'resource': RESOURCE,
        })
        identity_token = tokens.get('id_token')
        access_token = tokens.get('access_token')
        refresh_token = tokens.get('refresh_token')
        expires_in = tokens.get('expires_in')
        if not all(isinstance(value, str) and value for value in (identity_token, access_token, refresh_token)):
            raise SIWCError('ChatGPT 登录结果缺少必要令牌')
        if type(expires_in) is not int or expires_in <= 0:
            raise SIWCError('ChatGPT 登录结果缺少有效 expires_in')
        if str(tokens.get('token_type', '')).lower() != 'bearer':
            raise SIWCError('ChatGPT 返回了不支持的令牌类型')
        scope = tokens.get('scope')
        if not isinstance(scope, str):
            raise SIWCError('ChatGPT 未返回已授予的 scopes')
        scopes = scope.split()
        if PLAN_SCOPE not in scopes:
            raise SIWCError('授权未包含套餐用量权限；请重新登录并同意授权')
        identity = _verify_identity(identity_token, client_id, nonce)
        store.save({
            'client_id': client_id,
            'host_id': host_id,
            'sub': str(identity['sub']),
            'email': str(identity.get('email') or ''),
            'id_token': identity_token,
            'access_token': access_token,
            'refresh_token': refresh_token,
            'token_type': 'Bearer',
            'expires_at': time.time() + expires_in,
            'scopes': scopes,
        })
    except SIWCError as exc:
        parser.exit(1, f'授权失败：{exc}\n')

    print(f'授权成功，凭证已加密保存：{output}')
    print('请通过 SSH/SCP 将该文件复制到 ai-server 的 JOB_DATA_DIR/siwc/credentials.fernet。')
    print('加密密钥 CHATGPT_SIWC_ENCRYPTION_KEY 需在本机授权时与 ai-server 运行环境中保持一致。')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
