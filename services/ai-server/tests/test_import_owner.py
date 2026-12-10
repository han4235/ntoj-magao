import asyncio
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app import hydro_session, jobs
from app.skills.base import SkillResult


class FakeCollection:
    def __init__(self):
        self.inserted = []

    def insert_one(self, doc):
        self.inserted.append(doc)


class FakeMongoClient:
    def __init__(self, coll):
        self.coll = coll
        self.closed = False

    def __getitem__(self, name):
        assert name == 'hydro'
        return {'token': self.coll}

    def close(self):
        self.closed = True


class ImportOwnerTests(unittest.TestCase):
    def test_resolve_import_uid_and_mint_sid(self):
        with mock.patch.dict(os.environ, {'HYDRO_IMPORT_UID': '3'}, clear=False):
            self.assertEqual(hydro_session.resolve_import_uid(42), 42)
            self.assertEqual(hydro_session.resolve_import_uid('108'), 108)
            self.assertEqual(hydro_session.resolve_import_uid('0'), 3)
            self.assertEqual(hydro_session.resolve_import_uid('abc'), 3)
            self.assertEqual(hydro_session.resolve_import_uid(None), 3)

        coll = FakeCollection()
        fake_client = FakeMongoClient(coll)
        with mock.patch.dict(os.environ, {'HYDRO_MONGO_URI': 'mongodb://127.0.0.1:27017'}, clear=False), \
                mock.patch('pymongo.MongoClient', return_value=fake_client):
            sid = hydro_session.mint_import_sid(42)
            self.assertTrue(sid.startswith('v'))
            self.assertEqual(len(coll.inserted), 1)
            self.assertEqual(coll.inserted[0]['uid'], 42)
            self.assertTrue(fake_client.closed)

        with mock.patch.dict(os.environ, {'HYDRO_MONGO_URI': ''}, clear=False), \
                mock.patch.object(hydro_session, '_mongosh_docker', return_value='vabc123\n') as mongosh_mock:
            sid = hydro_session.mint_import_sid('77')
            self.assertEqual(sid, 'vabc123')
            self.assertIn('uid:77', mongosh_mock.call_args[0][0])

    def test_enqueue_and_restart_preserve_owner_uid(self):
        async def run():
            with tempfile.TemporaryDirectory() as tmp:
                old_root = jobs.ROOT
                old_jobs = jobs.JOBS.copy()
                old_queue = jobs.QUEUE
                try:
                    jobs.ROOT = Path(tmp)
                    jobs.JOBS.clear()
                    jobs.QUEUE = asyncio.Queue()

                    job = await jobs.enqueue(
                        'pdf_to_problem_packs',
                        'sample.txt',
                        b'hello',
                        'single',
                        source='text',
                        text='hello',
                        owner_uid='58',
                    )
                    self.assertEqual(job['meta'].get('ownerUid'), 58)

                    job['status'] = 'failed'
                    restarted = await jobs.restart_job(job['id'])
                    self.assertEqual(restarted['meta'].get('ownerUid'), 58)

                    anon = await jobs.enqueue(
                        'pdf_to_problem_packs',
                        'anon.txt',
                        b'world',
                        'single',
                        source='text',
                        text='world',
                        owner_uid='invalid',
                    )
                    self.assertNotIn('ownerUid', anon['meta'])
                finally:
                    jobs.ROOT = old_root
                    jobs.JOBS.clear()
                    jobs.JOBS.update(old_jobs)
                    jobs.QUEUE = old_queue

        asyncio.run(run())

    def test_execute_job_uses_owner_uid_for_sid_and_pinned_solution(self):
        async def run():
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                job_id = 'abcdef123456'
                work = root / job_id
                work.mkdir(parents=True)
                (work / 'source.txt').write_text('problem text', encoding='utf-8')
                pack_dir = work / 'pack1'
                pack_dir.mkdir()

                class DummySkill:
                    async def run(self, ctx, src):
                        return SkillResult(
                            work_dirs=[pack_dir],
                            payload={
                                'autoSolutions': {
                                    'aip999999': {'content': '## 思路\nAC 代码'},
                                },
                            },
                        )

                job = {
                    'id': job_id,
                    'skill': 'pdf_to_problem_packs',
                    'kind': 'single',
                    'model': '',
                    'source': 'text',
                    'url': '',
                    'text': 'problem text',
                    'status': 'running',
                    'filename': 'source.txt',
                    'logs': [],
                    'errors': [],
                    'warnings': [],
                    'pids': [],
                    'pidsByType': {},
                    'meta': {'ownerUid': 88},
                    'payload': None,
                    'createdAt': 0,
                }

                old_root = jobs.ROOT
                try:
                    jobs.ROOT = root
                    with mock.patch.dict(
                        os.environ,
                        {'HYDRO_BASE_URL': 'http://127.0.0.1:8888', 'HYDRO_IMPORT_TOKEN': '', 'HYDRO_AUTO_SID': '1'},
                        clear=False,
                    ), \
                            mock.patch.object(jobs, 'bundle_missing', return_value=[]), \
                            mock.patch.object(jobs, 'get_skill', return_value=DummySkill()), \
                            mock.patch.object(jobs, '_job_llm', return_value=mock.Mock()), \
                            mock.patch('app.statement_cleanup.polish_work_dirs'), \
                            mock.patch.object(jobs, 'make_zip', return_value=['aip999999']), \
                            mock.patch.object(jobs, 'mint_import_sid', return_value='vtest123') as mint_mock, \
                            mock.patch.object(jobs, 'revoke_import_sid') as revoke_mock, \
                            mock.patch.object(jobs, 'post_zip', return_value=302) as post_zip_mock, \
                            mock.patch.object(jobs, 'read_problems', return_value={'pid:aip999999': {'docId': 321}}), \
                            mock.patch('app.hydro_problem.add_pinned_solution', return_value=('sol1', True)) as sol_mock, \
                            mock.patch.object(jobs, 'classify', return_value=[]):
                        await jobs._execute_job(job_id, job, False)

                    self.assertEqual(job['status'], 'done')
                    mint_mock.assert_called_once_with(88)
                    revoke_mock.assert_called_once_with('vtest123')
                    post_zip_mock.assert_called_once()
                    sol_mock.assert_called_once_with('system', 321, '## 思路\nAC 代码', 88)
                    self.assertTrue(any('uid 88' in line for line in job['logs']))
                finally:
                    jobs.ROOT = old_root

        asyncio.run(run())


if __name__ == '__main__':
    unittest.main()
