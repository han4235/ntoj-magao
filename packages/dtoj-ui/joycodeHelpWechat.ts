import { jumpURL, thingText, wechatTime } from './wechatHomeworkFields';
import type { WechatHomeworkNotice } from './wechatHomeworkNotice';

export const MAX_HELP_TEACHERS = 10;
export const HELP_USER_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const HELP_LEVEL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const DOMAIN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const LANGUAGE_LABELS: Readonly<Record<string, string>> = {
    scratch: '积木',
    blockly: '积木',
    python: 'Python',
    cpp: 'C++',
};

export interface JoycodeHelpNotifyInput {
    domainId: string;
    studentUserId: string;
    studentName: string;
    studentOjUid: number | null;
    teacherOjUids: number[];
    fallbackTeacherOjUids: number[];
    ojGroupName: string;
    className: string;
    levelId: string;
    levelTitle: string;
    language: string;
    reasonLabel: string;
}

export interface HelpGroupLike {
    name?: string;
    displayName?: string;
    owner?: number;
    maintainers?: number[];
    uids?: number[];
}

export interface HelpTeacherTarget {
    teacherUid: number;
    className: string;
}

function positiveInt(value: unknown): number | null {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 1e15
        ? value
        : null;
}

function positiveIntList(raw: unknown, limit = MAX_HELP_TEACHERS): number[] {
    if (!Array.isArray(raw)) return [];
    const out: number[] = [];
    const seen = new Set<number>();
    for (const item of raw) {
        const uid = positiveInt(item);
        if (!uid || seen.has(uid)) continue;
        seen.add(uid);
        out.push(uid);
        if (out.length >= limit) break;
    }
    return out;
}

function cleanText(raw: unknown, maxLen: number): string {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    return Array.from(text).slice(0, maxLen).join('');
}

export function sanitizeDomainId(raw: unknown, fallback = 'system'): string {
    const text = String(raw ?? '').trim();
    if (text && DOMAIN_ID_RE.test(text)) return text;
    return DOMAIN_ID_RE.test(fallback) ? fallback : 'system';
}

export function normalizeHelpNotifyInput(raw: unknown, fallbackDomainId = 'system'): JoycodeHelpNotifyInput | null {
    if (!raw || typeof raw !== 'object') return null;
    const body = raw as Record<string, unknown>;
    const studentUserId = String(body.studentUserId ?? '').trim();
    const levelId = String(body.levelId ?? '').trim();
    if (!HELP_USER_ID_RE.test(studentUserId) || !HELP_LEVEL_ID_RE.test(levelId)) {
        return null;
    }
    const languageRaw = String(body.language ?? '').trim().toLowerCase();
    const language = Object.hasOwn(LANGUAGE_LABELS, languageRaw) ? languageRaw : '';
    return {
        domainId: sanitizeDomainId(body.domainId, fallbackDomainId),
        studentUserId,
        studentName: cleanText(body.studentName, 40) || '同学',
        studentOjUid: positiveInt(body.studentOjUid),
        teacherOjUids: positiveIntList(body.teacherOjUids, MAX_HELP_TEACHERS),
        fallbackTeacherOjUids: positiveIntList(body.fallbackTeacherOjUids, MAX_HELP_TEACHERS),
        ojGroupName: cleanText(body.ojGroupName, 128),
        className: cleanText(body.className, 40),
        levelId,
        levelTitle: cleanText(body.levelTitle, 60) || levelId,
        language,
        reasonLabel: cleanText(body.reasonLabel, 20),
    };
}

/**
 * 解析乐叮岛学生求助应通知的负责老师列表（去重、排除学生本人、上限 10 人）：
 * 1) 采纳 Joycode 侧已匹配的班主任 ojUid；
 * 2) 若 Joycode 班级关联了 Hydro 分组名（ojGroupName），合并该分组的 owner 与 maintainers；
 * 3) 若上述均为空且提供了 studentOjUid，按 Hydro 分组成员反查该学生所在小组的 owner 与 maintainers；
 * 4) 若仍为空，回退至可选兜底老师列表。
 */
export function resolveHelpTargetTeachers(
    input: JoycodeHelpNotifyInput,
    groups: readonly HelpGroupLike[],
): HelpTeacherTarget[] {
    const byTeacher = new Map<number, string>();
    const addTarget = (rawUid: unknown, cls: string) => {
        const uid = positiveInt(rawUid);
        if (!uid) return;
        if (input.studentOjUid && uid === input.studentOjUid) return;
        const cleanCls = cleanText(cls, 40);
        if (byTeacher.has(uid)) {
            if (!byTeacher.get(uid) && cleanCls) byTeacher.set(uid, cleanCls);
            return;
        }
        if (byTeacher.size >= MAX_HELP_TEACHERS) return;
        byTeacher.set(uid, cleanCls);
    };

    for (const uid of input.teacherOjUids) {
        addTarget(uid, input.className);
    }

    if (input.ojGroupName) {
        for (const gdoc of groups || []) {
            if (String(gdoc?.name || '').trim() !== input.ojGroupName) continue;
            const cls = input.className || String(gdoc.displayName || gdoc.name || '').trim();
            addTarget(gdoc.owner, cls);
            for (const muid of Array.isArray(gdoc.maintainers) ? gdoc.maintainers : []) {
                addTarget(muid, cls);
            }
        }
    }

    if (!byTeacher.size && input.studentOjUid) {
        for (const gdoc of groups || []) {
            if (!Array.isArray(gdoc?.uids) || !gdoc.uids.includes(input.studentOjUid)) continue;
            const cls = input.className || String(gdoc.displayName || gdoc.name || '').trim();
            addTarget(gdoc.owner, cls);
            for (const muid of Array.isArray(gdoc.maintainers) ? gdoc.maintainers : []) {
                addTarget(muid, cls);
            }
        }
    }

    if (!byTeacher.size) {
        for (const uid of input.fallbackTeacherOjUids) {
            addTarget(uid, input.className);
        }
    }

    return [...byTeacher.entries()].map(([teacherUid, className]) => ({ teacherUid, className }));
}

