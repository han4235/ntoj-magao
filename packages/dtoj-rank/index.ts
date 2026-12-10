import { ObjectId } from 'mongodb';
import {
    ContestModel, Context, DomainModel, PERM, ProblemModel, RecordModel, SettingModel, Types, UserModel, db, param,
} from 'hydrooj';
import rating from 'hydrooj/src/lib/rating';
import {
    calcArtworkEntryRaw, calcJoycodeStrengthRp, calcProblemEntryRaw, calcProblemStrengthRpFromEntries,
    canStandardProblemScoreRp, formatRpChange, isLowTierStrengthProblem, ProblemRpEntry, ProblemStrengthEntry, roundRpChange,
} from 'hydrooj/src/lib/rpMath';
import { DtojDataHandler, loadJoycodeBaselineMap, refreshJoycodeRpForDomain } from 'dtoj-ui';
import { getUserDiamondBadgesBatch, type UserDiamondBadge } from '../dtoj-diamond/store';
import { DIAMOND_DECORATION_CSS } from '../dtoj-diamond/catalog';
import { buildRankHallOfFame, type RankCandidate, type RankHallOfFameResult } from './hallOfFame';

const DAY_MS = 24 * 60 * 60 * 1000;
const BASELINE_CACHE_TTL_MS = 60 * 1000;

interface HistoricalRpCacheEntry {
    expiresAt: number;
    cutoff7Ms: number;
    cutoff30Ms: number;
    problem7: Map<number, number>;
    problem30: Map<number, number>;
    contest7: Map<number, number>;
    contest30: Map<number, number>;
}

interface HallOfFameCacheEntry {
    expiresAt: number;
    result: RankHallOfFameResult;
}

const historicalCache = new Map<string, HistoricalRpCacheEntry>();
const hallOfFameCache = new Map<string, HallOfFameCacheEntry>();

function formatRpPart(value: unknown): string {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '—';
    return Number(n.toFixed(1)).toString();
}

async function loadMainLanguageMap(domainId: string, uids: number[]): Promise<Map<number, string>> {
    const result = new Map<number, string>();
    if (!uids.length) return result;
    const filter = { domainId, uid: { $in: uids } };
    const [submissions, scratchWorks] = await Promise.all([
        RecordModel.coll.aggregate<{ _id: { uid: number; lang: string }; count: number }>([
            { $match: {
                ...filter,
                lang: { $type: 'string', $nin: ['', '_'] },
                contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
            } },
            { $group: { _id: { uid: '$uid', lang: '$lang' }, count: { $sum: 1 } } },
        ]).toArray(),
        db.collection('dtoj_scratch_problem_submission').aggregate<{ _id: number; count: number }>([
            { $match: { ...filter, status: 'submitted' } },
            { $group: { _id: '$uid', count: { $sum: 1 } } },
        ]).toArray(),
    ]);
    const languageCounts = new Map<number, Map<string, number>>();
    for (const { _id: uid, count } of scratchWorks) {
        languageCounts.set(uid, new Map([['Scratch', count]]));
    }
    for (const { _id: { uid, lang }, count } of submissions) {
        const family = lang.replace(/^py[23]$/, 'py').split('.')[0];
        const label = family === 'scratch' ? 'Scratch' : SettingModel.langs[family]?.display;
        if (!label) continue;
        const counts = languageCounts.get(uid) ?? new Map<string, number>();
        counts.set(label, (counts.get(label) ?? 0) + count);
        languageCounts.set(uid, counts);
    }
    for (const [uid, counts] of languageCounts) {
        const languages = [...counts];
        languages.sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b));
        if (languages[0]?.[0]) result.set(uid, languages[0][0]);
    }
    return result;
}

export async function getRankHallOfFame(domainId: string): Promise<RankHallOfFameResult> {
    const nowMs = Date.now();
    const cached = hallOfFameCache.get(domainId);
    if (cached && cached.expiresAt > nowMs) return cached.result;

    const allDocs = await db.collection('domain.user')
        .find({ domainId, uid: { $gt: 1 }, rp: { $gt: 0 }, join: true })
        .project<{ uid: number; rp?: number; rpInfo?: Record<string, unknown> }>({
            uid: 1, rp: 1, rpInfo: 1,
        })
        .toArray();
    const uids = allDocs.map((d) => d.uid);
    const mainLangByUid = await loadMainLanguageMap(domainId, uids);
    const candidates: RankCandidate[] = allDocs.map((doc) => ({
        uid: doc.uid,
        rp: Number(doc.rp) || 0,
        problemRp: Number(doc.rpInfo?.problem) || 0,
        joycodeRp: Number(doc.rpInfo?.joycode) || 0,
        contestRp: Number(doc.rpInfo?.contest) || 0,
        mainLanguage: mainLangByUid.get(doc.uid),
    }));
    const result = buildRankHallOfFame(candidates);
    hallOfFameCache.set(domainId, {
        expiresAt: nowMs + BASELINE_CACHE_TTL_MS,
        result,
    });
    return result;
}

