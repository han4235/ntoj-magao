import { ObjectId } from 'mongodb';
import {
    ContestModel, db, Logger, ProblemModel, STATUS, STATUS_SHORT_TEXTS, STATUS_TEXTS, UserModel,
} from 'hydrooj';
import { jumpURL, thingText, wechatTime } from 'dtoj-ui';
import {
    isAnnotatableRecordOrigin, isExcludedRecordContest, resolveRecordOrigin,
} from './recordNoteRules';
import {
    buildPracticeDigestWechatPayload,
    computePracticeDigestSendAfter,
    mergePracticeDigestEntry,
    resolvePracticeDigestTeachers,
    type PracticeDigestEntry,
    type PracticeDigestOrigin,
} from './practiceWechatDigestRules';

export interface PracticeWechatDigestDoc {
    _id: ObjectId;
    domainId: string;
    teacherUid: number;
    firstAt: Date;
    lastAt: Date;
    sendAfter: Date;
    entries: PracticeDigestEntry[];
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_practice_wechat_digest: PracticeWechatDigestDoc;
    }
}

const DIGEST_COLL = 'dtoj_practice_wechat_digest';
const BOOT_DELAY_MS = 15 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;
const MAX_FLUSH_PER_SWEEP = 50;
const PENDING_STATUSES = new Set<number>([
    STATUS.STATUS_WAITING,
    STATUS.STATUS_FETCHED,
    STATUS.STATUS_COMPILING,
    STATUS.STATUS_JUDGING,
]);

const logger = new Logger('dtoj-practice-wechat-digest');
let digestIndexesEnsured = false;

function digestColl() {
    return db.collection(DIGEST_COLL);
}

async function ensureDigestIndexes() {
    if (digestIndexesEnsured) return;
    await Promise.all([
        digestColl().createIndex({ domainId: 1, teacherUid: 1 }, { unique: true }),
        digestColl().createIndex({ sendAfter: 1 }),
    ]);
    digestIndexesEnsured = true;
}

async function upsertTeacherDigest(
    domainId: string,
    teacherUid: number,
    entry: Omit<PracticeDigestEntry, 'attempts'>,
    now: Date,
): Promise<void> {
    await ensureDigestIndexes();
    for (let attempt = 0; attempt < 3; attempt += 1) {
        // eslint-disable-next-line no-await-in-loop
        const existing = await digestColl().findOne({ domainId, teacherUid }) as PracticeWechatDigestDoc | null;
        if (!existing) {
            const sendAfter = computePracticeDigestSendAfter(now, now);
            try {
                // eslint-disable-next-line no-await-in-loop
                await digestColl().insertOne({
                    _id: new ObjectId(),
                    domainId,
                    teacherUid,
                    firstAt: now,
                    lastAt: now,
                    sendAfter,
                    entries: mergePracticeDigestEntry([], entry),
                });
                return;
            } catch (err: any) {
                if (err?.code === 11000) continue;
                throw err;
            }
        }
        const merged = mergePracticeDigestEntry(existing.entries || [], entry);
        const firstAt = existing.firstAt instanceof Date ? existing.firstAt : now;
        const prevLast = existing.lastAt instanceof Date ? existing.lastAt : now;
        const lastAt = now.getTime() >= prevLast.getTime() ? now : prevLast;
        const sendAfter = computePracticeDigestSendAfter(firstAt, lastAt);
        // eslint-disable-next-line no-await-in-loop
        const res = await digestColl().updateOne(
            { _id: existing._id, lastAt: existing.lastAt },
            { $set: { lastAt, sendAfter, entries: merged } },
        );
        if (res.matchedCount > 0) return;
    }
}

