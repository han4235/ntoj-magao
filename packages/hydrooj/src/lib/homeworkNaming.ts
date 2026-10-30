import UserModel from '../model/user';

const SEPARATOR = ' · ';

function normalizePart(value: unknown) {
    return String(value ?? '')
        .replace(/\s+/gu, ' ')
        .replace(/\s*[·｜|]\s*/gu, ' ')
        .trim();
}

function shorten(value: string, maxLength: number) {
    const chars = Array.from(value);
    if (chars.length <= maxLength) return value;
    return `${chars.slice(0, maxLength - 1).join('')}…`;
}

function shortTitleFrom(value: string) {
    const parts = value.split(SEPARATOR);
    // 复制一份已经按本规则命名的作业时，取中间的原始标题，避免老师和对象重复叠加。
    const title = normalizePart(parts.length === 3 ? parts[1] : parts.length === 2 ? parts[1] : value);
    // 题目名常见「系列名：具体主题」或「系列名 - 具体主题」，优先保留更有辨识度的主题。
    const topic = title.match(/[:：]\s*([^:：]+)$/u)?.[1]
        || title.match(/\s+[—–-]\s*(.+)$/u)?.[1]
        || title;
    return shorten(normalizePart(topic), 22) || '作业';
}

async function homeworkAudienceLabel(domainId: string, assign: string[]) {
    const targets = [...new Set(assign.map((name) => String(name ?? '').trim()).filter(Boolean))];
    if (!targets.length) return '全体';

    const userIds = targets
        .filter((name) => /^\d+$/.test(name))
        .map(Number)
        .filter((uid) => Number.isSafeInteger(uid) && uid > 0);
    const users: Record<number, { displayName?: string, uname?: string }> = userIds.length
        ? await UserModel.getListForRender(domainId, userIds, false)
        : {};
    const groupLabels: string[] = [];
    const userLabels: string[] = [];

    for (const target of targets) {
        if (/^\d+$/.test(target)) {
            const uid = Number(target);
            userLabels.push(users[uid]?.displayName || users[uid]?.uname || `用户${target}`);
        } else {
            groupLabels.push(target);
        }
    }

    if (groupLabels.length && userLabels.length) {
        const group = groupLabels.length === 1
            ? groupLabels[0]
            : `${groupLabels[0]}等${groupLabels.length}组`;
        const user = userLabels.length === 1
            ? userLabels[0]
            : `${userLabels[0]}等${userLabels.length}人`;
        return shorten(normalizePart(`${group}+${user}`), 18);
    }
    if (groupLabels.length) {
        const label = groupLabels.length === 1
            ? groupLabels[0]
            : `${groupLabels[0]}等${groupLabels.length}组`;
        return shorten(normalizePart(label), 18) || '小组';
    }
    const label = userLabels.length === 1
        ? userLabels[0]
        : `${userLabels[0]}等${userLabels.length}人`;
    return shorten(normalizePart(label), 18) || '接收人';
}

/** 将作业统一命名为「老师名 · 标题简写 · 接收人/小组简称」。 */
export async function formatHomeworkTitle(
    domainId: string,
    title: string,
    teacherName: string,
    assign: string[] = [],
) {
    const teacher = shorten(normalizePart(teacherName), 14) || '老师';
    const audience = await homeworkAudienceLabel(domainId, assign);
    const shortTitle = shortTitleFrom(String(title ?? '').trim());
    return `${teacher}${SEPARATOR}${shortTitle}${SEPARATOR}${audience || '全体'}`;
}
