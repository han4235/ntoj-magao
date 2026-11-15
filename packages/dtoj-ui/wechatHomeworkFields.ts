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

export function problemField(title: string, outcome: 'accepted' | 'revise') {
    const name = String(title || '').replace(/\s+/g, ' ').trim();
    const prefix = outcome === 'accepted' ? '【通过】' : '【需订正】';
    if (!name) return thingText(prefix);
    if (Array.from(prefix + name).length <= 20) return prefix + name;
    return thingText(name);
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

const ORIGIN = 'https://mahao.anosm.com';

export function jumpURL(pagePath: string) {
    if (pagePath.startsWith(ORIGIN)) return pagePath;
    const path = pagePath.startsWith('/') ? pagePath : `/${pagePath}`;
    return ORIGIN + path;
}
