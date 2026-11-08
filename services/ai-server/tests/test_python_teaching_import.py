import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from app import jobs
from app.skills.base import SkillContext, SkillResult
from app.skills.python_teaching_import import PythonWorkImport, validate_payload, statement


SOURCE = '''无人车障碍赛分组计算
编程社团组织同学进行无人车障碍赛，一共有7台无人车，每组只能使用1台无人车。
输入：请输入社团总人数
输出：每组有x个同学，剩余候补有x人。
输入样例：
36
输出样例：
每组有5个同学，剩余候补有1人。'''


def fixture():
    return {'problems': [{'title': '无人车障碍赛分组计算', 'sourceTitle': '无人车障碍赛分组计算',
        'sourceStatement': SOURCE, 'knowledge': ['顺序执行'], 'goal': '画一条线',
        'explanation': '先创建画笔，再移动。', 'practice': '修改长度', 'sourceNote': '测试材料',
        'steps': [{'title': '准备', 'explanation': '创建画笔', 'code': 'import turtle\nt = turtle.Turtle()', 'observation': '看到画笔'},
                  {'title': '画线', 'explanation': '前进', 'code': 't.forward(100)', 'observation': '出现一条线'}],
        'referenceCode': 'import turtle\nt = turtle.Turtle()\n\nt.forward(100)'}]}


class TeachingValidationTests(unittest.TestCase):
    def test_turtle_cumulative_source_must_match_reference(self):
        data = fixture()
        self.assertEqual(validate_payload(data, True, SOURCE), [])
        data['problems'][0]['referenceCode'] = 'print(1)'
        self.assertTrue(any('完整源码' in issue for issue in validate_payload(data, True, SOURCE)))

    def test_incomplete_code_block_rejected(self):
        data = fixture()
        data['problems'][0]['steps'][1]['code'] = 'for i in range(3):'
        self.assertTrue(any('语法错误' in issue for issue in validate_payload(data, True, SOURCE)))

    def test_work_examples_are_independent_and_teacher_reference_is_not_statement(self):
        data = fixture()
        data['problems'][0]['referenceCode'] = 'print("教师参考专用")'
        self.assertEqual(validate_payload(data, False, SOURCE), [])
        self.assertNotIn('教师参考专用', statement(data['problems'][0]))

    def test_original_question_and_samples_are_kept_before_teaching_supplement(self):
        data = fixture()['problems'][0]
        rendered = statement(data)
        self.assertNotIn('AI 教学补充', rendered)
        self.assertLess(rendered.index('## 原题题面'), rendered.index('## 任务目标'))
        self.assertIn(SOURCE, rendered)
        self.assertIn('## 任务目标\n\n画一条线', rendered)

    def test_original_question_must_be_an_exact_complete_source_excerpt(self):
        data = fixture()
        self.assertEqual(validate_payload(data, False, SOURCE), [])
        data['problems'][0]['sourceStatement'] = SOURCE.replace('每组有5个同学，剩余候补有1人。', '每组有4个同学，剩余候补有0人。')
        self.assertTrue(any('逐字来自材料' in issue for issue in validate_payload(data, False, SOURCE)))
        data = fixture()
        data['problems'][0]['sourceStatement'] = SOURCE.replace('输入样例：\n36\n输出样例：\n每组有5个同学，剩余候补有1人。', '')
        self.assertTrue(any('完整覆盖材料' in issue for issue in validate_payload(data, False, SOURCE)))


class TeachingSourcePreservationTests(unittest.IsolatedAsyncioTestCase):
    async def test_single_problem_uses_original_material_and_title(self):
        class FakeLlm:
            def configured(self):
                return True

        data = fixture()
        data['problems'][0]['title'] = 'AI改写标题'
        data['problems'][0]['sourceStatement'] = ' '.join(SOURCE.split())

        async def fake_chat(_ctx, _prompt, _text, validate, _logs, repair_prompt=''):
            self.assertEqual(validate(data), [])
            return data, None

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source_file = root / 'input.png'
            source_file.write_bytes(b'fake image')
            context = SkillContext('source-test', root, {'source': 'file'}, FakeLlm())
            with patch('app.skills.python_teaching_import._to_markdown', AsyncMock(return_value=(SOURCE, []))), \
                    patch('app.skills.python_teaching_import._chat_until_valid', side_effect=fake_chat):
                result = await PythonWorkImport().run(context, source_file)

        self.assertFalse(result.errors)
        problem = result.payload['problems'][0]
        self.assertEqual(problem['title'], '无人车障碍赛分组计算')
        self.assertIn(SOURCE, problem['statement'])
        self.assertLess(problem['statement'].index(SOURCE), problem['statement'].index('## 任务目标'))


class TeachingQueueTests(unittest.IsolatedAsyncioTestCase):
    async def test_teaching_draft_never_enters_automatic_import(self):
        job = {'id': 'drafttest', 'skill': 'python_work_import', 'filename': 'input.md',
               'kind': 'python_work', 'status': 'queued', 'logs': [], 'errors': [], 'warnings': [], 'meta': {}}
        queue = asyncio.Queue()
        skill = type('FakeSkill', (), {'run': AsyncMock(return_value=SkillResult(payload=fixture()))})()
        with patch.object(jobs, 'QUEUE', queue), patch.object(jobs, 'JOBS', {'drafttest': job}), \
                patch.object(jobs, 'get_skill', return_value=skill), patch.object(jobs, 'make_zip') as make_zip:
            task = asyncio.create_task(jobs._worker())
            await queue.put('drafttest')
            for _ in range(30):
                await asyncio.sleep(0)
                if job['status'] == 'done':
                    break
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
            self.assertEqual(job['status'], 'done')
            self.assertIsNotNone(job['payload'])
            make_zip.assert_not_called()

class TeachingApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_signed_teaching_requests_and_mismatched_kind(self):
        import hashlib
        import time
        from app import auth, main
        from fastapi import HTTPException
        text = '教学材料'
        ts = str(int(time.time()))
        for skill, kind in [('python_work_import', 'python_work'), ('python_turtle_import', 'python_turtle')]:
            signature = auth.sign(ts, skill, hashlib.sha256(text.encode()).hexdigest(), kind)
            with patch.object(main, 'enqueue', new_callable=AsyncMock, return_value={'id': 'draft'}) as enqueue:
                await main.create(skill=skill, kind=kind, file=None, url='', text=text, fetch_cookie='',
                                  domain_id='', doc_id='', model='', language='', x_ai_timestamp=ts, x_ai_signature=signature)
                self.assertEqual(enqueue.await_args.args[0], skill)
            with self.assertRaises(HTTPException):
                await main.create(skill=skill, kind='single', file=None, url='', text=text, fetch_cookie='',
                                  domain_id='', doc_id='', model='', language='', x_ai_timestamp=ts, x_ai_signature=signature)
