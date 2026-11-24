import {
    Context, DomainModel, PERM, RecordModel, SettingModel, Types, UserModel, db, param,
} from 'hydrooj';
import { DtojDataHandler } from 'dtoj-ui';

class DtojRankHandler extends DtojDataHandler {
    @param('page', Types.PositiveInt, true)
    async get(domainId: string, page = 1) {
        const [dudocs, upcount] = await this.paginate(
            DomainModel.getMultiUserInDomain(domainId, { uid: { $gt: 1 }, rp: { $gt: 0 }, join: true }).sort({ rp: -1 }),
            page,
            'ranking',
        );
        const uids = dudocs.map(({ uid }) => uid);
        const filter = { domainId, uid: { $in: uids } };
        const baselineDay = new Date();
        baselineDay.setUTCHours(0, 0, 0, 0);
        baselineDay.setUTCDate(baselineDay.getUTCDate() - 7);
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
            db.collection('domain.rp.snapshot').find({ ...filter, day: baselineDay })
                .project<{ uid: number; rp: number }>({ uid: 1, rp: 1 }).toArray(),
        ]);
        const baseline = new Map(snapshots.map(({ uid, rp }) => [uid, rp]));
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
        const pageSize = Number(this.ctx.setting.get('pagination.ranking')) || 20;
        const rows = dudocs.map((dudoc, index) => {
            const udoc = udict[dudoc.uid];
            const languages = [...(languageCounts.get(dudoc.uid) ?? [])];
            languages.sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b));
            const now = Math.round(Number(udoc?.rp ?? dudoc.rp) || 0);
            const previous = baseline.get(dudoc.uid);
            const change = previous === undefined ? null : now - Math.round(previous);
            return {
                rank: Number(dudoc.rank) > 0 ? dudoc.rank : (page - 1) * pageSize + index + 1,
                udoc,
                mainLanguage: languages[0]?.[0],
                now,
                change,
            };
        });
        this.view('dtoj_rank', { rows, page, pages: upcount });
    }
}

export async function apply(ctx: Context) {
    await db.ensureIndexes(db.collection('domain.rp.snapshot'),
        { key: { domainId: 1, day: 1, uid: 1 } },
        { key: { day: 1 }, expireAfterSeconds: 30 * 24 * 60 * 60 });
    ctx.Route('dtoj_rank', '/rank', DtojRankHandler, PERM.PERM_VIEW_RANKING);
    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, { dtoj_rank: '等级分' });
    }
}
