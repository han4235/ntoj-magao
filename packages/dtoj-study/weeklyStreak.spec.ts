import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
    computeConsecutiveCheckinStreak,
    resolveDailyCheckinReward,
} from '../dtoj-diamond/rules';
import {
    computeWeeklyStreak,
    evaluateAnalyticsMissionChain,
    evaluateHomeworkQuest,
    evaluateSyllabusGrowthQuest,
    evaluateWeeklyQuotaQuest,
    evaluateWeeklyQuests,
    getShanghaiDayKey,
    getShanghaiWeekKey,
    getWeeklyStreakRewardAmount,
    isValidWeekKey,
    startOfShanghaiWeekMs,
} from './weeklyStreak';

/** 构造 Asia/Shanghai (UTC+8) 时间的 Date 对象，例如 sh('2026-12-07 09:00:00') */
function sh(dateTimeStr: string): Date {
    return new Date(`${dateTimeStr.replace(' ', 'T')}+08:00`);
}

describe('weeklyStreak 纯函数计算与错题补签盾规则', () => {
    it('按 Asia/Shanghai 自然周（周一 00:00 至周日 23:59:59）精准划分日期与周键', () => {
        // 2026-12-06 是周日，2026-12-07 是周一
        const sunLate = new Date('2026-12-06T15:59:59Z'); // 2026-12-06 23:59:59 +08:00 (周日)
        const monZero = new Date('2026-12-06T16:00:00Z'); // 2026-12-07 00:00:00 +08:00 (周一)

        assert.equal(getShanghaiDayKey(sunLate), '2026-12-06');
        assert.equal(getShanghaiDayKey(monZero), '2026-12-07');

        assert.equal(getShanghaiWeekKey(sunLate), '2026-11-30');
        assert.equal(getShanghaiWeekKey(monZero), '2026-12-07');
        assert.equal(startOfShanghaiWeekMs(monZero), monZero.getTime());
        assert.equal(isValidWeekKey('2026-12-07'), true);
        assert.equal(isValidWeekKey('2026-W50'), false);
    });

    it('正常 3 天达标：AC 提交与错题订正均可计入活跃日，同一天多次只算 1 天', () => {
        const now = sh('2026-12-10 18:00:00'); // 周四
        const res = computeWeeklyStreak({
            acTimestamps: [
                sh('2026-12-07 08:30:00'), // 周一（多次 AC 仅算 1 天）
                sh('2026-12-07 20:15:00'),
                sh('2026-12-09 19:00:00'), // 周三
            ],
            mistakeFixEvents: [
                { timestamp: sh('2026-12-10 10:00:00'), mistakeId: 'm1' }, // 周四错题订正
            ],
            now,
        });

        assert.equal(res.weekKey, '2026-12-07');
        assert.equal(res.activeDays, 3);
        assert.equal(res.displayDays, 3);
        assert.equal(res.daysRemaining, 0);
        assert.equal(res.currentWeekQualified, true);
        assert.equal(res.currentWeekQualifiedNaturally, true);
        assert.equal(res.shieldTriggered, false);
        assert.equal(res.shieldNeededMistakes, 0);
        assert.equal(res.currentStreak, 1);
        assert.equal(res.rewardAmount, 6);
        assert.equal(res.canClaimReward, true);

        // 7 天打卡状态点验证：周一、周三、周四 active；周二 missed；周五~周日 upcoming
        assert.equal(res.days.length, 7);
        assert.deepEqual(
            res.days.map((d) => d.status),
            ['active', 'missed', 'active', 'active', 'upcoming', 'upcoming', 'upcoming'],
        );
        assert.equal(res.days[3].isToday, true);
    });

    it('跨多周连胜：连续 3 周达标返回 streak=3 且奖励 +20 紫钻；本周进行中未达标时保留截至上周连胜', () => {
        const now = sh('2026-12-08 12:00:00'); // 周二（2026-12-07 周）
        // 连续前两周（11-23 周、11-30 周）均达标 3 天
        const prevTwoWeeksAc = [
            // 11-23 周
            sh('2026-11-23 10:00:00'),
            sh('2026-11-25 10:00:00'),
            sh('2026-11-27 10:00:00'),
            // 11-30 周
            sh('2026-11-30 10:00:00'),
            sh('2026-12-02 10:00:00'),
            sh('2026-12-04 10:00:00'),
        ];

        // 本周仅活跃 1 天：尚未达标，应保留上周的 2 周连胜，并预告达标后可领 +20 紫钻（第 3 周）
        const inProgress = computeWeeklyStreak({
            acTimestamps: [...prevTwoWeeksAc, sh('2026-12-07 10:00:00')],
            mistakeFixEvents: [],
            now,
        });
        assert.equal(inProgress.currentWeekQualified, false);
        assert.equal(inProgress.currentStreak, 2);
        assert.equal(inProgress.rewardAmount, 0);
        assert.equal(inProgress.potentialRewardAmount, 10);
        assert.equal(inProgress.canClaimReward, false);

        // 本周再补齐 2 天（共 3 天）：达标，连胜升至 3 周，可领 +10 紫钻
        const reached = computeWeeklyStreak({
            acTimestamps: [
                ...prevTwoWeeksAc,
                sh('2026-12-07 10:00:00'),
                sh('2026-12-08 10:00:00'),
                sh('2026-12-09 10:00:00'),
            ],
            mistakeFixEvents: [],
            now: sh('2026-12-09 20:00:00'),
        });
        assert.equal(reached.currentWeekQualified, true);
        assert.equal(reached.currentStreak, 3);
        assert.equal(reached.rewardAmount, 10);
        assert.equal(reached.canClaimReward, true);
    });

    it('中间断周重置：前周达标、上周未达标、本周达标则连胜重置为 1', () => {
        const res = computeWeeklyStreak({
            acTimestamps: [
                // 11-23 周达标
                sh('2026-11-23 10:00:00'),
                sh('2026-11-24 10:00:00'),
                sh('2026-11-25 10:00:00'),
                // 11-30 周仅活跃 1 天（断周）
                sh('2026-12-01 10:00:00'),
                // 12-07 本周达标
                sh('2026-12-07 10:00:00'),
                sh('2026-12-08 10:00:00'),
                sh('2026-12-09 10:00:00'),
            ],
            mistakeFixEvents: [],
            now: sh('2026-12-09 21:00:00'),
        });

        assert.equal(res.currentWeekQualified, true);
        assert.equal(res.currentStreak, 1);
        assert.equal(res.rewardAmount, 6);
    });

    it('错题补签盾：2 天活跃 + 2 道错题订正自动触发补签盾，保住跨周连胜并在 7 天状态点标出盾牌', () => {
        const res = computeWeeklyStreak({
            acTimestamps: [
                // 上周（11-30 周）仅活跃 2 天，但靠 2 道错题订正触发补签盾达标
                sh('2026-11-30 10:00:00'),
                sh('2026-12-02 10:00:00'),
                // 本周（12-07 周）活跃 2 天（周一、周二）
                sh('2026-12-07 10:00:00'),
                sh('2026-12-08 10:00:00'),
            ],
            mistakeFixEvents: [
                // 上周 2 道不同错题订正
                { timestamp: sh('2026-11-30 15:00:00'), mistakeId: 'prev-m1' },
                { timestamp: sh('2026-12-02 16:00:00'), mistakeId: 'prev-m2' },
                // 本周 2 道不同错题订正（都在周二完成）
                { timestamp: sh('2026-12-08 15:00:00'), mistakeId: 'cur-m1' },
                { timestamp: sh('2026-12-08 16:00:00'), mistakeId: 'cur-m2' },
            ],
            now: sh('2026-12-10 10:00:00'), // 周四
        });

        assert.equal(res.activeDays, 2);
        assert.equal(res.displayDays, 3);
        assert.equal(res.weekMistakeFixCount, 2);
        assert.equal(res.shieldTriggered, true);
        assert.equal(res.currentWeekQualified, true);
        assert.equal(res.currentWeekQualifiedNaturally, false);
        assert.equal(res.shieldNeededMistakes, 0);
        // 上周补签盾达标 + 本周补签盾达标 => 连续 2 周
        assert.equal(res.currentStreak, 2);
        assert.equal(res.rewardAmount, 10);
        // 7 天打卡中应恰好有 2 个 active + 1 个 shield（今天周四未活跃，盾牌优先落在今天）
        assert.equal(res.days.filter((d) => d.status === 'active').length, 2);
        assert.equal(res.days.filter((d) => d.status === 'shield').length, 1);
        assert.equal(res.days[3].status, 'shield');
    });

    it('错题补签盾不触发：2 天活跃 + 1 道错题订正不触发，并准确提示还差 1 道；同一道错题多次事件去重', () => {
        const res = computeWeeklyStreak({
            acTimestamps: [
                sh('2026-12-07 10:00:00'),
                sh('2026-12-08 10:00:00'),
            ],
            mistakeFixEvents: [
                // 同一道错题 mistakeId='same-1' 有 fixedAt 和 verifiedAt 两次事件，只应算 1 道错题
                { timestamp: sh('2026-12-07 11:00:00'), mistakeId: 'same-1' },
                { timestamp: sh('2026-12-08 11:00:00'), mistakeId: 'same-1' },
            ],
            now: sh('2026-12-09 10:00:00'),
        });

        assert.equal(res.activeDays, 2);
        assert.equal(res.displayDays, 2);
        assert.equal(res.weekMistakeFixCount, 1);
        assert.equal(res.shieldTriggered, false);
        assert.equal(res.currentWeekQualified, false);
        assert.equal(res.shieldNeededMistakes, 1);
        assert.equal(res.days.filter((d) => d.status === 'shield').length, 0);

        // 2 天活跃 + 0 道错题 => 提示还差 2 道
        const zeroMistake = computeWeeklyStreak({
            acTimestamps: [
                sh('2026-12-07 10:00:00'),
                sh('2026-12-08 10:00:00'),
            ],
            mistakeFixEvents: [],
            now: sh('2026-12-09 10:00:00'),
        });
        assert.equal(zeroMistake.shieldTriggered, false);
        assert.equal(zeroMistake.shieldNeededMistakes, 2);
    });

    it('不同连胜阶梯奖励金额与幂等已领取状态', () => {
        assert.equal(getWeeklyStreakRewardAmount(0), 0);
        assert.equal(getWeeklyStreakRewardAmount(-2), 0);
        assert.equal(getWeeklyStreakRewardAmount(1), 6);
        assert.equal(getWeeklyStreakRewardAmount(2), 10);
        assert.equal(getWeeklyStreakRewardAmount(3), 10);
        assert.equal(getWeeklyStreakRewardAmount(4), 15);
        assert.equal(getWeeklyStreakRewardAmount(7), 15);
        assert.equal(getWeeklyStreakRewardAmount(8), 20);
        assert.equal(getWeeklyStreakRewardAmount(15), 20);

        // 构造连续 8 周达标且本周已领取
        const acTimestamps: Date[] = [];
        const baseMonday = sh('2026-12-07 10:00:00').getTime();
        for (let w = 0; w < 8; w += 1) {
            const weekMon = baseMonday - w * 7 * 24 * 60 * 60 * 1000;
            acTimestamps.push(new Date(weekMon));
            acTimestamps.push(new Date(weekMon + 1 * 24 * 60 * 60 * 1000));
            acTimestamps.push(new Date(weekMon + 2 * 24 * 60 * 60 * 1000));
        }

        const claimedRes = computeWeeklyStreak({
            acTimestamps,
            mistakeFixEvents: [],
            now: sh('2026-12-10 12:00:00'),
            claimedWeekKeys: ['2026-12-07'],
        });
        assert.equal(claimedRes.currentStreak, 8);
        assert.equal(claimedRes.rewardAmount, 20);
        assert.equal(claimedRes.rewardClaimed, true);
        assert.equal(claimedRes.canClaimReward, false);
    });

    it('模板与路由回归保护：包含补签盾提示、错题本入口、教师只读分支与服务端防代领校验', () => {
        const overviewTpl = fs.readFileSync(
            path.join(__dirname, 'templates/dtoj_study_overview.html'),
            'utf8',
        );
        assert.match(overviewTpl, /study-bento-top/);
        assert.match(overviewTpl, /dtoj-checkin-card/);
        assert.match(overviewTpl, /今日学习通行证/);
        assert.match(overviewTpl, /study-ticket-stamp/);
        assert.match(overviewTpl, /study-ticket-tear/);
        assert.match(overviewTpl, /study-ticket-reward/);
        assert.match(overviewTpl, /逆天改命领/);
        assert.match(overviewTpl, /\/study\/daily-checkin/);
        assert.match(overviewTpl, /\/study\/daily-checkin\/fortune-bonus/);
        assert.match(overviewTpl, /study-streak-card/);
        assert.match(overviewTpl, /study-streak-flame/);
        assert.match(overviewTpl, /study-info-tip/);
        assert.match(overviewTpl, /study-quest-panel/);
        assert.match(overviewTpl, /study-quest-track/);
        assert.match(overviewTpl, /study-quest-chest/);
        assert.match(overviewTpl, /本周闯关主线/);
        assert.match(overviewTpl, /\.study-quest-card:hover \*/);
        assert.match(overviewTpl, /text-decoration:\s*none !important;/);
        assert.match(overviewTpl, /🔒 待规划/);
        assert.match(overviewTpl, /is-locked/);
        assert.match(overviewTpl, /js-claim-weekly-quest/);
        assert.match(overviewTpl, /3 关全通额外领 \+\{\{ _questReward\.amount \}\} 紫钻/);
        assert.match(overviewTpl, /活跃 3 天/);
        assert.match(overviewTpl, /周训练量/);
        assert.match(overviewTpl, /考纲 \+/);
        const analyticsTpl = fs.readFileSync(path.join(__dirname, 'templates/dtoj_study_analytics.html'), 'utf8');
        assert.match(analyticsTpl, /本周作业与错题闯关/);
        assert.match(analyticsTpl, /macro dm_ico/);
        assert.doesNotMatch(overviewTpl, /study-analytics-collapse/);
        assert.match(overviewTpl, /再订正 .* 道错题即可触发补签盾保住连胜/);
        assert.match(overviewTpl, /js-claim-weekly-streak/);
        assert.match(overviewTpl, /js-hero-diamond-balance/);
        assert.match(overviewTpl, /\{% if shell\.isSelf %\}/);

        const indexSrc = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8');
        assert.match(indexSrc, /dtoj_study_weekly_streak_claim/);
        assert.match(indexSrc, /dtoj_study_weekly_quest_claim/);
        assert.match(indexSrc, /dtoj_study_daily_checkin/);
        assert.match(indexSrc, /dtoj_study_daily_checkin_bonus/);
        assert.match(indexSrc, /forbidden_proxy_claim/);
        assert.match(indexSrc, /forbidden_proxy_checkin/);
        assert.match(indexSrc, /quests_not_cleared/);
        assert.match(indexSrc, /getUserWeeklyQuestsSummary/);
        assert.match(indexSrc, /performDailyCheckin/);
        assert.match(indexSrc, /claimBadFortuneBonus/);
        assert.match(indexSrc, /claimWeeklyStreakReward/);
        assert.match(indexSrc, /claimWeeklyQuestReward/);
        assert.match(indexSrc, /getClaimedWeeklyQuestKeys/);
        assert.match(indexSrc, /WEEKLY_QUEST_REWARD_AMOUNT/);
        assert.match(indexSrc, /checkinCalendar/);
        assert.match(indexSrc, /buildCheckinEvents/);
        assert.match(indexSrc, /hasAnalyticsFilterParam/);
    });
});

