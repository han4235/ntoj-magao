import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
    clampAndValidateSnakeReport,
    evaluate2048Reward,
    evaluatePathfinderReward,
    evaluateSnakeReward,
    init2048Board,
    PATHFINDER_LEVELS,
    replay2048Game,
    simulatePathfinderProgram,
    slide2048Board,
    SNAKE_MAPS,
    type PathfinderBlock,
} from './phase2Rules';
import {
    DIAMOND_ALL_ITEMS,
    DIAMOND_CARDS,
    DIAMOND_DECORATION_CSS,
    DIAMOND_FRAMES,
    DIAMOND_SVG_ICON,
    DIAMOND_TITLES,
    getCardById,
    getCatalogItemById,
    getFrameById,
    getTitleById,
} from './catalog';
import {
    getActiveSiteNotices,
    normalizeSiteNotices,
    applyMemoryFlip,
    applyMinesReveal,
    BONUS_EVENT_MAX_CRIT_RATE,
    calcMinesPotentialReward,
    classifyProblemDropBand,
    computeFirstAcSeasonPoints,
    DIAMOND_GAMES,
    DIAMOND_TIERS,
    DUPLICATE_REFUND,
    emptyFocusLock,
    evaluateBonusEvent,
    evaluateFocusLock,
    evaluateMemoryGrade,
    evaluateQuarterHonor,
    formatDateTimeInputCN,
    getBoxRarityWeights,
    getCrossedTierPromotions,
    getDayKey,
    getDefaultDiamondConfig,
    getMinesMultiplier,
    getNextSeasonKey,
    getPreviousSeasonKey,
    getQuarterInfo,
    getSeasonKey,
    getShanghaiDayStartUtc,
    getSoftInheritPoints,
    getTierByPoints,
    isPretestOrGenerateContest,
    isScratchProblemLike,
    isTierAtLeast,
    listCompletedQuartersBetween,
    MINES_BOMB_CONSOLATION,
    MINES_MULTIPLIERS,
    MINES_TICKET_COST,
    MINES_TREASURE_BONUS,
    MONTHLY_MILESTONES,
    normalizeBonusEvent,
    normalizeDiamondConfig,
    parseObjectiveConfigLite,
    parseShanghaiDateTimeInput,
    RECORD_GENERATE_HEX,
    RECORD_PRETEST_HEX,
    resolveDailyCheckinReward,
    resolveEffectiveAcDropConfig,
    rollFirstAcDrop,
    rollWeightedRarity,
    type MemoryGameState,
    type MinesGameState,
    type SeasonHistoryEntry,
} from './rules';

describe('dtoj-diamond: 日历、赛季与季度荣誉规则', () => {
    it('按 UTC+8 精确切分自然月与自然日', () => {
        // 2026-11-30 23:59:59 UTC+8 => 2026-11-30T15:59:59Z
        assert.equal(getSeasonKey(new Date('2026-11-30T15:59:59Z')), '2026-11');
        assert.equal(getDayKey(new Date('2026-11-30T15:59:59Z')), '2026-11-30');
        // 2026-12-01 00:00:00 UTC+8 => 2026-11-30T16:00:00Z
        assert.equal(getSeasonKey(new Date('2026-11-30T16:00:00Z')), '2026-12');
        assert.equal(getDayKey(new Date('2026-11-30T16:00:00Z')), '2026-12-01');
    });

    it('跨年上下月计算正确', () => {
        assert.equal(getPreviousSeasonKey('2026-01'), '2025-12');
        assert.equal(getNextSeasonKey('2025-12'), '2026-01');
        assert.equal(getPreviousSeasonKey('2026-06'), '2026-05');
        assert.equal(getNextSeasonKey('2026-06'), '2026-07');
    });

    it('按春(3-5)/暑(6-8)/秋(9-11)/冬(12-2)划分季度并识别已结季度', () => {
        const spring = getQuarterInfo('2026-05');
        assert.equal(spring.quarterKey, '2026-spring');
        assert.equal(spring.isLastMonthOfQuarter, true);
        assert.deepEqual(spring.months, ['2026-03', '2026-04', '2026-05']);

        const winterDec = getQuarterInfo('2026-12');
        const winterFeb = getQuarterInfo('2027-02');
        assert.equal(winterDec.quarterKey, '2026-winter');
        assert.equal(winterFeb.quarterKey, '2026-winter');
        assert.equal(winterFeb.isLastMonthOfQuarter, true);
        assert.deepEqual(winterFeb.months, ['2026-12', '2027-01', '2027-02']);

        // 5月跨到6月：春季刚结束
        const q1 = listCompletedQuartersBetween('2026-05', '2026-06');
        assert.deepEqual(q1.map((q) => q.quarterKey), ['2026-spring']);

        // 同季度内不触发季度结算
        assert.deepEqual(listCompletedQuartersBetween('2026-03', '2026-05'), []);

        // 跨多月（2月到9月）：冬季、春季、暑期均完成
        const qMulti = listCompletedQuartersBetween('2026-02', '2026-09');
        assert.deepEqual(qMulti.map((q) => q.quarterKey), ['2025-winter', '2026-spring', '2026-summer']);
    });

    it('季度荣誉勋章按最高段位与王者印记数评定', () => {
        const spring = getQuarterInfo('2026-05');
        const makeHist = (seasonKey: string, tierId: SeasonHistoryEntry['tierId']): SeasonHistoryEntry => ({
            seasonKey,
            seasonPoints: 700,
            tierId,
            tierName: tierId,
            kingStars: 1,
            settleBonus: 120,
            settledAt: new Date(),
        });

        const legendary = evaluateQuarterHonor(spring, [makeHist('2026-03', 'king'), makeHist('2026-05', 'king')]);
        assert.equal(legendary?.tier, 'legendary');
        assert.equal(legendary?.bonusDiamonds, 180);

        const king = evaluateQuarterHonor(spring, [makeHist('2026-04', 'king'), makeHist('2026-05', 'diamond')]);
        assert.equal(king?.tier, 'king');
        assert.equal(king?.bonusDiamonds, 120);

        const diamond = evaluateQuarterHonor(spring, [makeHist('2026-03', 'diamond')]);
        assert.equal(diamond?.tier, 'diamond');
        assert.equal(diamond?.bonusDiamonds, 50);

        const silver = evaluateQuarterHonor(spring, [makeHist('2026-03', 'silver')]);
        assert.equal(silver, null);
    });
});

