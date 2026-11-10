import tempfile
import unittest
from pathlib import Path

import pymupdf

from app.pdf_assets import extract_pdf_images


class PdfAssetsTests(unittest.TestCase):
    def test_empty_frames_are_filtered_with_or_without_overlaid_text(self):
        pixmap = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 200, 50), False)
        pixmap.clear_with(0)
        pixmap.set_rect(pymupdf.IRect(2, 2, 198, 48), (255, 255, 255))
        frame = pixmap.tobytes('png')
        pixmap.set_rect(pymupdf.IRect(90, 20, 110, 30), (220, 30, 30))
        illustration = pixmap.tobytes('png')

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'sample.pdf'
            with pymupdf.open() as document:
                page = document.new_page(width=350, height=250)
                page.insert_image(pymupdf.Rect(10, 10, 210, 60), stream=frame)
                page.insert_text((20, 35), 'print(3)')
                page.insert_image(pymupdf.Rect(10, 70, 210, 120), stream=frame)
                page.insert_image(pymupdf.Rect(10, 130, 210, 180), stream=illustration)
                page.insert_text((20, 155), 'Figure label')
                document.save(path)

            discarded = set()
            assets, _ = extract_pdf_images(path, discarded_frames=discarded)

        self.assertEqual(discarded, {'exam-p001-img01.png', 'exam-p001-img02.png'})
        self.assertEqual([asset.filename for asset in assets], ['exam-p001-img03.png'])
