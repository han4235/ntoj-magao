/**
 * 紫钻积分与段位升级之路：老生上线冷启动初始化脚本（幂等可重跑）。
 *
 * 功能说明：
 *   1. 扫描域内所有非教职学生历史通过的编程题 / 客观满分题（record status=1 或 score>=100）
 *      及 Scratch 审核通过作品（dtoj_scratch_problem_submission status='approved'）；
 *   2. 批量写入 dtoj_diamond_first_ac 防重表，避免上线后重交旧题重复掉钻；
 *   3. 按历史去重 AC 题数发放「老生启航礼包」：min(300, acCount * 2) 钻打入可用 balance
 *      并写账单流水（不计入本月赛季分，幂等去重，重跑绝不重复发放）；
 *   4. 对历史 AC >= 20 题的老生，当前赛季给予白银 50 seasonPoints 软继承起步
 *      （仅在当前赛季分 < 50 时生效，不覆盖已有更高分），保留首月爬坡体验。
 *
 * 运行方式（在容器 /opt/hydro 目录下通过 hydrooj cli execute 调用）：
 *   # 仅预览统计清单（默认 dry-run，不写库）：
 *   hydrooj cli execute 'require("/opt/hydro/scripts/init_diamond_system").run({ domainId: "system", apply: false })'
 *
 *   # 核对无误后落库（幂等可重跑）：
 *   hydrooj cli execute 'require("/opt/hydro/scripts/init_diamond_system").run({ domainId: "system", apply: true })'
 */
import {
    db, DomainModel, ObjectId, PRIV, RecordModel, STATUS, UserModel,
} from 'hydrooj';
import {
    DIAMOND_ACCOUNT_COLL,
    DIAMOND_FIRST_AC_COLL,
    DIAMOND_LEDGER_COLL,
    ensureDiamondIndexes,
    getOrCreateAccount,
    isDiamondStaffRole,
    type DiamondAccountDoc,
    type DiamondFirstAcDoc,
    type DiamondLedgerDoc,
} from '../packages/dtoj-diamond/store';
import {
    getSeasonKey,
    getTierByPoints,
    SOFT_INHERIT_POINTS,
} from '../packages/dtoj-diamond/rules';

const ONBOARDING_PER_AC = 2;
const ONBOARDING_MAX_DIAMONDS = 300;
const SOFT_INHERIT_MIN_AC = 20;
const BULK_CHUNK_SIZE = 1000;

export interface InitDiamondOptions {
    domainId?: string;
    apply?: boolean;
}

export interface StudentInitPlan {
    uid: number;
    uname: string;
    acCount: number;
    newFirstAcCount: number;
    giftDiamonds: number;
    needsGift: boolean;
    needsSoftInherit: boolean;
    currentSeasonPoints: number;
}