export async function getUserRankHonor(domainId: string, uid: number) {
    const hall = await getRankHallOfFame(domainId);
    return hall.honorsByUid[uid] || null;
}

export { formatRpChange, roundRpChange };

async function computeHistoricalProblemRp(
    domainId: string,
    cutoff7Ms: number,
    cutoff30Ms: number,
): Promise<{ problem7: Map<number, number>; problem30: Map<number, number> }> {
    const problems = await ProblemModel.getMulti('', {
        domainId,
        hidden: false,
    }).project<ProblemRpEntry>({
        docId: 1, pid: 1, title: 1, tag: 1, owner: 1, difficulty: 1, nSubmit: 1, nAccept: 1, config: 1,
    }).toArray();
    const problem7 = new Map<number, number>();
    const problem30 = new Map<number, number>();
    if (!problems.length) return { problem7, problem30 };

    const pmap = new Map<number, ProblemRpEntry>(problems.map((pdoc) => [pdoc.docId!, pdoc]));
    const oid7End = ObjectId.createFromTime(Math.floor(cutoff7Ms / 1000) + 1);
    const oid30End = ObjectId.createFromTime(Math.floor(cutoff30Ms / 1000) + 1);
    const cutoff7Date = new Date(cutoff7Ms);
    const cutoff30Date = new Date(cutoff30Ms);
    const [rows, scratchRows, pythonArtworkRows, statusRows] = await Promise.all([
        RecordModel.coll.aggregate<{
            _id: { uid: number; pid: number };
            score7: number;
            score30: number;
        }>([
            { $match: {
                domainId,
                _id: { $lt: oid7End },
                score: { $gt: 0 },
                contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
            } },
            { $group: {
                _id: { uid: '$uid', pid: '$pid' },
                score7: { $max: '$score' },
                score30: { $max: { $cond: [{ $lt: ['$_id', oid30End] }, '$score', 0] } },
            } },
        ]).toArray(),
        db.collection('dtoj_scratch_problem_submission').aggregate<{
            _id: { uid: number; pid: number };
            tier7: number;
            tier30: number;
        }>([
            { $match: {
                domainId,
                status: { $in: ['approved', 'partial'] },
                reviewedAt: { $lt: cutoff7Date },
            } },
            { $group: {
                _id: { uid: '$uid', pid: '$pid' },
                tier7: { $max: { $cond: [{ $eq: ['$status', 'approved'] }, 2, 1] } },
                tier30: { $max: { $cond: [
                    { $lt: ['$reviewedAt', cutoff30Date] },
                    { $cond: [{ $eq: ['$status', 'approved'] }, 2, 1] },
                    0,
                ] } },
            } },
        ]).toArray(),
        db.collection('dtoj_turtle_artwork').aggregate<{
            _id: { uid: number; pid: number };
            tier7: number;
            tier30: number;
        }>([
            { $match: {
                domainId,
                outcome: { $in: ['accepted', 'partial'] },
                $or: [
                    { reviewedAt: { $lt: cutoff7Date } },
                    { reviewedAt: { $exists: false }, updatedAt: { $lt: cutoff7Date } },
                ],
            } },
            { $group: {
                _id: { uid: '$uid', pid: '$pid' },
                tier7: { $max: { $cond: [{ $eq: ['$outcome', 'accepted'] }, 2, 1] } },
                tier30: { $max: { $cond: [
                    { $lt: [{ $ifNull: ['$reviewedAt', '$updatedAt'] }, cutoff30Date] },
                    { $cond: [{ $eq: ['$outcome', 'accepted'] }, 2, 1] },
                    0,
                ] } },
            } },
        ]).toArray(),
        ProblemModel.getMultiStatus(domainId, {
            rid: { $ne: null },
            score: { $gt: 0 },
        }).project<{ uid: number; docId: number; score?: number }>({
            uid: 1, docId: 1, score: 1,
        }).toArray(),
    ]);

    const currentStatusScore = new Map<string, number>();
    for (const st of statusRows) {
        const sc = Math.min(Number(st.score) || 0, 100);
        if (sc > 0) currentStatusScore.set(`${st.uid}:${st.docId}`, sc);
    }

    const scores7 = new Map<number, Map<number, ProblemStrengthEntry>>();
    const scores30 = new Map<number, Map<number, ProblemStrengthEntry>>();
    const setHistScore = (
        map: Map<number, Map<number, ProblemStrengthEntry>>,
        uid: number,
        pid: number,
        entryRaw: number,
        isLowTier: boolean,
    ) => {
        if (entryRaw <= 0) return;
        let pidMap = map.get(uid);
        if (!pidMap) {
            pidMap = new Map<number, ProblemStrengthEntry>();
            map.set(uid, pidMap);
        }
        const prev = pidMap.get(pid)?.score || 0;
        if (entryRaw > prev) pidMap.set(pid, { score: entryRaw, isLowTier });
    };
    for (const row of rows) {
        const uid = row._id.uid;
        const pdoc = pmap.get(row._id.pid);
        if (!pdoc || pdoc.owner === uid || !canStandardProblemScoreRp(pdoc)) continue;
        const key = `${uid}:${row._id.pid}`;
        const cap = currentStatusScore.get(key) || 0;
        if (cap <= 0) continue;
        const s7 = Math.min(row.score7, cap);
        const s30 = Math.min(row.score30, cap);
        const isLowTier = isLowTierStrengthProblem(pdoc);
        if (s7 > 0) setHistScore(scores7, uid, row._id.pid, calcProblemEntryRaw(pdoc, s7), isLowTier);
        if (s30 > 0) setHistScore(scores30, uid, row._id.pid, calcProblemEntryRaw(pdoc, s30), isLowTier);
    }
    for (const row of [...scratchRows, ...pythonArtworkRows]) {
        const uid = row._id.uid;
        const pdoc = pmap.get(row._id.pid);
        if (!pdoc || pdoc.owner === uid) continue;
        const isLowTier = isLowTierStrengthProblem(pdoc);
        if (row.tier7 > 0) {
            const raw7 = calcArtworkEntryRaw(pdoc, row.tier7 >= 2 ? 'approved' : 'partial');
            if (raw7 > 0) setHistScore(scores7, uid, row._id.pid, raw7, isLowTier);
        }
        if (row.tier30 > 0) {
            const raw30 = calcArtworkEntryRaw(pdoc, row.tier30 >= 2 ? 'approved' : 'partial');
            if (raw30 > 0) setHistScore(scores30, uid, row._id.pid, raw30, isLowTier);
        }
    }
    for (const [uid, pidMap] of scores7) problem7.set(uid, calcProblemStrengthRpFromEntries(pidMap.values()));
    for (const [uid, pidMap] of scores30) problem30.set(uid, calcProblemStrengthRpFromEntries(pidMap.values()));
    return { problem7, problem30 };
}

