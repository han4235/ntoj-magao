import asyncio
import hashlib
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from app import auth, jobs, main
from app.llm import LlmClient
from app.skills.base import SkillResult


class ModelSelectionTests(unittest.IsolatedAsyncioTestCase):
    async def test_multipart_request_carries_model_to_queue(self):
        timestamp = str(int(time.time()))
        fields = {'skill': 'pdf_to_problem_packs', 'kind': 'theory', 'text': 'test paper', 'model': 'deepseek-v4-pro'}
        digest = hashlib.sha256(fields['text'].encode()).hexdigest()
        signature = auth.sign(timestamp, fields['skill'], digest, fields['kind'], fields['model'])
        boundary = 'test-boundary'
        body = ''.join(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'
                       for key, value in fields.items()) + f'--{boundary}--\r\n'
        scope = {'type': 'http', 'asgi': {'version': '3.0'}, 'http_version': '1.1',
                 'method': 'POST', 'scheme': 'http', 'path': '/internal/jobs', 'raw_path': b'/internal/jobs',
                 'query_string': b'', 'server': ('localhost', 80), 'client': ('localhost', 1234), 'root_path': '',
                 'headers': [(b'content-type', f'multipart/form-data; boundary={boundary}'.encode()),
                             (b'x-ai-timestamp', timestamp.encode()), (b'x-ai-signature', signature.encode())]}
        messages = []

        async def receive():
            return {'type': 'http.request', 'body': body.encode(), 'more_body': False}

        async def send(message):
            messages.append(message)

        with patch.object(main, 'bundle_missing', return_value=[]), \
                patch.object(main, 'enqueue', new_callable=AsyncMock, return_value={'id': 'test'}) as enqueue:
            await main.app(scope, receive, send)
            self.assertEqual(messages[0]['status'], 200)
            self.assertEqual(enqueue.await_args.kwargs['model'], 'deepseek-v4-pro')

    async def test_signed_create_accepts_models_and_rejects_tampering(self):
        text = 'model selection test'
        timestamp = str(int(time.time()))
        digest = hashlib.sha256(text.encode()).hexdigest()
        common = dict(file=None, url='', text=text, fetch_cookie='', domain_id='system', doc_id='1',
                      language='', x_ai_timestamp=timestamp)
        with patch.object(main, 'enqueue', new_callable=AsyncMock, return_value={'id': 'test'}) as enqueue, \
                patch.object(main, 'bundle_missing', return_value=[]), \
                patch.object(main, 'solution_bundle_missing', return_value=[]):
            for skill, kind in (('pdf_to_problem_packs', 'single'),
                                ('problem_sample_regen', 'sample_regen'), ('problem_solution', 'solution')):
                for model in ('', 'deepseek-flash', 'deepseek-v4-pro'):
                    signature = auth.sign(timestamp, skill, digest, kind, model)
                    await main.create(**common, skill=skill, kind=kind, model=model, x_ai_signature=signature)
                    self.assertEqual(enqueue.await_args.kwargs['model'], model)
            with patch.object(main, 'LlmClient') as llm_client:
                llm_client.return_value.configured.return_value = True
                skill, kind = 'problem_solution', 'solution'
                for model in ('chatgpt-plan', 'gpt-6-luna'):
                    signature = auth.sign(timestamp, skill, digest, kind, model)
                    await main.create(**common, skill=skill, kind=kind, model=model,
                                      x_ai_signature=signature)
                    self.assertEqual(enqueue.await_args.kwargs['model'], model)
            skill, kind = 'problem_sample_regen', 'sample_regen'
            signature = auth.sign(timestamp, skill, digest, kind, 'deepseek-flash')
            with self.assertRaises(HTTPException) as error:
                await main.create(**common, skill=skill, kind=kind, model='deepseek-v4-pro', x_ai_signature=signature)
            self.assertEqual(error.exception.status_code, 401)
            with self.assertRaises(HTTPException) as error:
                await main.create(**common, skill=skill, kind=kind, model='another-model', x_ai_signature=signature)
            self.assertEqual(error.exception.status_code, 400)
            for model in ('gpt-6.1-terra', 'gpt-6.1-sol'):
                with self.assertRaises(HTTPException) as error:
                    await main.create(**common, skill=skill, kind=kind, model=model,
                                      x_ai_signature=signature)
                self.assertEqual(error.exception.status_code, 400)

    async def test_each_queued_skill_uses_its_own_model(self):
        seen = {}

        class FakeSkill:
            async def run(self, ctx, _source):
                seen[ctx.job_id] = ctx.llm.model
                return SkillResult(payload={'ok': True}, errors=['mock'] if ctx.options['kind'] == 'single' else [])

        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ, {'LLM_MODEL': 'configured-default'}), \
                patch.object(jobs, 'ROOT', Path(temp)), patch.object(jobs, 'QUEUE', asyncio.Queue()), \
                patch.object(jobs, 'JOBS', {}), patch.object(jobs, 'get_skill', return_value=FakeSkill()), \
                patch.object(jobs, 'bundle_missing', return_value=[]), \
                patch.object(jobs, 'solution_bundle_missing', return_value=[]):
            pairs = [('pdf_to_problem_packs', 'single', 'deepseek-flash'),
                     ('problem_solution', 'solution', 'deepseek-v4-pro'),
                     ('problem_sample_regen', 'sample_regen', '')]
            submitted = []
            for skill, kind, model in pairs:
                submitted.append(await jobs.enqueue(skill, 'input.txt', b'text', kind, model=model))
            worker = asyncio.create_task(jobs._worker())
            try:
                for _ in range(200):
                    if all(job['status'] in ('done', 'failed') for job in submitted):
                        break
                    await asyncio.sleep(0.01)
                self.assertEqual([seen[job['id']] for job in submitted],
                                 ['deepseek-flash', 'deepseek-v4-pro', 'configured-default'])
                self.assertEqual([job['model'] for job in submitted], [p[2] for p in pairs])
            finally:
                worker.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await worker

    def test_chat_sends_the_selected_model(self):
        class Response:
            def __enter__(self): return self
            def __exit__(self, *_args): return None
            def read(self): return b'{"choices":[{"message":{"content":"ok"}}]}'

        with patch.dict(os.environ, {'LLM_API_KEY': 'test', 'LLM_MODEL': 'default'}), \
                patch('urllib.request.urlopen', return_value=Response()) as urlopen:
            self.assertEqual(LlmClient('deepseek-v4-pro').chat([{'role': 'user', 'content': 'hi'}]), 'ok')
            self.assertEqual(json.loads(urlopen.call_args.args[0].data)['model'], 'deepseek-v4-pro')


if __name__ == '__main__':
    unittest.main()
