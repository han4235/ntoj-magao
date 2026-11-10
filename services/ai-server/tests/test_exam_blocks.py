import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from app.exam_blocks import split_exam_blocks
from app.skills.base import SkillContext
from app.skills.pdf_to_packs import (
    _can_resegment_ocr_question_number_gaps,
    _classify_exam_blocks,
    _load_json,
    _mixed_exam_issues,
    _theory_source_issues,
)


PAPER = """Python 一级
1 单选题（每题 2 分，共 4 分）
题 号 1 2
答案 A B
第 1 题 下面代码会画什么？
import turtle
A. 圆
B. 正方形
\f第 2 题 变量的值是多少？
A. 1
B. 2
2 编程题（共 1 题）
2.1 编程题 1
编写程序输出两数之和。
样例输入
1 2
样例输出
3
"""


OCR_GAP_PAPER = """题目总数：4
一、单选题
第 1 题 单选题
题目一
第 3 题 单选题
题目三（OCR 未识别到第 2 题题号）
二、判断题
第 4 题 判断题
题目四
"""


class ExamBlockTests(unittest.IsolatedAsyncioTestCase):
    def test_complete_model_json_can_have_extra_closing_brackets(self):
        self.assertEqual(_load_json('{"problems":[{"heading":"交税"}]}]}'),
                         {'problems': [{'heading': '交税'}]})
        with self.assertRaisesRegex(ValueError, '额外内容'):
            _load_json('{"problems":[]} {"problems":[]}')

    async def test_classifier_keeps_objective_questions_and_original_practical_body(self):
        blocks, issues = split_exam_blocks(PAPER)
        self.assertEqual(issues, [])
        llm = Mock()
        llm.chat.return_value = '{"blocks":[{"id":3,"type":"python_programming"}]}'
        with tempfile.TemporaryDirectory() as tmp:
            ctx = SkillContext('paper', Path(tmp), {}, llm)
            rows, error = await _classify_exam_blocks(ctx, blocks, {'theory', 'python_programming'}, [])
        self.assertEqual(error, '')
        self.assertEqual([row['type'] for row in rows], ['theory', 'theory', 'python_programming'])
        self.assertIn('import turtle', rows[0]['source'])
        self.assertIn('B. 正方形', rows[0]['source'])
        self.assertTrue(rows[2]['source'].endswith('样例输出\n3\n'))
        sent = json.loads(llm.chat.call_args.args[0][1]['content'])
        self.assertEqual([item['id'] for item in sent], [3])

    async def test_missing_model_assignment_reports_original_page(self):
        blocks, _ = split_exam_blocks(PAPER)
        llm = Mock()
        llm.chat.return_value = '{"blocks":[]}'
        with tempfile.TemporaryDirectory() as tmp:
            ctx = SkillContext('paper', Path(tmp), {}, llm)
            rows, error = await _classify_exam_blocks(ctx, blocks, {'theory', 'python_programming'}, [])
        self.assertEqual(rows, [])
        self.assertIn('遗漏题块 3', error)
        self.assertIn('原 PDF 第 2–2 页', error)

    def test_missing_question_detected_by_points_and_answer_table(self):
        paper = PAPER.replace('第 2 题 变量的值是多少？', '变量的值是多少？')
        _, issues = split_exam_blocks(paper)
        self.assertTrue(any('应有 2 题' in issue for issue in issues))
        self.assertTrue(any('正文题号与答案表不一致' in issue for issue in issues))

    def test_ocr_number_gaps_use_line_classifier_only_with_declared_total(self):
        blocks, issues = split_exam_blocks(OCR_GAP_PAPER)
        self.assertTrue(issues)
        self.assertTrue(_can_resegment_ocr_question_number_gaps(blocks, issues, OCR_GAP_PAPER))
        self.assertFalse(_can_resegment_ocr_question_number_gaps(blocks, issues, OCR_GAP_PAPER.replace('题目总数：4', '考卷标题')))

    def test_fallback_exam_partition_must_match_declared_question_total(self):
        data = {'sections': [
            {'type': 'theory', 'title': '一、单选题', 'question_count': 3, 'start_line': 2, 'end_line': 6},
            {'type': 'theory', 'title': '二、判断题', 'question_count': 1, 'start_line': 7, 'end_line': 9},
        ], 'unclassified_question_sections': []}
        self.assertEqual(_mixed_exam_issues(data, OCR_GAP_PAPER), [])

        incomplete = {**data, 'sections': [{**data['sections'][0], 'question_count': 2}, data['sections'][1]]}
        issues = _mixed_exam_issues(incomplete, OCR_GAP_PAPER)
        self.assertTrue(any('声明共 4 题，分区题数合计 3 题' in issue for issue in issues))

    def test_downstream_theory_output_cannot_omit_a_question(self):
        blocks, _ = split_exam_blocks(PAPER)
        data = {'title': 'Python 一级', 'sections': [
            {'type': 'choice', 'questions': [{'stem': '图形', 'options': ['圆', '正方形']}]},
        ]}
        issues = _theory_source_issues(data, PAPER, blocks=[block for block in blocks if block.objective_kind])
        self.assertTrue(any('原卷 2 题，整理结果 1 题' in issue for issue in issues))
