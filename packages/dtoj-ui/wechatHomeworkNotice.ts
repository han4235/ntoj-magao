import { ProblemModel, UserModel } from 'hydrooj';
import { Logger } from 'hydrooj/src/logger';
import { homeworkRosterStats, myHomeworkGroups } from './homeworkScope';
import {
    classFromAssign, classFromTitle, courseField, jumpURL, problemField, thingText, wechatTime,
} from './wechatHomeworkFields';

const logger = new Logger('dtoj-wechat');

export interface WechatHomeworkNotice {
    domainId: string;
    uid: number;
    kind?: 'review' | 'submit' | 'assigned' | 'qa';
    thing1?: string;
    thing2?: string;
    thing3?: string;
    thing4?: string;
    thing5?: string;
    thing6?: string;
    thing7?: string;
    thing8?: string;
    thing9?: string;
    thing12?: string;
    time2?: string;
    time4?: string;
    time5?: string;
    url: string;
}

declare module 'hydrooj' {
    interface EventMap {
        'wechat/homework-bind-qr': (payload: {
            domain: string, uid: number, result: { status: string, qr?: string } | null,
        }) => void;
        'wechat/homework-reviewed': (payload: WechatHomeworkNotice) => void;
    }
}

export {
    classFromAssign, classFromTitle, courseField, jumpURL, problemField, thingText, wechatTime,
} from './wechatHomeworkFields';

interface NoticeHandler {
    user?: { _id?: number, displayName?: string, uname?: string };
    ctx?: { parallel?: (event: 'wechat/homework-reviewed', payload: WechatHomeworkNotice) => Promise<unknown> };
}

function wechatDetailURL(pagePath: string) {
    const destination = new URL(jumpURL(pagePath));
    return jumpURL(`/wechat/enter?next=${encodeURIComponent(destination.pathname + destination.search + destination.hash)}`);
}

/**
 * Tell the WeChat addon after a review is saved. Errors are logged and never thrown:
 * a failed template send must not undo the grade.
 */
export function scheduleWechatHomeworkReview(handler: NoticeHandler, input: {
    domainId: string;
    uid: number;
    outcome: 'accepted' | 'revise';
    pid: number;
    courseTitle: string;
    courseIsLesson?: boolean;
    className?: string;
    assign?: string[];
    pagePath: string;
}) {
    void (async () => {
        try {
            let className = input.className;
            if (!className) {
                if (input.className === undefined) {
                    const groups = await myHomeworkGroups(input.domainId, input.uid);
                    className = classFromAssign(input.assign, groups);
                }
                if (!className) className = classFromTitle(input.courseTitle);
            }
            let problemTitle = '';
            try {
                const pdoc = await ProblemModel.get(input.domainId, input.pid);
                problemTitle = pdoc?.title || '';
            } catch {
                problemTitle = '';
            }
            const students = await UserModel.getListForRender(input.domainId, [input.uid], ['displayName']);
            const student = students[input.uid];
            const payload: WechatHomeworkNotice = {
                domainId: input.domainId,
                uid: input.uid,
                thing4: thingText(student?.displayName || student?.uname),
                thing6: thingText(handler.user?.displayName || handler.user?.uname),
                thing5: courseField(input.courseTitle, !!input.courseIsLesson),
                thing3: thingText(className),
                thing7: problemField(problemTitle, input.outcome),
                url: wechatDetailURL(input.pagePath),
            };
            await handler.ctx?.parallel?.('wechat/homework-reviewed', payload);
        } catch (err) {
            logger.error('wechat homework notice failed: %s', err instanceof Error ? err.message : String(err));
        }
    })();
}

/** 学生提交作业后通知老师。收件人是老师的绑定微信，学生姓名仍写在学员栏。 */
export function scheduleWechatHomeworkSubmitted(handler: NoticeHandler, input: {
    domainId: string;
    studentUid: number;
    teacherUid: number;
    pid: number;
    problemTitle?: string;
    courseTitle: string;
    courseIsLesson?: boolean;
    className?: string;
    assign?: string[];
    pagePath: string;
}) {
    void (async () => {
        try {
            let className = input.className;
            if (!className) {
                if (input.className === undefined) {
                    const groups = await myHomeworkGroups(input.domainId, input.studentUid);
                    className = classFromAssign(input.assign, groups);
                }
                if (!className) className = classFromTitle(input.courseTitle);
            }
            let problemTitle = (input.problemTitle || '').trim();
            if (!problemTitle && input.pid > 0) {
                try {
                    const pdoc = await ProblemModel.get(input.domainId, input.pid);
                    problemTitle = pdoc?.title || '';
                } catch {
                    problemTitle = '';
                }
            }
            const users = await UserModel.getListForRender(
                input.domainId, [input.studentUid], ['displayName'],
            );
            const student = users[input.studentUid];
            const payload: WechatHomeworkNotice = {
                domainId: input.domainId,
                uid: input.teacherUid,
                kind: 'submit',
                thing5: thingText(student?.displayName || student?.uname),
                thing2: thingText(problemTitle),
                thing1: courseField(input.courseTitle, !!input.courseIsLesson),
                thing9: thingText(className),
                time4: wechatTime(),
                url: wechatDetailURL(input.pagePath),
            };
            await handler.ctx?.parallel?.('wechat/homework-reviewed', payload);
        } catch (err) {
            logger.error('wechat homework submit notice failed: %s', err instanceof Error ? err.message : String(err));
        }
    })();
}

