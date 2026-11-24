import { ObjectId } from 'mongodb';
import { db } from 'hydrooj';

/**
 * 社区贡献分：只追加事件，不做扣减（消费留到神秘商店真的落地时再加）。
 * 总分 = sum(delta)，按 domainId + uid 聚合。
 */
export type ContributionReason = 'post' | 'accepted' | 'highlight' | 'rejected' | 'spend';

export interface ContributionEvent {
    domainId: string;
    uid: number;
    delta: number;
    reason: ContributionReason;
    did?: ObjectId;
    drid?: ObjectId;
    time: Date;
}

export const contributionColl = (db as any).collection('community.contribution');

export const CONTRIBUTION_LABELS: Record<ContributionReason, string> = {
    post: '发布帖子',
    accepted: '回答被采纳',
    highlight: '帖子被加精',
    rejected: '违规扣分',
    spend: '商店消费',
};

export async function addContribution(
    domainId: string,
    uid: number,
    delta: number,
    reason: ContributionReason,
    ref: { did?: ObjectId, drid?: ObjectId } = {},
) {
    // 1 是 Hydro 系统账号，0 是访客，都不记分。
    if (!uid || uid <= 1) return;
    await contributionColl.insertOne({
        domainId, uid, delta, reason, time: new Date(), ...ref,
    });
}

export async function getContributionTotal(domainId: string, uid: number) {
    if (!uid) return 0;
    const rows = await contributionColl.aggregate([
        { $match: { domainId, uid } },
        { $group: { _id: null, total: { $sum: '$delta' } } },
    ]).toArray();
    return Number(rows[0]?.total || 0);
}

export async function getContributionRecent(domainId: string, uid: number, limit = 10) {
    if (!uid) return [];
    return contributionColl.find({ domainId, uid }).sort({ time: -1, _id: -1 }).limit(limit).toArray();
}

export async function applyContribution() {
    await db.ensureIndexes(contributionColl, {
        key: { domainId: 1, uid: 1, time: -1 }, name: 'uidTime',
    });
}
