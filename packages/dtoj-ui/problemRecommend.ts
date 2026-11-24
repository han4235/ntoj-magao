import { ProblemModel, RecordModel, STATUS } from 'hydrooj';
import { getProblemRatingSummaries, problemPassRate } from './problemRating';
import { familyRelation, tagFamily } from './problemTag';
import { logRecoImpressions, recoAffinity } from './recoFeedback';

/**
 * 题目推荐。
 *
 * 目标只有两个：推得准、推得有用。
 *
 * 1. 用户水平：取最近通过的若干题难度分位值，而不是只看锚点题；
 * 2. 难度窗口：候选集先按「水平 −1 ~ +2」过滤，再在窗口内随机抽样，
 *    不再固定截取题库某一段，也不会每次都推同一批；
 * 3. 弱项标签：标签先归一化到族（DP = 动态规划 = 动规，背包 ⊂ 动态规划），
 *    把练习推向真正的短板；
 * 4. 考古复习：单独一组，从「前段时间做过但没过」和「很久以前通过」的题里挑，
 *    按间隔天数决定什么时候该回头，不和没做过的新题混在一起排；
 * 5. 评分先验：无评分的新题用同批候选的平均评分兜底，不会被常数压低；
 * 6. 多样性：同一主标签族最多出 2 道，避免四条推荐全是同一类题。
 */

const LEVEL_NAMES = ['入门', '普及−', '普及/提高−', '普及+/提高', '提高+/省选−', '省选/NOI−', 'NOI/NOI+/CTSC'];
const MAX_LEVEL = LEVEL_NAMES.length;
const DAY_MS = 86400000;
/** 失败题至少隔 3 天再推，避免刚挂就催着重做 */
const REVIEW_FAIL_COOLDOWN = 3;
/** 通过的题至少隔 3 周才进入考古，太近没有复习价值 */
const REVIEW_AC_COOLDOWN = 21;

export interface RecommendedProblem {
    docId: number;
    slug: string | number;
    title: string;
    difficulty: number;
    difficultyText: string;
    rating: number;
    ratingText: string;
    passRate: number;
    passRateText: string;
}

/** 一次推荐的结果：没做过的新题 + 回头再做的考古题。 */
export interface RecommendResult {
    fresh: RecommendedProblem[];
    review: RecommendedProblem[];
}

interface AnchorProblem {
    docId?: number;
    difficulty?: number;
    tag?: string[];
}

/** 某道题最近一次提交 / 最近一次通过的时间戳 */
interface AttemptStat {
    lastAttempt: number;
    lastAccepted: number;
}