export function fitThingWithSuffix(prefix: string, suffix: string, maxChars = 20): string {
    const cleanPrefix = String(prefix ?? '').replace(/\s+/g, ' ').trim();
    const cleanSuffix = String(suffix ?? '').replace(/\s+/g, ' ').trim();
    if (!cleanSuffix) return thingText(cleanPrefix);
    if (!cleanPrefix) return thingText(cleanSuffix);
    const fullChars = Array.from(cleanPrefix + cleanSuffix);
    if (fullChars.length <= maxChars) return cleanPrefix + cleanSuffix;
    const suffixChars = Array.from(cleanSuffix);
    const budget = maxChars - suffixChars.length - 1;
    if (budget >= 2) {
        return `${Array.from(cleanPrefix).slice(0, budget).join('')}…${cleanSuffix}`;
    }
    return thingText(cleanPrefix);
}

export function buildJoycodeHelpJumpPath(helpUser: string, helpLevel: string): string {
    const params = new URLSearchParams();
    if (HELP_USER_ID_RE.test(helpUser)) params.set('helpUser', helpUser);
    if (HELP_LEVEL_ID_RE.test(helpLevel)) params.set('helpLevel', helpLevel);
    const qs = params.toString();
    return qs ? `/joycode-sso/help-jump?${qs}` : '/joycode-sso/help-jump';
}

export function buildJoycodeDashboardSsoUrl(
    joycodeOrigin: string,
    query: { helpUser?: unknown, helpLevel?: unknown },
): string {
    const base = joycodeOrigin.replace(/\/+$/, '');
    const params = new URLSearchParams({ target: 'dashboard' });
    const helpUser = String(query.helpUser ?? '').trim();
    const helpLevel = String(query.helpLevel ?? '').trim();
    if (HELP_USER_ID_RE.test(helpUser)) {
        params.set('helpUser', helpUser);
        if (HELP_LEVEL_ID_RE.test(helpLevel)) {
            params.set('helpLevel', helpLevel);
        }
    }
    return `${base}/api/auth/oj/start?${params.toString()}`;
}

export function formatHelpTeacherField(teacherName: string, className: string): string {
    const cleanTeacher = String(teacherName ?? '').replace(/\s+/g, ' ').trim();
    const cleanClass = String(className ?? '').replace(/\s+/g, ' ').trim();
    if (cleanTeacher && cleanClass) {
        if (cleanClass.includes(cleanTeacher)) return thingText(cleanClass);
        return thingText(`${cleanTeacher}·${cleanClass}`);
    }
    return thingText(cleanClass || cleanTeacher || '乐叮岛老师');
}

export function buildJoycodeHelpWechatPayloads(
    input: JoycodeHelpNotifyInput,
    targets: readonly HelpTeacherTarget[],
    now = new Date(),
    teacherNames: Readonly<Record<number, string>> = {},
): WechatHomeworkNotice[] {
    if (!targets.length) return [];
    const studentName = input.studentName || '同学';
    const langLabel = LANGUAGE_LABELS[input.language] || '';
    const reporterSuffix = langLabel ? `（乐叮岛·${langLabel}）` : '（乐叮岛）';
    const thing1 = fitThingWithSuffix(studentName, reporterSuffix, 20);
    const reasonSuffix = input.reasonLabel ? `（${input.reasonLabel}）` : '';
    const thing5 = fitThingWithSuffix(`求助·${input.levelTitle || input.levelId}`, reasonSuffix, 20);
    const thing6 = thingText(studentName);
    const time2 = wechatTime(now);
    const nextPath = buildJoycodeHelpJumpPath(input.studentUserId, input.levelId);
    const url = jumpURL(`/wechat/enter?next=${encodeURIComponent(nextPath)}`);

    return targets.map((target) => ({
        domainId: input.domainId,
        uid: target.teacherUid,
        kind: 'qa' as const,
        thing1,
        time2,
        thing5,
        thing6,
        thing12: formatHelpTeacherField(
            teacherNames[target.teacherUid] || '',
            target.className || input.className,
        ),
        url,
    }));
}
