import sys
import types
import unittest
from unittest.mock import patch

from app.pdf_visual import extract_pdf_visual_regions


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


if __name__ == '__main__':
    unittest.main()
