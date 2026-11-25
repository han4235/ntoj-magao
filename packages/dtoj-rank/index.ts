import {
    Context, DomainModel, PERM, RecordModel, SettingModel, Types, UserModel, db, param,
} from 'hydrooj';
import { DtojDataHandler } from 'dtoj-ui';

function formatRpPart(value: unknown): string {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '—';
    return Number(n.toFixed(1)).toString();
}

class DtojRankHandler extends DtojDataHandler {
    @param('page', Types.PositiveInt, true)
    @param('sort', Types.String, true)
    @param('order', Types.String, true)
    async get(domainId: string, page = 1, sort = '', order = '') {
        const pageSize = Number(this.ctx.setting.get('pagination.ranking')) || 20;
        const offset = (page - 1) * pageSize;
        const sortDays = sort === '7' ? 7 : sort === '30' ? 30 : null;
        const ascending = order === 'asc';
        const rankedUsers = { uid: { $gt: 1 }, rp: { $gt: 0 }, join: true };
        const baselineDay = new Date();
        baselineDay.setUTCHours(0, 0, 0, 0);
        const baselineDays = [7, 30].map((days) => {
            const day = new Date(baselineDay);
            day.setUTCDate(day.getUTCDate() - days);
            return day;
        });
        const sortDay = sortDays === 7 ? baselineDays[0] : baselineDays[1];
        const [dudocs, upcount] = sortDays ? await (async () => {
            const users = db.collection('domain.user');
            const match = { domainId, ...rankedUsers };
            const [docs, count] = await Promise.all([
                users.aggregate<{ uid: number; rp: number; rank?: number; rpInfo?: Record<string, number> }>([
                    { $match: match },
                    { $set: { snapshotId: { $concat: [domainId, ':', { $toString: '$uid' }, ':', String(sortDay.getTime())] } } },
                    { $lookup: { from: 'domain.rp.snapshot', localField: 'snapshotId', foreignField: '_id', as: 'baseline' } },
                    { $set: { previous: { $arrayElemAt: ['$baseline.rp', 0] } } },
                    { $set: {
                        missingBaseline: { $eq: [{ $ifNull: ['$previous', null] }, null] },
                        change: { $subtract: [
                            { $floor: { $add: ['$rp', 0.5] } },
                            { $floor: { $add: ['$previous', 0.5] } },
                        ] },
                    } },
                    { $sort: { missingBaseline: 1, change: ascending ? 1 : -1, rp: -1, uid: 1 } },
                    { $skip: offset },
                    { $limit: pageSize },
                    { $project: { uid: 1, rp: 1, rank: 1, rpInfo: 1 } },
                ]).toArray(),
                users.countDocuments(match),
            ]);
            return [docs, Math.ceil(count / pageSize)] as const;
        })() : await this.paginate(
            DomainModel.getMultiUserInDomain(domainId, rankedUsers).sort({ rp: -1, uid: 1 }),
            page,
            'ranking',
        );
        const uids = dudocs.map(({ uid }) => uid);
        const filter = { domainId, uid: { $in: uids } };
        const [udict, submissions, scratchWorks, snapshots] = await Promise.all([
            UserModel.getList(domainId, uids),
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
            db.collection('domain.rp.snapshot').find({ ...filter, day: { $in: baselineDays } })
                .project<{ uid: number; rp: number; day: Date }>({ uid: 1, rp: 1, day: 1 }).toArray(),
        ]);
        const baseline = new Map(snapshots.map(({ uid, rp, day }) => [`${uid}:${day.getTime()}`, rp]));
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
        const rows = dudocs.map((dudoc, index) => {
            const udoc = udict[dudoc.uid];
            const languages = [...(languageCounts.get(dudoc.uid) ?? [])];
            languages.sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b));
            const now = Math.round(Number(dudoc.rp) || 0);
            const rpInfo = ((udoc as any)?.rpInfo ?? (dudoc as any).rpInfo ?? {}) as Record<string, unknown>;
            const changes = baselineDays.map((day) => {
                const previous = baseline.get(`${dudoc.uid}:${day.getTime()}`);
                return previous === undefined ? null : now - Math.round(previous);
            });
            return {
                rank: !sortDays && Number(dudoc.rank) > 0 ? dudoc.rank : offset + index + 1,
                udoc,
                mainLanguage: languages[0]?.[0],
                problemRp: formatRpPart(rpInfo.problem),
                joycodeRp: formatRpPart(rpInfo.joycode),
                contestRp: formatRpPart(rpInfo.contest),
                now,
                changes,
            };
        });
        this.view('dtoj_rank', {
            rows, page, pages: upcount, sortDays, ascending,
            sortQuery: sortDays ? `sort=${sortDays}&order=${ascending ? 'asc' : 'desc'}` : '',
        });
    }
}

export async function apply(ctx: Context) {
    await db.ensureIndexes(db.collection('domain.rp.snapshot'),
        { key: { domainId: 1, day: 1, uid: 1 } },
        { name: 'rp_snapshot_retention_60d', key: { day: 1 }, expireAfterSeconds: 60 * 24 * 60 * 60 });
    ctx.Route('dtoj_rank', '/rank', DtojRankHandler, PERM.PERM_VIEW_RANKING);
    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, { dtoj_rank: '等级分' });
    }
}
