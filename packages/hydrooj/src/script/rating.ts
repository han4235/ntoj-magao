/* eslint-disable no-cond-assign */
/* eslint-disable no-await-in-loop */
import { NumericDictionary, unionWith } from 'lodash';
import { Filter, ObjectId } from 'mongodb';
import Schema from 'schemastery';
import { Counter } from '@hydrooj/utils';
import { Context } from '../context';
import { Tdoc, Udoc } from '../interface';
import rating from '../lib/rating';
import {
    calcArtworkEntryRaw,
    calcCombinedProblemStrengthRp,
    calcProblemEntryRaw,
    calcProblemRpFromRaw,
    calcProblemStrengthRpFromEntries,
    canStandardProblemScoreRp,
    getProblemWeight,
    isLowTierStrengthProblem,
    ProblemRpEntry,
    ProblemStrengthEntry,
    sumRpInfo,
} from '../lib/rpMath';
import { Logger } from '../logger';
import { PRIV, STATUS } from '../model/builtin';
import * as contest from '../model/contest';
import domain from '../model/domain';
import problem from '../model/problem';
import UserModel, { deleteUserCache } from '../model/user';
import db from '../service/db';

export const description = 'Calculate rp of a domain, or all domains';

const logger = new Logger('script/rp');
const SCRATCH_PROBLEM_SUBMISSION_COLL = 'dtoj_scratch_problem_submission';
const TURTLE_ARTWORK_COLL = 'dtoj_turtle_artwork';
const LEVEL_DEBOUNCE_MS = 3000;
const CONTEST_DEBOUNCE_MS = 3000;

type ND = NumericDictionary<number>;
type Report = (data: any) => void;

interface RpDef {
    run(domainIds: string[], udict: ND, report: Report): Promise<void>;
    hidden: boolean;
    base: number;
}

const { max, min } = Math;

export { calcProblemRpFromRaw, getProblemWeight, sumRpInfo };

