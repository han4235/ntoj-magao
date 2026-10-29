import hashlib
import time
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app import main
from app.auth import sign


def signed_headers(prompt: str) -> dict[str, str]:
    timestamp = str(int(time.time()))
    digest = hashlib.sha256(prompt.encode('utf-8')).hexdigest()
    signature = sign(timestamp, 'cursor_agent', digest)
    return {'x_ai_timestamp': timestamp, 'x_ai_signature': signature}


class CursorAgentRouteTests(unittest.TestCase):
    def test_route_requires_valid_hmac_and_enabled_setting(self):
        prompt = 'Summarize this'
        headers = signed_headers(prompt)
        with patch.object(main, 'cursor_agent_enabled', return_value=False), \
                patch.object(main, 'run_cursor_prompt') as run:
            with self.assertRaises(HTTPException) as error:
                main.cursor_agent(prompt, **headers)
            self.assertEqual(error.exception.status_code, 503)
            run.assert_not_called()

            with self.assertRaises(HTTPException) as error:
                main.cursor_agent(prompt, headers['x_ai_timestamp'], 'bad-signature')
            self.assertEqual(error.exception.status_code, 401)
            run.assert_not_called()

    def test_route_returns_agent_text_when_enabled(self):
        prompt = 'Summarize this'
        with patch.object(main, 'cursor_agent_enabled', return_value=True), \
                patch.object(main, 'run_cursor_prompt', return_value='answer') as run:
            result = main.cursor_agent(prompt, **signed_headers(prompt))
        self.assertEqual(result, {'text': 'answer'})
        run.assert_called_once_with(prompt)

    def test_route_rejects_empty_and_oversized_prompts(self):
        with self.assertRaises(HTTPException) as error:
            main.cursor_agent('  ', '0', '')
        self.assertEqual(error.exception.status_code, 400)

        prompt = 'x' * (main.MAX_CURSOR_PROMPT_BYTES + 1)
        with self.assertRaises(HTTPException) as error:
            main.cursor_agent(prompt, '0', '')
        self.assertEqual(error.exception.status_code, 413)


if __name__ == '__main__':
    unittest.main()
