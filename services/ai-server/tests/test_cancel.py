"""验证 AI 任务取消可立即中断在途模型 HTTP 请求且不触发降级重试。"""
from __future__ import annotations

import asyncio
import http.server
import socketserver
import threading
import time
import unittest
import urllib.error
import urllib.request
from unittest import mock

from app.cancel import CancelToken, JobCancelledError, open_cancellable
from app.llm import LlmClient


class _HangingHandler(http.server.BaseHTTPRequestHandler):
    started = threading.Event()
    release = threading.Event()

    def do_POST(self):
        self.started.set()
        self.release.wait(timeout=15)
        try:
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(b'{"choices":[{"message":{"content":"late"}}]}')
        except OSError:
            pass

    def log_message(self, format, *args):
        return


class _ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


class CancelTests(unittest.TestCase):
    def setUp(self) -> None:
        _HangingHandler.started.clear()
        _HangingHandler.release.clear()
        self.server = _ThreadingHTTPServer(('127.0.0.1', 0), _HangingHandler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        _HangingHandler.release.set()
        self.server.shutdown()
        self.server.server_close()

    def test_open_cancellable_aborts_inflight_request_immediately(self) -> None:
        token = CancelToken()
        req = urllib.request.Request(
            f'http://127.0.0.1:{self.port}/v1/chat/completions',
            data=b'{}',
            method='POST',
            headers={'Content-Type': 'application/json'},
        )
        t0 = time.monotonic()

        def cancel_soon() -> None:
            _HangingHandler.started.wait(timeout=2)
            time.sleep(0.05)
            token.cancel()

        canceller = threading.Thread(target=cancel_soon, daemon=True)
        canceller.start()
        with self.assertRaises(JobCancelledError):
            with open_cancellable(req, timeout=15, cancel_token=token) as resp:
                resp.read()
        elapsed = time.monotonic() - t0
        self.assertLess(elapsed, 2.0, f'取消耗时过长：{elapsed:.2f}s')

    def test_open_cancellable_https_handler_works_on_py312(self) -> None:
        token = CancelToken()
        req = urllib.request.Request('https://127.0.0.1:1/test', method='GET')
        with self.assertRaises(urllib.error.URLError):
            open_cancellable(req, timeout=1, cancel_token=token)

    def test_llm_client_cancel_does_not_fallback(self) -> None:
        token = CancelToken()
        fallbacks: list[tuple[str, str, str]] = []
        client = LlmClient(
            model='deepseek-flash',
            on_fallback=lambda a, b, c: fallbacks.append((a, b, c)),
            cancel_token=token,
        )
        client.base = f'http://127.0.0.1:{self.port}/v1'
        client.key = 'test-key'

        def cancel_soon() -> None:
            _HangingHandler.started.wait(timeout=2)
            time.sleep(0.05)
            token.cancel()

        threading.Thread(target=cancel_soon, daemon=True).start()
        t0 = time.monotonic()
        with self.assertRaises(JobCancelledError):
            client.chat([{'role': 'user', 'content': 'hi'}], timeout=15)
        elapsed = time.monotonic() - t0
        self.assertLess(elapsed, 2.0)
        self.assertEqual(fallbacks, [])

    def test_cancel_job_aborts_running_task_and_worker_keeps_running(self) -> None:
        from app import jobs

        async def scenario() -> None:
            started = asyncio.Event()
            finished_second = asyncio.Event()

            async def fake_execute(job_id: str, job: dict, resume: bool) -> None:
                if job_id == 'aaaaaaaaaaaa':
                    started.set()
                    await asyncio.sleep(30)
                else:
                    job['status'] = 'done'
                    finished_second.set()

            jobs.JOBS.clear()
            jobs.ACTIVE_TASKS.clear()
            jobs.CANCEL_TOKENS.clear()
            jobs.QUEUE = asyncio.Queue()
            jobs.JOBS['aaaaaaaaaaaa'] = {
                'id': 'aaaaaaaaaaaa',
                'status': 'queued',
                'errors': [],
                'logs': [],
            }
            jobs.JOBS['bbbbbbbbbbbb'] = {
                'id': 'bbbbbbbbbbbb',
                'status': 'queued',
                'errors': [],
                'logs': [],
            }

            with mock.patch.object(jobs, '_execute_job', side_effect=fake_execute), \
                 mock.patch.object(jobs, '_persist_job'):
                worker = asyncio.create_task(jobs._worker())
                try:
                    await jobs.QUEUE.put('aaaaaaaaaaaa')
                    await jobs.QUEUE.put('bbbbbbbbbbbb')
                    await asyncio.wait_for(started.wait(), timeout=2)
                    cancelled = jobs.cancel_job('aaaaaaaaaaaa')
                    self.assertTrue(cancelled['cancel'])
                    self.assertEqual(cancelled['status'], 'failed')
                    await asyncio.wait_for(finished_second.wait(), timeout=2)
                    self.assertEqual(jobs.JOBS['bbbbbbbbbbbb']['status'], 'done')
                finally:
                    worker.cancel()
                    try:
                        await worker
                    except asyncio.CancelledError:
                        pass

        asyncio.run(scenario())


if __name__ == '__main__':
    unittest.main()
