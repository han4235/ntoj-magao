import assert from 'node:assert/strict';
import {
    AUDIT_RULE_VERSIONS,
    auditCourseChapterProblem,
    sortChapterPidsByDifficulty,
    type SortableProblemMeta,
} from './problemAuditRubric';

function runTests() {
    // 1. 规则版本号完整
    assert.equal(AUDIT_RULE_VERSIONS.cpp, 'cpp:v1');
    assert.equal(AUDIT_RULE_VERSIONS.python, 'python:v1');
    assert.equal(AUDIT_RULE_VERSIONS.scratch, 'scratch:v1');

    // 2. C++ GESP 一级常规题超出区间 (d3 -> 建议修正为 d1)
    {
        const findings = auditCourseChapterProblem(
            { docId: 101, pid: 'P101', title: '基础循环题', difficulty: 3, tag: [] },
            {
                language: 'cpp',
                trainingId: 't1',
                trainingTitle: 'C++ 语法入门',
                nodeId: 1,
                chapterTitle: '循环累加与最值',
            },
        );
        assert.equal(findings.length, 1);
        assert.equal(findings[0].issueType, 'difficulty_out_of_range');
        assert.equal(findings[0].confidence, 'high');
        assert.equal(findings[0].autoApplySafe, true);
        assert.equal(findings[0].suggestedDifficulty, 1);
    }

    // 3. Python GESP 一级海龟绘图章允许 d1~d2，不误报 d2
    {
        const findings = auditCourseChapterProblem(
            { docId: 102, pid: 'PY102', title: '五角星绘制', difficulty: 2, tag: [] },
            {
                language: 'python',
                trainingId: 't2',
                trainingTitle: 'Python 海龟绘图',
                nodeId: 5,
                chapterTitle: '循环画正多边形与五角星',
            },
        );
        assert.equal(findings.length, 0);
    }

    // 4. Scratch 严格 1~5 标尺，d6 必须报错并建议修正到所在阶段上限
    {
        const findings = auditCourseChapterProblem(
            { docId: 201, pid: 'SC201', title: '画笔绘几何', difficulty: 6, tag: [] },
            {
                language: 'scratch',
                trainingId: 't3',
                trainingTitle: 'Scratch 逻辑基础',
                nodeId: 2,
                chapterTitle: '画笔与图形绘制',
            },
        );
        assert.equal(findings.length, 1);
        assert.equal(findings[0].issueType, 'missing_difficulty');
        assert.equal(findings[0].suggestedDifficulty, 3);
    }

    // 5. 官方 GESP 真题跨级硬锚点检测（不自动跨级迁移）
    {
        const findings = auditCourseChapterProblem(
            { docId: 301, pid: 'G4T10', title: '[GESP202406 四级] 矩阵变换', difficulty: 2, tag: ['官方真题', 'GESP四级'] },
            {
                language: 'cpp',
                trainingId: 't4',
                trainingTitle: 'C++ 基础训练',
                nodeId: 3,
                chapterTitle: '循环累加与最值',
            },
        );
        const mismatch = findings.find((f) => f.issueType === 'level_mismatch');
        assert.ok(mismatch, '应检出官方真题跨级归属冲突');
        assert.equal(mismatch.autoApplySafe, false);
        assert.equal(mismatch.suggestedDifficulty, null);
    }

    // 6. 理论客观卷误挂编程章 + 难度缺失
    {
        const findings = auditCourseChapterProblem(
            { docId: 401, pid: 'OBJ1', title: 'GESP一级理论卷', config: { type: 'objective' } },
            {
                language: 'cpp',
                trainingId: 't1',
                trainingTitle: 'C++ 语法入门',
                nodeId: 1,
                chapterTitle: '变量与算术运算',
            },
        );
        assert.ok(findings.some((f) => f.issueType === 'objective_misplaced'));
        const diffFix = findings.find((f) => f.issueType === 'objective_difficulty');
        assert.ok(diffFix);
        assert.equal(diffFix.suggestedDifficulty, 1);
    }

    // 7. 跨语言章节归属异常（Python 课中出现 C++ 专属「指针与引用」）
    {
        const findings = auditCourseChapterProblem(
            { docId: 501, pid: 'P501', title: '指针基础', difficulty: 2, tag: [] },
            {
                language: 'python',
                trainingId: 't5',
                trainingTitle: 'Python 进阶',
                nodeId: 4,
                chapterTitle: '指针与引用',
            },
        );
        assert.ok(findings.some((f) => f.issueType === 'language_mismatch'));
    }

    // 8. 通过率反差异常预警（d1 通过率 < 15% 且提交 >= 20 -> medium，不自动应用）
    {
        const findings = auditCourseChapterProblem(
            { docId: 601, pid: 'P601', title: '卡常边界题', difficulty: 1, nSubmit: 40, nAccept: 4, tag: [] },
            {
                language: 'cpp',
                trainingId: 't1',
                trainingTitle: 'C++ 语法入门',
                nodeId: 1,
                chapterTitle: '变量与算术运算',
            },
        );
        assert.equal(findings.length, 1);
        assert.equal(findings[0].issueType, 'pass_rate_anomaly');
        assert.equal(findings[0].confidence, 'medium');
        assert.equal(findings[0].autoApplySafe, false);
    }

    // 9. 章节由易到难排序（默认稳定排序 + 未定级置底）
    {
        const pmap = new Map<number, SortableProblemMeta>([
            [10, { difficulty: 3, nSubmit: 20, nAccept: 10 }],
            [11, { difficulty: undefined }],
            [12, { difficulty: 1, nSubmit: 20, nAccept: 12 }],
            [13, { difficulty: 1, nSubmit: 20, nAccept: 18 }],
            [14, { difficulty: 2, nSubmit: 5, nAccept: 5 }],
        ]);
        const stableRes = sortChapterPidsByDifficulty([10, 11, 12, 13, 14], pmap, { language: 'cpp', byPassRate: false });
        assert.equal(stableRes.changed, true);
        assert.deepEqual(stableRes.sortedPids, [12, 13, 14, 10, 11]);

        const passRateRes = sortChapterPidsByDifficulty([10, 11, 12, 13, 14], pmap, { language: 'cpp', byPassRate: true });
        assert.equal(passRateRes.changed, true);
        assert.deepEqual(passRateRes.sortedPids, [13, 12, 14, 10, 11]);
    }

    console.log('ALL problemAudit.spec.ts TESTS PASSED (9/9)');
}

runTests();