async function computeHistoricalContestRp(domainId: string, cutoffMs: number): Promise<Map<number, number>> {
    const result = new Map<number, number>();
    const contests = await ContestModel.getMulti('', {
        domainId,
        rated: true,
        endAt: { $lte: new Date(cutoffMs) },
    }).limit(10).toArray();
    if (!contests.length) return result;

    const udict: Record<number, number> = {};
    for (const tdoc of contests.reverse()) {
        const query = { docId: tdoc.docId, journal: { $ne: null } };
        // eslint-disable-next-line no-await-in-loop
        if (!await ContestModel.countStatus(tdoc.domainId, query)) continue;
        const rule = ContestModel.RULES[tdoc.rule];
        if (!rule) continue;
        const cursor = ContestModel.getMultiStatus(tdoc.domainId, query).sort(rule.statusSort);
        // eslint-disable-next-line no-await-in-loop
        const rankedTsdocs = await rule.ranked(tdoc, cursor);
        const users = rankedTsdocs.map((item) => ({
            uid: item[1].uid,
            rank: item[0],
            old: udict[item[1].uid] ?? 1500,
        }));
        for (const u of rating(users)) udict[u.uid] = u.new;
    }
    for (const [uidStr, val] of Object.entries(udict)) {
        result.set(Number(uidStr), Math.max(1, val / 4 - 375));
    }
    return result;
}