describe('每日签到方案 3（强刷题挂钩 + 全运势首 AC 返钻）与连续签到计算', () => {
    it('resolveDailyCheckinReward：大吉 +2(首AC+2)、中/小吉 +1(首AC+2)、凶签 +1(逆天改命+4)', () => {
        assert.deepEqual(resolveDailyCheckinReward('大吉'), {
            baseAmount: 2,
            bonusAmount: 2,
            isGreat: true,
            isBad: false,
        });
        assert.deepEqual(resolveDailyCheckinReward('中吉'), {
            baseAmount: 1,
            bonusAmount: 2,
            isGreat: false,
            isBad: false,
        });
        assert.deepEqual(resolveDailyCheckinReward('小吉'), {
            baseAmount: 1,
            bonusAmount: 2,
            isGreat: false,
            isBad: false,
        });
        assert.deepEqual(resolveDailyCheckinReward('凶'), {
            baseAmount: 1,
            bonusAmount: 4,
            isGreat: false,
            isBad: true,
        });
        assert.deepEqual(resolveDailyCheckinReward('大凶'), {
            baseAmount: 1,
            bonusAmount: 4,
            isGreat: false,
            isBad: true,
        });
    });

    it('computeConsecutiveCheckinStreak：今日已签从今日往前数，今日未签保留截至昨日连签，跨月跨年准确', () => {
        assert.equal(computeConsecutiveCheckinStreak([], '2026-12-08'), 0);
        // 今日已签，连续 3 天
        assert.equal(
            computeConsecutiveCheckinStreak(['2026-12-06', '2026-12-07', '2026-12-08'], '2026-12-08'),
            3,
        );
        // 今日未签，昨日与前日已签 => 保留 2 天
        assert.equal(
            computeConsecutiveCheckinStreak(['2026-12-06', '2026-12-07'], '2026-12-08'),
            2,
        );
        // 昨日断签 => 归零
        assert.equal(
            computeConsecutiveCheckinStreak(['2026-12-05', '2026-12-06'], '2026-12-08'),
            0,
        );
        // 跨年连续签到：12-30, 12-31, 01-01
        assert.equal(
            computeConsecutiveCheckinStreak(['2026-12-30', '2026-12-31', '2027-01-01'], '2027-01-01'),
            3,
        );
    });
});

