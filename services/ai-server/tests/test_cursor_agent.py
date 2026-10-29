import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from app.cursor_agent import CursorAgentDisabled, CursorAgentError, enabled, run_prompt


class CursorAgentTests(unittest.TestCase):
    def test_disabled_by_default_and_without_api_key(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(enabled())
            with self.assertRaises(CursorAgentDisabled):
                run_prompt('Summarize this')

        with patch.dict(os.environ, {'CURSOR_AGENT_ENABLED': '1'}, clear=True):
            self.assertFalse(enabled())
            with self.assertRaises(CursorAgentDisabled):
                run_prompt('Summarize this')

    def test_sdk_uses_cloud_agent_without_repository_and_selected_model(self):
        class CloudAgentOptions:
            def __init__(self, repos):
                self.repos = repos

        class FakeRun:
            def wait(self):
                return SimpleNamespace(result='  Cursor result  ')

        class FakeAgent:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return None

            def send(self, prompt):
                self.prompt = prompt
                return FakeRun()

        agent = FakeAgent()
        create = Mock(return_value=agent)
        sdk = SimpleNamespace(
            Agent=SimpleNamespace(create=create),
            CloudAgentOptions=CloudAgentOptions,
        )
        with patch.dict(os.environ, {
            'CURSOR_AGENT_ENABLED': '1',
            'CURSOR_API_KEY': 'test-key',
            'CURSOR_AGENT_MODEL': 'composer-2.5',
        }, clear=True), patch.dict(sys.modules, {'cursor_sdk': sdk}):
            self.assertEqual(run_prompt('Summarize this'), 'Cursor result')

        self.assertEqual(create.call_args.kwargs['api_key'], 'test-key')
        self.assertEqual(create.call_args.kwargs['model'], 'composer-2.5')
        self.assertEqual(create.call_args.kwargs['cloud'].repos, [])
        self.assertEqual(agent.prompt, 'Summarize this')

    def test_sdk_errors_do_not_return_credentials(self):
        class CloudAgentOptions:
            def __init__(self, repos):
                self.repos = repos

        sdk = SimpleNamespace(
            Agent=SimpleNamespace(create=Mock(side_effect=RuntimeError('test-key leaked'))),
            CloudAgentOptions=CloudAgentOptions,
        )
        with patch.dict(os.environ, {
            'CURSOR_AGENT_ENABLED': '1',
            'CURSOR_API_KEY': 'test-key',
        }, clear=True), patch.dict(sys.modules, {'cursor_sdk': sdk}):
            with self.assertRaises(CursorAgentError) as error:
                run_prompt('Summarize this')
        self.assertNotIn('test-key', str(error.exception))

    def test_empty_sdk_response_is_rejected(self):
        class CloudAgentOptions:
            def __init__(self, repos):
                self.repos = repos

        class FakeRun:
            def wait(self):
                return SimpleNamespace(result='  ')

        class FakeAgent:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return None

            def send(self, _prompt):
                return FakeRun()

        sdk = SimpleNamespace(
            Agent=SimpleNamespace(create=Mock(return_value=FakeAgent())),
            CloudAgentOptions=CloudAgentOptions,
        )
        with patch.dict(os.environ, {
            'CURSOR_AGENT_ENABLED': '1',
            'CURSOR_API_KEY': 'test-key',
        }, clear=True), patch.dict(sys.modules, {'cursor_sdk': sdk}):
            with self.assertRaises(CursorAgentError):
                run_prompt('Summarize this')


if __name__ == '__main__':
    unittest.main()
