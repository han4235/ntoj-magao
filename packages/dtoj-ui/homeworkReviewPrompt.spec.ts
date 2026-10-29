import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    buildHomeworkReviewPrompt, homeworkReviewStatement, normalizeHomeworkReviewAnswers, parseHomeworkReviewConfig,
} from './homeworkReviewPrompt';

describe('homework review prompt materials', () => {
    it('keeps objective answer keys from raw YAML and removes scoring metadata', () => {
        const config = parseHomeworkReviewConfig([
            'type: objective',
            'answers:',
            "  '1': [A, 2]",
            "  '2': [[B, C], 4]",
        ].join('\n'));

        assert.equal(config.type, 'objective');
        assert.deepEqual(normalizeHomeworkReviewAnswers(config.answers), { 1: 'A', 2: ['B', 'C'] });
    });

    it('formats objective answer-weight maps as accepted choices', () => {
        assert.deepEqual(normalizeHomeworkReviewAnswers({ 1: { A: 0, B: 2, C: 0 } }), { 1: ['B'] });
    });

    it('refuses to provide an answer when the config has no usable key', () => {
        assert.equal(normalizeHomeworkReviewAnswers({}), null);
        assert.equal(normalizeHomeworkReviewAnswers({ 1: [null, 2] }), null);
    });

    it('selects the Chinese statement from localized question content', () => {
        assert.equal(
            homeworkReviewStatement(JSON.stringify({ en: 'Rename the file.', zh: '右键选择重命名。' })),
            '右键选择重命名。',
        );
        assert.equal(homeworkReviewStatement('普通 Markdown 题面'), '普通 Markdown 题面');
        assert.equal(homeworkReviewStatement(null), '');
    });

    it('sends the actual question, normalized answer, and submitted answer together', () => {
        const config = parseHomeworkReviewConfig([
            'type: objective',
            'answers:',
            "  '1': [A, 2]",
        ].join('\n'));
        const expectedAnswers = normalizeHomeworkReviewAnswers(config.answers);
        const statement = homeworkReviewStatement(JSON.stringify({
            zh: '选中文件后，立即完成什么操作可输入新文件名？A. 右键选择重命名 B. 双击左键',
        }));
        const prompt = buildHomeworkReviewPrompt({
            title: 'GESP 一级理论第 17 题',
            judgeStatus: 'WA',
            statement,
            language: '_',
            isObjective: true,
            expectedAnswers,
            submission: "'1': B",
        });

        assert.match(prompt, /选中文件后，立即完成什么操作/);
        assert.match(prompt, /标准答案（已去除分值）：\{"1":"A"\}/);
        assert.match(prompt, /提交答案：\n\n'1': B/);
        assert.match(prompt, /作答与正确性/);
        assert.match(prompt, /不要称呼阅读者/);
        assert.doesNotMatch(prompt, /学生作答与正确性|学生提交答案：/);
        assert.match(prompt, /结论必须为需订正/);
    });
});