describe('dtoj-diamond: 7 大段位、小阶、晋级礼盒与软继承', () => {
    it('7 大段位门槛与小阶划分准确', () => {
        assert.equal(DIAMOND_TIERS.length, 7);

        const b3 = getTierByPoints(0);
        assert.equal(b3.tierId, 'bronze');
        assert.equal(b3.subTier, 'III');
        assert.equal(b3.nextTierPoints, 50);

        const b1 = getTierByPoints(49);
        assert.equal(b1.tierId, 'bronze');
        assert.equal(b1.subTier, 'I');

        const s3 = getTierByPoints(50);
        assert.equal(s3.tierId, 'silver');
        assert.equal(s3.subTier, 'III');

        const g = getTierByPoints(120);
        assert.equal(g.tierId, 'gold');

        const p = getTierByPoints(220);
        assert.equal(p.tierId, 'platinum');

        const d = getTierByPoints(350);
        assert.equal(d.tierId, 'diamond');
        assert.equal(d.softInheritEligible, true);

        const st = getTierByPoints(500);
        assert.equal(st.tierId, 'star');
        assert.equal(st.softInheritEligible, true);

        const k0 = getTierByPoints(650);
        assert.equal(k0.tierId, 'king');
        assert.equal(k0.kingStars, 0);
        assert.equal(k0.nextTierPoints, 710);

        const k1 = getTierByPoints(710);
        assert.equal(k1.tierId, 'king');
        assert.equal(k1.kingStars, 1);
        assert.equal(k1.subTier, '1★');
        assert.equal(k1.nextTierPoints, 770);

        const k3 = getTierByPoints(835);
        assert.equal(k3.kingStars, 3);
    });

    it('跨段晋级礼盒支持一次连跨与防重复发放', () => {
        const single = getCrossedTierPromotions(45, 58, []);
        assert.deepEqual(single.map((t) => [t.id, t.promoteBonus]), [['silver', 15]]);

        const multi = getCrossedTierPromotions(40, 130, []);
        assert.deepEqual(multi.map((t) => [t.id, t.promoteBonus]), [['silver', 15], ['gold', 25]]);

        // 软继承白银已标记 promotedTiers=['silver']，不得重复领白银礼盒
        const dedup = getCrossedTierPromotions(40, 130, ['silver']);
        assert.deepEqual(dedup.map((t) => [t.id, t.promoteBonus]), [['gold', 25]]);

        // 同段内加分或倒退不发晋级礼盒
        assert.equal(getCrossedTierPromotions(60, 110, []).length, 0);
        assert.equal(getCrossedTierPromotions(200, 150, []).length, 0);
    });

    it('仅钻石/星耀/王者享下月白银 50 分软继承', () => {
        assert.equal(getSoftInheritPoints('bronze'), 0);
        assert.equal(getSoftInheritPoints('silver'), 0);
        assert.equal(getSoftInheritPoints('gold'), 0);
        assert.equal(getSoftInheritPoints('platinum'), 0);
        assert.equal(getSoftInheritPoints('diamond'), 50);
        assert.equal(getSoftInheritPoints('star'), 50);
        assert.equal(getSoftInheritPoints('king'), 50);
        assert.equal(isTierAtLeast('gold', 'silver'), true);
        assert.equal(isTierAtLeast('silver', 'gold'), false);
    });

    it('月度里程碑宝箱为 50/150/350/650 四档，跨月结算礼包按合理梯度发放', () => {
        assert.deepEqual(
            MONTHLY_MILESTONES.map((m) => [m.id, m.points, m.diamonds, m.minCardRarity]),
            [
                ['m50', 50, 10, null],
                ['m150', 150, 20, null],
                ['m350', 350, 35, 'R'],
                ['m650', 650, 60, 'SR'],
            ],
        );
        assert.deepEqual(
            DIAMOND_TIERS.map((t) => [t.id, t.settleBonus]),
            [
                ['bronze', 0],
                ['silver', 5],
                ['gold', 12],
                ['platinum', 20],
                ['diamond', 35],
                ['star', 50],
                ['king', 80],
            ],
        );
    });
});

