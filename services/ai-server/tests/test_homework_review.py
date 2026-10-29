import hashlib
import time
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app import auth, main


class HomeworkReviewTests(unittest.TestCase):
    def request_headers(self, prompt, model=''):
        timestamp = str(int(time.time()))
        digest = hashlib.sha256(prompt.encode('utf-8')).hexdigest()
        signature = auth.sign(timestamp, 'homework_code_review', digest, model=model)
        return timestamp, signature

    def test_review_uses_signed_model_and_returns_feedback(self):
        prompt = '题目和答案核对材料'
        model = 'deepseek-v4-pro'
        timestamp, signature = self.request_headers(prompt, model)

        with patch.object(main, 'LlmClient') as llm:
            llm.return_value.configured.return_value = True
            llm.return_value.chat.return_value = '建议结论：需订正'

            result = main.homework_review(prompt, model, timestamp, signature)

        self.assertEqual(result, {'text': '建议结论：需订正'})
        llm.assert_called_once_with(model)
        self.assertEqual(llm.return_value.chat.call_count, 2)

    def test_review_rejects_a_signature_for_a_different_model(self):
        prompt = '题目和答案核对材料'
        timestamp, signature = self.request_headers(prompt, 'deepseek-flash')

        with self.assertRaises(HTTPException) as error:
            main.homework_review(prompt, 'deepseek-v4-pro', timestamp, signature)

        self.assertEqual(error.exception.status_code, 401)

    def test_review_rejects_unsupported_model(self):
        with self.assertRaises(HTTPException) as error:
            main.homework_review('批改材料', 'unsupported-model', '', '')

        self.assertEqual(error.exception.status_code, 400)

    def test_review_rejects_oversized_prompt(self):
        prompt = 'x' * (main.MAX_HOMEWORK_REVIEW_BYTES + 1)

        with self.assertRaises(HTTPException) as error:
            main.homework_review(prompt, '', '', '')

        self.assertEqual(error.exception.status_code, 413)


if __name__ == '__main__':
    unittest.main()