interface UserSignals {
    solved: Set<number>;
    failed: Set<number>;
    /** 按标签族统计的通过 / 未通过次数，用于判断薄弱环节 */
    tagStats: Map<string, { ac: number; fail: number }>;
    /** 由最近通过题目的难度分位值估算的水平档 */
    skill: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** 首页还不知道用户水平时，用最近通过的一道题当锚点；没通过过题就返回 null。 */
export async function latestSolvedProblem(domainId: string, uid: number) {
    if (!uid) return null;
    const rdoc = await RecordModel.coll.findOne(
        { domainId, uid, status: STATUS.STATUS_ACCEPTED },
        { sort: { _id: -1 }, projection: { pid: 1 } },
    );
    if (!rdoc || !Number.isSafeInteger(rdoc.pid)) return null;
    return await ProblemModel.get(domainId, rdoc.pid, ProblemModel.PROJECTION_LIST);
}

/** 从最近的提交里还原用户的真实水平、已做题、失败题和标签强弱。 */
async function collectUserSignals(domainId: string, uid: number, anchor?: AnchorProblem | null): Promise<UserSignals> {
    const signals: UserSignals = {
        solved: new Set(), failed: new Set(), tagStats: new Map(), skill: 0,
    };
    if (!uid) return signals;

    const [recent, solvedPids] = await Promise.all([
        RecordModel.getMulti(domainId, { uid }).sort({ _id: -1 }).limit(80).project(['pid', 'status']).toArray(),
        RecordModel.coll.distinct('pid', { domainId, uid, status: STATUS.STATUS_ACCEPTED }) as Promise<number[]>,
    ]);
    for (const pid of solvedPids) if (Number.isSafeInteger(pid)) signals.solved.add(pid);

    // 同一个题的多条提交合并成一次结论，避免刷题次数放大标签权重
    const outcome = new Map<number, boolean>();
    for (const rdoc of recent) {
        if (!Number.isSafeInteger(rdoc.pid)) continue;
        outcome.set(rdoc.pid, outcome.get(rdoc.pid) || rdoc.status === STATUS.STATUS_ACCEPTED);
    }
    for (const [pid, accepted] of outcome) {
        if (accepted) signals.solved.add(pid);
        else signals.failed.add(pid);
    }

    const pids = [...new Set([...outcome.keys(), ...solvedPids.slice(-40)])];
    const pdict = pids.length
        ? await ProblemModel.getList(domainId, pids, false, false, ProblemModel.PROJECTION_LIST)
        : {};

    const acLevels: number[] = [];
    for (const pid of outcome.keys()) {
        const pdoc = pdict[pid];
        if (!pdoc) continue;
        const accepted = outcome.get(pid);
        if (accepted && pdoc.difficulty) acLevels.push(pdoc.difficulty);
        for (const tag of pdoc.tag || []) {
            const family = tagFamily(tag);
            if (!family) continue;
            const stat = signals.tagStats.get(family) || { ac: 0, fail: 0 };
            if (accepted) stat.ac += 1;
            else stat.fail += 1;
            signals.tagStats.set(family, stat);
        }
    }

    // 水平取最近通过题的 75 分位：个别超纲水题不会把整体拉高
    if (acLevels.length) {
        acLevels.sort((a, b) => a - b);
        signals.skill = acLevels[Math.floor((acLevels.length - 1) * 0.75)];
    }
    if (!signals.skill && anchor?.difficulty) signals.skill = anchor.difficulty;
    if (!signals.skill) signals.skill = 1;
    return signals;
}

/** 在符合条件的问题里随机取一段，避免候选池永远是题库的同一头。 */
async function sampleProblems(domainId: string, query: any, size: number) {
    const tail = await ProblemModel.getMulti(domainId, query, ProblemModel.PROJECTION_LIST)
        .sort({ docId: -1 }).limit(1).toArray();
    if (!tail.length) return [];
    const maxDocId = Math.max(1, Number(tail[0].docId) || 1);
    const start = Math.max(1, Math.floor(Math.random() * maxDocId));

    const head = await ProblemModel.getMulti(
        domainId,
        { ...query, docId: { ...query.docId, $gte: start } },
        ProblemModel.PROJECTION_LIST,
    ).sort({ docId: 1 }).limit(size).toArray();
    if (head.length >= size) return head;

    const rest = await ProblemModel.getMulti(
        domainId,
        { ...query, docId: { ...query.docId, $lt: start } },
        ProblemModel.PROJECTION_LIST,
    ).sort({ docId: 1 }).limit(size - head.length).toArray();
    return head.concat(rest);
}

/** 每题最近一次提交和最近一次通过的时间，用来判断「多久没碰了」。 */
async function collectAttemptStats(domainId: string, uid: number) {
    const stats = new Map<number, AttemptStat>();
    const records = await RecordModel.getMulti(domainId, { uid })
        .sort({ _id: -1 }).limit(400).project(['pid', 'status']).toArray();
    for (const rdoc of records) {
        if (!Number.isSafeInteger(rdoc.pid)) continue;
        // 提交记录的时间就藏在 _id 里，不额外存字段
        const at = (rdoc._id as any)?.getTimestamp?.()?.getTime?.() || 0;
        if (!at) continue;
        const stat = stats.get(rdoc.pid) || { lastAttempt: 0, lastAccepted: 0 };
        stat.lastAttempt = Math.max(stat.lastAttempt, at);
        if (rdoc.status === STATUS.STATUS_ACCEPTED) stat.lastAccepted = Math.max(stat.lastAccepted, at);
        stats.set(rdoc.pid, stat);
    }
    return stats;
}

/** 多久以前没做出来的题还算「该回头了」 */
const FAIL_LOOKBACK_DAYS = 180;
/** 多久以前通过的题还算「还能考古」 */
const AC_LOOKBACK_DAYS = 365;

/** 从做过的题里挑几道该回头的：先挑当时没做出来的，再挑很久以前通过的。 */
async function collectReviewItems(options: {
    domainId: string;
    anchorDocId: number;
    maxLevel: number;
    limit: number;
    stats: Map<number, AttemptStat>;
}): Promise<RecommendedProblem[]> {
    const {
        domainId, anchorDocId, maxLevel, limit, stats,
    } = options;
    const now = Date.now();
    const fails: { docId: number; days: number }[] = [];
    const olds: { docId: number; days: number }[] = [];

    for (const [pid, stat] of stats) {
        if (pid === anchorDocId) continue;
        if (!stat.lastAccepted) {
            // 一直没做出来的题：放几天再提，刚挂掉的先别催
            const days = Math.floor((now - stat.lastAttempt) / DAY_MS);
            if (days >= REVIEW_FAIL_COOLDOWN && days <= FAIL_LOOKBACK_DAYS) fails.push({ docId: pid, days });
            continue;
        }
        // 通过过的题：至少隔三周，太近重做没意义
        const days = Math.floor((now - stat.lastAccepted) / DAY_MS);
        if (days >= REVIEW_AC_COOLDOWN && days <= AC_LOOKBACK_DAYS) olds.push({ docId: pid, days });
    }
    if (!fails.length && !olds.length) return [];

    // 越久没回头的排前面：挂掉的题更值得先救
    fails.sort((a, b) => b.days - a.days);
    olds.sort((a, b) => b.days - a.days);

    // 两类交替取，避免考古组全是同一种情况
    const candidates: { docId: number; days: number }[] = [];
    const want = limit * 4;
    for (let i = 0; candidates.length < want && (i < fails.length || i < olds.length); i += 1) {
        if (i < fails.length) candidates.push(fails[i]);
        if (candidates.length < want && i < olds.length) candidates.push(olds[i]);
    }

    const pdict = await ProblemModel.getList(
        domainId, candidates.map((item) => item.docId), false, false, ProblemModel.PROJECTION_LIST,
    );
    const items: RecommendedProblem[] = [];
    for (const cand of candidates) {
        const pdoc = pdict[cand.docId];
        if (!pdoc) continue;
        const difficulty = pdoc.difficulty || 0;
        // 太久以前的难题现在未必做得动，超过当前水平两档就先不翻出来
        if (difficulty > maxLevel) continue;
        const rate = problemPassRate(pdoc);
        items.push({
            docId: pdoc.docId,
            slug: pdoc.pid || pdoc.docId,
            title: pdoc.title || '',
            difficulty,
            difficultyText: LEVEL_NAMES[difficulty - 1] || '未定级',
            rating: 0,
            ratingText: '',
            passRate: rate,
            passRateText: '',
        });
        if (items.length >= limit) break;
    }
    return items;
}

export async function recommendProblems(options: {
    domainId: string;
    uid: number;
    anchor?: AnchorProblem | null;
    limit?: number;
    reviewLimit?: number;
    /** 展示位置：记录页才做点击埋点，首页只记录曝光 */
    surface?: 'record' | 'home';
}): Promise<RecommendResult> {
    const {
        domainId, uid, anchor, limit = 3, reviewLimit = 2, surface = 'record',
    } = options;
    const [signals, affinity, attempts] = await Promise.all([
        collectUserSignals(domainId, uid, anchor),
        recoAffinity(domainId, uid),
        collectAttemptStats(domainId, uid),
    ]);
    const exclude = new Set<number>([anchor?.docId || 0, ...signals.solved, ...signals.failed, ...attempts.keys()]);
    const maxLevel = Math.min(MAX_LEVEL, signals.skill + 2);
    const review = await collectReviewItems({
        domainId,
        anchorDocId: anchor?.docId || 0,
        maxLevel,
        limit: reviewLimit,
        stats: attempts,
    });
    const minLevel = Math.max(1, signals.skill - 1);

    // 只保留真正失败过的标签族，避免每题都和全量标签逐一比较
    const weakFamilies = [...signals.tagStats]
        .filter(([, stat]) => stat.fail > 0)
        .map(([family, stat]) => ({ family, weakness: stat.fail / (stat.ac + stat.fail) }));

    // 先取难度窗口内的随机样本；窗口内太少时再补一批，避免无题可推
    let pdocs = await sampleProblems(domainId, {
        hidden: false,
        docId: { $nin: [...exclude] },
        difficulty: { $gte: minLevel, $lte: maxLevel },
    }, 240);

    if (pdocs.length < limit * 5) {
        const seen = new Set([...exclude, ...pdocs.map((pdoc) => pdoc.docId)]);
        pdocs = pdocs.concat(await sampleProblems(domainId, {
            hidden: false,
            docId: { $nin: [...seen] },
        }, 240));
    }
    if (!pdocs.length) return { fresh: [], review };

    const ratings = await getProblemRatingSummaries(domainId, pdocs.map((pdoc) => pdoc.docId));
    const rated = Object.values(ratings).filter((row) => row.overall > 0);
    const ratingPrior = rated.length
        ? rated.reduce((sum, row) => sum + row.overall, 0) / rated.length
        : 3.6;

    const targetDiff = Math.min(MAX_LEVEL, signals.skill + 1);
    const scored = pdocs.map((pdoc) => {
        const difficulty = pdoc.difficulty || 0;
        const rate = problemPassRate(pdoc);
        const summary = ratings[pdoc.docId];
        const tagLabels = new Map<string, string>();
        for (const tag of pdoc.tag || []) {
            const family = tagFamily(tag);
            if (family && !tagLabels.has(family)) tagLabels.set(family, tag);
        }
        const families = [...tagLabels.keys()];

        // 难度贴合度用高斯衰减：正好接得上的题得分最高，差一档减半
        const diffScore = difficulty
            ? Math.exp(-((difficulty - targetDiff) ** 2) / (2 * 0.85 ** 2))
            : 0.28;

        // 薄弱标签命中：同族计满分，上下级概念打折，命中最弱的一项即可
        let weakTagScore = 0;
        for (const family of families) {
            for (const weak of weakFamilies) {
                weakTagScore = Math.max(weakTagScore, weak.weakness * familyRelation(family, weak.family));
            }
        }

        // 评分做收缩：评分人数少的题向先验收敛，新题不再被常数压死
        const count = summary?.count || 0;
        const overall = summary?.overall || 0;
        const quality = clamp(((overall * count) + ratingPrior * 3) / (count + 3) / 5, 0, 1);

        // 通过率：样本少的题不参与惩罚；略高于五成才是有价值的挑战区
        const passScore = pdoc.nSubmit && pdoc.nSubmit >= 5 && rate >= 0
            ? clamp(1 - Math.abs(rate - 0.55) * 2, 0, 1)
            : 0.65;

        // 历史反馈修正：同类题点过又做对了加分，反复曝光没人点则轻微降权
        const feedback = families.reduce((best, family) => {
            const value = affinity.get(family) || 0;
            return Math.abs(value) > Math.abs(best) ? value : best;
        }, 0);

        return {
            score: diffScore * 0.42 + weakTagScore * 0.26 + quality * 0.18 + passScore * 0.12 + feedback,
            primary: families[0] || '',
            item: {
                docId: pdoc.docId,
                slug: pdoc.pid || pdoc.docId,
                title: pdoc.title || '',
                difficulty,
                difficultyText: LEVEL_NAMES[difficulty - 1] || '未定级',
                rating: overall,
                ratingText: overall ? `评分 ${overall.toFixed(1)}` : '暂无评分',
                passRate: rate,
                passRateText: rate >= 0 ? `通过率 ${Math.round(rate * 100)}%` : '暂无提交',
            } satisfies RecommendedProblem,
        };
    });

    // 同一主标签族最多出 2 道，避免四条推荐全是同一种题
    const picked: typeof scored = [];
    const familyUsed = new Map<string, number>();
    for (const row of scored.sort((a, b) => b.score - a.score)) {
        if (picked.length >= limit) break;
        const used = familyUsed.get(row.primary) || 0;
        if (row.primary && used >= 2) continue;
        if (row.primary) familyUsed.set(row.primary, used + 1);
        picked.push(row);
    }
    const fresh = picked.map((row) => row.item);
    // 记录页才有对应的点击埋点，首页曝光不计入，避免「只曝光没点击」误判
    const shown = fresh.concat(review);
    if (surface === 'record' && shown.length) {
        logRecoImpressions({
            domainId, uid, docIds: shown.map((item) => item.docId), surface,
        }).catch(() => {});
    }
    return { fresh, review };
}
