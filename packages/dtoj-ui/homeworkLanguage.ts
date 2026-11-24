export type AssignmentLanguage = 'cpp' | 'python' | 'scratch';

const problemTags = new Map<string, AssignmentLanguage>([
    ['c++', 'cpp'],
    ['python', 'python'], ['python作品题', 'python'],
    ['turtle', 'python'], ['海龟绘图', 'python'], ['turtle作品', 'python'],
    ['scratch', 'scratch'], ['scratch作品题', 'scratch'],
]);

function languageFamily(raw: string): AssignmentLanguage | undefined {
    const prefix = raw.trim().toLowerCase().split('.')[0];
    if (['cc', 'cpp', 'c++'].includes(prefix)) return 'cpp';
    if (['py', 'python', 'python3'].includes(prefix)) return 'python';
    if (prefix === 'scratch') return 'scratch';
}

function exclusiveLanguage(langs?: string[]) {
    if (!langs?.length) return undefined;
    const families = new Set(langs.map(languageFamily));
    return families.size === 1 ? families.values().next().value : undefined;
}

function textLanguages(text: string): AssignmentLanguage[] {
    const hints: AssignmentLanguage[] = [];
    if (/(?:^|[^a-z0-9])(?:c\+\+|cpp)(?![a-z0-9])/i.test(text)) hints.push('cpp');
    if (/\bpython(?:\s*3)?\b/i.test(text)) hints.push('python');
    if (/\bscratch\b/i.test(text)) hints.push('scratch');
    return hints;
}

interface LanguageProblem {
    title?: string;
    tag?: string[];
    content?: string | Record<string, string>;
    courseLanguage?: AssignmentLanguage;
    config?: string | { langs?: string[] };
}

interface LanguageHomework {
    title: string;
    langs?: string[];
    joycodeLang?: string;
    joycodeLevels?: unknown[];
}

export function inferHomeworkLanguage(homework: LanguageHomework, problems: (LanguageProblem | undefined)[]) {
    const hints = new Set<AssignmentLanguage>();
    const allowed = exclusiveLanguage(homework.langs);
    if (allowed) hints.add(allowed);
    const joycode = homework.joycodeLevels?.length && languageFamily(homework.joycodeLang || '');
    if (joycode) hints.add(joycode);
    // Standard generated titles are “teacher · assignment · recipients”.
    for (const language of textLanguages(homework.title.split(' · ')[1] || homework.title)) hints.add(language);

    const hasAssignmentHint = hints.size > 0;
    let identified = 0;
    for (const problem of problems) {
        const signals = (problem?.tag || []).map((tag) => problemTags.get(tag.trim().toLowerCase())).filter(Boolean);
        const config = problem?.config;
        const exclusive = config && typeof config === 'object' && exclusiveLanguage(config.langs);
        if (exclusive) signals.push(exclusive);
        if (!signals.length && problem?.courseLanguage) signals.push(problem.courseLanguage);
        if (!signals.length && problem) {
            const content = typeof problem.content === 'string'
                ? problem.content : Object.values(problem.content || {}).join(' ');
            signals.push(...textLanguages(`${problem.title || ''} ${content}`));
        }
        if (signals.length) identified++;
        for (const signal of signals) if (signal) hints.add(signal);
    }
    if (hints.size !== 1) return undefined;
    if (!hasAssignmentHint && identified !== problems.length && identified * 2 <= problems.length) return undefined;
    return hints.values().next().value;
}