/** 判题完成后将独立练习提交写入对应负责老师的微信静默合并队列；失败只记日志，不影响判题。 */
export async function enqueuePracticeWechatDigest(
    domainId: string,
    rdoc: any,
    pdoc?: any,
    rejudge?: boolean,
    now = new Date(),
): Promise<number> {
    if (!domainId || !rdoc || rejudge) return 0;
    if (rdoc.type === 'pretest' || rdoc.type === 'hack' || rdoc.hackTarget) return 0;
    if (PENDING_STATUSES.has(Number(rdoc.status))) return 0;
    if (rdoc.contest && isExcludedRecordContest(rdoc.contest)) return 0;
    const uid = Number(rdoc.uid);
    if (!Number.isInteger(uid) || uid <= 0) return 0;

    try {
        const contestDoc = rdoc.contest
            ? await ContestModel.get(domainId, rdoc.contest).catch(() => null)
            : null;
        const origin = resolveRecordOrigin(rdoc, contestDoc);
        if (!isAnnotatableRecordOrigin(origin)) return 0;

        const groups = await UserModel.collGroup
            .find({ domainId, uids: uid })
            .project<{ name?: string; owner?: number; maintainers?: number[]; uids?: number[] }>({
                name: 1, owner: 1, maintainers: 1, uids: 1,
            })
            .toArray();
        const targets = resolvePracticeDigestTeachers(groups, uid);
        if (!targets.length) return 0;

        let problemTitle = String(pdoc?.title || '').trim();
        if (!problemTitle && rdoc.pid) {
            const loaded = await ProblemModel.get(domainId, rdoc.pid).catch(() => null);
            problemTitle = String(loaded?.title || '').trim();
        }
        if (!problemTitle) problemTitle = `P${rdoc.pid}`;

        const statusCode = Number(rdoc.status);
        const lastStatus = STATUS_SHORT_TEXTS[statusCode as STATUS]
            || STATUS_TEXTS[statusCode as STATUS]
            || '已提交';
        const accepted = statusCode === STATUS.STATUS_ACCEPTED;
        const ridHex = typeof rdoc._id === 'string'
            ? rdoc._id
            : typeof rdoc._id?.toHexString === 'function'
                ? rdoc._id.toHexString()
                : String(rdoc._id || '');
        if (!ridHex) return 0;

        await Promise.all(targets.map(({ teacherUid, className }) => upsertTeacherDigest(
            domainId,
            teacherUid,
            {
                uid,
                pid: Number(rdoc.pid) || 0,
                lastRid: ridHex,
                problemTitle,
                origin: origin as PracticeDigestOrigin,
                className,
                lastStatus,
                accepted,
                lastAt: now,
            },
            now,
        )));
        return targets.length;
    } catch (err: any) {
        logger.warn('enqueue practice wechat digest failed: %s', err instanceof Error ? err.message : String(err));
        return 0;
    }
}

async function popNextDueDigest(now: Date): Promise<PracticeWechatDigestDoc | null> {
    const raw: any = await digestColl().findOneAndDelete(
        { sendAfter: { $lte: now } },
        { sort: { sendAfter: 1 } },
    );
    if (!raw) return null;
    if (typeof raw === 'object' && 'value' in raw) return raw.value as PracticeWechatDigestDoc | null;
    return raw as PracticeWechatDigestDoc;
}

/** 扫描并发送所有已到期的教师微信汇总批次（原子出队，防重复推送）。 */
export async function flushDuePracticeWechatDigests(
    ctx: { parallel?: (event: any, payload: any) => Promise<unknown> } | null | undefined,
    now = new Date(),
): Promise<number> {
    if (!ctx?.parallel) return 0;
    await ensureDigestIndexes();
    let flushed = 0;
    for (let i = 0; i < MAX_FLUSH_PER_SWEEP; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        const doc = await popNextDueDigest(now);
        if (!doc) break;
        const entries = Array.isArray(doc.entries) ? doc.entries : [];
        if (!entries.length) continue;

        const studentUids = [...new Set(entries.map((e) => e.uid).filter((u) => Number.isInteger(u) && u > 0))];
        const studentNames: Record<number, string> = {};
        if (studentUids.length) {
            try {
                // eslint-disable-next-line no-await-in-loop
                const udict = await UserModel.getListForRender(doc.domainId, studentUids, ['displayName']);
                for (const uid of studentUids) {
                    const u = udict[uid];
                    studentNames[uid] = String(u?.displayName || u?.uname || `用户#${uid}`);
                }
            } catch {
                for (const uid of studentUids) studentNames[uid] = `用户#${uid}`;
            }
        }

        const payload = buildPracticeDigestWechatPayload({
            domainId: doc.domainId,
            teacherUid: doc.teacherUid,
            entries: entries.map((e) => ({
                ...e,
                lastAt: e.lastAt instanceof Date ? e.lastAt : new Date(e.lastAt),
            })),
            studentNames,
            lastAt: doc.lastAt instanceof Date ? doc.lastAt : new Date(doc.lastAt),
            formatters: { thingText, wechatTime, jumpURL },
        });
        if (!payload) continue;

        try {
            // eslint-disable-next-line no-await-in-loop
            await ctx.parallel('wechat/homework-reviewed', payload);
            flushed += 1;
        } catch (err: any) {
            logger.warn(
                'flush practice wechat digest failed for teacher=%s: %s',
                doc.teacherUid,
                err instanceof Error ? err.message : String(err),
            );
        }
    }
    return flushed;
}

/** 启动周期扫描任务（unref 防阻塞 CLI 退出，dispose 时自动清理）。 */
export function startPracticeWechatDigestWorker(ctx: any): void {
    let running = false;
    const runSweep = async () => {
        if (running) return;
        running = true;
        try {
            await flushDuePracticeWechatDigests(ctx);
        } catch (err: any) {
            logger.warn('practice wechat digest sweep failed: %s', err instanceof Error ? err.message : String(err));
        } finally {
            running = false;
        }
    };

    const bootTimer = setTimeout(() => { void runSweep(); }, BOOT_DELAY_MS);
    bootTimer.unref?.();
    const intervalTimer = setInterval(() => { void runSweep(); }, SWEEP_INTERVAL_MS);
    intervalTimer.unref?.();

    ctx?.on?.('dispose', () => {
        clearTimeout(bootTimer);
        clearInterval(intervalTimer);
    });
}