describe('dtoj-diamond: 首 AC 掉落分档、10% 双倍暴击与防刷过滤', () => {
    it('编程题、客观题（小卷/大卷）、Scratch 作品分档准确', () => {
        assert.equal(classifyProblemDropBand({ source: 'code', pdoc: { difficulty: 1 } }), 'basic');
        assert.equal(classifyProblemDropBand({ source: 'code', pdoc: { difficulty: 2 } }), 'basic');
        assert.equal(classifyProblemDropBand({ source: 'code', pdoc: {} }), 'basic');
        assert.equal(classifyProblemDropBand({ source: 'code', pdoc: { difficulty: 3 } }), 'medium');
        assert.equal(classifyProblemDropBand({ source: 'code', pdoc: { difficulty: 4 } }), 'medium');
        assert.equal(classifyProblemDropBand({ source: 'code', pdoc: { difficulty: 5 } }), 'hard');
        assert.equal(classifyProblemDropBand({ source: 'code', pdoc: { difficulty: 7 } }), 'hard');

        assert.equal(classifyProblemDropBand({ source: 'scratch', pdoc: { difficulty: 1 } }), 'medium');
        assert.equal(isScratchProblemLike({ tag: ['Scratch'] }), true);
        assert.equal(isScratchProblemLike({ pid: 'SCWORK01' }), true);
        assert.equal(isScratchProblemLike({ config: { langs: ['scratch'] } }), true);

        const smallObj = { type: 'objective', answers: { '1': ['A', 10], '2': ['B', 10] } };
        assert.equal(classifyProblemDropBand({ pdoc: { config: smallObj } }), 'basic');

        const bigAnswers: Record<string, unknown> = {};
        for (let i = 1; i <= 15; i++) bigAnswers[String(i)] = ['A', 2];
        assert.equal(classifyProblemDropBand({ pdoc: { config: { type: 'objective', answers: bigAnswers } } }), 'medium');

        // 字符串 YAML 客观题配置解析
        const yamlStr = 'type: objective\nanswers:\n  "1": ["A", 2]\n  "2": ["B", 2]\n  "3": ["C", 2]\n';
        assert.deepEqual(parseObjectiveConfigLite(yamlStr), { isObjective: true, questionCount: 3 });
    });

    it('掉落区间与 10% 双倍暴击精确计算', () => {
        const cfg = getDefaultDiamondConfig();
        // rng 序列: [0.0, 0.05] => 最低基础值 + 触发暴击 (< 0.1)
        let i = 0;
        const critSeq = [0.0, 0.05];
        const critDrop = rollFirstAcDrop('basic', cfg, () => critSeq[i++]);
        assert.equal(critDrop.baseAmount, 5);
        assert.equal(critDrop.isCrit, true);
        assert.equal(critDrop.amount, 10);

        // rng 序列: [0.999, 0.5] => 最高基础值 + 不暴击
        i = 0;
        const normalSeq = [0.999, 0.5];
        const hardDrop = rollFirstAcDrop('hard', cfg, () => normalSeq[i++]);
        assert.equal(hardDrop.baseAmount, 16);
        assert.equal(hardDrop.isCrit, false);
        assert.equal(hardDrop.amount, 16);
    });

    it('自测/数据生成 contest 被准确识别过滤', () => {
        assert.equal(isPretestOrGenerateContest(RECORD_PRETEST_HEX), true);
        assert.equal(isPretestOrGenerateContest(RECORD_GENERATE_HEX), true);
        assert.equal(isPretestOrGenerateContest({ toHexString: () => RECORD_PRETEST_HEX }), true);
        assert.equal(isPretestOrGenerateContest('66f1a2b3c4d5e6f708192a3b'), false);
        assert.equal(isPretestOrGenerateContest(undefined), false);
    });
});

describe('dtoj-diamond: 配置归一化与上课专注锁', () => {
    it('支持含空格与小数点的小组专注锁，且到期自动解除', () => {
        const now = Date.parse('2026-12-07T06:00:00Z');
        const cfg = normalizeDiamondConfig({
            globalFocusLock: { enabled: false, until: null, reason: '' },
            groupFocusLocks: {
                'C++ 2.0 提高班': {
                    enabled: true,
                    until: new Date(now + 3600 * 1000),
                    reason: '正在讲解动规例题',
                },
                已过期班: {
                    enabled: true,
                    until: new Date(now - 60 * 1000),
                    reason: '旧锁',
                },
            },
        });

        const locked = evaluateFocusLock(cfg, ['其他组', 'C++ 2.0 提高班'], now);
        assert.equal(locked.locked, true);
        assert.equal(locked.scope, 'group');
        assert.equal(locked.groupName, 'C++ 2.0 提高班');

        const unlockedOther = evaluateFocusLock(cfg, ['其他组'], now);
        assert.equal(unlockedOther.locked, false);

        const unlockedExpired = evaluateFocusLock(cfg, ['已过期班'], now);
        assert.equal(unlockedExpired.locked, false);

        // 全站专注锁优先拦截所有学生
        const globalCfg = {
            ...cfg,
            globalFocusLock: {
                ...emptyFocusLock(),
                enabled: true,
                until: new Date(now + 7200 * 1000),
                reason: '月考进行中',
            },
        };
        const gRes = evaluateFocusLock(globalCfg, [], now);
        assert.equal(gRes.locked, true);
        assert.equal(gRes.scope, 'global');
    });

    it('默认配置与归一化：每日游戏6局、首AC上限15题、SSR大保底80抽及学习中心动态激励', () => {
        const def = getDefaultDiamondConfig();
        assert.equal(def.dailyGameLimit, 6);
        assert.equal(def.dailyFirstAcLimit, 15);
        assert.equal(def.boxConfig.ssrPityThreshold, 80);
        assert.deepEqual(def.studyRewards, {
            checkinGreatBase: 2,
            checkinNormalBase: 1,
            checkinGoodAcBonus: 2,
            checkinBadAcBonus: 4,
            streakWeek1: 6,
            streakWeek2to3: 10,
            streakWeek4to7: 15,
            streakWeek8Plus: 20,
            weeklyQuestReward: 35,
        });

        const custom = normalizeDiamondConfig({
            dailyFirstAcLimit: 0,
            boxConfig: { ssrPityThreshold: 0 },
            studyRewards: { checkinGreatBase: 3, checkinBadAcBonus: 6, weeklyQuestReward: 40 },
        });
        assert.equal(custom.dailyFirstAcLimit, 0);
        assert.equal(custom.boxConfig.ssrPityThreshold, 0);
        assert.equal(custom.studyRewards.checkinGreatBase, 3);
        assert.equal(custom.studyRewards.checkinBadAcBonus, 6);
        assert.equal(custom.studyRewards.weeklyQuestReward, 40);
        assert.equal(custom.studyRewards.streakWeek1, 6);

        assert.equal(resolveDailyCheckinReward('大吉', custom.studyRewards).baseAmount, 3);
        assert.equal(resolveDailyCheckinReward('中凶', custom.studyRewards).bonusAmount, 6);

        // UTC+8 当日起始时间边界校验：2026-12-08 00:00:00+08:00 === 2026-12-07T16:00:00.000Z
        assert.equal(
            getShanghaiDayStartUtc(new Date('2026-12-07T16:00:01Z')).toISOString(),
            '2026-12-07T16:00:00.000Z',
        );
        assert.equal(
            getShanghaiDayStartUtc(new Date('2026-12-07T15:59:59Z')).toISOString(),
            '2026-12-06T16:00:00.000Z',
        );
    });
});

