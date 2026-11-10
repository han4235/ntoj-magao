import base64
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from cryptography.fernet import Fernet

from app import siwc
from app.llm import LlmClient
from app.main import ALLOWED_MODELS


class FakeResponse:
    def __init__(self, body=b''):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return None

    def read(self):
        return self.body

    def __iter__(self):
        return iter(self.body.splitlines(keepends=True))


def credential_record(**overrides):
    record = {
        'client_id': 'registered-client',
        'host_id': 'urn:uuid:stable-id',
        'access_token': 'access-old',
        'refresh_token': 'refresh-old',
        'expires_at': time.time() + 3600,
        'scopes': [siwc.PLAN_SCOPE],
    }
    record.update(overrides)
    return record


class SIWCCredentialTests(unittest.TestCase):
    def test_encrypted_store_round_trip_and_permissions(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict(
            os.environ, {'CHATGPT_SIWC_ENCRYPTION_KEY': Fernet.generate_key().decode()}
        ):
            path = Path(temp) / 'nested' / 'credentials.fernet'
            store = siwc.CredentialStore(path)
            store.save(credential_record())
            self.assertEqual(store.access_token(), 'access-old')
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertNotIn(b'access-old', path.read_bytes())

    def test_refresh_rotates_and_persists_refresh_token(self):
        key = Fernet.generate_key().decode()
        with tempfile.TemporaryDirectory() as temp, patch.dict(
            os.environ, {'CHATGPT_SIWC_ENCRYPTION_KEY': key}
        ):
            store = siwc.CredentialStore(Path(temp) / 'credentials.fernet')
            store.save(credential_record(expires_at=0))
            refreshed = {
                'access_token': 'access-new',
                'refresh_token': 'refresh-new',
                'expires_in': 3600,
                'token_type': 'Bearer',
                'scope': siwc.PLAN_SCOPE,
            }
            with patch.object(
                siwc.urllib.request, 'urlopen',
                return_value=FakeResponse(json.dumps(refreshed).encode()),
            ) as urlopen:
                self.assertEqual(store.access_token(), 'access-new')
            self.assertIn('refresh-old', urlopen.call_args.args[0].data.decode())
            saved = json.loads(Fernet(key.encode()).decrypt(store.path.read_bytes()))
            self.assertEqual(saved['refresh_token'], 'refresh-new')

    def test_store_rejects_credentials_without_plan_scope(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict(
            os.environ, {'CHATGPT_SIWC_ENCRYPTION_KEY': Fernet.generate_key().decode()}
        ):
            store = siwc.CredentialStore(Path(temp) / 'credentials.fernet')
            store.save(credential_record(scopes=['openid', 'offline_access']))
            with self.assertRaisesRegex(siwc.SIWCError, '套餐用量权限'):
                store.access_token()


class SIWCResponsesTests(unittest.TestCase):
    def test_chat_uses_responses_stream_and_waits_for_completed(self):
        events = [
            {'type': 'response.output_text.delta', 'delta': 'hello'},
            {'type': 'response.completed'},
        ]
        stream = b''.join(f'data: {json.dumps(event)}\n\n'.encode() for event in events)

        class Store:
            def access_token(self, force_refresh=False):
                return 'access-token'

        with patch.dict(os.environ, {
            'CHATGPT_PLAN_MODEL': 'gpt-6-luna',
            'CHATGPT_PLAN_REASONING_EFFORT': 'high',
        }), patch.object(siwc.urllib.request, 'urlopen', return_value=FakeResponse(stream)) as urlopen:
            client = siwc.ChatGPTPlanClient(Store())
            result = client.chat([
                {'role': 'system', 'content': 'Be concise'},
                {'role': 'user', 'content': 'Hi'},
            ])

        request = urlopen.call_args.args[0]
        body = json.loads(request.data)
        self.assertEqual(result, 'hello')
        self.assertEqual(body['model'], 'gpt-6-luna')
        self.assertFalse(body['store'])
        self.assertTrue(body['stream'])
        self.assertEqual(body['reasoning'], {'effort': 'high'})
        self.assertEqual(body['instructions'], 'Be concise')
        self.assertNotIn('tools', body)

    def test_generate_image_drafts_then_refines_with_sunburst(self):
        draft = b'\x89PNG\r\n\x1a\ndraft'
        refined = b'\x89PNG\r\n\x1a\nrefined'

        def stream_of(png: bytes) -> bytes:
            event = {
                'type': 'response.completed',
                'response': {'output': [{
                    'type': 'image_generation_call',
                    'result': base64.b64encode(png).decode(),
                }]},
            }
            return f'data: {json.dumps(event)}\n\n'.encode()

        class Store:
            def access_token(self, force_refresh=False):
                return 'access-token'

        with patch.dict(os.environ, {'CHATGPT_PLAN_MODEL': 'gpt-6-luna'}), patch.object(
            siwc.urllib.request, 'urlopen',
            side_effect=[FakeResponse(stream_of(draft)), FakeResponse(stream_of(refined))],
        ) as urlopen:
            result = siwc.ChatGPTPlanClient(Store()).generate_image('一只小猫站在雪地里')

        bodies = [json.loads(call.args[0].data) for call in urlopen.call_args_list]
        self.assertEqual(result, refined)
        self.assertEqual(bodies[0]['model'], 'gpt-6-luna')
        self.assertEqual(bodies[0]['input'], [{
            'role': 'user',
            'content': [{'type': 'input_text', 'text': '一只小猫站在雪地里'}],
        }])
        self.assertEqual(bodies[0]['tools'], [{
            'type': 'image_generation',
            'action': 'generate',
            'model': 'gpt-image-2.5-flare',
            'quality': 'auto',
            'background': 'auto',
            'partial_images': 0,
            'output_format': 'png',
        }])
        self.assertEqual(bodies[1]['tools'][0]['action'], 'edit')
        self.assertEqual(bodies[1]['tools'][0]['model'], 'gpt-image-2.5-sunburst')
        self.assertEqual(bodies[1]['tools'][0]['quality'], 'high')
        self.assertEqual(bodies[1]['tools'][0]['background'], 'auto')
        sent = bodies[1]['input'][0]['content'][1]['image_url']
        self.assertEqual(sent, 'data:image/png;base64,' + base64.b64encode(draft).decode())
        self.assertNotIn('reasoning', bodies[0])

    def test_sunburst_generates_once_without_a_second_refine(self):
        png = b'\x89PNG\r\n\x1a\nonce'
        event = {
            'type': 'response.completed',
            'response': {'output': [{
                'type': 'image_generation_call',
                'result': base64.b64encode(png).decode(),
            }]},
        }
        stream = f'data: {json.dumps(event)}\n\n'.encode()

        class Store:
            def access_token(self, force_refresh=False):
                return 'access-token'

        with patch.dict(os.environ, {'CHATGPT_PLAN_MODEL': 'gpt-6-luna'}), patch.object(
            siwc.urllib.request, 'urlopen', return_value=FakeResponse(stream),
        ) as urlopen:
            result = siwc.ChatGPTPlanClient(Store()).generate_image(
                '一只小猫', 'gpt-image-2.5-sunburst', 'transparent',
            )

        body = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(result, png)
        self.assertEqual(urlopen.call_count, 1)
        self.assertEqual(body['tools'][0]['model'], 'gpt-image-2.5-sunburst')
        self.assertEqual(body['tools'][0]['background'], 'transparent')

    def test_generate_image_rejects_empty_prompt_and_missing_picture(self):
        class Store:
            def access_token(self, force_refresh=False):
                return 'access-token'

        with patch.dict(os.environ, {'CHATGPT_PLAN_MODEL': 'gpt-6-luna'}):
            client = siwc.ChatGPTPlanClient(Store())
            with self.assertRaisesRegex(siwc.SIWCError, '配图提示不能为空'):
                client.generate_image('  ')
            stream = b'data: {"type":"response.completed","response":{"output":[]}}\n\n'
            with patch.object(siwc.urllib.request, 'urlopen', return_value=FakeResponse(stream)):
                with self.assertRaisesRegex(siwc.SIWCError, '没有图片'):
                    client.generate_image('一只小猫')

    def test_incomplete_or_truncated_stream_is_rejected(self):
        incomplete = b'data: {"type":"response.incomplete","response":{"status":"incomplete"}}\n\n'
        with self.assertRaises(siwc.SIWCError):
            siwc._read_response_stream(FakeResponse(incomplete))
        with self.assertRaisesRegex(siwc.SIWCError, '未收到 response.completed'):
            siwc._read_response_stream(FakeResponse(b'data: {"type":"response.output_text.delta","delta":"partial"}\n\n'))


class LlmProviderRoutingTests(unittest.TestCase):
    def test_only_luna_is_available_from_chatgpt_plan_models(self):
        self.assertIn('gpt-6-luna', ALLOWED_MODELS)
        self.assertNotIn('gpt-6.1-terra', ALLOWED_MODELS)
        self.assertNotIn('gpt-6.1-sol', ALLOWED_MODELS)

    def test_explicit_deepseek_override_does_not_use_chatgpt_provider(self):
        class Response(FakeResponse):
            pass

        body = {'choices': [{'message': {'content': 'deepseek result'}}]}
        with patch.dict(os.environ, {
            'LLM_API_KEY': 'test-key',
            'LLM_MODEL': siwc.MODEL_ALIAS,
            'CHATGPT_PLAN_MODEL': 'plan-model',
        }), patch('app.llm.ChatGPTPlanClient.chat') as chatgpt_chat, patch(
            'app.llm.urllib.request.urlopen',
            return_value=Response(json.dumps(body).encode()),
        ) as urlopen:
            result = LlmClient().chat([{'role': 'user', 'content': 'question'}], model='deepseek-v4-pro')

        self.assertEqual(result, 'deepseek result')
        self.assertEqual(json.loads(urlopen.call_args.args[0].data)['model'], 'deepseek-v4-pro')
        chatgpt_chat.assert_not_called()

    def test_explicit_chatgpt_alias_uses_subscription_provider(self):
        with patch.dict(os.environ, {'LLM_MODEL': 'deepseek-flash'}), patch(
            'app.llm.ChatGPTPlanClient.chat', return_value='plan result'
        ) as chatgpt_chat:
            result = LlmClient().chat([{'role': 'user', 'content': 'question'}], model=siwc.MODEL_ALIAS)
        self.assertEqual(result, 'plan result')
        chatgpt_chat.assert_called_once()

    def test_each_explicit_chatgpt_slug_routes_to_subscription_provider(self):
        class FakePlanClient:
            def __init__(self, store=None, model=None):
                self.model = model

            def chat(self, _messages, timeout=None):
                return self.model

        models = ('gpt-6-luna',)
        with patch.dict(os.environ, {'LLM_MODEL': 'deepseek-flash'}), patch(
            'app.llm.ChatGPTPlanClient', FakePlanClient
        ):
            for model in models:
                self.assertEqual(
                    LlmClient().chat([{'role': 'user', 'content': 'question'}], model=model),
                    model,
                )


if __name__ == '__main__':
    unittest.main()
