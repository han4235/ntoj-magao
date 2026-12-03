import {
    Logger,
    MessageModel,
    ObjectId,
    ProblemModel,
    UserModel,
} from 'hydrooj';
import {
    buildBatchVerifyNotifications,
    buildCustomConsolidationNotifications,
    buildPendingReviewNotifications,
    buildTeacherNoteNotifications,
    buildVerifyResultNotifications,
    formatStudyProblemLabel,
    resolveStudentGroupTeachers,
    type BuiltStudyNotifications,
} from './notifyRules';

const logger = new Logger('dtoj-study-notify');

export interface StudyNotifyCtx {
    parallel?: (event: any, payload: any) => Promise<unknown>;
}

let activeStudyCtx: StudyNotifyCtx | null = null;

export function setStudyNotifyContext(ctx: StudyNotifyCtx | null): void {
    activeStudyCtx = ctx;
}

function resolveCtx(ctx?: StudyNotifyCtx | null): StudyNotifyCtx | null {
    return ctx || activeStudyCtx;
}

async function resolveUserNames(domainId: string, uids: number[]): Promise<Record<number, string>> {
    const clean = [...new Set(uids.filter((u) => Number.isInteger(u) && u > 0))];
    if (!clean.length) return {};
    try {
        const map = await UserModel.getListForRender(domainId, clean, ['displayName']);
        const out: Record<number, string> = {};
        for (const uid of clean) {
            const u = map[uid];
            out[uid] = String(u?.displayName || u?.uname || `用户#${uid}`);
        }
        return out;
    } catch {
        const out: Record<number, string> = {};
        for (const uid of clean) out[uid] = `用户#${uid}`;
        return out;
    }
}

async function resolveProblemLabel(
    domainId: string,
    pid: number,
    opts?: { questionNumber?: number; subKey?: string },
): Promise<string> {
    try {
        const pdoc = await ProblemModel.get(domainId, pid);
        return formatStudyProblemLabel({
            pid,
            problemSlug: pdoc?.pid ? String(pdoc.pid) : `P${pid}`,
            problemTitle: pdoc?.title ? String(pdoc.title) : `P${pid}`,
            questionNumber: opts?.questionNumber,
            subKey: opts?.subKey,
        });
    } catch {
        return formatStudyProblemLabel({
            pid,
            questionNumber: opts?.questionNumber,
            subKey: opts?.subKey,
        });
    }
}

async function resolveProblemLabels(domainId: string, pids: number[]): Promise<string[]> {
    const clean = [...new Set(pids.filter((n) => Number.isSafeInteger(n) && n > 0))];
    if (!clean.length) return [];
    try {
        const pdict = await ProblemModel.getList(domainId, { docId: { $in: clean } }, 1, clean.length, ProblemModel.PROJECTION_LIST);
        const byId = new Map<number, any>(pdict[0].map((p: any) => [Number(p.docId), p]));
        return clean.map((pid) => {
            const p = byId.get(pid);
            return p?.pid ? String(p.pid) : `P${pid}`;
        });
    } catch {
        return clean.map((pid) => `P${pid}`);
    }
}

async function dispatchNotifications(ctx: StudyNotifyCtx | null, built: BuiltStudyNotifications): Promise<void> {
    if (built.site && built.site.to.length) {
        try {
            await MessageModel.send(
                built.site.from,
                built.site.to,
                JSON.stringify(built.site.body),
                MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
            );
        } catch (err) {
            logger.warn('study site message failed: %s', err instanceof Error ? err.message : String(err));
        }
    }

    if (built.wechat.length && ctx?.parallel) {
        for (const payload of built.wechat) {
            try {
                // eslint-disable-next-line no-await-in-loop
                await ctx.parallel('wechat/homework-reviewed', payload);
            } catch (err) {
                logger.warn('study wechat notice failed: %s', err instanceof Error ? err.message : String(err));
            }
        }
    }
}