describe('dtoj-diamond: 装扮与闪卡目录完整性', () => {
    it('满足数量、唯一性、SVG 与重复折算规范', () => {
        assert.ok(DIAMOND_FRAMES.length >= 12, `frames=${DIAMOND_FRAMES.length}`);
        assert.ok(DIAMOND_TITLES.length >= 12, `titles=${DIAMOND_TITLES.length}`);
        assert.ok(DIAMOND_CARDS.length >= 24, `cards=${DIAMOND_CARDS.length}`);
        assert.equal(DIAMOND_GAMES.length, 6);
        assert.equal(DIAMOND_GAMES.filter((g) => g.phase === 1 && g.active).length, 3);
        assert.equal(DIAMOND_GAMES.filter((g) => g.phase === 2 && g.active).length, 3);

        const idSet = new Set(DIAMOND_ALL_ITEMS.map((i) => i.id));
        assert.equal(idSet.size, DIAMOND_ALL_ITEMS.length);

        assert.ok(DIAMOND_SVG_ICON.includes('<svg') && !DIAMOND_SVG_ICON.includes('<defs'));
        assert.ok(DIAMOND_DECORATION_CSS.includes('.dtoj-dm-avatar-wrap'));
        assert.ok(DIAMOND_DECORATION_CSS.includes('.dtoj-dm-tier-badge'));
        assert.ok(DIAMOND_DECORATION_CSS.includes('.dtoj-dm-title-pill'));
        assert.ok(DIAMOND_DECORATION_CSS.includes('.dtoj-dm-featured-card'));

        for (const frame of DIAMOND_FRAMES) {
            assert.ok(frame.svgMarkup.startsWith('<svg'));
            if (frame.rarity === 'SR' || frame.rarity === 'SSR') {
                assert.equal(frame.animated, true);
            }
            assert.equal(getFrameById(frame.id)?.id, frame.id);
            assert.equal(getCatalogItemById(frame.id)?.id, frame.id);
        }
        for (const title of DIAMOND_TITLES) {
            assert.equal(getTitleById(title.id)?.id, title.id);
        }
        const cardRarityCount = { N: 0, R: 0, SR: 0, SSR: 0 };
        for (const card of DIAMOND_CARDS) {
            assert.ok(card.svgMarkup.startsWith('<svg'));
            assert.equal(getCardById(card.id)?.id, card.id);
            assert.equal(card.minTier, undefined, `闪卡 ${card.id} 不应设 minTier 避免星耀段位抽卡倒挂`);
            cardRarityCount[card.rarity] += 1;
        }
        assert.deepEqual(cardRarityCount, { N: 8, R: 7, SR: 6, SSR: 5 });
        assert.equal(getCardById('card_dict_wizard')?.rarity, 'SR');
        assert.equal(getCardById('card_scratch_mecha')?.rarity, 'SSR');
        assert.deepEqual(DUPLICATE_REFUND, { N: 5, R: 10, SR: 20, SSR: 40 });
    });
});

