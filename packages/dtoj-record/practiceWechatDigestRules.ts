export type PracticeDigestOrigin = 'problem' | 'training' | 'contest';

export interface PracticeDigestEntry {
    uid: number;
    pid: number;
    lastRid: string;
    problemTitle: string;
    origin: PracticeDigestOrigin;
    className: string;
    lastStatus: string;
    accepted: boolean;
    attempts: number;
    lastAt: Date;
}

export interface PracticeDigestGroupLike {
    name?: string;
    displayName?: string;
    owner?: number;
    maintainers?: number[];
    uids?: number[];
}

export interface PracticeDigestTeacherTarget {
    teacherUid: number;
    className: string;
}

export interface PracticeWechatSubmitPayload {
    domainId: string;
    uid: number;
    kind: 'submit';
    thing1: string;
    thing2: string;
    thing5: string;
    thing9: string;
    time4: string;
    url: string;
}

export const PRACTICE_DIGEST_QUIET_MS = 15 * 60 * 1000;
export const PRACTICE_DIGEST_MAX_WAIT_MS = 60 * 60 * 1000;
export const PRACTICE_DIGEST_MAX_ENTRIES = 100;

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DND_START_MINUTE = 22 * 60 + 30; // 22:30 Asia/Shanghai
const DND_END_MINUTE = 8 * 60; // 08:00 Asia/Shanghai
const DEFAULT_WECHAT_ORIGIN = 'https://mahao.anosm.com';

function charsLen(text: string): number {
    return Array.from(text).length;
}

function sliceChars(text: string, maxChars: number): string {
    if (maxChars <= 0) return '';
    return Array.from(text).slice(0, maxChars).join('');
}

function defaultThingText(value: unknown): string {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    const chars = Array.from(text);
    if (!chars.length) return '—';
    return chars.length <= 20 ? text : chars.slice(0, 20).join('');
}

function defaultWechatTime(date = new Date()): string {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(date);
    const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
    return `${get('year')}年${get('month')}月${get('day')}日 ${get('hour')}:${get('minute')}`;
}

function defaultJumpURL(pagePath: string): string {
    if (pagePath.startsWith(DEFAULT_WECHAT_ORIGIN)) return pagePath;
    const path = pagePath.startsWith('/') ? pagePath : `/${pagePath}`;
    return DEFAULT_WECHAT_ORIGIN + path;
}

function buildDomainPath(domainId: string, relPath: string): string {
    const cleanRel = relPath.startsWith('/') ? relPath : `/${relPath}`;
    if (!domainId || domainId === 'system') return cleanRel;
    return `/d/${encodeURIComponent(domainId)}${cleanRel}`;
}

/** 将候选发送时间按北京时间夜间免打扰（22:30–次日 08:00）顺延到下一个 08:00。 */
export function applyQuietHoursBeijing(candidateUtc: Date): Date {
    const bj = new Date(candidateUtc.getTime() + BEIJING_OFFSET_MS);
    const minuteOfDay = bj.getUTCHours() * 60 + bj.getUTCMinutes();
    if (minuteOfDay >= DND_START_MINUTE) {
        const nextMorningBj = Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate() + 1, 8, 0, 0, 0);
        return new Date(nextMorningBj - BEIJING_OFFSET_MS);
    }
    if (minuteOfDay < DND_END_MINUTE) {
        const sameMorningBj = Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate(), 8, 0, 0, 0);
        return new Date(sameMorningBj - BEIJING_OFFSET_MS);
    }
    return new Date(candidateUtc.getTime());
}

/** 计算合并批次的最早发送时间：静默 15 分钟与距首条满 60 分钟取较早者，再应用夜间免打扰。 */
export function computePracticeDigestSendAfter(
    firstAt: Date,
    lastAt: Date,
    opts?: { quietMs?: number; maxWaitMs?: number },
): Date {
    const quietMs = opts?.quietMs ?? PRACTICE_DIGEST_QUIET_MS;
    const maxWaitMs = opts?.maxWaitMs ?? PRACTICE_DIGEST_MAX_WAIT_MS;
    const rawTargetMs = Math.min(lastAt.getTime() + quietMs, firstAt.getTime() + maxWaitMs);
    return applyQuietHoursBeijing(new Date(rawTargetMs));
}