export const RpTypes: Record<string, RpDef> = {
    problem: {
        async run(domainIds, udict, report) {
            const problems = await problem.getMulti('', {
                domainId: { $in: domainIds },
                hidden: false,
                $or: [
                    { nAccept: { $gt: 0 } },
                    { difficulty: { $gte: 3 } },
                ],
            }).project<ProblemRpEntry & { domainId: string }>({
                domainId: 1, docId: 1, pid: 1, title: 1, tag: 1, owner: 1, difficulty: 1, nSubmit: 1, nAccept: 1, config: 1,
            }).toArray();
            if (problems.length) await report({ message: `Found ${problems.length} problems in ${domainIds[0]}` });
            // 按 uid -> (domainId:docId -> {score, isLowTier}) 去重合并标准题与作品题（满贯/基础达标取高），随后走轨道一分层衰减加权
            const userProblemScores = new Map<number, Map<string, ProblemStrengthEntry>>();
            const setUserProblemScore = (uid: number, key: string, entryRaw: number, isLowTier: boolean) => {
                if (entryRaw <= 0) return;
                let pidMap = userProblemScores.get(uid);
                if (!pidMap) {
                    pidMap = new Map<string, ProblemStrengthEntry>();
                    userProblemScores.set(uid, pidMap);
                }
                const prev = pidMap.get(key)?.score || 0;
                if (entryRaw > prev) pidMap.set(key, { score: entryRaw, isLowTier });
            };
            for (const pdoc of problems) {
                if (!canStandardProblemScoreRp(pdoc)) continue;
                const isLowTier = isLowTierStrengthProblem(pdoc);
                const cursor = problem.getMultiStatus(
                    pdoc.domainId,
                    {
                        docId: pdoc.docId,
                        rid: { $ne: null },
                        uid: { $ne: pdoc.owner },
                        score: { $gt: 0 },
                    },
                );
                let psdoc;
                while (psdoc = await cursor.next()) {
                    const effective = min(psdoc.score, 100);
                    const entryRaw = calcProblemEntryRaw(pdoc, effective);
                    const key = `${pdoc.domainId}:${pdoc.docId}`;
                    if (entryRaw > 0) setUserProblemScore(psdoc.uid, key, entryRaw, isLowTier);
                }
            }
            // 合并 Scratch 作品题（status in approved/partial）与 Python 作品题（outcome in accepted/partial）审核记录（按 domainId + uid + pid 去重取高，不要求 nAccept > 0）
            const [scratchReviewed, pythonReviewed] = await Promise.all([
                db.collection(SCRATCH_PROBLEM_SUBMISSION_COLL).aggregate<{
                    _id: { domainId: string; uid: number; pid: number };
                    tier: number;
                }>([
                    { $match: { domainId: { $in: domainIds }, status: { $in: ['approved', 'partial'] } } },
                    { $group: {
                        _id: { domainId: '$domainId', uid: '$uid', pid: '$pid' },
                        tier: { $max: { $cond: [{ $eq: ['$status', 'approved'] }, 2, 1] } },
                    } },
                ]).toArray(),
                db.collection(TURTLE_ARTWORK_COLL).aggregate<{
                    _id: { domainId: string; uid: number; pid: number };
                    tier: number;
                }>([
                    { $match: { domainId: { $in: domainIds }, outcome: { $in: ['accepted', 'partial'] } } },
                    { $group: {
                        _id: { domainId: '$domainId', uid: '$uid', pid: '$pid' },
                        tier: { $max: { $cond: [{ $eq: ['$outcome', 'accepted'] }, 2, 1] } },
                    } },
                ]).toArray(),
            ]);
            const artworkTierMap = new Map<string, { domainId: string; uid: number; pid: number; tier: number }>();
            for (const row of [...scratchReviewed, ...pythonReviewed]) {
                const { domainId: did, uid, pid } = row._id;
                const key = `${did}:${uid}:${pid}`;
                const prev = artworkTierMap.get(key);
                if (!prev || row.tier > prev.tier) {
                    artworkTierMap.set(key, { domainId: did, uid, pid, tier: row.tier });
                }
            }
            const artworkEntries = [...artworkTierMap.values()];
            if (artworkEntries.length) {
                const artworkPids = [...new Set(artworkEntries.map((row) => Number(row.pid)).filter((pid) => Number.isSafeInteger(pid) && pid > 0))];
                const artworkPdocs = artworkPids.length
                    ? await problem.getMulti('', {
                        domainId: { $in: domainIds },
                        docId: { $in: artworkPids },
                        hidden: false,
                    }).project<ProblemRpEntry & { domainId: string }>({
                        domainId: 1, docId: 1, pid: 1, title: 1, tag: 1, owner: 1, difficulty: 1, nSubmit: 1, nAccept: 1, config: 1,
                    }).toArray()
                    : [];
                const artworkPmap = new Map(artworkPdocs.map((pdoc) => [`${pdoc.domainId}:${pdoc.docId}`, pdoc]));
                for (const row of artworkEntries) {
                    const { domainId: did, uid, pid, tier } = row;
                    if (!Number.isSafeInteger(uid) || uid <= 1) continue;
                    const pdoc = artworkPmap.get(`${did}:${pid}`);
                    if (!pdoc || pdoc.owner === uid) continue;
                    const artRaw = calcArtworkEntryRaw(pdoc, tier >= 2 ? 'approved' : 'partial');
                    if (artRaw > 0) setUserProblemScore(uid, `${did}:${pid}`, artRaw, isLowTierStrengthProblem(pdoc));
                }
            }
            for (const [uid, pidMap] of userProblemScores) {
                udict[uid] = calcProblemStrengthRpFromEntries(pidMap.values());
            }
        },
        hidden: false,
        base: 0,
    },
    contest: {
        async run(domainIds, udict, report) {
            const contests: Tdoc[] = await contest.getMulti('', { domainId: { $in: domainIds }, rated: true })
                .limit(10).toArray() as any;
            if (contests.length) await report({ message: `Found ${contests.length} contests in ${domainIds[0]}` });
            for (const tdoc of contests.reverse()) {
                const start = Date.now();
                const query = {
                    docId: tdoc.docId,
                    journal: { $ne: null },
                };
                if (!await contest.countStatus(tdoc.domainId, query)) continue;
                const cursor = contest.getMultiStatus(tdoc.domainId, query).sort(contest.RULES[tdoc.rule].statusSort);
                const rankedTsdocs = await contest.RULES[tdoc.rule].ranked(tdoc, cursor);
                const users = rankedTsdocs.map((i) => ({ uid: i[1].uid, rank: i[0], old: udict[i[1].uid] }));
                // FIXME sum(rating.new) always less than sum(rating.old)
                for (const udoc of rating(users)) udict[udoc.uid] = udoc.new;
                await report({
                    case: {
                        status: STATUS.STATUS_ACCEPTED,
                        message: `Contest ${tdoc.title} finished`,
                        time: Date.now() - start,
                        memory: 0,
                        score: 0,
                    },
                });
            }
            for (const key in udict) udict[key] = max(1, udict[key] / 4 - 375);
        },
        hidden: false,
        base: 1500,
    },
    delta: {
        async run(domainIds, udict) {
            const dudocs = unionWith(
                await domain.getMultiUserInDomain(
                    '', { domainId: { $in: domainIds }, rpdelta: { $exists: true } },
                ).toArray(),
                (a, b) => a.uid === b.uid,
            );
            for (const dudoc of dudocs) udict[dudoc.uid] = dudoc.rpdelta;
        },
        hidden: true,
        base: 0,
    },
};
global.Hydro.model.rp = RpTypes;