/** 1. 学生巩固题 AC 进入「待验收」→ 通知该生所属小组的负责老师（站内消息 + 微信）。 */
export function scheduleNotifyTeachersPendingReview(
    input: {
        domainId: string;
        studentUid: number;
        mistakeId: ObjectId | string;
        pid: number;
        questionNumber?: number;
        subKey?: string;
        consolidationPid?: number;
    },
    ctx?: StudyNotifyCtx | null,
): void {
    void (async () => {
        try {
            const groups = await UserModel.listGroup(input.domainId);
            const { teacherUids, className } = resolveStudentGroupTeachers(groups, input.studentUid);
            if (!teacherUids.length) return;

            const [names, problemLabel, consolidationLabel] = await Promise.all([
                resolveUserNames(input.domainId, [input.studentUid]),
                resolveProblemLabel(input.domainId, input.pid, {
                    questionNumber: input.questionNumber,
                    subKey: input.subKey,
                }),
                input.consolidationPid
                    ? resolveProblemLabel(input.domainId, input.consolidationPid)
                    : Promise.resolve(''),
            ]);

            const built = buildPendingReviewNotifications({
                domainId: input.domainId,
                studentUid: input.studentUid,
                studentName: names[input.studentUid] || `用户#${input.studentUid}`,
                teacherUids,
                className,
                mistakeId: String(input.mistakeId),
                problemLabel,
                consolidationLabel,
            });
            await dispatchNotifications(resolveCtx(ctx), built);
        } catch (err) {
            logger.warn('scheduleNotifyTeachersPendingReview failed: %s', err instanceof Error ? err.message : String(err));
        }
    })();
}

/** 2. 老师验收单道错题（确认已掌握 / 直接确认已掌握 / 打回至待巩固）→ 通知学生（站内消息 + 微信）。 */
export function scheduleNotifyStudentVerifyResult(
    input: {
        domainId: string;
        teacherUid: number;
        studentUid: number;
        mistakeId: ObjectId | string;
        pid: number;
        questionNumber?: number;
        subKey?: string;
        decision: 'confirm' | 'reject';
        note?: string;
    },
    ctx?: StudyNotifyCtx | null,
): void {
    if (input.teacherUid === input.studentUid) return;
    void (async () => {
        try {
            const [groups, names, problemLabel] = await Promise.all([
                UserModel.listGroup(input.domainId),
                resolveUserNames(input.domainId, [input.teacherUid, input.studentUid]),
                resolveProblemLabel(input.domainId, input.pid, {
                    questionNumber: input.questionNumber,
                    subKey: input.subKey,
                }),
            ]);
            const { className } = resolveStudentGroupTeachers(groups, input.studentUid);
            const built = buildVerifyResultNotifications({
                domainId: input.domainId,
                teacherUid: input.teacherUid,
                teacherName: names[input.teacherUid] || `老师#${input.teacherUid}`,
                studentUid: input.studentUid,
                studentName: names[input.studentUid] || `用户#${input.studentUid}`,
                className,
                mistakeId: String(input.mistakeId),
                problemLabel,
                decision: input.decision,
                note: input.note,
            });
            await dispatchNotifications(resolveCtx(ctx), built);
        } catch (err) {
            logger.warn('scheduleNotifyStudentVerifyResult failed: %s', err instanceof Error ? err.message : String(err));
        }
    })();
}

/** 3. 老师批量验收（按学生合并为 1 条站内消息 + 1 条微信推送）。 */
export function scheduleNotifyStudentBatchVerifyResult(
    input: {
        domainId: string;
        teacherUid: number;
        docs: Array<{
            _id: ObjectId | string;
            uid: number;
            pid: number;
            questionNumber?: number;
            subKey?: string;
        }>;
        decision: 'confirm' | 'reject';
        note?: string;
    },
    ctx?: StudyNotifyCtx | null,
): void {
    const byStudent = new Map<number, typeof input.docs>();
    for (const d of input.docs || []) {
        if (!Number.isInteger(d.uid) || d.uid <= 0 || d.uid === input.teacherUid) continue;
        const arr = byStudent.get(d.uid) || [];
        arr.push(d);
        byStudent.set(d.uid, arr);
    }
    if (!byStudent.size) return;

    void (async () => {
        try {
            const studentUids = [...byStudent.keys()];
            const [groups, names] = await Promise.all([
                UserModel.listGroup(input.domainId),
                resolveUserNames(input.domainId, [input.teacherUid, ...studentUids]),
            ]);
            const teacherName = names[input.teacherUid] || `老师#${input.teacherUid}`;

            for (const [studentUid, studentDocs] of byStudent.entries()) {
                const first = studentDocs[0];
                // eslint-disable-next-line no-await-in-loop
                const sampleProblemLabel = await resolveProblemLabel(input.domainId, first.pid, {
                    questionNumber: studentDocs.length === 1 ? first.questionNumber : undefined,
                    subKey: studentDocs.length === 1 ? first.subKey : undefined,
                });
                const { className } = resolveStudentGroupTeachers(groups, studentUid);
                const built = buildBatchVerifyNotifications({
                    domainId: input.domainId,
                    teacherUid: input.teacherUid,
                    teacherName,
                    studentUid,
                    studentName: names[studentUid] || `用户#${studentUid}`,
                    className,
                    count: studentDocs.length,
                    firstMistakeId: String(first._id),
                    sampleProblemLabel,
                    decision: input.decision,
                    note: input.note,
                });
                // eslint-disable-next-line no-await-in-loop
                await dispatchNotifications(resolveCtx(ctx), built);
            }
        } catch (err) {
            logger.warn('scheduleNotifyStudentBatchVerifyResult failed: %s', err instanceof Error ? err.message : String(err));
        }
    })();
}

