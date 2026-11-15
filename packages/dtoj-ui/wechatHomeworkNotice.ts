import { ProblemModel, UserModel } from 'hydrooj';
import { Logger } from 'hydrooj/src/logger';
import { myHomeworkGroups } from './homeworkScope';
import {
    classFromAssign, classFromTitle, courseField, jumpURL, problemField, thingText, wechatTime,
} from './wechatHomeworkFields';

const logger = new Logger('dtoj-wechat');

export interface WechatHomeworkNotice {
    domainId: string;
    uid: number;
    kind?: 'review' | 'submit';
    thing1?: string;
    thing2?: string;
    thing3?: string;
    thing4?: string;
    thing5?: string;
    thing6?: string;
    thing7?: string;
    thing9?: string;
    time4?: string;
    url: string;
}

declare module 'hydrooj' {
    interface EventMap {
        'wechat/homework-reviewed': (payload: WechatHomeworkNotice) => void;
    }
}

export {
    classFromAssign, classFromTitle, courseField, jumpURL, problemField, thingText, wechatTime,
} from './wechatHomeworkFields';

interface NoticeHandler {
    user?: { displayName?: string, uname?: string };
    ctx?: { parallel?: (event: 'wechat/homework-reviewed', payload: WechatHomeworkNotice) => Promise<unknown> };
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
                url: jumpURL(input.pagePath),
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
            let problemTitle = '';
            try {
                const pdoc = await ProblemModel.get(input.domainId, input.pid);
                problemTitle = pdoc?.title || '';
            } catch {
                problemTitle = '';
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
                url: jumpURL(input.pagePath),
            };
            await handler.ctx?.parallel?.('wechat/homework-reviewed', payload);
        } catch (err) {
            logger.error('wechat homework submit notice failed: %s', err instanceof Error ? err.message : String(err));
        }
    })();
}
