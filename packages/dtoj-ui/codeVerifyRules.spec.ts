import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    buildHistoricalDnaBaseline,
    buildLocalFallbackQuestion,
    countEffectiveCodeLines,
    evaluateCodeOriginalityRisk,
    extractCodeDna,
    parseAiVerifyQuestionJson,
    resolveVerifyLangFamily,
} from './codeVerifyRules';

describe('codeVerifyRules: 4D originality risk engine and local fallback quiz', () => {
    it('classifies C++ and Python languages and skips Scratch / objective', () => {
        assert.equal(resolveVerifyLangFamily('cc.cc17o2'), 'cpp');
        assert.equal(resolveVerifyLangFamily('cpp'), 'cpp');
        assert.equal(resolveVerifyLangFamily('py.py3'), 'python');
        assert.equal(resolveVerifyLangFamily('pypy'), 'python');
        assert.equal(resolveVerifyLangFamily('scratch'), null);
        assert.equal(resolveVerifyLangFamily('_'), null);
    });

    it('skips ultra-short starter problems (< 12 effective non-empty lines)', () => {
        const shortCpp = [
            '#include <iostream>',
            'using namespace std;',
            'int main() {',
            '    int a, b;',
            '    cin >> a >> b;',
            '    cout << a + b << endl;',
            '    return 0;',
            '}',
        ].join('\n');
        const stats = countEffectiveCodeLines(shortCpp, 'cpp');
        assert.equal(stats.effectiveLines, 8);
        const res = evaluateCodeOriginalityRisk({
            code: shortCpp,
            lang: 'cc.cc17o2',
            difficulty: 1,
            studentRp: 15,
            statementLength: 100,
            solveDurationSec: 20,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
        });
        assert.equal(res.eligible, false);
        assert.equal(res.triggered, false);
    });

    it('passes normal Dev-C++ pasted submission without false positive', () => {
        const normalStudentCpp = [
            '#include <bits/stdc++.h>',
            'using namespace std;',
            'int a[1005], n, m, ans;',
            'int main() {',
            '    cin >> n >> m;',
            '    for (int i = 1; i <= n; i++) {',
            '        cin >> a[i];',
            '    }',
            '    sort(a + 1, a + n + 1);',
            '    for (int i = 1; i <= n; i++) {',
            '        if (a[i] >= m) {',
            '            ans++;',
            '        }',
            '    }',
            '    cout << ans << endl;',
            '    return 0;',
            '}',
        ].join('\n');
        const dna = extractCodeDna(normalStudentCpp, 'cpp');
        const baseline = buildHistoricalDnaBaseline(Array.from({ length: 6 }, () => dna));
        const res = evaluateCodeOriginalityRisk({
            code: normalStudentCpp,
            lang: 'cc.cc17o2',
            difficulty: 2,
            studentRp: 32,
            statementLength: 300,
            solveDurationSec: 420,
            recentCrossProblemCount: 1,
            sampleCopied: true,
            usedPretest: false,
            statementCopied: false,
            baseline,
        });
        assert.equal(res.eligible, true);
        assert.equal(res.triggered, false);
        assert.ok(res.riskScore < 30);

        // 正常花时间在 Dev-C++ 里手敲样例自测、提交 >=20 行代码，不加维度二辅助分
        const longerLocalDebugCpp = [
            '#include <bits/stdc++.h>',
            'using namespace std;',
            'int a[1005], b[1005], n, m, ans;',
            'int main() {',
            '    cin >> n >> m;',
            '    for (int i = 1; i <= n; i++) {',
            '        cin >> a[i];',
            '    }',
            '    for (int i = 1; i <= n; i++) {',
            '        b[i] = a[i] * 2;',
            '    }',
            '    sort(b + 1, b + n + 1);',
            '    for (int i = 1; i <= n; i++) {',
            '        if (b[i] >= m) {',
            '            ans++;',
            '        }',
            '    }',
            '    if (ans == 0) {',
            '        cout << -1 << endl;',
            '    } else {',
            '        cout << ans << endl;',
            '    }',
            '    return 0;',
            '}',
        ].join('\n');
        const resLocalDev = evaluateCodeOriginalityRisk({
            code: longerLocalDebugCpp,
            lang: 'cc.cc17o2',
            difficulty: 2,
            studentRp: 32,
            statementLength: 300,
            solveDurationSec: 420,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
            baseline,
        });
        assert.equal(resLocalDev.eligible, true);
        assert.equal(resLocalDev.triggered, false);
        assert.equal(resLocalDev.riskScore, 0);
        assert.equal(resLocalDev.reasons.length, 0);
    });

    it('flags high-suspicion screenshot-to-AI pasted code for low-RP student', () => {
        const aiGeneratedCpp = [
            '#include <iostream>',
            '#include <vector>',
            '#include <unordered_map>',
            'using namespace std;',
            'int main() {',
            '    ios::sync_with_stdio(false);',
            '    cin.tie(nullptr);',
            '    // 1. 读取输入数据',
            '    int totalCount, targetValue;',
            '    cin >> totalCount >> targetValue;',
            '    vector<int> numberList(totalCount);',
            '    unordered_map<int, int> frequencyMap;',
            '    // 2. 初始化哈希表并统计',
            '    long long pairResult = 0;',
            '    for (int i = 0; i < totalCount; i++) {',
            '        cin >> numberList[i];',
            '        int needValue = targetValue - numberList[i];',
            '        if (frequencyMap.count(needValue)) {',
            '            pairResult += frequencyMap[needValue];',
            '        }',
            '        frequencyMap[numberList[i]]++;',
            '    }',
            '    cout << pairResult << "\\n";',
            '    return 0;',
            '}',
        ].join('\n');

        const res = evaluateCodeOriginalityRisk({
            code: aiGeneratedCpp,
            lang: 'cc.cc17o2',
            difficulty: 3,
            studentRp: 28,
            statementLength: 450,
            solveDurationSec: 48,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
        });
        assert.equal(res.eligible, true);
        assert.equal(res.triggered, true);
        assert.ok(res.riskScore >= 65);
        assert.ok(res.reasons.length >= 3);

        // 维度三封顶 50 分：仅单维度命中为 50（未达 65 阈值不单独误触发），
        // 但只要再叠加任意一条 +15 分异常信号（如整段复制题面 / 耗时略偏短 / DNA 突变）即达 65 分触发
        const resDelayedAi = evaluateCodeOriginalityRisk({
            code: aiGeneratedCpp,
            lang: 'cc.cc17o2',
            difficulty: 3,
            studentRp: 12,
            statementLength: 450,
            solveDurationSec: 900,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
        });
        assert.equal(resDelayedAi.eligible, true);
        assert.equal(resDelayedAi.riskScore, 50);
        assert.equal(resDelayedAi.triggered, false);

        const resDelayedAiWithCopy = evaluateCodeOriginalityRisk({
            code: aiGeneratedCpp,
            lang: 'cc.cc17o2',
            difficulty: 3,
            studentRp: 12,
            statementLength: 450,
            solveDurationSec: 900,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: true,
        });
        assert.equal(resDelayedAiWithCopy.riskScore, 65);
        assert.equal(resDelayedAiWithCopy.triggered, true);
    });

    it('generates valid local fallback 4-choice question with highlighted snippet and parses AI JSON safely', () => {
        const dpCode = [
            '#include <bits/stdc++.h>',
            'using namespace std;',
            'int dp[1005], w[105], v[105];',
            'int main() {',
            '    int n, m;',
            '    cin >> n >> m;',
            '    for (int i = 1; i <= n; i++) cin >> w[i] >> v[i];',
            '    for (int i = 1; i <= n; i++) {',
            '        for (int j = m; j >= w[i]; j--) {',
            '            dp[j] = max(dp[j], dp[j - w[i]] + v[i]);',
            '        }',
            '    }',
            '    cout << dp[m] << endl;',
            '    return 0;',
            '}',
        ].join('\n');

        const localQ = buildLocalFallbackQuestion(dpCode, 'cpp', [], 42);
        assert.equal(localQ.source, 'local');
        assert.equal(localQ.lineNo, 9);
        assert.equal(localQ.options.length, 4);
        assert.ok(localQ.correctIndex >= 0 && localQ.correctIndex <= 3);
        assert.ok(localQ.snippet.some((l) => l.lineNo === 9 && l.highlight));

        // 避开已考过的 signature，换出全新题目
        const nextQ = buildLocalFallbackQuestion(dpCode, 'cpp', [localQ.signature], 43);
        assert.notEqual(nextQ.signature, localQ.signature);

        const aiParsed = parseAiVerifyQuestionJson(
            '{"lineNo": 9, "question": "为什么 j 要从大到小倒序循环？", "options": ["防止同一物品重复选", "按重量排序", "防止数组越界", "统计物品总数"], "correctIndex": 0}',
            dpCode,
        );
        assert.ok(aiParsed);
        assert.equal(aiParsed.source, 'ai');
        assert.equal(aiParsed.correctIndex, 0);
        assert.equal(aiParsed.snippet.find((l) => l.highlight)?.lineNo, 9);
    });

    it('enforces Rule 1: instant hard trigger (<25s, >=15 lines, first submit) and skips prior submissions', () => {
        const clean20LineCpp = [
            '#include <bits/stdc++.h>',
            'using namespace std;',
            'int a[1005], b[1005], n, ans;',
            'int main() {',
            '    cin >> n;',
            '    for (int i = 1; i <= n; i++) {',
            '        cin >> a[i];',
            '    }',
            '    for (int i = 1; i <= n; i++) {',
            '        cin >> b[i];',
            '    }',
            '    sort(a + 1, a + n + 1);',
            '    sort(b + 1, b + n + 1);',
            '    for (int i = 1; i <= n; i++) {',
            '        if (a[i] > b[i]) {',
            '            ans++;',
            '        }',
            '    }',
            '    cout << ans << endl;',
            '    return 0;',
            '}',
        ].join('\n');

        // 首次开题 7 秒交 21 行干净代码 -> 规则 1 硬触发
        const instantFirst = evaluateCodeOriginalityRisk({
            code: clean20LineCpp,
            lang: 'cc.cc17o2',
            difficulty: 2,
            studentRp: 68,
            statementLength: 300,
            solveDurationSec: 7,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
            isOfficialExam: false,
            hasPriorSubmission: false,
        });
        assert.equal(instantFirst.triggered, true);
        assert.equal(instantFirst.triggerMode, 'instant_hard');
        assert.equal(instantFirst.hasAiFingerprint, false);
        assert.equal(instantFirst.canUseRateExemption, true);

        // 若该题已有历史提交（改错重交），不触发规则 1
        const instantResubmit = evaluateCodeOriginalityRisk({
            code: clean20LineCpp,
            lang: 'cc.cc17o2',
            difficulty: 2,
            studentRp: 68,
            statementLength: 300,
            solveDurationSec: 7,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
            isOfficialExam: false,
            hasPriorSubmission: true,
        });
        assert.equal(instantResubmit.triggered, false);
        assert.equal(instantResubmit.triggerMode, 'none');

        // 官方真题触发规则 1 时绝不允许消耗免检次数（Rule 4 防套利护栏）
        const instantOfficial = evaluateCodeOriginalityRisk({
            code: clean20LineCpp,
            lang: 'cc.cc17o2',
            difficulty: 2,
            studentRp: 68,
            statementLength: 300,
            solveDurationSec: 9,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
            isOfficialExam: true,
            hasPriorSubmission: false,
        });
        assert.equal(instantOfficial.triggered, true);
        assert.equal(instantOfficial.canUseRateExemption, false);
    });

    it('enforces Rule 2 (40% gray-zone spot-check on key problems) and Rule 3 (dim1 cap 50 server burst backstop)', () => {
        const clean20LineCpp = [
            '#include <bits/stdc++.h>',
            'using namespace std;',
            'int a[1005], n, k, ans;',
            'int main() {',
            '    cin >> n >> k;',
            '    for (int i = 1; i <= n; i++) {',
            '        cin >> a[i];',
            '    }',
            '    sort(a + 1, a + n + 1);',
            '    for (int i = 1; i <= n; i++) {',
            '        if (a[i] >= k) {',
            '            ans += a[i];',
            '        }',
            '    }',
            '    if (ans == 0) {',
            '        cout << -1 << endl;',
            '    } else {',
            '        cout << ans << endl;',
            '    }',
            '    return 0;',
            '}',
        ].join('\n');

        // 规则 2：普及−(d2) 灰区（31s < minSec）+ 大段粘贴 + 无自测/未复制样例 -> 40% 概率抽检
        const grayHit = evaluateCodeOriginalityRisk({
            code: clean20LineCpp,
            lang: 'cc.cc17o2',
            difficulty: 2,
            studentRp: 68,
            statementLength: 300,
            solveDurationSec: 31,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
            isOfficialExam: false,
            codePasted: true,
            randomVal: 0.39,
        });
        assert.equal(grayHit.triggered, true);
        assert.equal(grayHit.triggerMode, 'gray_spotcheck');
        assert.equal(grayHit.canUseRateExemption, true);

        const grayMiss = evaluateCodeOriginalityRisk({
            code: clean20LineCpp,
            lang: 'cc.cc17o2',
            difficulty: 2,
            studentRp: 68,
            statementLength: 300,
            solveDurationSec: 31,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
            isOfficialExam: false,
            codePasted: true,
            randomVal: 0.41,
        });
        assert.equal(grayMiss.triggered, false);

        // 入门题（d1 且非官方真题）不走规则 2 灰区抽检
        const d1NoSpotcheck = evaluateCodeOriginalityRisk({
            code: clean20LineCpp,
            lang: 'cc.cc17o2',
            difficulty: 1,
            studentRp: 68,
            statementLength: 300,
            solveDurationSec: 31,
            recentCrossProblemCount: 0,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
            isOfficialExam: false,
            codePasted: true,
            randomVal: 0.05,
        });
        assert.equal(d1NoSpotcheck.triggered, false);

        // 规则 3：服务端连刷兜底（dim1 上限 50：极速 +30 + 15 分钟连刷 >=3 题 +20 + 未自测 +15 = 65 -> 100% 触发，即使 d1 且未粘贴）
        const burstBackstop = evaluateCodeOriginalityRisk({
            code: clean20LineCpp,
            lang: 'cc.cc17o2',
            difficulty: 1,
            studentRp: 68,
            statementLength: 300,
            solveDurationSec: 30,
            recentCrossProblemCount: 3,
            sampleCopied: false,
            usedPretest: false,
            statementCopied: false,
            isOfficialExam: false,
            codePasted: false,
        });
        assert.equal(burstBackstop.triggered, true);
        assert.equal(burstBackstop.triggerMode, 'score');
        assert.equal(burstBackstop.riskScore, 65);
        assert.equal(burstBackstop.canUseRateExemption, true);
    });
});