/** 4. 老师手动「指定巩固题」→ 通知学生（站内消息 + 微信）。 */
export function scheduleNotifyStudentCustomConsolidation(
    input: {
        domainId: string;
        teacherUid: number;
        studentUid: number;
        mistakeId: ObjectId | string;
        pid: number;
        questionNumber?: number;
        subKey?: string;
        assignedPids: number[];
    },
    ctx?: StudyNotifyCtx | null,
): void {
    if (input.teacherUid === input.studentUid) return;
    void (async () => {
        try {
            const [groups, names, problemLabel, assignedLabels] = await Promise.all([
                UserModel.listGroup(input.domainId),
                resolveUserNames(input.domainId, [input.teacherUid, input.studentUid]),
                resolveProblemLabel(input.domainId, input.pid, {
                    questionNumber: input.questionNumber,
                    subKey: input.subKey,
                }),
                resolveProblemLabels(input.domainId, input.assignedPids),
            ]);
            const { className } = resolveStudentGroupTeachers(groups, input.studentUid);
            const built = buildCustomConsolidationNotifications({
                domainId: input.domainId,
                teacherUid: input.teacherUid,
                teacherName: names[input.teacherUid] || `老师#${input.teacherUid}`,
                studentUid: input.studentUid,
                studentName: names[input.studentUid] || `用户#${input.studentUid}`,
                className,
                mistakeId: String(input.mistakeId),
                problemLabel,
                assignedLabels,
            });
            await dispatchNotifications(resolveCtx(ctx), built);
        } catch (err) {
            logger.warn('scheduleNotifyStudentCustomConsolidation failed: %s', err instanceof Error ? err.message : String(err));
        }
    })();
}

/** 5. 老师添加「教师批注」→ 通知学生（站内消息 + 微信）。 */
export function scheduleNotifyStudentTeacherNote(
    input: {
        domainId: string;
        teacherUid: number;
        studentUid: number;
        mistakeId: ObjectId | string;
        pid: number;
        questionNumber?: number;
        subKey?: string;
        noteContent: string;
    },
    ctx?: StudyNotifyCtx | null,
): void {
    if (input.teacherUid === input.studentUid) return;
    void (async () => {
        try {
            const [names, problemLabel] = await Promise.all([
                resolveUserNames(input.domainId, [input.teacherUid, input.studentUid]),
                resolveProblemLabel(input.domainId, input.pid, {
                    questionNumber: input.questionNumber,
                    subKey: input.subKey,
                }),
            ]);
            const built = buildTeacherNoteNotifications({
                domainId: input.domainId,
                teacherUid: input.teacherUid,
                teacherName: names[input.teacherUid] || `老师#${input.teacherUid}`,
                studentUid: input.studentUid,
                studentName: names[input.studentUid] || `用户#${input.studentUid}`,
                mistakeId: String(input.mistakeId),
                problemLabel,
                noteContent: input.noteContent,
            });
            await dispatchNotifications(resolveCtx(ctx), built);
        } catch (err) {
            logger.warn('scheduleNotifyStudentTeacherNote failed: %s', err instanceof Error ? err.message : String(err));
        }
    })();
}