describe('本周闯关主线 4 关新指标纯函数判定', () => {
    it('第 1 关课后作业：59% 不通过、60% 通过、无进行中作业默认 100% 通过', () => {
        const fail59 = evaluateHomeworkQuest({ totalHomeworks: 2, totalItems: 100, doneItems: 59 });
        assert.equal(fail59.done, false);
        assert.equal(fail59.completionPct, 59);
        assert.equal(fail59.hasActiveHomeworks, true);

        const pass60 = evaluateHomeworkQuest({ totalHomeworks: 2, totalItems: 20, doneItems: 12 });
        assert.equal(pass60.done, true);
        assert.equal(pass60.completionPct, 60);
        assert.equal(pass60.hasActiveHomeworks, true);

        const noHw = evaluateHomeworkQuest({ totalHomeworks: 0, totalItems: 0, doneItems: 0 });
        assert.equal(noHw.done, true);
        assert.equal(noHw.completionPct, 100);
        assert.equal(noHw.hasActiveHomeworks, false);

        const zeroItems = evaluateHomeworkQuest({ totalHomeworks: 1, totalItems: 0, doneItems: 0 });
        assert.equal(zeroItems.done, true);
        assert.equal(zeroItems.completionPct, 100);
        assert.equal(zeroItems.hasActiveHomeworks, false);
    });

    it('第 3 关每周训练配额：单项超额但另一项未满不通过，全部设定项达成才通过', () => {
        const noPlan = evaluateWeeklyQuotaQuest(null);
        assert.equal(noPlan.done, false);
        assert.equal(noPlan.hasPlan, false);

        // 编程远超配额（20/5），但错题未满（1/5）=> 不通过，防止超额项顶满 overallPct
        const partial = evaluateWeeklyQuotaQuest({
            codeDone: 20,
            codeTarget: 5,
            theoryDone: 10,
            theoryTarget: 10,
            reviewDone: 1,
            reviewTarget: 5,
            overallPct: 100,
        });
        assert.equal(partial.done, false);
        assert.equal(partial.hasPlan, true);

        // 全部 target > 0 分项达标（其中 theoryTarget = 0 忽略）=> 通过
        const full = evaluateWeeklyQuotaQuest({
            codeDone: 5,
            codeTarget: 5,
            theoryDone: 0,
            theoryTarget: 0,
            reviewDone: 3,
            reviewTarget: 3,
        });
        assert.equal(full.done, true);
        assert.equal(full.overallPct, 100);
    });

    it('第 4 关考纲覆盖增长：增长 5.9% 不通过、增长 6.0% 通过、100% 满覆盖直接通过', () => {
        const noPlan = evaluateSyllabusGrowthQuest({ hasPlan: false, currentPct: 80, beforePct: 70 });
        assert.equal(noPlan.done, false);

        const grow59 = evaluateSyllabusGrowthQuest({ hasPlan: true, currentPct: 55.9, beforePct: 50.0 });
        assert.equal(grow59.done, false);
        assert.equal(grow59.growthPct, 5.9);

        const grow60 = evaluateSyllabusGrowthQuest({ hasPlan: true, currentPct: 56.0, beforePct: 50.0 });
        assert.equal(grow60.done, true);
        assert.equal(grow60.growthPct, 6);

        const full100 = evaluateSyllabusGrowthQuest({ hasPlan: true, currentPct: 100, beforePct: 100 });
        assert.equal(full100.done, true);
        assert.equal(full100.growthPct, 0);
    });

    it('4 关联合汇总：任一关未达标则 allCleared=false，4 关全达标则 allCleared=true', () => {
        const qualifiedStreak = computeWeeklyStreak({
            acTimestamps: [
                sh('2026-12-07 10:00:00'),
                sh('2026-12-08 10:00:00'),
                sh('2026-12-09 10:00:00'),
            ],
            mistakeFixEvents: [],
            now: sh('2026-12-10 10:00:00'),
        });

        const twoOfThree = evaluateWeeklyQuests({
            homework: { totalHomeworks: 1, totalItems: 10, doneItems: 6 },
            streak: qualifiedStreak,
            quota: { codeDone: 5, codeTarget: 5, theoryDone: 5, theoryTarget: 5, reviewDone: 2, reviewTarget: 2 },
            syllabus: { hasPlan: true, currentPct: 45.5, beforePct: 40 },
        });
        assert.equal(twoOfThree.completedCount, 2);
        assert.equal(twoOfThree.totalCount, 3);
        assert.equal(twoOfThree.allCleared, false);

        const allThree = evaluateWeeklyQuests({
            homework: { totalHomeworks: 1, totalItems: 10, doneItems: 6 },
            streak: qualifiedStreak,
            quota: { codeDone: 5, codeTarget: 5, theoryDone: 5, theoryTarget: 5, reviewDone: 2, reviewTarget: 2 },
            syllabus: { hasPlan: true, currentPct: 46, beforePct: 40 },
        });
        assert.equal(allThree.completedCount, 3);
        assert.equal(allThree.allCleared, true);
    });
});