export async function calcLevel(domainId: string, report: Report) {
    await domain.setMultiUserInDomain(domainId, {}, { level: 0, rank: null });
    let last = { rp: null };
    let rank = 0;
    let count = 0;
    const coll = db.collection('domain.user');
    const filter = { rp: { $gt: 0 }, uid: { $nin: [0, 1], $gt: -1000 } };
    const ducur = domain.getMultiUserInDomain(domainId, filter)
        .project<{ _id: ObjectId, rp: number }>({ rp: 1 })
        .sort({ rp: -1 });
    let bulk = coll.initializeUnorderedBulkOp();
    for await (const dudoc of ducur) {
        count++;
        dudoc.rp ||= null;
        if (dudoc.rp !== last.rp) rank = count;
        bulk.find({ _id: dudoc._id }).updateOne({ $set: { rank } });
        last = dudoc;
        if (count % 100 === 0) report({ message: `#${count}: Rank ${rank}` });
    }
    if (!count) return;
    await bulk.execute();
    const levels = global.Hydro.model.builtin.LEVELS;
    bulk = coll.initializeUnorderedBulkOp();
    for (let i = 0; i < levels.length; i++) {
        const query: Filter<Udoc> = {
            domainId,
            $and: [{ rank: { $lte: (levels[i] * count) / 100 } }],
        };
        if (i < levels.length - 1) query.$and.push({ rank: { $gt: (levels[i + 1] * count) / 100 } });
        bulk.find(query).update({ $set: { level: i } });
    }
    await bulk.execute();
    deleteUserCache(domainId);
}

const levelTimers = new Map<string, ReturnType<typeof setTimeout>>();
const levelRunning = new Set<string>();
const levelPending = new Set<string>();