/** 找出学生所属小组的负责老师（owner + maintainers，去重且排除学生本人）与对应小组名。 */
export function resolvePracticeDigestTeachers(
    groups: readonly PracticeDigestGroupLike[],
    studentUid: number,
): PracticeDigestTeacherTarget[] {
    if (!Number.isInteger(studentUid) || studentUid <= 0) return [];
    const byTeacher = new Map<number, string>();
    for (const gdoc of groups || []) {
        if (!Array.isArray(gdoc?.uids) || !gdoc.uids.includes(studentUid)) continue;
        const className = String(gdoc.displayName || gdoc.name || '').trim();
        const candidates = [gdoc.owner, ...(Array.isArray(gdoc.maintainers) ? gdoc.maintainers : [])];
        for (const raw of candidates) {
            const teacherUid = Number(raw);
            if (!Number.isInteger(teacherUid) || teacherUid <= 0 || teacherUid === studentUid) continue;
            if (!byTeacher.has(teacherUid)) {
                byTeacher.set(teacherUid, className);
            } else if (!byTeacher.get(teacherUid) && className) {
                byTeacher.set(teacherUid, className);
            }
        }
    }
    return [...byTeacher.entries()].map(([teacherUid, className]) => ({ teacherUid, className }));
}

/** 将新提交并入老师的待发列表（按 (uid, pid) 去重合并尝试次数与最新记录）。 */
export function mergePracticeDigestEntry(
    existing: readonly PracticeDigestEntry[],
    incoming: Omit<PracticeDigestEntry, 'attempts'> & { attempts?: number },
    maxEntries = PRACTICE_DIGEST_MAX_ENTRIES,
): PracticeDigestEntry[] {
    const addAttempts = Math.max(1, incoming.attempts ?? 1);
    const out = existing.map((item) => ({ ...item }));
    const idx = out.findIndex((item) => item.uid === incoming.uid && item.pid === incoming.pid);
    if (idx >= 0) {
        const prev = out[idx];
        out[idx] = {
            ...prev,
            lastRid: incoming.lastRid,
            problemTitle: incoming.problemTitle || prev.problemTitle,
            origin: incoming.origin,
            className: incoming.className || prev.className,
            lastStatus: incoming.lastStatus,
            accepted: prev.accepted || incoming.accepted,
            attempts: prev.attempts + addAttempts,
            lastAt: incoming.lastAt.getTime() >= prev.lastAt.getTime() ? incoming.lastAt : prev.lastAt,
        };
        return out;
    }
    const nextItem: PracticeDigestEntry = {
        uid: incoming.uid,
        pid: incoming.pid,
        lastRid: incoming.lastRid,
        problemTitle: incoming.problemTitle,
        origin: incoming.origin,
        className: incoming.className,
        lastStatus: incoming.lastStatus,
        accepted: incoming.accepted,
        attempts: addAttempts,
        lastAt: incoming.lastAt,
    };
    if (out.length >= maxEntries) {
        out.sort((a, b) => a.lastAt.getTime() - b.lastAt.getTime());
        out.shift();
    }
    out.push(nextItem);
    return out;
}

function fitWithSuffix(prefix: string, suffix: string, maxChars = 20): string {
    const cleanPrefix = String(prefix || '').replace(/\s+/g, ' ').trim();
    const cleanSuffix = String(suffix || '').trim();
    if (!cleanSuffix) return sliceChars(cleanPrefix, maxChars);
    if (charsLen(cleanPrefix) + charsLen(cleanSuffix) <= maxChars) {
        return cleanPrefix + cleanSuffix;
    }
    const budget = maxChars - charsLen(cleanSuffix);
    if (budget <= 0) return sliceChars(cleanSuffix, maxChars);
    if (budget <= 2) return sliceChars(cleanPrefix, budget) + cleanSuffix;
    return `${sliceChars(cleanPrefix, budget - 1)}…${cleanSuffix}`;
}

