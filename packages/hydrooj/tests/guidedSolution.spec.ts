import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { STATUS } from '@hydrooj/common';
import {
    buildGuidedSolutionView,
    canViewCompleteGuidedSolution,
    isFullScoreAccepted,
    parseGuidedSolutionForm,
    parseSolutionSections,
    type GuidedSolutionConfig,
} from '../src/lib/guidedSolution';

const markdown = [
    '## 算法分析',
    '先观察题目性质。',
    '### 阶段一：建模',
    '转化为状态。',
    '### 阶段二：优化',
    '使用动态规划。',
    '```md',
    '## 这不是标题',
    '```',
].join('\n');
const sections = parseSolutionSections(markdown);
const config: GuidedSolutionConfig = {
    sourceSolutionId: 'solution-id',
    analysisSectionIds: ['2-algorithm-analysis-1'],
    stages: [
        { title: '阶段 1', requiredScore: 0, sectionIds: ['3-阶段一-建模-1'] },
        { title: '阶段 2', requiredScore: 72, sectionIds: ['3-阶段二-优化-1'] },
    ],
};

describe('parseSolutionSections', () => {
    it('splits a Markdown solution by headings and ignores headings inside fenced code', () => {
        assert.deepEqual(sections.map((section) => section.heading), [
            '算法分析', '阶段一：建模', '阶段二：优化',
        ]);
        assert.match(sections[0].content, /先观察题目性质/);
        assert.doesNotMatch(sections[0].content, /阶段一：建模/);
        assert.doesNotMatch(sections[2].content, /这不是标题/);
    });
});

describe('parseGuidedSolutionForm', () => {
    it('stores section references and score gates without copying solution text', () => {
        const parsed = parseGuidedSolutionForm(
            'solution-id',
            JSON.stringify(['2-algorithm-analysis-1']),
            ['阶段 1', '阶段 2'],
            ['0', '72'],
            [JSON.stringify(['3-阶段一-建模-1']), JSON.stringify(['3-阶段二-优化-1'])],
            new Set(sections.map((section) => section.id)),
        );
        assert.deepEqual(parsed, config);
    });

    it('requires immediate analysis and rejects duplicate or unknown sections', () => {
        assert.throws(() => parseGuidedSolutionForm(
            'solution-id', '[]', ['阶段 1'], ['0'], [JSON.stringify(['3-阶段一-建模-1'])],
            new Set(sections.map((section) => section.id)),
        ), /立即开放的题目分析/);
        assert.throws(() => parseGuidedSolutionForm(
            'solution-id', JSON.stringify(['2-algorithm-analysis-1']), ['阶段 1'], ['0'],
            [JSON.stringify(['2-algorithm-analysis-1'])], new Set(sections.map((section) => section.id)),
        ), /不能重复/);
        assert.throws(() => parseGuidedSolutionForm(
            'solution-id', JSON.stringify(['missing']), [], [], [], new Set(sections.map((section) => section.id)),
        ), /不属于当前置顶题解/);
    });
});

describe('guided solution access', () => {
    it('uses the configured final-stage score rather than a fixed 100-point threshold', () => {
        assert.equal(canViewCompleteGuidedSolution(config, 71, true, false), false);
        assert.equal(canViewCompleteGuidedSolution(config, 72, true, false), true);
    });

    it('requires a formal attempt even when the configured threshold is zero', () => {
        assert.equal(canViewCompleteGuidedSolution(config, 100, false, false), false);
    });

    it('allows teacher preview and leaves the full solution gate to legacy, unconfigured problems', () => {
        assert.equal(canViewCompleteGuidedSolution(config, 0, false, true), true);
        assert.equal(canViewCompleteGuidedSolution({ ...config, stages: [] }, 0, false, false), true);
    });

    it('preserves the access threshold of older manually authored guides during migration', () => {
        const legacyConfig = {
            analysis: '旧版分析',
            stages: [
                { title: '最后阶段', requiredScore: 40, content: '旧版正文' },
            ],
        } as unknown as GuidedSolutionConfig;
        assert.equal(canViewCompleteGuidedSolution(legacyConfig, 39, true, false), false);
        assert.equal(canViewCompleteGuidedSolution(legacyConfig, 40, true, false), true);
    });

    it('only includes unlocked chapter content in the student response', () => {
        const view = buildGuidedSolutionView(config, sections, 0, true, false);
        assert.match(view.analysis, /先观察题目性质/);
        assert.match(view.stages[0].content || '', /转化为状态/);
        assert.equal(view.stages[1].unlocked, false);
        assert.equal('content' in view.stages[1], false);
        assert.equal(buildGuidedSolutionView(config, sections, 100, true, true).stages[1].unlocked, true);
    });
});

describe('isFullScoreAccepted', () => {
    it('requires both AC status and a full score to reveal pinned solutions', () => {
        assert.equal(isFullScoreAccepted(STATUS.STATUS_ACCEPTED, 100), true);
        assert.equal(isFullScoreAccepted(STATUS.STATUS_ACCEPTED, 99.99), false);
        assert.equal(isFullScoreAccepted(STATUS.STATUS_WRONG_ANSWER, 100), false);
        assert.equal(isFullScoreAccepted(STATUS.STATUS_ACCEPTED, undefined), false);
    });
});
