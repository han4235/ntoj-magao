import {
    jumpURL,
    problemField,
    thingText,
    wechatTime,
} from '../dtoj-ui/wechatHomeworkFields';
import { formatCleanProblemTitle } from './rules';

export interface GroupLikeForNotify {
    name?: string;
    displayName?: string;
    uids?: number[];
    owner?: number;
    maintainers?: number[];
}

export interface StudySiteNotice {
    from: number;
    to: number[];
    body: {
        message: string;
        params: string[];
        url: string;
    };
}

export interface StudyWechatNotice {
    domainId: string;
    uid: number;
    kind: 'review' | 'submit' | 'assigned' | 'qa';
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

export interface BuiltStudyNotifications {
    site: StudySiteNotice | null;
    wechat: StudyWechatNotice[];
}

/** 找出某位学生所属小组的负责老师（owner + maintainers，去重且排除学生本人）与主班级名。 */
export function resolveStudentGroupTeachers(
    groups: readonly GroupLikeForNotify[],
    studentUid: number,
): { teacherUids: number[]; className: string } {
    const teacherSet = new Set<number>();
    let className = '';
    for (const g of groups || []) {
        if (!Array.isArray(g?.uids) || !g.uids.includes(studentUid)) continue;
        if (!className) className = String(g.displayName || g.name || '').trim();
        const candidates = [g.owner, ...(Array.isArray(g.maintainers) ? g.maintainers : [])];
        for (const raw of candidates) {
            const uid = Number(raw);
            if (Number.isInteger(uid) && uid > 0 && uid !== studentUid) {
                teacherSet.add(uid);
            }
        }
    }
    return {
        teacherUids: [...teacherSet],
        className: className || '错题巩固',
    };
}

/** 拼出域内相对路径（system 域不带 /d/ 前缀，其他域带 /d/:domainId）。 */
export function buildStudyDomainPath(domainId: string, relPath: string): string {
    const cleanRel = relPath.startsWith('/') ? relPath : `/${relPath}`;
    if (!domainId || domainId === 'system') return cleanRel;
    return `/d/${encodeURIComponent(domainId)}${cleanRel}`;
}

/** 构造微信点击跳转链接（经 /wechat/enter 保留登录态并跳转至目标错题页）。 */
export function buildWechatStudyEnterUrl(domainId: string, relPath: string): string {
    const fullPath = buildStudyDomainPath(domainId, relPath);
    return jumpURL(`/wechat/enter?next=${encodeURIComponent(fullPath)}`);
}

/** 将错题所属题目与客观题小题号格式化为简洁可读名称。 */
export function formatStudyProblemLabel(input: {
    pid: number;
    problemSlug?: string;
    problemTitle?: string;
    questionNumber?: number;
    subKey?: string;
}): string {
    const base = formatCleanProblemTitle(
        input.problemSlug || `P${input.pid}`,
        input.problemTitle || `P${input.pid}`,
    ) || `P${input.pid}`;
    const qSuffix = Number.isInteger(input.questionNumber) && (input.questionNumber as number) > 0
        ? `（第 ${input.questionNumber} 题）`
        : input.subKey
            ? `（小题 ${input.subKey}）`
            : '';
    return `${base}${qSuffix}`;
}

export function clipNoticeText(raw: unknown, maxLen = 60): string {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const chars = Array.from(text);
    if (chars.length <= maxLen) return text;
    return `${chars.slice(0, maxLen).join('')}…`;
}

/** 1. 学生完成迁移巩固题进入「待验收」→ 通知所属小组老师。 */
export function buildPendingReviewNotifications(input: {
    domainId: string;
    studentUid: number;
    studentName: string;
    teacherUids: number[];
    className: string;
    mistakeId: string;
    problemLabel: string;
    consolidationLabel?: string;
    now?: Date;
}): BuiltStudyNotifications {
    const to = [...new Set(input.teacherUids.filter((u) => Number.isInteger(u) && u > 0 && u !== input.studentUid))];
    if (!to.length) return { site: null, wechat: [] };

    const relPath = `/study/mistakes/${input.mistakeId}?uid=${input.studentUid}`;
    const siteUrl = buildStudyDomainPath(input.domainId, relPath);
    const wxUrl = buildWechatStudyEnterUrl(input.domainId, relPath);
    const extra = input.consolidationLabel ? `（已 AC 巩固题「${input.consolidationLabel}」）` : '';
    const when = wechatTime(input.now);

    return {
        site: {
            from: input.studentUid,
            to,
            body: {
                message: '{0} 已完成错题「{1}」的迁移巩固{2}，进入待验收队列，请及时验收。',
                params: [input.studentName, input.problemLabel, extra],
                url: siteUrl,
            },
        },
        wechat: to.map((teacherUid) => ({
            domainId: input.domainId,
            uid: teacherUid,
            kind: 'submit' as const,
            thing1: thingText('错题巩固待验收'),
            thing2: thingText(input.problemLabel),
            thing5: thingText(input.studentName),
            thing9: thingText(input.className),
            time4: when,
            url: wxUrl,
        })),
    };
}

/** 2. 老师单题验收（确认已掌握 / 直接确认已掌握 / 打回至待巩固）→ 通知学生。 */
export function buildVerifyResultNotifications(input: {
    domainId: string;
    teacherUid: number;
    teacherName: string;
    studentUid: number;
    studentName: string;
    className: string;
    mistakeId: string;
    problemLabel: string;
    decision: 'confirm' | 'reject';
    note?: string;
}): BuiltStudyNotifications {
    if (!Number.isInteger(input.studentUid) || input.studentUid <= 0 || input.studentUid === input.teacherUid) {
        return { site: null, wechat: [] };
    }

    const relPath = `/study/mistakes/${input.mistakeId}`;
    const siteUrl = buildStudyDomainPath(input.domainId, relPath);
    const wxUrl = buildWechatStudyEnterUrl(input.domainId, relPath);
    const notePreview = clipNoticeText(input.note, 60);
    const noteSuffix = notePreview ? ` 老师评语：${notePreview}` : '';
    const isConfirm = input.decision === 'confirm';

    return {
        site: {
            from: input.teacherUid,
            to: [input.studentUid],
            body: {
                message: isConfirm
                    ? '{0} 老师已验收通过你的错题「{1}」，状态更新为「已掌握」🎉{2}'
                    : '{0} 老师将你的错题「{1}」打回至「待巩固」，请查看巩固题继续练习。{2}',
                params: [input.teacherName, input.problemLabel, noteSuffix],
                url: siteUrl,
            },
        },
        wechat: [{
            domainId: input.domainId,
            uid: input.studentUid,
            kind: 'review',
            thing3: thingText(input.className),
            thing4: thingText(input.studentName),
            thing5: thingText('错题本验收'),
            thing6: thingText(input.teacherName),
            thing7: problemField(input.problemLabel, isConfirm ? 'accepted' : 'revise'),
            url: wxUrl,
        }],
    };
}

/** 3. 老师按理论试卷批量验收（合并为每人 1 条通知）→ 通知学生。 */
export function buildBatchVerifyNotifications(input: {
    domainId: string;
    teacherUid: number;
    teacherName: string;
    studentUid: number;
    studentName: string;
    className: string;
    count: number;
    firstMistakeId?: string;
    sampleProblemLabel: string;
    decision: 'confirm' | 'reject';
    note?: string;
}): BuiltStudyNotifications {
    if (
        !Number.isInteger(input.studentUid)
        || input.studentUid <= 0
        || input.studentUid === input.teacherUid
        || input.count <= 0
    ) {
        return { site: null, wechat: [] };
    }

    if (input.count === 1 && input.firstMistakeId) {
        return buildVerifyResultNotifications({
            domainId: input.domainId,
            teacherUid: input.teacherUid,
            teacherName: input.teacherName,
            studentUid: input.studentUid,
            studentName: input.studentName,
            className: input.className,
            mistakeId: input.firstMistakeId,
            problemLabel: input.sampleProblemLabel,
            decision: input.decision,
            note: input.note,
        });
    }

    const relPath = '/study/mistakes';
    const siteUrl = buildStudyDomainPath(input.domainId, relPath);
    const wxUrl = buildWechatStudyEnterUrl(input.domainId, relPath);
    const notePreview = clipNoticeText(input.note, 60);
    const noteSuffix = notePreview ? ` 老师评语：${notePreview}` : '';
    const isConfirm = input.decision === 'confirm';
    const summaryTitle = `${input.sampleProblemLabel}等${input.count}题`;

    return {
        site: {
            from: input.teacherUid,
            to: [input.studentUid],
            body: {
                message: isConfirm
                    ? '{0} 老师已批量验收通过你的 {1} 道错题（含「{2}」），状态均已更新为「已掌握」🎉{3}'
                    : '{0} 老师已将你的 {1} 道错题（含「{2}」）打回至「待巩固」，请继续完成巩固练习。{3}',
                params: [input.teacherName, String(input.count), input.sampleProblemLabel, noteSuffix],
                url: siteUrl,
            },
        },
        wechat: [{
            domainId: input.domainId,
            uid: input.studentUid,
            kind: 'review',
            thing3: thingText(input.className),
            thing4: thingText(input.studentName),
            thing5: thingText('错题本批量验收'),
            thing6: thingText(input.teacherName),
            thing7: problemField(summaryTitle, isConfirm ? 'accepted' : 'revise'),
            url: wxUrl,
        }],
    };
}

/** 4. 老师手动「指定巩固题」→ 通知学生。 */
export function buildCustomConsolidationNotifications(input: {
    domainId: string;
    teacherUid: number;
    teacherName: string;
    studentUid: number;
    studentName: string;
    className: string;
    mistakeId: string;
    problemLabel: string;
    assignedLabels: string[];
    now?: Date;
}): BuiltStudyNotifications {
    if (!Number.isInteger(input.studentUid) || input.studentUid <= 0 || input.studentUid === input.teacherUid) {
        return { site: null, wechat: [] };
    }

    const relPath = `/study/mistakes/${input.mistakeId}`;
    const siteUrl = buildStudyDomainPath(input.domainId, relPath);
    const wxUrl = buildWechatStudyEnterUrl(input.domainId, relPath);
    const assignedText = input.assignedLabels.filter(Boolean).join('、') || '指定巩固题';
    const when = wechatTime(input.now);

    return {
        site: {
            from: input.teacherUid,
            to: [input.studentUid],
            body: {
                message: '{0} 老师为你的错题「{1}」指定了新的迁移巩固题（{2}），请及时完成练习。',
                params: [input.teacherName, input.problemLabel, assignedText],
                url: siteUrl,
            },
        },
        wechat: [{
            domainId: input.domainId,
            uid: input.studentUid,
            kind: 'assigned',
            thing2: thingText(input.teacherName),
            thing3: thingText(input.studentName),
            thing4: thingText(`【错题巩固】${input.problemLabel}`),
            thing8: thingText(input.className),
            time5: when,
            url: wxUrl,
        }],
    };
}

/** 5. 老师添加「教师批注」→ 通知学生。 */
export function buildTeacherNoteNotifications(input: {
    domainId: string;
    teacherUid: number;
    teacherName: string;
    studentUid: number;
    studentName: string;
    mistakeId: string;
    problemLabel: string;
    noteContent: string;
    now?: Date;
}): BuiltStudyNotifications {
    if (!Number.isInteger(input.studentUid) || input.studentUid <= 0 || input.studentUid === input.teacherUid) {
        return { site: null, wechat: [] };
    }

    const relPath = `/study/mistakes/${input.mistakeId}`;
    const siteUrl = buildStudyDomainPath(input.domainId, relPath);
    const wxUrl = buildWechatStudyEnterUrl(input.domainId, relPath);
    const notePreview = clipNoticeText(input.noteContent, 60) || '请点击查看批注详情';
    const when = wechatTime(input.now);

    return {
        site: {
            from: input.teacherUid,
            to: [input.studentUid],
            body: {
                message: '{0} 老师在你的错题「{1}」中添加了新批注：{2}',
                params: [input.teacherName, input.problemLabel, notePreview],
                url: siteUrl,
            },
        },
        wechat: [{
            domainId: input.domainId,
            uid: input.studentUid,
            kind: 'qa',
            thing1: thingText(input.teacherName),
            time2: when,
            thing5: thingText(`错题批注：${input.problemLabel}`),
            thing6: thingText(input.studentName),
            thing12: thingText(input.teacherName),
            url: wxUrl,
        }],
    };
}
