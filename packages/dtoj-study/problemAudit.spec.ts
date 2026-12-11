import assert from 'node:assert/strict';
import {
    buildProblemAuditAiPrompt,
    extractAuditStatementSnippet,
    parseCustomProblemTokens,
    parseProblemAuditAiResponse,
    reviewProblemWithAi,
} from './problemAuditAi';
import {
    AUDIT_RULE_VERSIONS,
    auditCourseChapterProblem,
    isNewBadgeProblem,
    NEW_PROBLEM_WINDOW_MS,
    shouldScanInIncrementalMode,
    sortChapterPidsByDifficulty,
    type SortableProblemMeta,
} from './problemAuditRubric';

async function runTests() {
    // 1. 规则版本号完整
    assert.equal(AUDIT_RULE_VERSIONS.cpp, 'cpp:v1.3');
    assert.equal(AUDIT_RULE_VERSIONS.python, 'python:v1.3');
    assert.equal(AUDIT_RULE_VERSIONS.scratch, 'scratch:v1');

    // 2. C++ GESP 一级允许 d1~d2（d2 不误报，d3 超出区间建议修正为 d2）
    {
        const okD2 = auditCourseChapterProblem(
            { docId: 100, pid: 'P100', title: '循环进阶练习', difficulty: 2, tag: [] },
            {
                language: 'cpp',
                trainingId: 't1',
                trainingTitle: 'C++ 语法入门',
                nodeId: 1,
                chapterTitle: '循环累加与最值',
            },
        );
        assert.equal(okD2.length, 0);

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
        assert.equal(findings[0].suggestedDifficulty, 2);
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

    // 10. 回归测试：GESP2025xxx 带年份题号不误判为 2 级，且 YAML 字符串 config 的客观卷能准确给出建议难度
    {
        // GESP2025610（一级客观题，d1，位于一级理论训练）-> 不误报
        const f1 = auditCourseChapterProblem(
            {
                docId: 701,
                pid: 'GESP2025610',
                title: 'GESP202506一级客观题',
                difficulty: 1,
                config: 'type: objective\nanswers: {}',
                tag: [],
            },
            {
                language: 'cpp',
                trainingId: 't-th1',
                trainingTitle: 'GESP一级理论训练',
                nodeId: 1,
                chapterTitle: '2025年6月认证',
                courseLevelFallback: '1',
            },
        );
        assert.equal(f1.length, 0);

        // GESP2025670（七级客观题，d4，位于七级理论训练）-> 超出 GESP7~8 理论卷允许区间（2~3），中置信度建议调整为 3（普及/提高−）
        const f7 = auditCourseChapterProblem(
            {
                docId: 702,
                pid: 'GESP2025670',
                title: 'GESP202506七级客观题',
                difficulty: 4,
                config: 'type: objective\nanswers: {}',
                tag: [],
            },
            {
                language: 'cpp',
                trainingId: 't-th7',
                trainingTitle: 'GESP七级理论训练',
                nodeId: 1,
                chapterTitle: '2025年6月认证',
                courseLevelFallback: '7',
            },
        );
        assert.equal(f7.length, 1);
        assert.equal(f7[0].issueType, 'objective_difficulty');
        assert.equal(f7[0].confidence, 'medium');
        assert.equal(f7[0].autoApplySafe, false);
        assert.equal(f7[0].suggestedDifficulty, 3);

        // GESP2025303（三级客观题，d2，位于三级理论训练）-> 不误报
        const f3 = auditCourseChapterProblem(
            {
                docId: 703,
                pid: 'GESP2025303',
                title: 'GESP202503三级客观题',
                difficulty: 2,
                config: 'type: objective\nanswers: {}',
                tag: [],
            },
            {
                language: 'cpp',
                trainingId: 't-th3',
                trainingTitle: 'GESP三级理论训练',
                nodeId: 1,
                chapterTitle: '2025年3月认证',
                courseLevelFallback: '3',
            },
        );
        assert.equal(f3.length, 0);
    }

    // 11. Phase 2：题面摘要提取（支持 JSON 多语言对象 + 剔除 base64 图片 + 截断）
    {
        const rawJson = JSON.stringify({ zh: '给定 $N \\le 10^5$，求最短路。\n![img](data:image/png;base64,AAAA1234)' });
        const snippet = extractAuditStatementSnippet(rawJson, 200);
        assert.ok(snippet.includes('最短路'));
        assert.ok(snippet.includes('[图片]'));
        assert.ok(!snippet.includes('base64'));
    }

    // 12. Phase 2：AI 提示词包含语言标尺与边界信息
    {
        const prompt = buildProblemAuditAiPrompt({
            language: 'scratch',
            pidSlug: 'SC301',
            problemTitle: '多角色迷宫寻路',
            rawContent: '用克隆体与广播实现迷宫寻路',
            tags: ['克隆体'],
            currentDifficulty: 2,
            nSubmit: 30,
            nAccept: 3,
            isOfficialGesp: false,
            officialLevel: '',
            trainingTitle: 'Scratch 逻辑基础',
            chapterTitle: '画笔与图形绘制',
            chapterLevelLabel: '第2阶段·逻辑基础',
            rule: { primaryMin: 2, primaryMax: 2, allowedMin: 1, allowedMax: 3, objectiveDefault: 1 },
            existingIssueReason: '通过率偏低',
        });
        assert.ok(prompt.includes('Scratch 独立 5 级标尺'));
        assert.ok(prompt.includes('SC301'));
        assert.ok(prompt.includes('通过率偏低'));
    }

    // 13. Phase 2：AI 响应 JSON 解析（含 Markdown 代码块包裹 + Scratch 上限钳位 + 非法 JSON 兜底）
    {
        const fenced = '```json\n{"verdict":"adjust_difficulty","suggestedDifficulty":7,"chapterFit":"too_hard_for_chapter","suggestedChapterHint":"第4阶段·算法创作","confidence":"high","reason":"涉及复杂迷宫寻路与多角色状态机"}\n```';
        const parsed = parseProblemAuditAiResponse(fenced, 'scratch');
        assert.ok(parsed);
        assert.equal(parsed.verdict, 'adjust_difficulty');
        assert.equal(parsed.suggestedDifficulty, 5);
        assert.equal(parsed.chapterFit, 'too_hard_for_chapter');
        assert.equal(parsed.suggestedChapterHint, '第4阶段·算法创作');

        const bad = parseProblemAuditAiResponse('这不是 JSON', 'cpp');
        assert.equal(bad, null);
    }

    // 14. Phase 2：reviewProblemWithAi 端到端 mock 验证（正常 JSON + 异常文本优雅降级）
    {
        const okRes = await reviewProblemWithAi(
            {
                language: 'cpp',
                pidSlug: 'P900',
                problemTitle: '最短路径模板',
                rawContent: '使用 Dijkstra 求单源最短路，n <= 10^5。',
                tags: ['图论'],
                currentDifficulty: 1,
                nSubmit: 50,
                nAccept: 4,
                isOfficialGesp: false,
                officialLevel: '',
                trainingTitle: 'C++ 基础',
                chapterTitle: '循环累加与最值',
                chapterLevelLabel: 'GESP一级',
                rule: { primaryMin: 1, primaryMax: 1, allowedMin: 1, allowedMax: 2, objectiveDefault: 1 },
            },
            async () => JSON.stringify({
                verdict: 'misplaced_chapter',
                suggestedDifficulty: 4,
                chapterFit: 'wrong_topic',
                suggestedChapterHint: 'GESP八级·最短路',
                confidence: 'high',
                reason: '考查堆优化 Dijkstra 最短路，远超 GESP 一级循环章。',
            }),
        );
        assert.equal(okRes.verdict, 'misplaced_chapter');
        assert.equal(okRes.suggestedDifficulty, 4);
        assert.equal(okRes.suggestedChapterHint, 'GESP八级·最短路');

        const fallbackRes = await reviewProblemWithAi(
            {
                language: 'cpp',
                pidSlug: 'P901',
                problemTitle: '测试题',
                rawContent: '测试',
                tags: [],
                currentDifficulty: 2,
                nSubmit: 0,
                nAccept: 0,
                isOfficialGesp: false,
                officialLevel: '',
                trainingTitle: 'C++',
                chapterTitle: '数组',
                chapterLevelLabel: 'GESP三级',
                rule: null,
            },
            async () => '模型返回了非 JSON 的自然语言说明',
        );
        assert.equal(fallbackRes.verdict, 'needs_manual');
        assert.equal(fallbackRes.suggestedDifficulty, null);
    }

    // 15. Phase 2：批量指定题号解析（中英文逗号/分号/空白/换行 + 去重）
    {
        const tokens = parseCustomProblemTokens('P1001, GESP2025670，p1001\n2036；G4T10  2036');
        assert.deepEqual(tokens, ['P1001', 'GESP2025670', '2036', 'G4T10']);
        assert.deepEqual(parseCustomProblemTokens(''), []);
    }

    // 16. 回归测试：CSP-J / CSP-S 初赛试卷按考试等级定级不误报，未映射级别的理论试卷不兜底为 1·入门
    {
        const cspj = auditCourseChapterProblem(
            {
                docId: 801,
                pid: 'CSPJ2021',
                title: '2021年CSP-J初赛真题',
                difficulty: 3,
                config: 'type: objective\nanswers: {}',
                tag: [],
            },
            {
                language: 'cpp',
                trainingId: 't-cspj',
                trainingTitle: 'CSP-J 初赛训练',
                nodeId: 1,
                chapterTitle: '历年真题',
            },
        );
        assert.equal(cspj.length, 0);

        const csps = auditCourseChapterProblem(
            {
                docId: 802,
                pid: 'CSPS2024',
                title: '2024年CSP-S初赛真题',
                difficulty: 4,
                config: 'type: objective\nanswers: {}',
                tag: [],
            },
            {
                language: 'cpp',
                trainingId: 't-csps',
                trainingTitle: 'CSP-S 初赛训练',
                nodeId: 1,
                chapterTitle: '历年真题',
            },
        );
        assert.equal(csps.length, 0);

        const unmapped = auditCourseChapterProblem(
            {
                docId: 803,
                pid: 'THEORY99',
                title: '综合理论测试卷',
                difficulty: 3,
                config: 'type: objective\nanswers: {}',
                tag: [],
            },
            {
                language: 'cpp',
                trainingId: 't-th-other',
                trainingTitle: '信息学理论模拟训练',
                nodeId: 1,
                chapterTitle: '模拟试卷',
            },
        );
        assert.equal(unmapped.length, 0);
    }

    // 17. 新题增量扫描严格对齐站内 30 天 new 标记 + 从未体检过
    {
        const nowMs = Date.UTC(2026, 11, 11, 0, 0, 0);
        const makeId = (ms: number) => ({ getTimestamp: () => new Date(ms) });
        const fiveDaysAgo = nowMs - 5 * 24 * 60 * 60 * 1000;
        const thirtyOneDaysAgo = nowMs - (NEW_PROBLEM_WINDOW_MS + 24 * 60 * 60 * 1000);
        const twentyNineDaysAgoHex = `${Math.floor((nowMs - 29 * 24 * 60 * 60 * 1000) / 1000).toString(16).padStart(8, '0')}0000000000000000`;

        assert.equal(isNewBadgeProblem({ _id: makeId(fiveDaysAgo) }, nowMs), true);
        assert.equal(isNewBadgeProblem({ _id: makeId(thirtyOneDaysAgo) }, nowMs), false);
        assert.equal(isNewBadgeProblem({ _id: twentyNineDaysAgoHex }, nowMs), true);

        // 近 30 天新题且从未体检过 -> 应扫描
        assert.equal(shouldScanInIncrementalMode({ _id: makeId(fiveDaysAgo) }, nowMs), true);
        // 近 30 天新题但已体检过 -> 跳过
        assert.equal(shouldScanInIncrementalMode({ _id: makeId(fiveDaysAgo), auditCheckedAt: new Date(nowMs - 1000) }, nowMs), false);
        // 超过 30 天老题即便未体检过 -> 跳过
        assert.equal(shouldScanInIncrementalMode({ _id: makeId(thirtyOneDaysAgo) }, nowMs), false);
    }

    // 18. 回归测试：GESP 三级常规编程题允许 d1~d3（d3 不误报，d4 建议调整为 d3）
    {
        const okD3 = auditCourseChapterProblem(
            { docId: 3950, pid: 'P3950', title: '分组上课', difficulty: 3, tag: [] },
            {
                language: 'cpp',
                trainingId: 't-enum',
                trainingTitle: '枚举、递推与分治',
                nodeId: 1,
                chapterTitle: '单重与多重枚举',
                courseLevelFallback: '3',
            },
        );
        assert.equal(okD3.length, 0);

        const highD4 = auditCourseChapterProblem(
            { docId: 3951, pid: 'P3951', title: '进阶枚举题', difficulty: 4, tag: [] },
            {
                language: 'cpp',
                trainingId: 't-enum',
                trainingTitle: '枚举、递推与分治',
                nodeId: 1,
                chapterTitle: '单重与多重枚举',
                courseLevelFallback: '3',
            },
        );
        assert.equal(highD4.length, 1);
        assert.equal(highD4[0].suggestedDifficulty, 3);
    }

    console.log('ALL problemAudit.spec.ts TESTS PASSED (18/18)');
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
