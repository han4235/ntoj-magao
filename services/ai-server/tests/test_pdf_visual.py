import json
import re
import sys
import threading
import types
import unittest
from pathlib import Path
from unittest.mock import patch

from app.pdf_visual import PdfVisualRegion, extract_pdf_visual_regions, recognize_pdf_visual_regions


class PdfVisualExtractionTests(unittest.TestCase):
    def test_embedded_image_region_uses_rendered_page_crop(self):
        bbox = (10.0, 20.0, 110.0, 40.0)

        class FakePage:
            rect = types.SimpleNamespace(x0=0, y0=0, x1=600, y1=800, width=600, height=800)

            def get_text(self, kind, clip=None):
                if kind == 'dict':
                    return {'blocks': [{
                        'type': 1,
                        'bbox': bbox,
                        'ext': 'jpeg',
                        'image': b'background-only-jpeg',
                    }]}
                return '二叉树示意图'

        class FakeDocument:
            page_count = 1

            def load_page(self, index):
                assert index == 0
                return page

            def close(self):
                pass

        page = FakePage()
        document = FakeDocument()
        fake_pymupdf = types.SimpleNamespace(
            open=lambda _path: document,
            Rect=lambda *coordinates: coordinates,
        )

        with patch.dict(sys.modules, {'pymupdf': fake_pymupdf}), patch(
            'app.pdf_visual._png_crop', return_value=b'rendered-page-crop'
        ) as render_crop:
            regions = extract_pdf_visual_regions('sample.pdf')

        render_crop.assert_called_once_with(page, fake_pymupdf, bbox, pad_y=2.0)
        self.assertEqual(len(regions), 1)
        self.assertEqual(regions[0].image, b'rendered-page-crop')
        self.assertEqual(regions[0].mime_type, 'image/png')
        self.assertEqual(regions[0].anchor, '二叉树示意图')


class PdfVisualConcurrencyTests(unittest.IsolatedAsyncioTestCase):
    async def test_nine_batches_report_progress_with_three_calls_in_flight(self):
        regions = [
            PdfVisualRegion(f'r{i}', 1, 'embedded_image', '公式', 'image/png', b'png')
            for i in range(9)
        ]
        lock = threading.Lock()
        wave = threading.Barrier(3, timeout=3)
        active = peak = 0

        def chat(messages, model):
            nonlocal active, peak
            region_id = re.search(r'区域 ID：(r\d+)；', messages[1]['content'][1]['text'])[1]
            with lock:
                active += 1
                peak = max(peak, active)
            try:
                wave.wait()
                return json.dumps({
                    'checked_regions': [region_id],
                    'corrections': [{'region_id': region_id, 'content': 'x', 'confidence': 0.99}],
                })
            finally:
                with lock:
                    active -= 1

        progress = []
        with patch('app.pdf_visual.extract_pdf_visual_regions', return_value=regions), patch(
            'app.pdf_visual.VISION_BATCH_SIZE', 1,
        ):
            corrections, _, _ = await recognize_pdf_visual_regions(
                Path('sample.pdf'), types.SimpleNamespace(chat=chat),
                lambda completed, total: progress.append((completed, total)),
            )
        self.assertEqual(peak, 3)
        self.assertEqual(progress, [(i, 9) for i in range(10)])
        self.assertEqual([row['region_id'] for row in corrections], [region.region_id for region in regions])


if __name__ == '__main__':
    unittest.main()