describe('/study/analytics 作业与错题 4 步领钻主线（单周最高 100 紫钻）', () => {
    it('按作业 50%/100% + 错题订正 2/5 题分步解锁领钻，4 步全清解锁 +30 终极大宝箱', () => {
        const mid = evaluateAnalyticsMissionChain({
            weekKey: '2026-12-07',
            homework: { totalHomeworks: 1, totalItems: 10, doneItems: 5 },
            totalUnmasteredMistakes: 4,
            weekReviewedMistakes: 2,
            weekSolvedCount: 5,
            claimedKeys: ['2026-12-07:hw_half'],
        });
        assert.equal(mid.totalPossibleReward, 100);
        assert.equal(mid.completedCount, 2);
        assert.equal(mid.steps[0].done, true);
        assert.equal(mid.steps[0].claimed, true);
        assert.equal(mid.steps[0].canClaim, false);
        assert.equal(mid.steps[1].done, true);
        assert.equal(mid.steps[1].canClaim, true);
        assert.equal(mid.steps[1].progressText, '已订正 2 题（目标 2 题）');
        assert.equal(mid.steps[2].done, false);
        assert.equal(mid.steps[3].done, false);
        assert.equal(mid.steps[3].progressText, '本周订正 2/5 题');
        assert.equal(mid.grandReward.canClaim, false);
        assert.equal(mid.totalClaimedReward, 15);
        assert.equal(mid.claimableRewardNow, 15);

        const full = evaluateAnalyticsMissionChain({
            weekKey: '2026-12-07',
            homework: { totalHomeworks: 1, totalItems: 10, doneItems: 10 },
            totalUnmasteredMistakes: 0,
            weekReviewedMistakes: 3, // 全部未掌握错题已清零，虽不足 5 题但满足清零条件
            weekSolvedCount: 10,
            claimedKeys: ['2026-12-07:hw_half', '2026-12-07:mistake_start'],
        });
        assert.equal(full.completedCount, 4);
        assert.equal(full.allCleared, true);
        assert.equal(full.grandReward.done, true);
        assert.equal(full.grandReward.canClaim, true);
        assert.equal(full.totalClaimedReward, 30);
        assert.equal(full.claimableRewardNow, 70);
    });

    it('无进行中作业且错题本为空时启用防躺赢替代条件：零做题小号 0 达标，本周做满 4 题学霸全通', () => {
        const idleAccount = evaluateAnalyticsMissionChain({
            weekKey: '2026-12-07',
            homework: { totalHomeworks: 0, totalItems: 0, doneItems: 0 },
            totalUnmasteredMistakes: 0,
            weekReviewedMistakes: 0,
            weekSolvedCount: 0,
            claimedKeys: [],
        });
        assert.equal(idleAccount.completedCount, 0);
        assert.equal(idleAccount.claimableRewardNow, 0);

        const activeScholar = evaluateAnalyticsMissionChain({
            weekKey: '2026-12-07',
            homework: { totalHomeworks: 0, totalItems: 0, doneItems: 0 },
            totalUnmasteredMistakes: 0,
            weekReviewedMistakes: 0,
            weekSolvedCount: 4,
            claimedKeys: [],
        });
        assert.equal(activeScholar.completedCount, 4);
        assert.equal(activeScholar.allCleared, true);
        assert.equal(activeScholar.claimableRewardNow, 100);
    });
});