export async function run(options: InitDiamondOptions = {}) {
    const domainId = String(options.domainId || 'system');
    const apply = Boolean(options.apply);
    const now = new Date();
    const seasonKey = getSeasonKey(now);

    const [dudocs, roles] = await Promise.all([
        DomainModel.getMultiUserInDomain(domainId, { join: true }).toArray(),
        DomainModel.getRoles(domainId),
    ]);
    const rolePermMap = new Map<string, bigint>(
        roles.map((r: { _id: string; perm: bigint | string }) => [r._id, BigInt(r.perm)]),
    );

    const candidateUids = dudocs.map((d) => Number(d.uid)).filter((uid) => Number.isInteger(uid) && uid > 1);
    const udict = candidateUids.length ? await UserModel.getList(domainId, candidateUids) : {};

    const studentMap = new Map<number, { uid: number; uname: string }>();
    let skippedStaff = 0;
    let skippedInactive = 0;

    for (const dudoc of dudocs) {
        const uid = Number(dudoc.uid);
        if (!Number.isInteger(uid) || uid <= 1) continue;
        const udoc = udict[uid];
        if (!udoc) {
            skippedInactive++;
            continue;
        }
        const priv = Number((udoc as any).priv) || 0;
        if (!(priv & PRIV.PRIV_USER_PROFILE) || (priv & PRIV.PRIV_JUDGE)) {
            skippedInactive++;
            continue;
        }
        const role = String(dudoc.role || 'default');
        const perm = rolePermMap.get(role) ?? 0n;
        if (isDiamondStaffRole(role, perm, priv)) {
            skippedStaff++;
            continue;
        }
        studentMap.set(uid, { uid, uname: String(udoc.uname || `#${uid}`) });
    }

    const studentUids = [...studentMap.keys()];
    if (!studentUids.length) {
        console.log(`=== 紫钻冷启动初始化（${apply ? 'APPLY' : 'DRY-RUN'}）===`);
        console.log(`域: ${domainId} | 赛季: ${seasonKey} | 未找到符合条件的非教职学生。`);
        return {
            domainId,
            seasonKey,
            apply,
            studentCount: 0,
            skippedStaff,
            skippedInactive,
            totalHistoricalPairs: 0,
            newFirstAcPairs: 0,
            giftStudentCount: 0,
            totalGiftDiamonds: 0,
            softInheritCount: 0,
        };
    }

    // 1. 扫描所有历史通过的编程题 / 客观满分题 + Scratch 审核通过作品 + 已存在的防重与账户数据
    const [recordPairs, scratchPairs, existingFirstAcDocs, existingAccounts, existingOnboardingLedgers] = await Promise.all([
        db.collection('record').aggregate<{ _id: { uid: number; pid: number } }>([
            {
                $match: {
                    domainId,
                    uid: { $in: studentUids },
                    contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
                    $or: [
                        { status: STATUS.STATUS_ACCEPTED },
                        { score: { $gte: 100 } },
                    ],
                },
            },
            { $group: { _id: { uid: '$uid', pid: '$pid' } } },
        ]).toArray(),
        db.collection('dtoj_scratch_problem_submission' as any).aggregate<{ _id: { uid: number; pid: number } }>([
            {
                $match: {
                    domainId,
                    uid: { $in: studentUids },
                    status: 'approved',
                },
            },
            { $group: { _id: { uid: '$uid', pid: '$pid' } } },
        ]).toArray(),
        db.collection(DIAMOND_FIRST_AC_COLL)
            .find({ domainId, uid: { $in: studentUids } })
            .project<{ uid: number; pid: number }>({ uid: 1, pid: 1 })
            .toArray(),
        db.collection(DIAMOND_ACCOUNT_COLL)
            .find({ domainId, uid: { $in: studentUids } })
            .toArray(),
        db.collection(DIAMOND_LEDGER_COLL)
            .find({ domainId, kind: 'onboarding', uid: { $in: studentUids } })
            .project<{ uid: number }>({ uid: 1 })
            .toArray(),
    ]);

    const acPidsByUid = new Map<number, Set<number>>();
    const addAcPair = (rawUid: unknown, rawPid: unknown) => {
        const uid = Number(rawUid);
        const pid = Number(rawPid);
        if (!studentMap.has(uid) || !Number.isInteger(pid) || pid <= 0) return;
        let set = acPidsByUid.get(uid);
        if (!set) {
            set = new Set<number>();
            acPidsByUid.set(uid, set);
        }
        set.add(pid);
    };

    for (const row of recordPairs) addAcPair(row._id?.uid, row._id?.pid);
    for (const row of scratchPairs) addAcPair(row._id?.uid, row._id?.pid);

    const existingFirstAcKeys = new Set<string>();
    for (const row of existingFirstAcDocs) {
        existingFirstAcKeys.add(`${row.uid}:${row.pid}`);
    }
    const accountMap = new Map<number, DiamondAccountDoc>(
        existingAccounts.map((acc) => [acc.uid, acc]),
    );
    const onboardingLedgerUids = new Set<number>(
        existingOnboardingLedgers.map((l) => Number(l.uid)),
    );

    const toInsertFirstAc: Array<{ uid: number; pid: number }> = [];
    const plans: StudentInitPlan[] = [];
    let totalHistoricalPairs = 0;
    let totalGiftDiamonds = 0;
    let giftStudentCount = 0;
    let softInheritCount = 0;

    for (const uid of studentUids) {
        const pids = acPidsByUid.get(uid);
        if (!pids || !pids.size) continue;
        const acCount = pids.size;
        totalHistoricalPairs += acCount;

        let newFirstAcCount = 0;
        for (const pid of pids) {
            if (!existingFirstAcKeys.has(`${uid}:${pid}`)) {
                toInsertFirstAc.push({ uid, pid });
                newFirstAcCount++;
            }
        }

        const acc = accountMap.get(uid);
        const giftDiamonds = Math.min(ONBOARDING_MAX_DIAMONDS, acCount * ONBOARDING_PER_AC);
        const needsGift = giftDiamonds > 0 && !acc?.onboardingAwarded && !onboardingLedgerUids.has(uid);
        const currentSeasonPoints = acc && acc.seasonKey === seasonKey ? (acc.seasonPoints || 0) : 0;
        const needsSoftInherit = acCount >= SOFT_INHERIT_MIN_AC && currentSeasonPoints < SOFT_INHERIT_POINTS;

        if (needsGift) {
            giftStudentCount++;
            totalGiftDiamonds += giftDiamonds;
        }
        if (needsSoftInherit) {
            softInheritCount++;
        }

        plans.push({
            uid,
            uname: studentMap.get(uid)!.uname,
            acCount,
            newFirstAcCount,
            giftDiamonds,
            needsGift,
            needsSoftInherit,
            currentSeasonPoints,
        });
    }

    plans.sort((a, b) => b.acCount - a.acCount || a.uid - b.uid);

    console.log('=== 紫钻积分与段位系统冷启动初始化 ===');
    console.log(`域: ${domainId} | 当前赛季: ${seasonKey} | 模式: ${apply ? 'APPLY（写库）' : 'DRY-RUN（仅预览，不写库）'}`);
    console.log(`非教职学生总数: ${studentUids.length} | 跳过教职/管理员: ${skippedStaff} | 跳过未激活/评测账号: ${skippedInactive}`);
    console.log(`有历史 AC 学生数: ${plans.length} | 历史去重 AC 题次: ${totalHistoricalPairs}（新增写入防重表: ${toInsertFirstAc.length}，已有防重记录: ${totalHistoricalPairs - toInsertFirstAc.length}）`);
    console.log(`待发老生启航礼包: ${giftStudentCount} 人，合计 ${totalGiftDiamonds} 紫钻（单人封顶 ${ONBOARDING_MAX_DIAMONDS} 钻）`);
    console.log(`待授白银 ${SOFT_INHERIT_POINTS} 分软继承（历史 AC >= ${SOFT_INHERIT_MIN_AC} 题）: ${softInheritCount} 人`);
    if (plans.length) {
        const topPreview = plans.slice(0, 10).map(
            (p) => `${p.uname}(#${p.uid}): AC=${p.acCount}, 礼包=${p.needsGift ? `+${p.giftDiamonds}` : '已发'}, 软继承=${p.needsSoftInherit ? `->${SOFT_INHERIT_POINTS}` : `保持(${p.currentSeasonPoints})`}`,
        );
        console.log('前 10 位老生样本:', topPreview.join(' | '));
    }

    let insertedFirstAcCount = 0;
    let appliedGiftCount = 0;
    let appliedGiftDiamonds = 0;
    let appliedSoftInheritCount = 0;

    if (apply) {
        await ensureDiamondIndexes();

        // 2. 分批幂等写入 dtoj_diamond_first_ac 防重表
        for (let i = 0; i < toInsertFirstAc.length; i += BULK_CHUNK_SIZE) {
            const chunk = toInsertFirstAc.slice(i, i + BULK_CHUNK_SIZE);
            const ops = chunk.map(({ uid, pid }) => {
                const doc: DiamondFirstAcDoc = {
                    _id: new ObjectId(),
                    domainId,
                    uid,
                    pid,
                    source: 'onboarding',
                    band: 'basic',
                    baseAmount: 0,
                    isCrit: false,
                    amount: 0,
                    promotedTo: null,
                    seasonKey,
                    createdAt: now,
                };
                return {
                    updateOne: {
                        filter: { domainId, uid, pid },
                        update: { $setOnInsert: doc },
                        upsert: true,
                    },
                };
            });
            // eslint-disable-next-line no-await-in-loop
            const bulkRes = await db.collection(DIAMOND_FIRST_AC_COLL).bulkWrite(ops as any, { ordered: false });
            insertedFirstAcCount += bulkRes.upsertedCount || 0;
        }

        // 3. 幂等发放老生启航礼包 & 白银 50 分软继承
        const silverTier = getTierByPoints(SOFT_INHERIT_POINTS);
        for (const plan of plans) {
            if (!plan.needsGift && !plan.needsSoftInherit) continue;
            // eslint-disable-next-line no-await-in-loop
            let account = await getOrCreateAccount(domainId, plan.uid, now);

            if (plan.needsGift && !account.onboardingAwarded) {
                // eslint-disable-next-line no-await-in-loop
                const afterGift = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
                    { _id: account._id, onboardingAwarded: { $ne: true } },
                    {
                        $inc: {
                            balance: plan.giftDiamonds,
                            lifetimeEarned: plan.giftDiamonds,
                        },
                        $set: {
                            onboardingAwarded: true,
                            updatedAt: now,
                        },
                    },
                    { returnDocument: 'after' },
                );
                if (afterGift) {
                    account = afterGift;
                    appliedGiftCount++;
                    appliedGiftDiamonds += plan.giftDiamonds;
                    const ledgerDoc: DiamondLedgerDoc = {
                        _id: new ObjectId(),
                        domainId,
                        uid: plan.uid,
                        kind: 'onboarding',
                        deltaBalance: plan.giftDiamonds,
                        deltaSeasonPoints: 0,
                        balanceAfter: afterGift.balance,
                        seasonPointsAfter: afterGift.seasonPoints,
                        seasonKey: afterGift.seasonKey,
                        title: '老生启航紫钻礼包',
                        detail: `历史通过 ${plan.acCount} 题，启航赠送 +${plan.giftDiamonds} 紫钻（不计入赛季分）`,
                        refId: `onboarding:${domainId}:${plan.uid}`,
                        meta: { acCount: plan.acCount, giftDiamonds: plan.giftDiamonds },
                        createdAt: now,
                    };
                    // eslint-disable-next-line no-await-in-loop
                    await db.collection(DIAMOND_LEDGER_COLL).insertOne(ledgerDoc);
                }
            }

            if (plan.needsSoftInherit && account.seasonPoints < SOFT_INHERIT_POINTS) {
                const setFields: Record<string, unknown> = {
                    seasonPoints: SOFT_INHERIT_POINTS,
                    updatedAt: now,
                };
                if ((account.highestTierOrder || 0) < silverTier.order) {
                    setFields.highestTierId = silverTier.tierId;
                    setFields.highestTierOrder = silverTier.order;
                }
                // eslint-disable-next-line no-await-in-loop
                const afterInherit = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
                    {
                        _id: account._id,
                        seasonKey: account.seasonKey,
                        seasonPoints: { $lt: SOFT_INHERIT_POINTS },
                    },
                    {
                        $set: setFields,
                        $addToSet: { promotedTiers: 'silver' },
                    },
                    { returnDocument: 'after' },
                );
                if (afterInherit) {
                    appliedSoftInheritCount++;
                }
            }
        }

        console.log(
            `✅ 落库完成：新增防重记录 ${insertedFirstAcCount} 条；发放启航礼包 ${appliedGiftCount} 人（共 ${appliedGiftDiamonds} 紫钻）；授予白银 ${SOFT_INHERIT_POINTS} 分软继承 ${appliedSoftInheritCount} 人。`,
        );
    }

    return {
        domainId,
        seasonKey,
        apply,
        studentCount: studentUids.length,
        skippedStaff,
        skippedInactive,
        totalHistoricalPairs,
        newFirstAcPairs: toInsertFirstAc.length,
        insertedFirstAcCount,
        giftStudentCount,
        totalGiftDiamonds,
        appliedGiftCount,
        appliedGiftDiamonds,
        softInheritCount,
        appliedSoftInheritCount,
    };
}
