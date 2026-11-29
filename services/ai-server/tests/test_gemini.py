import base64
import io
import json
import os
import unittest
import urllib.error
from unittest.mock import patch

from app.gemini import (
    DEFAULT_FLASH_LITE_MODEL,
    DEFAULT_FLASH_MODEL,
    DEFAULT_HOMEWORK_MODEL,
    HOMEWORK_MODEL_ALIAS,
    GeminiClient,
    _MODEL_COOLDOWN_UNTIL,
    image_bytes_from_payload,
    resolve_gemini_api_model,
    resolve_gemini_candidate_chain,
)
from app.llm import LlmClient
from app.main import ALLOWED_MODELS


class GeminiTests(unittest.TestCase):
    def setUp(self):
        _MODEL_COOLDOWN_UNTIL.clear()

    def tearDown(self):
        _MODEL_COOLDOWN_UNTIL.clear()
    def test_allowed_model(self):
        self.assertIn('gemini-flash', ALLOWED_MODELS)
        self.assertIn('gemini-flash-lite', ALLOWED_MODELS)

    def test_resolve_api_model_and_chain(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(resolve_gemini_api_model('gemini-flash'), DEFAULT_FLASH_MODEL)
            self.assertEqual(resolve_gemini_api_model('gemini-flash-lite'), DEFAULT_FLASH_LITE_MODEL)
            self.assertEqual(
                resolve_gemini_candidate_chain('gemini-flash'),
                ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3-flash-preview'],
            )
        with patch.dict(os.environ, {'GEMINI_FLASH_MODEL': 'gemini-3.6-flash'}):
            self.assertEqual(
                resolve_gemini_candidate_chain('gemini-flash'),
                ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3-flash-preview'],
            )

    def test_chat_uses_gemini_endpoint(self):
        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return None

            def read(self):
                return b'{"choices":[{"message":{"content":"hi"}}]}'

        with patch.dict(os.environ, {'GEMINI_API_KEY': 'g-test', 'LLM_API_KEY': 'sk-other'}, clear=True), \
                patch('urllib.request.urlopen', return_value=Response()) as urlopen:
            self.assertEqual(
                LlmClient('gemini-flash').chat([{'role': 'user', 'content': 'ping'}]),
                'hi',
            )
            req = urlopen.call_args.args[0]
            self.assertIn('generativelanguage.googleapis.com', req.full_url)
            self.assertEqual(req.get_header('Authorization'), 'Bearer g-test')
            body = json.loads(req.data)
            self.assertEqual(body['model'], 'gemini-4-hydrogen')

    def test_flash_fallback_chain(self):
        class OkResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return None

            def read(self):
                return b'{"choices":[{"message":{"content":"fallback-ok"}}]}'

        called_models = []

        def fake_urlopen(req, timeout=180):
            model = json.loads(req.data)['model']
            called_models.append(model)
            if model in ('gemini-4-hydrogen', 'gemini-3.8-flash'):
                raise urllib.error.HTTPError(
                    req.full_url, 503, 'Service Unavailable', {}, io.BytesIO(b'high demand'),
                )
            if model == 'gemini-3.6-flash':
                raise urllib.error.HTTPError(
                    req.full_url, 429, 'Too Many Requests', {}, io.BytesIO(b'rate limit'),
                )
            return OkResponse()

        with patch.dict(os.environ, {'GEMINI_API_KEY': 'g-test'}, clear=True), \
                patch('urllib.request.urlopen', side_effect=fake_urlopen):
            out = LlmClient('gemini-flash').chat([{'role': 'user', 'content': 'ping'}])
            self.assertEqual(out, 'fallback-ok')
            self.assertEqual(
                called_models,
                ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3-flash-preview'],
            )
            # Subsequent request should skip models currently in cooldown and hit healthy fallback first.
            called_models.clear()
            out2 = LlmClient('gemini-flash').chat([{'role': 'user', 'content': 'ping2'}])
            self.assertEqual(out2, 'fallback-ok')
            self.assertEqual(called_models, ['gemini-3-flash-preview'])

    def test_homework_model_defaults_to_fast_healthy_flash(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(resolve_gemini_api_model(HOMEWORK_MODEL_ALIAS), DEFAULT_HOMEWORK_MODEL)
            self.assertEqual(resolve_gemini_candidate_chain(HOMEWORK_MODEL_ALIAS)[0], 'gemini-3.6-flash')

    def test_fallback_api_key_on_429(self):
        import tempfile
        from pathlib import Path

        class OkResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return None

            def read(self):
                return b'{"choices":[{"message":{"content":"backup-key-ok"}}]}'

        seen_auth = []

        def fake_urlopen(req, timeout=180):
            auth = req.get_header('Authorization')
            seen_auth.append(auth)
            if auth == 'Bearer primary-key':
                raise urllib.error.HTTPError(
                    req.full_url, 429, 'Too Many Requests', {}, io.BytesIO(b'quota exceeded'),
                )
            return OkResponse()

        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, 'gemini-fallback-keys.txt').write_text('# backup\nbackup-key\n', encoding='utf-8')
            with patch.dict(os.environ, {'GEMINI_API_KEY': 'primary-key', 'JOB_DATA_DIR': tmp}, clear=True), \
                    patch('urllib.request.urlopen', side_effect=fake_urlopen):
                out = LlmClient('gemini-flash').chat([{'role': 'user', 'content': 'ping'}])
                self.assertEqual(out, 'backup-key-ok')
                self.assertEqual(seen_auth, ['Bearer primary-key', 'Bearer backup-key'])

    def test_image_payload_reads_png(self):
        png = b'\x89PNG\r\n\x1a\nrest'
        payload = {'candidates': [{'content': {'parts': [
            {'text': 'ok'},
            {'inlineData': {'mimeType': 'image/png', 'data': base64.b64encode(png).decode()}},
        ]}}]}
        self.assertEqual(image_bytes_from_payload(payload), png)
        with self.assertRaisesRegex(RuntimeError, '没有返回 PNG'):
            image_bytes_from_payload({'candidates': []})

    def test_configured_requires_key(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(GeminiClient().configured())
        with patch.dict(os.environ, {'GEMINI_API_KEY': 'x'}):
            self.assertTrue(GeminiClient().configured())


if __name__ == '__main__':
    unittest.main()