async function getHistoricalRpBaseline(domainId: string): Promise<HistoricalRpCacheEntry> {
    const nowMs = Date.now();
    const cached = historicalCache.get(domainId);
    if (cached && cached.expiresAt > nowMs) return cached;

    const cutoff7Ms = nowMs - 7 * DAY_MS;
    const cutoff30Ms = nowMs - 30 * DAY_MS;
    const [{ problem7, problem30 }, contest7, contest30] = await Promise.all([
        computeHistoricalProblemRp(domainId, cutoff7Ms, cutoff30Ms),
        computeHistoricalContestRp(domainId, cutoff7Ms),
        computeHistoricalContestRp(domainId, cutoff30Ms),
    ]);
    const entry: HistoricalRpCacheEntry = {
        expiresAt: nowMs + BASELINE_CACHE_TTL_MS,
        cutoff7Ms,
        cutoff30Ms,
        problem7,
        problem30,
        contest7,
        contest30,
    };
    historicalCache.set(domainId, entry);
    return entry;
}

class DtojRankHandler extends DtojDataHandler {
    @param('page', Types.PositiveInt, true)
    @param('sort', Types.String, true)
    @param('order', Types.String, true)
    async get(domainId: string, page = 1, sort = '', order = '') {
        await refreshJoycodeRpForDomain(domainId);
        const pageSize = Number(this.ctx.setting.get('pagination.ranking')) || 20;
        const offset = (page - 1) * pageSize;
        const sortBy: 'rp' | '7' | '30' = sort === '7' ? '7' : sort === '30' ? '30' : 'rp';
        const sortDays = sortBy === '7' ? 7 : sortBy === '30' ? 30 : null;
        const ascending = order === 'asc';
        const rankedUsers = { uid: { $gt: 1 }, rp: { $gt: 0 }, join: true };
        const [historical, hallOfFame] = await Promise.all([
            getHistoricalRpBaseline(domainId),
            getRankHallOfFame(domainId),
        ]);

        const computeChangesForDocs = async (
            docs: Array<{ uid: number; rp?: number; rpInfo?: Record<string, unknown> }>,
        ) => {
            const uids = docs.map(({ uid }) => uid);
            const currentJoycodeByUid = new Map(
                docs.map((doc) => [doc.uid, Number(doc.rpInfo?.joycode) || 0]),
            );
            const joycodeBaselines = await loadJoycodeBaselineMap(
                uids,
                [historical.cutoff7Ms, historical.cutoff30Ms],
                currentJoycodeByUid,
            );
            const map = new Map<number, [number, number]>();
            for (const doc of docs) {
                const curProblem = Number(doc.rpInfo?.problem) || 0;
                const curContest = Number(doc.rpInfo?.contest) || 0;
                const curJoycode = Number(doc.rpInfo?.joycode) || 0;
                const [joy7, joy30] = joycodeBaselines.get(doc.uid) ?? [0, 0];
                const curJoyStrength = calcJoycodeStrengthRp(curJoycode);
                const change7 = Math.max(0, curProblem - (historical.problem7.get(doc.uid) ?? 0))
                    + Math.max(0, curJoyStrength - calcJoycodeStrengthRp(joy7))
                    + (curContest - (historical.contest7.get(doc.uid) ?? 0));
                const change30 = Math.max(0, curProblem - (historical.problem30.get(doc.uid) ?? 0))
                    + Math.max(0, curJoyStrength - calcJoycodeStrengthRp(joy30))
                    + (curContest - (historical.contest30.get(doc.uid) ?? 0));
                map.set(doc.uid, [
                    roundRpChange(change7),
                    roundRpChange(change30),
                ]);
            }
            return map;
        };

        let dudocs: Array<{ uid: number; rp?: number; rank?: number; rpInfo?: Record<string, number> }>;
        let upcount: number;
        let changesByUid: Map<number, [number, number]>;

        if (sortDays) {
            const allDocs = await db.collection('domain.user')
                .find({ domainId, ...rankedUsers })
                .project<{ uid: number; rp?: number; rank?: number; rpInfo?: Record<string, number> }>({
                    uid: 1, rp: 1, rank: 1, rpInfo: 1,
                })
                .toArray();
            changesByUid = await computeChangesForDocs(allDocs);
            const idx = sortDays === 7 ? 0 : 1;
            allDocs.sort((a, b) => {
                const ca = changesByUid.get(a.uid)?.[idx] ?? 0;
                const cb = changesByUid.get(b.uid)?.[idx] ?? 0;
                if (ca !== cb) return ascending ? ca - cb : cb - ca;
                const ra = Number(a.rp) || 0;
                const rb = Number(b.rp) || 0;
                if (ra !== rb) return rb - ra;
                return a.uid - b.uid;
            });
            upcount = Math.ceil(allDocs.length / pageSize);
            dudocs = allDocs.slice(offset, offset + pageSize);
        } else {
            const [pagedDocs, pages] = await this.paginate(
                DomainModel.getMultiUserInDomain(domainId, rankedUsers).sort({ rp: ascending ? 1 : -1, uid: 1 }),
                page,
                'ranking',
            );
            dudocs = pagedDocs as any;
            upcount = pages;
            changesByUid = await computeChangesForDocs(dudocs);
        }

        const showHallOfFame = page === 1 && sortBy === 'rp' && !ascending && hallOfFame.podium.length > 0;
        const rowUids = dudocs.map(({ uid }) => uid);
        const displayUidSet = new Set<number>(rowUids);
        if (showHallOfFame) {
            for (const p of hallOfFame.podium) displayUidSet.add(p.uid);
            for (const m of hallOfFame.masters) displayUidSet.add(m.uid);
        }
        const allDisplayUids = [...displayUidSet];
        const [udict, mainLangByUid, diamondBadges] = await Promise.all([
            UserModel.getList(domainId, allDisplayUids),
            loadMainLanguageMap(domainId, rowUids),
            getUserDiamondBadgesBatch(domainId, allDisplayUids).catch(() => ({} as Record<number, UserDiamondBadge>)),
        ]);
        const rows = dudocs.map((dudoc, index) => {
            const udoc = udict[dudoc.uid];
            const now = Math.round(Number(dudoc.rp) || 0);
            const rpInfo = ((udoc as any)?.rpInfo ?? (dudoc as any).rpInfo ?? {}) as Record<string, unknown>;
            const [c7, c30] = changesByUid.get(dudoc.uid) ?? [0, 0];
            const rawJoycode = Number(rpInfo.joycode) || 0;
            return {
                rank: sortBy === 'rp' && !ascending && Number(dudoc.rank) > 0 ? dudoc.rank : offset + index + 1,
                udoc,
                diamondBadge: diamondBadges[dudoc.uid] || null,
                honor: hallOfFame.honorsByUid[dudoc.uid] || null,
                mainLanguage: mainLangByUid.get(dudoc.uid),
                problemRp: formatRpPart(rpInfo.problem),
                joycodeRp: formatRpPart(rawJoycode),
                joycodeStrengthRp: formatRpPart(calcJoycodeStrengthRp(rawJoycode)),
                contestRp: formatRpPart(rpInfo.contest),
                now,
                changes: [
                    { value: c7, text: formatRpChange(c7) },
                    { value: c30, text: formatRpChange(c30) },
                ],
            };
        });
        const hallPodium = showHallOfFame
            ? hallOfFame.podium
                .map((p) => {
                    const udoc = udict[p.uid];
                    if (!udoc) return null;
                    const [c7] = changesByUid.get(p.uid) ?? [0, 0];
                    return {
                        ...p,
                        udoc,
                        diamondBadge: diamondBadges[p.uid] || null,
                        problemRpText: formatRpPart(p.problemRp),
                        joycodeRpText: formatRpPart(p.joycodeRp),
                        contestRpText: formatRpPart(p.contestRp),
                        change7Value: c7,
                        change7Text: formatRpChange(c7),
                    };
                })
                .filter((item): item is NonNullable<typeof item> => Boolean(item))
            : [];
        const hallMasters = showHallOfFame
            ? hallOfFame.masters
                .map((m) => {
                    const udoc = udict[m.uid];
                    if (!udoc) return null;
                    return {
                        ...m,
                        udoc,
                        diamondBadge: diamondBadges[m.uid] || null,
                    };
                })
                .filter((item): item is NonNullable<typeof item> => Boolean(item))
            : [];
        const sortQuery = sortDays
            ? `sort=${sortDays}&order=${ascending ? 'asc' : 'desc'}`
            : ascending ? 'sort=rp&order=asc' : '';
        this.view('dtoj_rank', {
            rows, page, pages: upcount, sortBy, sortDays, ascending,
            sortQuery,
            showHallOfFame,
            hallPodium,
            hallMasters,
            diamondDecorationCss: DIAMOND_DECORATION_CSS,
        });
    }
}

export async function apply(ctx: Context) {
    ctx.Route('dtoj_rank', '/rank', DtojRankHandler, PERM.PERM_VIEW_RANKING);
    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, { dtoj_rank: '实力榜' });
    }
}
