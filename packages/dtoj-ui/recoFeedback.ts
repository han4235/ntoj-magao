import { db, ProblemModel, RecordModel, STATUS } from 'hydrooj';
import { tagFamily } from './problemTag';

/**
 * 推荐效果闭环。
 *
 * 曝光以「用户 + 题目 + 天 + 来源」去重，点击每天也算一次，
 * 再由「点击后是否 AC」换算成标签族的转化率，给推荐打分做小幅修正。
 * 只做微调（±0.15），避免几次点击就把排序带偏。
 */

const COLL = 'dtoj_reco_event';
const DAY_MS = 86400000;
const WINDOW_DAYS = 30;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const dayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());

export interface RecoImpression {
    domainId: string;
    uid: number;
    docIds: number[];
    surface: 'record' | 'home';
}

/** 记录推荐曝光；同一天同一用户同一题只算一次。 */
export async function logRecoImpressions(options: RecoImpression) {
    const {
        domainId, uid, docIds, surface,
    } = options;
    if (!uid || !docIds.length) return;
    const day = dayKey();
    await (db as any).collection(COLL).bulkWrite(docIds.map((docId) => ({
        updateOne: {
            filter: {
                domainId, uid, docId, type: 'show', day, surface,
            },
            update: { $setOnInsert: { at: new Date() } },
            upsert: true,
        },
    })), { ordered: false });
}

/** 记录一次推荐点击。 */
export async function logRecoClick(domainId: string, uid: number, docId: number) {
    if (!uid || !docId) return;
    await (db as any).collection(COLL).updateOne(
        {
            domainId, uid, docId, type: 'click', day: dayKey(),
        },
        { $setOnInsert: { at: new Date(), surface: 'record' } },
        { upsert: true },
    );
}

/**
 * 汇总最近 30 天的反馈，得到「标签族 → 分数修正」。
 * 点击后 AC 的比例高于 25% 加分，久推不点扣分。
 */
export async function recoAffinity(domainId: string, uid: number) {
    const result = new Map<string, number>();
    if (!uid) return result;

    const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS);
    const events = await (db as any).collection(COLL)
        .find({ domainId, uid, at: { $gte: since } }).limit(800).toArray();
    if (!events.length) return result;

    const shown = new Map<number, number>();
    const clicked = new Set<number>();
    for (const event of events) {
        if (event.type === 'show') shown.set(event.docId, (shown.get(event.docId) || 0) + 1);
        else if (event.type === 'click') clicked.add(event.docId);
    }
    const docIds = [...shown.keys()];
    if (!docIds.length) return result;

    const pdict = await ProblemModel.getList(domainId, docIds, false, false, ProblemModel.PROJECTION_LIST);
    const acceptedPids = new Set<number>(await RecordModel.coll.distinct('pid', {
        domainId, uid, status: STATUS.STATUS_ACCEPTED, pid: { $in: docIds },
    }));

    const stats = new Map<string, { shown: number; clicked: number; accepted: number }>();
    for (const docId of docIds) {
        const family = tagFamily((pdict[docId]?.tag || [])[0] || '');
        if (!family) continue;
        const stat = stats.get(family) || { shown: 0, clicked: 0, accepted: 0 };
        stat.shown += shown.get(docId) || 0;
        if (clicked.has(docId)) {
            stat.clicked += 1;
            if (acceptedPids.has(docId)) stat.accepted += 1;
        }
        stats.set(family, stat);
    }

    for (const [family, stat] of stats) {
        let affinity = 0;
        if (stat.clicked) {
            affinity = clamp((stat.accepted / stat.clicked - 0.25) * 0.6, -0.15, 0.15);
        } else if (stat.shown >= 4) {
            affinity = -0.08;
        }
        if (affinity) result.set(family, affinity);
    }
    return result;
}