describe('dtoj-diamond: 3 款首发小游戏服务端规则与防作弊状态机', () => {
    it('盲盒高段位权重提升，支持后台自定义 SSR 爆率、R+ 小保底与 SSR 大保底', () => {
        const wBronze = getBoxRarityWeights(0, false);
        const wKing = getBoxRarityWeights(6, false);
        assert.equal(wBronze.N + wBronze.R + wBronze.SR + wBronze.SSR, 1000);
        assert.equal(wKing.N + wKing.R + wKing.SR + wKing.SSR, 1000);
        assert.equal(wBronze.SSR, 15);
        assert.equal(wKing.SSR, 40);
        assert.ok(wKing.SR + wKing.SSR > wBronze.SR + wBronze.SSR);

        const customCfg = normalizeDiamondConfig({
            boxConfig: {
                rPityThreshold: 8,
                ssrPityThreshold: 60,
                ssrRateBase: 3.0,
                ssrRateDiamond: 5.0,
                ssrRateStar: 6.5,
                ssrRateKing: 8.0,
            },
            cardShopLink: { cycleCooldownDays: 90 },
        });
        assert.equal(customCfg.boxConfig.rPityThreshold, 8);
        assert.equal(customCfg.boxConfig.ssrPityThreshold, 60);
        assert.equal(customCfg.cardShopLink.cycleCooldownDays, 90);
        const wCustomKing = getBoxRarityWeights(6, false, customCfg.boxConfig);
        assert.equal(wCustomKing.SSR, 80);
        assert.equal(wCustomKing.N + wCustomKing.R + wCustomKing.SR + wCustomKing.SSR, 1000);

        const wPity = getBoxRarityWeights(0, true, customCfg.boxConfig);
        assert.equal(wPity.N, 0);
        for (const r of [0, 0.2, 0.5, 0.85, 0.99]) {
            const rolled = rollWeightedRarity(wPity, () => r);
            assert.notEqual(rolled, 'N');
        }

        const wSsrPity = getBoxRarityWeights(0, true, customCfg.boxConfig, true);
        assert.deepEqual(wSsrPity, { N: 0, R: 0, SR: 0, SSR: 1000 });
        assert.equal(rollWeightedRarity(wSsrPity, () => 0.1), 'SSR');
    });

    it('算法记忆翻牌状态机校验非法操作、配对与 S/A/B 评级', () => {
        const deck = Array.from({ length: 8 }, (_, idx) => [
            { pairKey: `p${idx}`, cardId: DIAMOND_CARDS[idx].id, name: DIAMOND_CARDS[idx].name, accentColor: '#9333ea' },
            { pairKey: `p${idx}`, cardId: DIAMOND_CARDS[idx].id, name: DIAMOND_CARDS[idx].name, accentColor: '#9333ea' },
        ]).flat();

        let state: MemoryGameState = { deck, matchedIndices: [], pendingIndex: null, moves: 0 };

        // 越界拦截
        assert.deepEqual(applyMemoryFlip(state, -1), { ok: false, error: 'invalid_index' });
        assert.deepEqual(applyMemoryFlip(state, 16), { ok: false, error: 'invalid_index' });

        // 翻第 0 张
        const f1 = applyMemoryFlip(state, 0);
        assert.equal(f1.ok, true);
        if (!f1.ok || f1.phase !== 'first') throw new Error('expected first flip');
        state = f1.state;

        // 重复翻同一张拦截
        assert.deepEqual(applyMemoryFlip(state, 0), { ok: false, error: 'same_card' });

        // 翻第 2 张（不配对）
        const f2 = applyMemoryFlip(state, 2);
        assert.equal(f2.ok, true);
        if (!f2.ok || f2.phase !== 'second') throw new Error('expected second flip');
        assert.equal(f2.matched, false);
        assert.equal(f2.finished, false);
        assert.equal(f2.state.moves, 1);
        state = f2.state;

        // 依次配对全部 8 对
        for (let pair = 0; pair < 8; pair++) {
            const a = applyMemoryFlip(state, pair * 2);
            assert.equal(a.ok, true);
            if (!a.ok) throw new Error('unexpected');
            state = a.state;
            const b = applyMemoryFlip(state, pair * 2 + 1);
            assert.equal(b.ok, true);
            if (!b.ok || b.phase !== 'second') throw new Error('unexpected');
            assert.equal(b.matched, true);
            state = b.state;
            if (pair === 7) assert.equal(b.finished, true);
        }

        // 已配对卡不可再翻
        assert.deepEqual(applyMemoryFlip(state, 0), { ok: false, error: 'already_matched' });

        // S / A / B 评级（堵住翻牌永动机：S=12 / A=8 / B=4）
        assert.equal(evaluateMemoryGrade(9).grade, 'S');
        assert.equal(evaluateMemoryGrade(12).grade, 'S');
        assert.equal(evaluateMemoryGrade(12).refundDiamonds, 12);
        assert.equal(evaluateMemoryGrade(13).grade, 'A');
        assert.equal(evaluateMemoryGrade(18).grade, 'A');
        assert.equal(evaluateMemoryGrade(18).refundDiamonds, 8);
        assert.equal(evaluateMemoryGrade(19).grade, 'B');
        assert.equal(evaluateMemoryGrade(25).refundDiamonds, 4);
    });

    it('地牢扫雷倍率表精确匹配，支持珍宝盒加奖与踩雷安慰返钻', () => {
        assert.deepEqual([...MINES_MULTIPLIERS], [0.3, 0.5, 0.75, 1.05, 1.4, 1.8, 2.3, 3.0]);
        for (let i = 1; i <= MINES_MULTIPLIERS.length; i++) {
            assert.equal(getMinesMultiplier(i), MINES_MULTIPLIERS[i - 1]);
        }
        assert.equal(calcMinesPotentialReward(8, false, MINES_TICKET_COST), 60);
        assert.equal(calcMinesPotentialReward(8, true, MINES_TICKET_COST), 60 + MINES_TREASURE_BONUS);

        let state: MinesGameState = {
            bombs: [0, 1, 2, 3],
            treasureIndex: 4,
            revealed: [],
            treasureFound: false,
            safeCount: 0,
            ticketCost: MINES_TICKET_COST,
        };

        // 挖开珍宝盒
        const rTreasure = applyMinesReveal(state, 4);
        assert.equal(rTreasure.ok, true);
        if (!rTreasure.ok || rTreasure.cellType !== 'treasure') throw new Error('expected treasure');
        assert.equal(rTreasure.multiplier, 0.3);
        assert.equal(rTreasure.potentialReward, Math.round(20 * 0.3) + MINES_TREASURE_BONUS);
        state = rTreasure.state;

        // 重复挖同一格拦截
        assert.deepEqual(applyMinesReveal(state, 4), { ok: false, error: 'already_revealed' });

        // 踩雷归零并给 +3 钻安慰返钻
        const rBomb = applyMinesReveal(state, 2);
        assert.equal(rBomb.ok, true);
        if (!rBomb.ok || rBomb.cellType !== 'bomb') throw new Error('expected bomb');
        assert.equal(rBomb.consolationDiamonds, MINES_BOMB_CONSOLATION);
        assert.equal(MINES_BOMB_CONSOLATION, 3);
    });
});

describe('dtoj-diamond: 保段契约与插件注册静态护栏', () => {
    it('games.ts 中游戏奖励绝不修改 seasonPoints', () => {
        const src = fs.readFileSync(path.resolve(__dirname, 'games.ts'), 'utf8');
        // 确认没有任何 $inc 修改 seasonPoints 的代码
        assert.equal(/\$inc:\s*\{[^}]*seasonPoints/.test(src), false);
        assert.ok(src.includes('deltaSeasonPoints: 0'));
    });

    it('index.ts 注册全部必需路由且无 operation 自动分发陷阱', () => {
        const src = fs.readFileSync(path.resolve(__dirname, 'index.ts'), 'utf8');
        const requiredRoutes = [
            "'/diamond'",
            "'/diamond/manage'",
            "'/diamond/api/nav'",
            "'/diamond/api/record-drop'",
            "'/diamond/api/summary'",
            "'/diamond/api/box'",
            "'/diamond/api/memory/start'",
            "'/diamond/api/memory/flip'",
            "'/diamond/api/mines/start'",
            "'/diamond/api/mines/reveal'",
            "'/diamond/api/mines/cashout'",
            "'/diamond/api/game2048/start'",
            "'/diamond/api/game2048/finish'",
            "'/diamond/api/snake/start'",
            "'/diamond/api/snake/finish'",
            "'/diamond/api/pathfinder/start'",
            "'/diamond/api/pathfinder/finish'",
            "'/diamond/api/equip'",
            "'/diamond/api/claim-milestone'",
            "'/diamond/api/voucher/redeem'",
            "'/diamond/manage/config'",
            "'/diamond/manage/bonus-event'",
            "'/diamond/manage/focus'",
            "'/diamond/manage/adjust'",
            "'/diamond/manage/voucher-template'",
            "'/diamond/manage/voucher-fulfill'",
        ];
        for (const r of requiredRoutes) {
            assert.ok(src.includes(r), `missing route ${r}`);
        }
        assert.equal(/postOperation|body\.operation/.test(src), false);
    });

    it('Docker entrypoint.sh 已按顺序注册 dtoj-diamond 插件', () => {
        const ep = fs.readFileSync(
            path.resolve(__dirname, '../../install/docker/backend/entrypoint.sh'),
            'utf8',
        );
        const shopIdx = ep.indexOf("'dtoj-shop'");
        const dmIdx = ep.indexOf("'dtoj-diamond'");
        const studyIdx = ep.indexOf("'dtoj-study'");
        assert.ok(shopIdx > 0 && dmIdx > shopIdx && studyIdx > dmIdx);
    });
});

