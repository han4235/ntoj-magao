/** WeChat thing fields reject values longer than 20 Unicode characters, and reject empty ones. */
export function thingText(value: unknown) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    const chars = Array.from(text);
    if (!chars.length) return '—';
    if (chars.length <= 20) return text;
    return chars.slice(0, 20).join('');
}

/** Homework titles are stored as「教师 · 标题 · 接收人」. The course field uses the middle title. */
export function courseField(title: string, isLesson = false) {
    const raw = String(title || '').trim();
    if (isLesson) return thingText(raw);
    const parts = raw.split(' · ').map((part) => part.trim()).filter(Boolean);
    const mid = parts.length === 3 ? parts[1] : parts.length === 2 ? parts[1] : raw;
    return thingText(mid);
}

export function problemField(title: string, outcome: 'accepted' | 'revise' | 'submitted') {
    const name = String(title || '').replace(/\s+/g, ' ').trim();
    const prefix = outcome === 'accepted' ? '【通过】' : outcome === 'revise' ? '【需订正】' : '【已提交】';
    if (!name) return thingText(prefix);
    if (Array.from(prefix + name).length <= 20) return prefix + name;
    return thingText(name);
}

/** 标题是「老师 · 标题 · 接收人」时，接收人这一段就是班级或小组。 */
export function classFromTitle(title: string) {
    const parts = String(title || '').split(' · ').map((part) => part.trim()).filter(Boolean);
    if (parts.length !== 3) return '';
    const audience = parts[2];
    if (!audience || audience === '全体') return '';
    return audience;
}

/** Class is the student's group that this homework was assigned to. A bare uid assignment is not a class. */
export function classFromAssign(assign: readonly string[] | undefined, studentGroups: readonly string[]) {
    const groups = new Set(studentGroups);
    for (const name of assign || []) {
        const text = String(name || '').trim();
        if (!text || /^\d+$/.test(text)) continue;
        if (groups.has(text)) return text;
    }
    return '';
}

/** 微信 time 类型：2023年03月10日 15:08，按北京时间。 */
export function wechatTime(date = new Date()) {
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

const ORIGIN = 'https://mahao.anosm.com';

export function jumpURL(pagePath: string) {
    if (pagePath.startsWith(ORIGIN)) return pagePath;
    const path = pagePath.startsWith('/') ? pagePath : `/${pagePath}`;
    return ORIGIN + path;
}