/** 某题有完成名单时只通知这些人，否则通知作业里的全部学生。多题取并集，每人只发一条。 */
function homeworkNoticeUids(tdoc: any, roster: Set<number>, pids: number[]) {
    const assignees = tdoc.problemAssignees || {};
    const out = new Set<number>();
    for (const pid of pids) {
        const picked = assignees[pid] ?? assignees[String(pid)];
        if (!Array.isArray(picked) || !picked.length) {
            for (const uid of roster) if (uid > 0) out.add(uid);
            continue;
        }
        for (const uid of picked) {
            if (Number.isInteger(uid) && uid > 0 && roster.has(uid)) out.add(uid);
        }
    }
    return [...out];
}

/** 老师布置作业后，给名单里已绑定服务号的学生各发一条。没绑定的由回调跳过。
 * pids 是这次要通知的题目。某题写了完成名单就只发给这些人；没写则发给作业里的全部学生。 */
export function scheduleWechatHomeworkAssigned(
    handler: NoticeHandler,
    tdoc: any,
    options?: { added?: boolean, pids?: number[], joycodeAdded?: boolean },
) {
    void (async () => {
        try {
            const domainId = tdoc?.domainId;
            if (!domainId || !tdoc?.docId) return;
            const stats = await homeworkRosterStats(domainId, [tdoc]);
            const roster = stats.get(String(tdoc.docId))?.roster;
            if (!roster || !roster.size) return;
            const teacherUid = Number.isInteger(tdoc.owner) ? tdoc.owner : 0;
            const hasJoycode = Array.isArray(tdoc.joycodeLevels) && tdoc.joycodeLevels.length > 0;
            const noticePids = options?.pids?.length ? options.pids : (options?.added ? [] : (tdoc.pids || []));
            const rawUids = options?.joycodeAdded || (!options?.added && hasJoycode)
                ? [...roster].filter((uid) => uid > 0)
                : homeworkNoticeUids(tdoc, roster, noticePids);
            const studentUids = rawUids.filter((uid) => uid !== teacherUid);
            if (!studentUids.length) return;
            const users = await UserModel.getListForRender(
                domainId, [...studentUids, teacherUid].filter((uid) => uid > 0), ['displayName'],
            );
            const teacher = users[teacherUid];
            const teacherName = thingText(teacher?.displayName || teacher?.uname || handler.user?.displayName || handler.user?.uname);
            const homeworkName = options?.added
                ? thingText(`【加题】${courseField(tdoc.title || '', false)}`)
                : courseField(tdoc.title || '', false);
            const when = wechatTime();
            const url = wechatDetailURL(`/homework/${tdoc.docId}#homework-problems`);
            for (const studentUid of studentUids) {
                const groups = await myHomeworkGroups(domainId, studentUid);
                const className = classFromAssign(tdoc.assign, groups) || classFromTitle(tdoc.title || '');
                const student = users[studentUid];
                const payload: WechatHomeworkNotice = {
                    domainId,
                    uid: studentUid,
                    kind: 'assigned',
                    thing2: teacherName,
                    thing3: thingText(student?.displayName || student?.uname),
                    thing4: homeworkName,
                    thing8: thingText(className),
                    time5: when,
                    url,
                };
                await handler.ctx?.parallel?.('wechat/homework-reviewed', payload);
            }
        } catch (err) {
            logger.error('wechat homework assign notice failed: %s', err instanceof Error ? err.message : String(err));
        }
    })();
}

/** 老师在答疑里 @ 到的学生，每人一条。公开给全班时由全班通知覆盖，这里不再重复发。 */
export function scheduleWechatHomeworkMention(handler: NoticeHandler, tdoc: any, uids: number[]) {
    void sendQATo(handler, tdoc, uids);
}

/** 老师把答疑公开给全班时，给名单里除自己以外的人各发一条。没绑定的由回调跳过。 */
async function sendQATo(handler: NoticeHandler, tdoc: any, studentUids: number[]) {
    try {
        const domainId = tdoc?.domainId;
        if (!domainId || !tdoc?.docId) return;
        const fromUid = Number(handler.user?._id) || 0;
        const targets = [...new Set(studentUids.filter((uid) => uid > 0 && uid !== fromUid))];
        if (!targets.length) return;
        const users = await UserModel.getListForRender(
            domainId, [...targets, fromUid].filter((uid) => uid > 0), ['displayName'],
        );
        const teacherName = thingText(
            users[fromUid]?.displayName || users[fromUid]?.uname
            || handler.user?.displayName || handler.user?.uname,
        );
        const homeworkName = courseField(tdoc.title || '', false);
        const when = wechatTime();
        const url = wechatDetailURL(`/homework/${tdoc.docId}#homework-questions`);
        for (const studentUid of targets) {
            const student = users[studentUid];
            const payload: WechatHomeworkNotice = {
                domainId,
                uid: studentUid,
                kind: 'qa',
                thing1: teacherName,
                time2: when,
                thing5: homeworkName,
                thing6: thingText(student?.displayName || student?.uname),
                thing12: teacherName,
                url,
            };
            await handler.ctx?.parallel?.('wechat/homework-reviewed', payload);
        }
    } catch (err) {
        logger.error('wechat homework qa notice failed: %s', err instanceof Error ? err.message : String(err));
    }
}

export function scheduleWechatHomeworkPublic(handler: NoticeHandler, tdoc: any) {
    void (async () => {
        const domainId = tdoc?.domainId;
        if (!domainId || !tdoc?.docId) return;
        const stats = await homeworkRosterStats(domainId, [tdoc]);
        const roster = stats.get(String(tdoc.docId))?.roster;
        if (!roster || !roster.size) return;
        const fromUid = Number(handler.user?._id) || 0;
        await sendQATo(handler, tdoc, [...roster].filter((uid) => uid > 0 && uid !== fromUid));
    })();
}
