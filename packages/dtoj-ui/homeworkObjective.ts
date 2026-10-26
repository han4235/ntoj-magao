export type ObjectiveQuestion = {
    number: number;
    answerKey: string;
    content: Record<string, string>;
    preview: string;
};

const markerSource = String.raw`\{\{\s*(input|select|multiselect|textarea|dropdown)\(\s*([0-9]+(?:-[0-9]+)?)\s*\)(?:\[([^\]]*)\])?\s*\}\}`;

function localesOf(content: string) {
    try {
        const value = JSON.parse(content);
        if (value && typeof value === 'object' && !Array.isArray(value)
            && Object.values(value).every((locale) => typeof locale === 'string')) return value as Record<string, string>;
    } catch { /* Content may be a single-language Markdown string. */ }
    return { zh: content };
}

function markersOf(markdown: string) {
    return [...markdown.matchAll(new RegExp(markerSource, 'g'))];
}

function questionHeadings(markdown: string) {
    const withoutCode = markdown.replace(/```[\s\S]*?```/g, (block) => block.replace(/[^\n]/g, ' '));
    const pattern = /^[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?(?:第[ \t]*\d+[ \t]*题|question[ \t]*\d+|q[ \t]*\.?[ \t]*\d+)(?:\*\*)?[^\r\n]*$/gim;
    return [...withoutCode.matchAll(pattern)];
}

function rangesOf(markdown: string, count: number) {
    const headings = questionHeadings(markdown);
    if (headings.length === count) {
        return headings.map((heading, index) => ({
            start: heading.index!,
            end: headings[index + 1]?.index ?? markdown.length,
        }));
    }
    if (count === 1 && !headings.length) return [{ start: 0, end: markdown.length }];
    throw new Error('question headings do not match objective answer count');
}

function previewOf(markdown: string, markerIndex: number) {
    return markdown.slice(0, markerIndex)
        .replace(/^\s*(?:#{1,6}\s*)?(?:\*\*)?来源：[\s\S]*?\*\*\s*/m, '')
        .replace(/```[\s\S]*?```/g, '代码片段')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '图片')
        .replace(/\{\{[\s\S]*?\}\}/g, '')
        .replace(/[`*_>#~]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 72);
}

/** Split a marked objective paper into question-sized Markdown documents. */
export function splitObjectiveQuestions(content: string, answers: Record<string, unknown>): ObjectiveQuestion[] {
    const locales = localesOf(content);
    const localeNames = Object.keys(locales);
    if (!localeNames.length) throw new Error('problem has no localized content');
    const referenceLocale = locales.zh ? 'zh' : localeNames[0];
    const reference = locales[referenceLocale];
    const markers = markersOf(reference);
    const answerKeys = Object.keys(answers || {});
    if (!markers.length || markers.length !== answerKeys.length) {
        throw new Error('objective markers do not match answer count');
    }
    const keys = markers.map((marker) => marker[2]);
    if (new Set(keys).size !== keys.length || keys.some((key) => !Object.hasOwn(answers, key))) {
        throw new Error('objective markers do not match answer keys');
    }
    const referenceRanges = rangesOf(reference, markers.length);
    const perLocale = new Map<string, { markdown: string, markers: RegExpMatchArray[], ranges: { start: number, end: number }[] }>();
    for (const locale of localeNames) {
        const markdown = locales[locale];
        const localeMarkers = markersOf(markdown);
        const ranges = rangesOf(markdown, markers.length);
        if (!localeMarkers.map((marker) => marker[2]).every((key, index) => key === keys[index])) {
            throw new Error(`${locale}: objective marker order differs from ${referenceLocale}`);
        }
        perLocale.set(locale, { markdown, markers: localeMarkers, ranges });
    }

    return referenceRanges.map(({ start, end }, index) => {
        const marker = markers[index];
        if (marker.index! < start || marker.index! >= end) throw new Error(`question ${index + 1} has no matching answer marker`);
        const questionContent: Record<string, string> = {};
        for (const [locale, parsed] of perLocale) {
            const range = parsed.ranges[index];
            const localMarker = parsed.markers[index];
            if (localMarker.index! < range.start || localMarker.index! >= range.end) {
                throw new Error(`${locale}: question ${index + 1} has no matching answer marker`);
            }
            const block = parsed.markdown.slice(range.start, range.end).trim();
            if (markersOf(block).length !== 1) throw new Error(`${locale}: question ${index + 1} must have one answer marker`);
            questionContent[locale] = block.replace(
                new RegExp(markerSource, 'g'),
                (_match, type: string, _key: string, options?: string) => `{{ ${type}(1)${options === undefined ? '' : `[${options}]`} }}`,
            );
        }
        return {
            number: index + 1,
            answerKey: marker[2],
            content: questionContent,
            preview: previewOf(reference.slice(start, end), marker.index! - start),
        };
    });
}