function formatMultiStudentLabel(names: string[], maxChars = 20): string {
    const clean = names.map((n) => String(n || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!clean.length) return '多位同学';
    if (clean.length === 1) return sliceChars(clean[0], maxChars);
    const suffix = `等${clean.length}人`;
    const pair = `${clean[0]}、${clean[1]}`;
    if (charsLen(pair) + charsLen(suffix) <= maxChars) return pair + suffix;
    return fitWithSuffix(clean[0], suffix, maxChars);
}

function formatCountSummary(total: number, accepted: number, unaccepted: number): string {
    if (unaccepted === 0) return `共练${total}题(全AC)`;
    if (accepted === 0) return `共练${total}题(${unaccepted}未过)`;
    return `共练${total}题(${accepted}过${unaccepted}未过)`;
}

function formatSingleOriginLabel(entries: readonly PracticeDigestEntry[]): string {
    const origins = new Set(entries.map((e) => e.origin));
    if (origins.size === 1) {
        const only = [...origins][0];
        if (only === 'problem') return '题库自主练习';
        if (only === 'training') return '训练课程练习';
        if (only === 'contest') return '比赛提交';
    }
    return '独立练习动态';
}

function formatClassLabel(entries: readonly PracticeDigestEntry[]): string {
    const classes = [...new Set(entries.map((e) => String(e.className || '').trim()).filter(Boolean))];
    if (!classes.length) return '独立练习';
    if (classes.length === 1) return classes[0];
    return fitWithSuffix(classes[0], `等${classes.length}组`, 20);
}

/** 将到期批次拼装为微信服务号 submit 模板消息（1 人精准直达，多人自动汇总）。 */
export function buildPracticeDigestWechatPayload(input: {
    domainId: string;
    teacherUid: number;
    entries: readonly PracticeDigestEntry[];
    studentNames: Readonly<Record<number, string>>;
    lastAt?: Date;
    formatters?: {
        thingText?: (value: unknown) => string;
        wechatTime?: (date?: Date) => string;
        jumpURL?: (pagePath: string) => string;
    };
}): PracticeWechatSubmitPayload | null {
    if (!input.entries.length) return null;
    const fmtThing = input.formatters?.thingText || defaultThingText;
    const fmtTime = input.formatters?.wechatTime || defaultWechatTime;
    const fmtJump = input.formatters?.jumpURL || defaultJumpURL;

    // 按最新提交时间倒序，便于优先展示刚提交的题目与学生。
    const sorted = [...input.entries].sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
    const latestAt = input.lastAt || sorted[0].lastAt;
    const uniqueUids: number[] = [];
    for (const item of sorted) {
        if (!uniqueUids.includes(item.uid)) uniqueUids.push(item.uid);
    }

    const total = sorted.length;
    const accepted = sorted.filter((e) => e.accepted).length;
    const unaccepted = total - accepted;
    const classLabel = fmtThing(formatClassLabel(sorted));

    if (uniqueUids.length === 1) {
        const uid = uniqueUids[0];
        const studentName = input.studentNames[uid] || `用户#${uid}`;
        const latest = sorted[0];
        let summaryText: string;
        if (total === 1) {
            const statusSuffix = latest.accepted
                ? '（AC）'
                : latest.attempts > 1
                    ? `（${latest.lastStatus}·${latest.attempts}次）`
                    : `（${latest.lastStatus}）`;
            summaryText = fitWithSuffix(latest.problemTitle, statusSuffix, 20);
        } else {
            const countTag = unaccepted === 0
                ? `等${total}题(全AC)`
                : accepted === 0
                    ? `等${total}题(${unaccepted}未过)`
                    : `等${total}题(${accepted}过${unaccepted}未过)`;
            const titleBudget = 20 - charsLen(countTag);
            summaryText = titleBudget >= 3
                ? fitWithSuffix(latest.problemTitle, countTag, 20)
                : formatCountSummary(total, accepted, unaccepted);
        }
        const relPath = total === 1
            ? `/record/${latest.lastRid}`
            : `/record?uidOrName=${encodeURIComponent(String(uid))}`;
        const fullPath = buildDomainPath(input.domainId, relPath);
        return {
            domainId: input.domainId,
            uid: input.teacherUid,
            kind: 'submit',
            thing1: fmtThing(formatSingleOriginLabel(sorted)),
            thing2: fmtThing(summaryText),
            thing5: fmtThing(studentName),
            thing9: classLabel,
            time4: fmtTime(latestAt),
            url: fmtJump(`/wechat/enter?next=${encodeURIComponent(fullPath)}`),
        };
    }

    const names = uniqueUids.map((uid) => input.studentNames[uid] || `用户#${uid}`);
    const fullPath = buildDomainPath(input.domainId, '/record');
    return {
        domainId: input.domainId,
        uid: input.teacherUid,
        kind: 'submit',
        thing1: fmtThing('独立练习汇总'),
        thing2: fmtThing(formatCountSummary(total, accepted, unaccepted)),
        thing5: fmtThing(formatMultiStudentLabel(names, 20)),
        thing9: classLabel,
        time4: fmtTime(latestAt),
        url: fmtJump(`/wechat/enter?next=${encodeURIComponent(fullPath)}`),
    };
}
