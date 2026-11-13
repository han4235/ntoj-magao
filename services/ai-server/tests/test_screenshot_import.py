import asyncio
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from app.main import _pick_source
from app.screenshot import image_data_url, screenshot_to_markdown
from app.skills.base import SkillContext
from app.skills.pdf_to_packs import _to_markdown

PNG = bytes.fromhex('89504e470d0a1a0a') + b'test-image'


class ScreenshotTests(unittest.TestCase):
    def test_source_recognizes_images_without_changing_documents(self):
        self.assertEqual(_pick_source(SimpleNamespace(filename='example.PNG'), PNG, '', '')[0], 'screenshot')
        self.assertEqual(_pick_source(SimpleNamespace(filename='example.pdf'), b'pdf', '', '')[0], 'file')

    def test_reject_non_image_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'fake.png'
            path.write_bytes(b'not an image')
            with self.assertRaises(ValueError):
                image_data_url(path)

    def test_shared_extraction_uses_vision_and_preserves_indentation(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'code.png'
            path.write_bytes(PNG)
            llm = Mock()
            llm.configured.return_value = True
            llm.chat_screenshot.return_value = '```python\nfor i in range(4):\n    print(i)\n```'
            ctx = SkillContext('test', Path(tmp), {'source': 'screenshot'}, llm)
            text, logs = asyncio.run(_to_markdown(ctx, path, 'screenshot'))
            self.assertIn('    print(i)', text)
            content = llm.chat_screenshot.call_args.args[0][1]['content']
            self.assertTrue(content[1]['image_url']['url'].startswith('data:image/png;base64,'))
            self.assertTrue(logs)

    def test_empty_vision_result_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'code.png'
            path.write_bytes(PNG)
            llm = Mock()
            llm.configured.return_value = True
            llm.chat_screenshot.return_value = ''
            with patch('app.screenshot.subprocess.run', return_value=SimpleNamespace(stdout='')):
                with self.assertRaises(ValueError):
                    screenshot_to_markdown(path, llm)

    def test_vision_disconnect_falls_back_to_ocr_with_explicit_warning(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'code.png'
            path.write_bytes(PNG)
            llm = Mock()
            llm.configured.return_value = True
            llm.chat_screenshot.side_effect = ConnectionError('upstream disconnected')
            with patch('app.screenshot.subprocess.run', return_value=SimpleNamespace(stdout='import turtle\nturtle.forward(100)')):
                text, logs = screenshot_to_markdown(path, llm)
            self.assertIn('待人工核对', text)
            self.assertIn('import turtle', text)
            self.assertTrue(logs[0].startswith('截图识别提示：'))