export function scheduleCalcLevel(domainId: string, delayMs = LEVEL_DEBOUNCE_MS) {
    if (!domainId) return;
    if (levelRunning.has(domainId)) {
        levelPending.add(domainId);
        return;
    }
    const existing = levelTimers.get(domainId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(async () => {
        levelTimers.delete(domainId);
        levelRunning.add(domainId);
        try {
            await calcLevel(domainId, () => {});
        } catch (err) {
            logger.warn('scheduleCalcLevel(%s) failed: %s', domainId, err instanceof Error ? err.message : String(err));
        } finally {
            levelRunning.delete(domainId);
            if (levelPending.delete(domainId)) scheduleCalcLevel(domainId, delayMs);
        }
    }, delayMs);
    timer.unref?.();
    levelTimers.set(domainId, timer);
}

export async function syncUsersRpPart(
    domainId: string,
    part: string,
    updates: Map<number, number>,
): Promise<number> {
    if (!domainId || !updates.size) return 0;
    const uids = [...updates.keys()].filter((uid) => Number.isSafeInteger(uid) && uid > 1);
    if (!uids.length) return 0;
    const coll = db.collection('domain.user');
    const docs = await coll.find({ domainId, uid: { $in: uids } })
        .project<{ uid: number; rp?: number; rpInfo?: Record<string, number> }>({ uid: 1, rp: 1, rpInfo: 1 })
        .toArray();
    const docMap = new Map(docs.map((doc) => [doc.uid, doc]));
    const bulk = coll.initializeUnorderedBulkOp();
    let changed = 0;
    for (const uid of uids) {
        const udoc = await UserModel.getById(domainId, uid);
        if (!udoc?.hasPriv(PRIV.PRIV_USER_PROFILE)) continue;
        const nextVal = updates.get(uid) ?? 0;
        const existing = docMap.get(uid);
        const rpInfo: Record<string, number> = { ...(existing?.rpInfo || {}) };
        const prevVal = Number(rpInfo[part] ?? 0);
        if (Math.abs(prevVal - nextVal) < 1e-9 && existing?.rpInfo && part in existing.rpInfo) continue;
        rpInfo[part] = nextVal;
        const rp = sumRpInfo(rpInfo);
        bulk.find({ domainId, uid }).upsert().updateOne({ $set: { rp, rpInfo } });
        deleteUserCache(udoc);
        changed++;
    }
    if (changed) {
        await bulk.execute();
        scheduleCalcLevel(domainId);
    }
    return changed;
}

export async function recalcUserProblemRp(domainId: string, uid: number): Promise<number | null> {
    if (!domainId || !Number.isSafeInteger(uid) || uid <= 1) return null;
    const udoc = await UserModel.getById(domainId, uid);
    if (!udoc?.hasPriv(PRIV.PRIV_USER_PROFILE)) return null;
    const [psdocs, approvedScratchRaw, partialScratchRaw, approvedPythonRaw, partialPythonRaw] = await Promise.all([
        problem.getMultiStatus(domainId, {
            uid,
            rid: { $ne: null },
            score: { $gt: 0 },
        }).project<{ docId: number; score?: number }>({ docId: 1, score: 1 }).toArray(),
        db.collection(SCRATCH_PROBLEM_SUBMISSION_COLL).distinct('pid', {
            domainId,
            uid,
            status: 'approved',
        }),
        db.collection(SCRATCH_PROBLEM_SUBMISSION_COLL).distinct('pid', {
            domainId,
            uid,
            status: 'partial',
        }),
        db.collection(TURTLE_ARTWORK_COLL).distinct('pid', {
            domainId,
            uid,
            outcome: 'accepted',
        }),
        db.collection(TURTLE_ARTWORK_COLL).distinct('pid', {
            domainId,
            uid,
            outcome: 'partial',
        }),
    ]);
    const standardScores = new Map<number, number>();
    for (const psdoc of psdocs) {
        const score = Number(psdoc.score) || 0;
        if (score > 0) standardScores.set(psdoc.docId, score);
    }
    const approvedScratchPids = new Set<number>(
        [...approvedScratchRaw, ...approvedPythonRaw]
            .map((pid: any) => Number(pid))
            .filter((pid: number) => Number.isSafeInteger(pid) && pid > 0),
    );
    const partialArtworkPids = new Set<number>(
        [...partialScratchRaw, ...partialPythonRaw]
            .map((pid: any) => Number(pid))
            .filter((pid: number) => Number.isSafeInteger(pid) && pid > 0 && !approvedScratchPids.has(pid)),
    );
    const allPids = [...new Set<number>([...standardScores.keys(), ...approvedScratchPids, ...partialArtworkPids])];
    let problemRp = 0;
    if (allPids.length) {
        const pdocs = await problem.getMulti('', {
            domainId,
            docId: { $in: allPids },
            hidden: false,
        }).project<ProblemRpEntry>({
            docId: 1, pid: 1, title: 1, tag: 1, owner: 1, difficulty: 1, nSubmit: 1, nAccept: 1, hidden: 1, config: 1,
        }).toArray();
        const pmap = new Map<number, ProblemRpEntry>(pdocs.map((pdoc) => [pdoc.docId!, pdoc]));
        problemRp = calcCombinedProblemStrengthRp(uid, standardScores, approvedScratchPids, pmap, partialArtworkPids);
    }
    await syncUsersRpPart(domainId, 'problem', new Map([[uid, problemRp]]));
    return problemRp;
}

const contestTimers = new Map<string, ReturnType<typeof setTimeout>>();

export async function recalcDomainContestRp(domainId: string): Promise<void> {
    if (!domainId) return;
    const results: ND = new Proxy({}, { get: (self, key) => self[key] || RpTypes.contest.base });
    await RpTypes.contest.run([domainId], results, () => {});
    const updates = new Map<number, number>();
    for (const [uidStr, val] of Object.entries(results)) {
        const uid = Number(uidStr);
        if (Number.isSafeInteger(uid) && uid > 1) updates.set(uid, val);
    }
    if (updates.size) await syncUsersRpPart(domainId, 'contest', updates);
}

export function scheduleContestRp(domainId: string, delayMs = CONTEST_DEBOUNCE_MS) {
    if (!domainId) return;
    const existing = contestTimers.get(domainId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(async () => {
        contestTimers.delete(domainId);
        try {
            await recalcDomainContestRp(domainId);
        } catch (err) {
            logger.warn('scheduleContestRp(%s) failed: %s', domainId, err instanceof Error ? err.message : String(err));
        }
    }, delayMs);
    timer.unref?.();
    contestTimers.set(domainId, timer);
}

async function runInDomain(domainId: string, report: Report) {
    const results: Record<keyof typeof RpTypes, ND> = {};
    const userRpInfo = new Map<number, Record<string, number>>();
    await db.collection('domain.user').updateMany({ domainId }, { $set: { rpInfo: {} } });
    for (const type in RpTypes) {
        results[type] = new Proxy({}, { get: (self, key) => self[key] || RpTypes[type].base });
        await RpTypes[type].run([domainId], results[type], report);
        const bulk = db.collection('domain.user').initializeUnorderedBulkOp();
        for (const uid in results[type]) {
            const udoc = await UserModel.getById(domainId, +uid);
            if (!udoc?.hasPriv(PRIV.PRIV_USER_PROFILE)) continue;
            const numUid = +uid;
            bulk.find({ domainId, uid: numUid }).updateOne({ $set: { [`rpInfo.${type}`]: results[type][uid] } });
            let info = userRpInfo.get(numUid);
            if (!info) {
                info = {};
                userRpInfo.set(numUid, info);
            }
            info[type] = results[type][uid];
        }
        if (bulk.batches.length) await bulk.execute();
    }
    await domain.setMultiUserInDomain(domainId, {}, { rp: 0 });
    const bulk = db.collection('domain.user').initializeUnorderedBulkOp();
    for (const [uid, info] of userRpInfo) {
        bulk.find({ domainId, uid }).upsert().update({ $set: { rp: sumRpInfo(info) } });
    }
    if (bulk.batches.length) await bulk.execute();
    await calcLevel(domainId, report);
}

export async function run({ domainId }, report: Report) {
    if (!domainId) {
        const domains = await domain.getMulti().toArray();
        await report({ message: `Found ${domains.length} domains` });
        for (const i in domains) {
            const start = Date.now();
            await runInDomain(domains[i]._id, report);
            await report({
                case: {
                    status: STATUS.STATUS_ACCEPTED,
                    message: `Domain ${domains[i]._id} finished`,
                    time: Date.now() - start,
                    memory: 0,
                    score: 0,
                },
                progress: Math.floor(((+i + 1) / domains.length) * 100),
            });
        }
    } else await runInDomain(domainId, report);
    return true;
}

export const apply = (ctx: Context) => {
    ctx.addScript(
        'rp', 'Calculate rp of a domain, or all domains',
        Schema.object({ domainId: Schema.string() }), run,
    );
    ctx.on('record/judge', async (rdoc, updated) => {
        if (rdoc.contest?.toString().startsWith('0'.repeat(23))) return;
        if (rdoc.score > 0 || updated) {
            recalcUserProblemRp(rdoc.domainId, rdoc.uid).catch((err) => {
                logger.warn('recalcUserProblemRp(%s, %d) failed: %s', rdoc.domainId, rdoc.uid, err instanceof Error ? err.message : String(err));
            });
        }
        if (rdoc.contest) {
            contest.get(rdoc.domainId, rdoc.contest).then((tdoc) => {
                if (tdoc?.rated) scheduleContestRp(rdoc.domainId);
            }).catch((err) => {
                logger.warn('contest lookup for rp(%s) failed: %s', rdoc.domainId, err instanceof Error ? err.message : String(err));
            });
        }
    });
    ctx.on('contest/edit', async (tdoc) => {
        if (tdoc?.rated) scheduleContestRp(tdoc.domainId);
    });
    ctx.on('domain/user-rpdelta' as any, async (domainId: string, uid: number, rpdelta: number) => {
        syncUsersRpPart(domainId, 'delta', new Map([[uid, Number(rpdelta) || 0]])).catch((err) => {
            logger.warn('syncUsersRpPart delta(%s, %d) failed: %s', domainId, uid, err instanceof Error ? err.message : String(err));
        });
    });
    ctx.on('problem/rp-recalc' as any, async (domainId: string, uid: number) => {
        recalcUserProblemRp(domainId, uid).catch((err) => {
            logger.warn('recalcUserProblemRp(%s, %d) failed: %s', domainId, uid, err instanceof Error ? err.message : String(err));
        });
    });
};
