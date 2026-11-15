import { ProblemModel, UserModel } from 'hydrooj';
import { Logger } from 'hydrooj/src/logger';
import { myHomeworkGroups } from './homeworkScope';
import {
    classFromAssign, courseField, jumpURL, problemField, thingText,
} from './wechatHomeworkFields';

const logger = new Logger('dtoj-wechat');

export interface WechatHomeworkNotice {
    domainId: string;
    uid: number;
    thing3: string;
    thing4: string;
    thing5: string;
    thing6: string;
    thing7: string;
    url: string;
}

declare module 'hydrooj' {
    interface EventMap {
        'wechat/homework-reviewed': (payload: WechatHomeworkNotice) => void;
    }
}

export {
    classFromAssign, courseField, jumpURL, problemField, thingText,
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
            if (className === undefined) {
                const groups = await myHomeworkGroups(input.domainId, input.uid);
                className = classFromAssign(input.assign, groups);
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