describe('dtoj-diamond: 二期 3 款进阶小游戏纯引擎与防作弊校验', () => {
    it('④ 合成大紫钻 2048：确定性 PRNG 重演一致、合并计分准确且阶梯奖励完整', () => {
        const { board } = init2048Board(123456);
        assert.equal(board.filter((v) => v > 0).length, 2);

        const merged = slide2048Board([2, 2, 4, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'L');
        assert.deepEqual(merged.board.slice(0, 4), [4, 8, 0, 0]);
        assert.equal(merged.gained, 12);
        assert.equal(merged.moved, true);

        const r1 = replay2048Game(98765, ['L', 'D', 'R', 'U', 'L', 'D']);
        const r2 = replay2048Game(98765, ['L', 'D', 'R', 'U', 'L', 'D']);
        assert.deepEqual(r1, r2);
        assert.ok(r1.maxTile >= 2);

        assert.equal(evaluate2048Reward(2048).rewardDiamonds, 38);
        assert.equal(evaluate2048Reward(2048).dropMinRarity, 'SR');
        assert.equal(evaluate2048Reward(512).rewardDiamonds, 20);
        assert.equal(evaluate2048Reward(64).rewardDiamonds, 4);
    });

    it('⑤ 迷宫贪吃蛇·宝库：3 张迷宫出生点安全，服务端反作弊速度与钥匙上限生效', () => {
        assert.equal(SNAKE_MAPS.length, 3);
        for (const m of SNAKE_MAPS) {
            const wallSet = new Set(m.walls.map(([x, y]) => `${x},${y}`));
            const trapSet = new Set(m.traps.map(([x, y]) => `${x},${y}`));
            for (const [sx, sy] of m.startSnake) {
                assert.equal(wallSet.has(`${sx},${sy}`), false, `${m.id} start hits wall`);
                assert.equal(trapSet.has(`${sx},${sy}`), false, `${m.id} start hits trap`);
            }
        }
        // 试图在 2 秒内伪造吃 50 颗钻 + 3 把钥匙：被服务端速度上限截断
        const cheated = clampAndValidateSnakeReport({
            gemsEaten: 50,
            keysCollected: 3,
            elapsedSec: 2,
            serverElapsedSec: 2,
        });
        assert.ok(cheated.gemsEaten <= 5);
        assert.ok(cheated.keysCollected <= 1);
        assert.equal(cheated.score, cheated.gemsEaten * 10 + cheated.keysCollected * 30);

        assert.equal(evaluateSnakeReward(220, 3).grade, 'S');
        assert.equal(evaluateSnakeReward(220, 3).rewardDiamonds, 45);
        assert.equal(evaluateSnakeReward(150, 2).grade, 'A');
        assert.equal(evaluateSnakeReward(90, 0).grade, 'B');
        assert.equal(evaluateSnakeReward(20, 0).grade, 'C');
    });

    it('⑥ 代码指令寻路：全部 8 张关卡（5 星耀 + 3 王者）均可严格按最优解通关，激光周期校验准确', () => {
        assert.equal(PATHFINDER_LEVELS.length, 8);
        const solutions: Record<string, PathfinderBlock[]> = {
            'star-1': [
                { op: 'REPEAT', times: 4, body: [{ op: 'F' }] },
                { op: 'L' },
                { op: 'REPEAT', times: 4, body: [{ op: 'F' }] },
            ],
            'star-2': [
                { op: 'REPEAT', times: 4, body: [{ op: 'F' }, { op: 'L' }, { op: 'F' }, { op: 'R' }] },
            ],
            'star-3': [
                { op: 'W' },
                { op: 'REPEAT', times: 6, body: [{ op: 'F' }] },
            ],
            'star-4': [
                { op: 'W' },
                { op: 'REPEAT', times: 4, body: [{ op: 'F' }] },
                { op: 'R' },
                { op: 'REPEAT', times: 4, body: [{ op: 'F' }] },
                { op: 'R' },
                { op: 'REPEAT', times: 4, body: [{ op: 'F' }] },
            ],
            'star-5': [
                { op: 'REPEAT', times: 3, body: [{ op: 'F' }] },
                { op: 'R' },
                { op: 'REPEAT', times: 4, body: [{ op: 'F' }] },
                { op: 'L' },
                { op: 'REPEAT', times: 3, body: [{ op: 'F' }] },
            ],
            'king-1': [
                { op: 'W' },
                { op: 'F' },
                { op: 'REPEAT', times: 5, body: [{ op: 'F' }, { op: 'L' }, { op: 'F' }, { op: 'R' }] },
            ],
            'king-2': [
                { op: 'REPEAT', times: 5, body: [{ op: 'F' }] },
                { op: 'R' }, { op: 'F' }, { op: 'F' }, { op: 'R' },
                { op: 'REPEAT', times: 5, body: [{ op: 'F' }] },
                { op: 'L' }, { op: 'F' }, { op: 'F' }, { op: 'F' }, { op: 'L' },
                { op: 'REPEAT', times: 5, body: [{ op: 'F' }] },
            ],
            'king-3': [
                { op: 'REPEAT', times: 5, body: [{ op: 'F' }] },
                { op: 'R' },
                { op: 'REPEAT', times: 5, body: [{ op: 'F' }] },
                { op: 'R' },
                { op: 'W' },
                { op: 'REPEAT', times: 5, body: [{ op: 'F' }] },
                { op: 'R' },
                { op: 'REPEAT', times: 3, body: [{ op: 'F' }] },
                { op: 'R' },
                { op: 'F' }, { op: 'F' },
            ],
        };

        for (const lv of PATHFINDER_LEVELS) {
            const prog = solutions[lv.id];
            assert.ok(prog, `missing solution for ${lv.id}`);
            const sim = simulatePathfinderProgram(lv, prog);
            assert.equal(sim.solved, true, `${lv.id} failed: ${sim.failReason}`);
            assert.equal(sim.collectedCount, lv.gems.length);
            assert.equal(sim.reachedGoal, true);
        }

        // 校验 star-3 不等待直接冲会触发偶数步激光
        const star3 = PATHFINDER_LEVELS.find((l) => l.id === 'star-3')!;
        const hitLaser = simulatePathfinderProgram(star3, [{ op: 'REPEAT', times: 6, body: [{ op: 'F' }] }]);
        assert.equal(hitLaser.solved, false);
        assert.ok(hitLaser.failReason.includes('激光'));

        assert.equal(evaluatePathfinderReward(true, 6, 6, true).rewardDiamonds, 50);
        assert.equal(evaluatePathfinderReward(false, 5, 5, true).rewardDiamonds, 42);
        assert.equal(evaluatePathfinderReward(false, 10, 5, true).rewardDiamonds, 30);
        assert.equal(evaluatePathfinderReward(false, 0, 5, false).rewardDiamonds, 6);
    });
});

describe('dtoj-diamond: 节假日限时双倍活动与动态叠加 Buff 层', () => {
    it('按北京时间（UTC+8）解析与格式化 datetime-local 时间字符串', () => {
        const dt = parseShanghaiDateTimeInput('2026-10-01T08:00');
        assert.ok(dt instanceof Date);
        assert.equal(dt!.toISOString(), '2026-10-01T00:00:00.000Z');
        assert.equal(formatDateTimeInputCN(dt), '2026-10-01T08:00');
        assert.equal(parseShanghaiDateTimeInput(''), null);
        assert.equal(parseShanghaiDateTimeInput('invalid-date'), null);
    });

    it('活动生命周期状态机准确区分 scheduled / preheat / active(含最后3小时冲刺) / ended / inactive', () => {
        const startAt = parseShanghaiDateTimeInput('2026-10-01T08:00')!;
        const endAt = parseShanghaiDateTimeInput('2026-10-03T22:00')!;
        const cfg = normalizeDiamondConfig({
            bonusEvent: normalizeBonusEvent({
                enabled: true,
                id: 'evt_national_2026',
                title: '国庆双倍狂欢',
                subtitle: '限时刷题双倍掉钻',
                startAt,
                endAt,
                preheatHours: 24,
                dropMultiplier: 2,
                basicDropMultiplier: 1.5,
                critMultiplier: 2,
                dailyFirstAcLimitOverride: 25,
            }),
        });

        // 距开场 30 小时：scheduled，不展示前端通告
        const sScheduled = evaluateBonusEvent(cfg, startAt.getTime() - 30 * 3600 * 1000);
        assert.equal(sScheduled.phase, 'scheduled');
        assert.equal(sScheduled.visibleInNav, false);
        assert.equal(sScheduled.active, false);

        // 距开场 12 小时：preheat，展示预热横条但未叠加倍率
        const sPreheat = evaluateBonusEvent(cfg, startAt.getTime() - 12 * 3600 * 1000);
        assert.equal(sPreheat.phase, 'preheat');
        assert.equal(sPreheat.visibleInNav, true);
        assert.equal(sPreheat.active, false);
        assert.equal(sPreheat.effectiveDailyFirstAcLimit, 25);

        // 活动中段：active 且非最后 3 小时冲刺
        const sActive = evaluateBonusEvent(cfg, startAt.getTime() + 2 * 3600 * 1000);
        assert.equal(sActive.phase, 'active');
        assert.equal(sActive.visibleInNav, true);
        assert.equal(sActive.active, true);
        assert.equal(sActive.isLastThreeHours, false);

        // 结束前 2 小时：active 且 isLastThreeHours=true
        const sUrgent = evaluateBonusEvent(cfg, endAt.getTime() - 2 * 3600 * 1000);
        assert.equal(sUrgent.phase, 'active');
        assert.equal(sUrgent.isLastThreeHours, true);

        // 结束后 1 秒：自动过期 ended，不展示通告
        const sEnded = evaluateBonusEvent(cfg, endAt.getTime() + 1000);
        assert.equal(sEnded.phase, 'ended');
        assert.equal(sEnded.visibleInNav, false);
        assert.equal(sEnded.active, false);
    });

    it('动态叠加 Buff 不篡改基础配置，支持入门防刷分档、暴击上限 50% 与每日上限临时调高/不限', () => {
        const startAt = parseShanghaiDateTimeInput('2026-06-01T08:00')!;
        const endAt = parseShanghaiDateTimeInput('2026-06-01T22:00')!;
        const baseCfg = normalizeDiamondConfig({
            critRate: 0.3,
            dailyFirstAcLimit: 15,
            bonusEvent: {
                enabled: true,
                id: 'evt_children_2026',
                title: '六一编程嘉年华',
                startAt,
                endAt,
                preheatHours: 24,
                dropMultiplier: 2,
                basicDropMultiplier: 1.5,
                critMultiplier: 2,
                dailyFirstAcLimitOverride: 30,
            },
        });

        // 活动期间：入门 1.5×（5~10 -> 8~15），中题 2×（7~13 -> 14~26），难题 2×（9~16 -> 18~32），暴击 30%*2 封顶 50%，上限临时调高至 30
        const during = resolveEffectiveAcDropConfig(baseCfg, startAt.getTime() + 60_000);
        assert.ok(during.bonusEvent !== null);
        assert.deepEqual(during.dropRanges.basic, { min: 8, max: 15 });
        assert.deepEqual(during.dropRanges.medium, { min: 14, max: 26 });
        assert.deepEqual(during.dropRanges.hard, { min: 18, max: 32 });
        assert.equal(during.critRate, BONUS_EVENT_MAX_CRIT_RATE);
        assert.equal(during.dailyFirstAcLimit, 30);
        // 基础配置保持原样未被篡改
        assert.deepEqual(baseCfg.dropRanges.basic, { min: 5, max: 10 });
        assert.equal(baseCfg.critRate, 0.3);
        assert.equal(baseCfg.dailyFirstAcLimit, 15);

        // 活动过期后自动回落基础参数
        const after = resolveEffectiveAcDropConfig(baseCfg, endAt.getTime() + 60_000);
        assert.equal(after.bonusEvent, null);
        assert.deepEqual(after.dropRanges.basic, { min: 5, max: 10 });
        assert.equal(after.critRate, 0.3);
        assert.equal(after.dailyFirstAcLimit, 15);

        // 每日上限覆写为 0 表示活动期间不限题数；留空(null)继承基础值 15
        const unlimitedCfg = normalizeDiamondConfig({
            ...baseCfg,
            bonusEvent: { ...baseCfg.bonusEvent, dailyFirstAcLimitOverride: 0 },
        });
        assert.equal(resolveEffectiveAcDropConfig(unlimitedCfg, startAt.getTime() + 1000).dailyFirstAcLimit, 0);

        const inheritCfg = normalizeDiamondConfig({
            ...baseCfg,
            bonusEvent: { ...baseCfg.bonusEvent, dailyFirstAcLimitOverride: null },
        });
        assert.equal(resolveEffectiveAcDropConfig(inheritCfg, startAt.getTime() + 1000).dailyFirstAcLimit, 15);
    });

    it('活动期间段位分解耦倍率与暴击，仅按日常基础区间稳定增长，防止月度段位膨胀', () => {
        const startAt = parseShanghaiDateTimeInput('2026-10-01T08:00')!;
        const endAt = parseShanghaiDateTimeInput('2026-10-03T22:00')!;
        const baseCfg = normalizeDiamondConfig({
            bonusEvent: {
                enabled: true,
                id: 'evt_season_fair',
                title: '国庆双倍狂欢',
                startAt,
                endAt,
                dropMultiplier: 2,
                basicDropMultiplier: 1.5,
                critMultiplier: 2,
            },
        });

        // 非活动期：段位分严格等于首 AC 实得紫钻（含日常双倍暴击）
        const inactiveEff = resolveEffectiveAcDropConfig(baseCfg, endAt.getTime() + 60_000);
        assert.equal(computeFirstAcSeasonPoints({ baseAmount: 10, amount: 20 }, 'medium', baseCfg, inactiveEff), 20);
        assert.equal(computeFirstAcSeasonPoints({ baseAmount: 8, amount: 8 }, 'basic', baseCfg, inactiveEff), 8);

        // 活动期：入门 1.5× / 中难题 2× + 暴击时，紫钻翻倍但段位分还原到日常基础区间且不叠加暴击
        const activeEff = resolveEffectiveAcDropConfig(baseCfg, startAt.getTime() + 60_000);
        assert.equal(computeFirstAcSeasonPoints({ baseAmount: 15, amount: 30 }, 'basic', baseCfg, activeEff), 10);
        assert.equal(computeFirstAcSeasonPoints({ baseAmount: 8, amount: 8 }, 'basic', baseCfg, activeEff), 5);
        assert.equal(computeFirstAcSeasonPoints({ baseAmount: 20, amount: 40 }, 'medium', baseCfg, activeEff), 10);
        assert.equal(computeFirstAcSeasonPoints({ baseAmount: 32, amount: 64 }, 'hard', baseCfg, activeEff), 16);
        // 极端兜底：永远不会超过本次实得紫钻
        assert.equal(computeFirstAcSeasonPoints({ baseAmount: 3, amount: 3 }, 'basic', baseCfg, activeEff), 3);
    });
});

describe('全站顶部滚动通告配置规范化与时间窗过滤', () => {
    it('规范化标题/链接安全校验，并按启停状态与生效时间窗精准过滤', () => {
        const nowMs = Date.parse('2026-12-10T10:00:00+08:00');
        const normalized = normalizeSiteNotices([
            {
                id: 'n1',
                title: '周六 GESP 考前模考通知',
                content: '第一行说明\n第二行注意事项',
                tone: 'urgent',
                linkText: '去报名',
                linkUrl: '/contest',
                enabled: true,
            },
            {
                id: 'n2',
                title: '寒假冲刺营开启',
                content: '详情见通知',
                tone: 'event',
                linkUrl: 'javascript:alert(1)', // 非法协议应被清空
                startAt: '2026-12-09T00:00',
                endAt: '2026-12-12T23:59',
                enabled: true,
            },
            {
                id: 'n3',
                title: '尚未开始的通告',
                startAt: '2026-12-11T00:00',
                enabled: true,
            },
            {
                id: 'n4',
                title: '已停用的通告',
                enabled: false,
            },
        ]);
        assert.equal(normalized.length, 4);
        assert.equal(normalized[0].linkUrl, '/contest');
        assert.equal(normalized[1].linkUrl, '');

        const active = getActiveSiteNotices(normalized, nowMs);
        assert.equal(active.length, 2);
        assert.equal(active[0].id, 'n1');
        assert.equal(active[0].badgeLabel, '⚠️ 重要通告');
        assert.equal(active[1].id, 'n2');
        assert.equal(active[1].badgeLabel, '🎉 活动通告');
    });
});
