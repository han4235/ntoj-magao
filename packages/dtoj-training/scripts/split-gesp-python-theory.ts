/* eslint-disable no-await-in-loop */
const DOMAIN_ID = 'system';
const COURSE_KIND = 'GESP理论专项';

const levels = [
    {
        level: 1,
        stage: '入门',
        sourcePids: ['ait4ef191', 'ait14f061', 'ait022218', 'ait574ef0', 'ait904ffe', 'aitb11cfd', 'ait2e1652'],
        topics: [
            '计算机基础与开发环境', 'Python语法与变量', '输入输出与数据类型', '运算符与表达式',
            '条件判断与布尔逻辑', '循环结构与程序跟踪', '数值处理与基础算法', 'Turtle指令与图形绘制',
        ],
        maps: [
            '1 1 3 4 4 3 3 3 5 7 6 6 8 8 8 1 4 3 6 2 6 4 2 8 8',
            '1 1 2 4 4 4 3 3 5 6 7 6 8 8 8 1 7 6 6 6 6 6 3 8 8',
            '1 6 3 4 4 3 7 7 7 6 7 7 8 8 8 1 4 6 6 6 6 6 3 8 8',
            '1 2 2 4 2 3 7 6 6 6 7 7 8 8 8 1 4 6 6 6 7 7 7 8 8',
            '1 1 2 4 2 3 5 6 7 6 7 7 8 8 8 1 4 6 7 6 7 7 3 8 8',
            '1 1 3 4 2 3 5 6 7 6 7 6 8 8 8 1 7 6 7 7 6 4 3 8 8',
            '1 1 3 4 3 4 5 6 6 6 6 7 8 8 8 3 7 6 5 7 4 7 7 8 8',
        ],
    },
    {
        level: 2,
        stage: '基础',
        sourcePids: ['ait85fe9d', 'ait3ed925', 'ait301c55', 'ait96bd85', 'ait5d1097', 'aitc3829c', 'aitd6fb74'],
        topics: [
            '计算机基础与流程图', '变量、类型与输入输出', '运算符与表达式', '条件判断与布尔逻辑',
            '循环控制与程序跟踪', '嵌套循环与图形输出', '数字处理与数论', '综合枚举与数据统计',
        ],
        maps: [
            '1 1 3 3 4 5 5 5 6 4 7 6 7 8 6 1 3 3 3 2 5 5 6 5 6',
            '1 1 3 7 7 7 5 6 5 5 6 4 7 7 6 1 7 2 3 2 4 5 6 5 6',
            '1 1 2 7 3 7 5 6 6 7 5 8 7 6 6 1 7 4 3 3 4 5 6 7 6',
            '1 1 2 7 2 7 5 6 6 5 5 6 7 6 8 1 3 3 5 7 3 7 7 6 6',
            '1 1 2 3 3 6 5 6 6 5 5 6 8 6 8 1 3 3 5 5 5 7 6 6 6',
            '1 1 2 3 3 6 5 5 5 6 5 6 8 6 8 1 3 3 5 8 5 6 6 7 6',
            '1 1 3 3 4 5 6 5 5 7 6 6 6 8 8 1 3 3 7 5 5 7 6 8 7',
        ],
    },
    {
        level: 3,
        stage: '进阶',
        sourcePids: ['aita21454', 'ait2dd28e', 'ait9d0bb1', 'ait493486', 'ait9d0277', 'ait97dbac'],
        topics: [
            '计算机基础与流程图', '进制表示与位运算', '列表与数组操作', '元组与解包',
            '字典与集合', '字符串处理', '推导式与迭代器', '枚举与综合算法',
        ],
        maps: [
            '1 1 2 3 3 4 4 5 7 6 6 5 5 6 8 1 2 5 2 5 5 8 3 6 7',
            '1 1 2 3 3 4 4 5 7 6 6 5 5 6 6 1 2 2 8 3 5 4 5 6 5',
            '1 1 2 2 3 7 3 5 5 6 6 4 4 7 5 1 2 2 3 5 6 4 5 6 8',
            '1 1 2 2 3 3 7 7 4 5 5 6 5 5 8 1 2 2 2 3 4 5 6 5 6',
            '1 1 2 2 2 3 4 5 6 5 5 8 7 3 6 1 2 2 3 4 7 6 5 5 8',
            '1 1 2 2 2 3 3 4 5 6 7 4 8 6 3 1 2 2 3 3 7 5 6 5 5',
        ],
    },
];

function parseLocales(content: string) {
    try {
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, string>;
    } catch { /* content may be a single-language Markdown string */ }
    return { zh: content };
}

function splitQuestionSet(markdown: string, pid: string) {
    const footer = markdown.match(/\n+## 其他原卷图片附件[ \t]*\n+([\s\S]*)$/);
    if (footer) {
        const refs = extractFileRefs(footer[1]);
        const withoutImages = footer[1].replace(/!\[[^\]]*\]\(file:\/\/[^)]+\)/g, '').trim();
        if (refs.length !== 1 || refs[0] !== 'exam-p001-img01.png' || withoutImages) {
            throw new Error(`${pid}: unexpected unassigned image footer; refusing to discard it`);
        }
        markdown = markdown.slice(0, footer.index);
    }
    const headings = [...markdown.matchAll(/^[ \t]*(?:#{1,6}[ \t]*)?第[ \t]*(\d+)[ \t]*题[^\r\n]*$/gm)];
    const markers = [...markdown.matchAll(/\{\{\s*select\((\d+)\)\s*\}\}/g)];
    if (headings.length !== 25 || markers.length !== 25) {
        throw new Error(`${pid}: expected 25 question headings and objective markers, got ${headings.length}/${markers.length}`);
    }
    return headings.map((heading, index) => {
        const sourceNumber = index < 15 ? index + 1 : index - 14;
        const markerNumber = index + 1;
        if (+heading[1] !== sourceNumber || +markers[index][1] !== markerNumber || markers[index].index < heading.index) {
            throw new Error(`${pid}: question ${markerNumber} does not align with its heading and answer marker`);
        }
        const end = headings[index + 1]?.index ?? markdown.length;
        let text = markdown.slice(heading.index, end).trim();
        text = text.replace(/^[ \t]*(?:#{1,6}[ \t]*)?(?:一|二|三|四|五|六|七|八|九|十|\d+)[、.．][^\r\n]*(?:单选|判断)[^\r\n]*\n+/gm, '');
        text = text.replace(new RegExp(`^([ \\t]*(?:#{1,6}[ \\t]*)?)第[ \\t]*${sourceNumber}[ \\t]*题[ \\t]*第[ \\t]*${sourceNumber}[ \\t]*题[ \\t]*`), '$1');
        text = text.replace(new RegExp(`^([ \\t]*(?:#{1,6}[ \\t]*)?)第[ \\t]*${sourceNumber}[ \\t]*题[ \\t]*`), '$1');
        text = text.replace(new RegExp(`\\{\\{\\s*select\\(${markerNumber}\\)\\s*\\}\\}`, 'g'), '{{ select(1) }}');
        if ([...text.matchAll(/\{\{\s*select\(\d+\)\s*\}\}/g)].length !== 1) {
            throw new Error(`${pid} question ${markerNumber}: expected exactly one objective marker`);
        }
        return { sourceNumber, markerNumber, text };
    });
}

function fixKnownImageText(pid: string, number: number, text: string) {
    if (pid === 'ait4ef191' && number === 15) {
        const names = ['exam-p004-img05.jpg', 'exam-p005-img01.jpg', 'exam-p005-img02.jpg', 'exam-p005-img03.jpg'];
        for (const name of names) {
            if (!text.includes(`file://${name}`)) throw new Error(`${pid} #${number}: source option image ${name} is missing`);
            text = text.replace(new RegExp(`\\n*!\\[[^\\]]*\\]\\(file://${name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\)`, 'g'), '');
        }
        text = text.replace(/\+\s+`待人工核对：原卷图形选项 ([A-D])`/g, (_match, option) => (
            `+ ![选项${option}](file://${names[option.charCodeAt(0) - 65]})`
        ));
        if (/待人工核对/.test(text)) throw new Error(`${pid} #${number}: unresolved option image placeholder remains`);
    }
    const fixes: Record<string, Record<number, Array<[string, string]>>> = {
        aita21454: { 22: [['【待人工核对：PDF图片】', '1³ + 5³ + 3³']] },
        ait9d0277: {
            3: [['【待人工核对：PDF图片】', '16']],
            5: [['【待人工核对：PDF图片】', '5'], ['【待人工核对：PDF图片】', '0']],
            12: [
                ['【待人工核对：PDF图片】', '1'], ['【待人工核对：PDF图片】', '2'],
                ['【待人工核对：PDF图片】', '5'], ['【待人工核对：PDF图片】', '10'],
                ['【待人工核对：PDF图片】', '5'],
            ],
        },
    };
    for (const [before, after] of fixes[pid]?.[number] || []) {
        if (!text.includes(before)) throw new Error(`${pid} #${number}: expected source placeholder ${before}; got ${text.slice(0, 240)}`);
        text = text.replace(before, after);
    }
    if (/待人工核对/.test(text)) throw new Error(`${pid} #${number}: unresolved OCR placeholder remains`);
    return text;
}

function sameArray(a: unknown, b: unknown) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]);
}

function hasConfigFile(problem: any) {
    return (problem?.data || []).some((file: any) => ['config.yaml', 'config.yml'].includes(String(file.name).toLowerCase()));
}

function normalizedLegacyFooter(content: string) {
    const locales = parseLocales(content);
    let removed = false;
    const normalized = Object.fromEntries(Object.entries(locales).map(([locale, markdown]) => {
        if (typeof markdown !== 'string') return [locale, markdown];
        let next = markdown.replace(/\n{1,2}## 其他原卷图片附件[ \t]*\n+(?:!\[[^\]]*\]\(file:\/\/GPY[123]-[^)\s]+-exam-p001-img01\.png\)[ \t]*\n?)+/g, '');
        if (next !== markdown) {
            removed = true;
            // The old merged paper inserted the footer inside the final source
            // question. Once removed, restore the normal spacing before the
            // next generated question separator.
            next = next.replace(/\n+---\n\n(?=### 第\d+题)/g, '\n\n---\n\n');
        }
        return [locale, next];
    }));
    return { content: JSON.stringify(normalized), removed };
}

function sameObjectiveAnswers(yaml: any, current: string, expected: string) {
    try {
        const actual = yaml.load(current || '{}');
        const target = yaml.load(expected || '{}');
        return actual.type === 'objective' && target.type === 'objective'
            && JSON.stringify(actual.answers || {}) === JSON.stringify(target.answers || {});
    } catch { return false; }
}

function sourceDate(source: any) {
    const raw = (source.tag || []).find((tag: string) => /\d{4}年\d{1,2}月/.test(tag)) || source.title;
    const match = String(raw).match(/(\d{4})年\s*(\d{1,2})\s*月/);
    if (!match) throw new Error(`${source.pid}: source exam month is missing`);
    return `${match[1]}年${match[2].padStart(2, '0')}月`;
}

function stemTitle(text: string, number: number) {
    const line = text.split(/\r?\n/).map((item) => item.trim())
        .find((item) => item && !item.startsWith('```') && !item.startsWith('{{') && !item.startsWith('+') && !item.startsWith('!['));
    const value = (line || `第${number}题`).replace(/^#+\s*/, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
    return value.length > 64 ? `${value.slice(0, 63)}…` : value;
}

function extractFileRefs(text: string) {
    const refs = [...text.matchAll(/file:\/\/([^\s)\\"]+)/g)].map((match) => {
        try { return decodeURIComponent(match[1].split(/[?#]/, 1)[0]).replace(/^\/+/, ''); } catch { return ''; }
    }).filter(Boolean);
    return [...new Set(refs)];
}

function rewriteFileRefs(text: string, rename: Map<string, string>) {
    return text.replace(/file:\/\/([^\s)\\"]+)/g, (whole, rawName: string) => {
        let name = rawName;
        try { name = decodeURIComponent(rawName.split(/[?#]/, 1)[0]).replace(/^\/+/, ''); } catch { return whole; }
        const target = rename.get(name);
        return target ? `file://${target}` : whole;
    });
}

function yamlConfig(yaml: any, answers: Record<string, unknown>, files: string[]) {
    return yaml.dump({
        type: 'objective',
        answers,
        ...(files.length ? { user_extra_files: files, judge_extra_files: files } : {}),
    }, { noRefs: true, lineWidth: -1 });
}

export async function run(api: any, options: { apply?: boolean, allowKnownFooterCleanup?: boolean } = {}) {
    const { ProblemModel, TrainingModel, DomainModel, StorageModel } = api;
    const yaml = require('js-yaml');
    const sourcePids = levels.flatMap((level) => level.sourcePids);
    if (new Set(sourcePids).size !== sourcePids.length || sourcePids.length !== 20) {
        throw new Error('source inventory must contain 20 distinct theory papers');
    }
    for (const level of levels) {
        if (level.maps.length !== level.sourcePids.length || level.topics.length !== 8) {
            throw new Error(`level ${level.level}: topic/source inventory is inconsistent`);
        }
        for (const [index, mapping] of level.maps.entries()) {
            const codes = mapping.trim().split(/\s+/).map(Number);
            if (codes.length !== 25 || codes.some((code) => code < 1 || code > level.topics.length)) {
                throw new Error(`${level.sourcePids[index]}: expected 25 valid topic assignments`);
            }
        }
    }
    const sourceDocs = await ProblemModel.getMulti(
        DOMAIN_ID, { pid: { $in: sourcePids } },
        ProblemModel.PROJECTION_PUBLIC.concat('owner', 'data', 'additional_file'), true,
    ).toArray();
    const sourceByPid = new Map(sourceDocs.map((doc: any) => [doc.pid, doc]));
    const missingPids = sourcePids.filter((pid) => !sourceByPid.has(pid));
    if (missingPids.length) throw new Error(`source theory papers are missing: ${missingPids.join(', ')}`);

    const questionItems: any[] = [];
    const topicGroups: any[] = [];
    const expectedImageCopies = new Map<string, { sourcePath: string, targetName: string }>();
    const topicCounts: any[] = [];

    for (const level of levels) {
        const groups = level.topics.map((name, index) => ({ id: index + 1, name, problems: [] as any[] }));
        const groupById = new Map(groups.map((group) => [group.id, group]));
        const counters = new Array(level.topics.length).fill(0);
        const perSource: any[] = [];
        for (const [sourceIndex, pid] of level.sourcePids.entries()) {
            const source = sourceByPid.get(pid) as any;
            if (source.html) throw new Error(`${pid}: HTML content requires a separate question extraction rule`);
            const locales = parseLocales(source.content);
            const splitByLocale = new Map<string, any[]>();
            for (const [locale, markdown] of Object.entries(locales)) {
                if (typeof markdown !== 'string') throw new Error(`${pid}: ${locale} content is not Markdown text`);
                splitByLocale.set(locale, splitQuestionSet(markdown, pid));
            }
            const config = yaml.load(source.config || '{}');
            if (config.type !== 'objective' || !config.answers || Object.keys(config.answers).length !== 25) {
                throw new Error(`${pid}: expected 25 configured objective answers`);
            }
            const sourceFiles = new Set((source.additional_file || []).map((file: any) => file.name));
            const date = sourceDate(source);
            const map = level.maps[sourceIndex].trim().split(/\s+/).map(Number);
            for (let index = 0; index < 25; index++) {
                const number = index + 1;
                const sourceNumber = index < 15 ? index + 1 : index - 14;
                const topicId = map[index];
                const answer = config.answers[String(number)];
                if (!Array.isArray(answer) || answer.length < 2) throw new Error(`${pid} #${number}: answer key missing`);
                const rawTexts = Object.fromEntries([...splitByLocale].map(([locale, questions]) => [locale, questions[index].text]));
                const correctedTexts = Object.fromEntries(Object.entries(rawTexts).map(([locale, text]) => [
                    locale, fixKnownImageText(pid, number, text as string),
                ]));
                const originalRefs = [...new Set(Object.values(correctedTexts).flatMap((text) => extractFileRefs(text as string)))];
                for (const name of originalRefs) {
                    if (!sourceFiles.has(name)) throw new Error(`${pid} #${number}: image ${name} is not an attached source file`);
                    const sourcePath = `problem/${DOMAIN_ID}/${source.docId}/additional_file/${name}`;
                    if (!await StorageModel.exists(sourcePath)) throw new Error(`${pid} #${number}: attached image is missing from storage: ${name}`);
                }
                const rename = new Map(originalRefs.map((name) => [name, `GPY${level.level}-${pid}-${name}`]));
                const questionTexts = Object.fromEntries(Object.entries(correctedTexts).map(([locale, text]) => [
                    locale, rewriteFileRefs(text as string, rename),
                ]));
                const targetFiles = [...rename.values()];
                const itemTopic = groupById.get(topicId)!;
                const owner = source.owner || 3;
                const section = number <= 15 ? `单选第${number}题` : `判断第${number - 15}题`;
                const sourceNote = `**来源：GESP Python ${level.level} 级 ${date} 理论卷，原卷第 ${sourceNumber} 题（${section}）。**`;
                const content = Object.fromEntries(Object.entries(questionTexts).map(([locale, text]) => [locale, `${sourceNote}\n\n${text}`]));
                const topicQuestionNumber = ++counters[topicId - 1];
                const topicCode = String(topicId).padStart(2, '0');
                const item = {
                    pid: `GPY${level.level}T${topicCode}-Q${String(topicQuestionNumber).padStart(3, '0')}`,
                    title: `${stemTitle(Object.values(correctedTexts)[0] as string, sourceNumber)}（${date}·第${sourceNumber}题）`,
                    content: JSON.stringify(content),
                    answer,
                    config: yamlConfig(yaml, { '1': answer }, targetFiles),
                    tags: [...new Set([
                        'GESP', `GESP Python ${level.level}级`, '理论专项', itemTopic.name, date,
                        number <= 15 ? '单选题' : '判断题', '官方真题',
                    ])],
                    owner,
                    difficulty: 1,
                    sourcePid: pid,
                    sourceDocId: source.docId,
                    sourceNumber,
                    topicId,
                    topicName: itemTopic.name,
                    level: level.level,
                    date,
                    sourceNote,
                    questionTexts,
                    targetFiles,
                };
                for (const [originalName, targetName] of rename) {
                    expectedImageCopies.set(`${item.pid}:${targetName}`, {
                        sourcePath: `problem/${DOMAIN_ID}/${source.docId}/additional_file/${originalName}`,
                        targetName,
                    });
                }
                questionItems.push(item);
                itemTopic.problems.push(item);
            }
            perSource.push({ pid, date, count: 25 });
        }
        groups.forEach((group) => {
            if (!group.problems.length) throw new Error(`GESP Python ${level.level} ${group.name}: no questions assigned`);
            topicGroups.push({ ...group, level: level.level, stage: level.stage });
        });
        topicCounts.push({ level: level.level, sourcePapers: level.sourcePids.length, sourceQuestions: perSource.reduce((sum, source) => sum + source.count, 0), sources: perSource,
            topics: groups.map((group) => ({ name: group.name, count: group.problems.length })) });
    }

    const papers = topicGroups.map((group) => {
        const locales = Object.keys(group.problems[0].questionTexts);
        const answers: Record<string, unknown> = {};
        const content: Record<string, string> = {};
        const allFiles = new Set<string>();
        for (const [index, question] of group.problems.entries()) {
            if (!sameArray(Object.keys(question.questionTexts), locales)) throw new Error(`${question.pid}: inconsistent locale coverage`);
            answers[String(index + 1)] = question.answer;
            question.targetFiles.forEach((file: string) => allFiles.add(file));
            for (const locale of locales) {
                const text = question.questionTexts[locale] as string;
                if ([...text.matchAll(/\{\{\s*select\(1\)\s*\}\}/g)].length !== 1) {
                    throw new Error(`${question.pid}: expected one single-question answer marker`);
                }
                const numbered = text.replace(/\{\{\s*select\(1\)\s*\}\}/, `{{ select(${index + 1}) }}`);
                content[locale] ||= '';
                content[locale] += `${content[locale] ? '\n\n---\n\n' : ''}### 第${index + 1}题\n\n${numbered}`;
            }
        }
        const config = yamlConfig(yaml, answers, [...allFiles]);
        const parsed = yaml.load(config);
        if (Object.keys(parsed.answers).length !== group.problems.length) throw new Error(`${group.name}: answer/question count mismatch`);
        for (const [index, question] of group.problems.entries()) {
            if (JSON.stringify(parsed.answers[String(index + 1)]) !== JSON.stringify(question.answer)) {
                throw new Error(`${question.pid}: topic paper answer does not match source answer`);
            }
        }
        const topicCode = String(group.id).padStart(2, '0');
        const paper = {
            pid: `GPY${group.level}T${topicCode}-PAPER`,
            title: `GESP Python ${group.level}级理论专项卷：${group.name}`,
            content: JSON.stringify(content),
            config,
            tags: [...new Set(['GESP', `GESP Python ${group.level}级`, '理论专项', group.name, '专项试卷', '单选题', '判断题'])],
            owner: group.problems[0].owner,
            difficulty: 1,
            level: group.level,
            topicId: group.id,
            topicName: group.name,
            questionCount: group.problems.length,
            imageFiles: [...allFiles],
        };
        for (const targetName of paper.imageFiles) {
            const sourceEntry = [...expectedImageCopies.entries()].find(([key]) => key.endsWith(`:${targetName}`))?.[1];
            if (!sourceEntry) throw new Error(`${paper.pid}: no source attachment mapped to ${targetName}`);
            expectedImageCopies.set(`${paper.pid}:${targetName}`, sourceEntry);
        }
        return paper;
    });

    const allProblems = [...questionItems, ...papers];
    const existingDocs = await ProblemModel.getMulti(
        DOMAIN_ID, { pid: { $in: allProblems.map((item) => item.pid) } },
        ProblemModel.PROJECTION_PUBLIC.concat('owner', 'data', 'additional_file'), true,
    ).toArray();
    const existingByPid = new Map(existingDocs.map((doc: any) => [doc.pid, doc]));
    const footerCleanupPids = new Set<string>();
    for (const item of allProblems) {
        const existing = existingByPid.get(item.pid) as any;
        if (!existing) continue;
        const sameTitleAndTags = existing.title === item.title && sameArray(existing.tag || [], item.tags);
        const isExact = sameTitleAndTags && existing.content === item.content && (!existing.config || existing.config === item.config);
        const normalized = normalizedLegacyFooter(existing.content || '');
        const knownFooterOnlyChange = options.allowKnownFooterCleanup && sameTitleAndTags && normalized.removed
            && normalized.content === item.content && sameObjectiveAnswers(yaml, existing.config, item.config);
        if (knownFooterOnlyChange) footerCleanupPids.add(item.pid);
        if (!isExact && !knownFooterOnlyChange) {
            const cleanMatches = normalized.content === item.content;
            const expectedText = parseLocales(item.content).zh || '';
            const actualText = parseLocales(normalized.content).zh || '';
            let diff = 0;
            while (diff < actualText.length && diff < expectedText.length && actualText[diff] === expectedText[diff]) diff++;
            throw new Error(`${item.pid} already exists with different content; footerRemoved=${normalized.removed}, cleanMatches=${cleanMatches}, answersMatch=${sameObjectiveAnswers(yaml, existing.config, item.config)}, firstDiff=${JSON.stringify({ actual: actualText.slice(Math.max(0, diff - 80), diff + 160), expected: expectedText.slice(Math.max(0, diff - 80), diff + 160) })}`);
        }
    }

    const courseSpecs = levels.map((level) => ({
        title: `GESP Python ${level.level}级理论专项`,
        level: level.level,
        stage: level.stage,
        topics: topicGroups.filter((group) => group.level === level.level),
    }));
    const existingCourses = await TrainingModel.getMulti(DOMAIN_ID, { title: { $in: courseSpecs.map((item) => item.title) } }).toArray();
    const coursesByTitle = new Map(existingCourses.map((course: any) => [course.title, course]));
    if (new Set(existingCourses.map((course: any) => course.title)).size !== existingCourses.length) {
        throw new Error('multiple existing courses share a GESP Python theory title');
    }
    const targetDocIdByPid = new Map(allProblems.map((item) => [item.pid, (existingByPid.get(item.pid) as any)?.docId]));
    for (const spec of courseSpecs) {
        const course = coursesByTitle.get(spec.title) as any;
        if (!course) continue;
        const expected = spec.topics.map((topic) => ({ title: topic.name, pids: [targetDocIdByPid.get(`GPY${spec.level}T${String(topic.id).padStart(2, '0')}-PAPER`)] }));
        const actual = course.dag || [];
        if (expected.some((node) => !node.pids[0]) || actual.length !== expected.length
            || actual.some((node: any, index: number) => node.title !== expected[index].title || !sameArray(node.pids, expected[index].pids))) {
            throw new Error(`${spec.title} already exists with a different chapter structure; refusing to overwrite it`);
        }
    }

    for (const { sourcePath, targetName } of expectedImageCopies.values()) {
        if (!await StorageModel.exists(sourcePath)) throw new Error(`source image is missing from storage: ${sourcePath}`);
    }
    const domain = await DomainModel.get(DOMAIN_ID);
    const currentKinds = domain?.dtojTraining?.pythonKinds || [];
    const plan = {
        mode: options.apply ? 'apply' : 'dry-run',
        sourcePaperCount: sourcePids.length,
        sourceQuestionAppearances: questionItems.length,
        independentQuestions: questionItems.length,
        topicPapers: papers.length,
        expectedImageFiles: expectedImageCopies.size,
        existingGeneratedProblems: allProblems.filter((item) => existingByPid.has(item.pid)).length,
        newProblemsToCreate: allProblems.filter((item) => !existingByPid.has(item.pid)).length,
        missingConfigFilesToAttach: allProblems.filter((item) => !hasConfigFile(existingByPid.get(item.pid))).length,
        courses: courseSpecs.map((spec) => ({ title: spec.title, level: spec.level, stage: spec.stage, chapters: spec.topics.length })),
        newCourseTheme: !currentKinds.includes(COURSE_KIND),
        knownFooterCleanup: footerCleanupPids.size,
        topicCounts,
    };
    if (!options.apply) return plan;

    const docIdByPid = new Map<string, number>();
    for (const item of allProblems) {
        let existing = existingByPid.get(item.pid) as any;
        let docId: number;
        if (existing) {
            docId = existing.docId;
            if (!hasConfigFile(existing) || existing.config !== item.config) {
                await ProblemModel.addTestdata(DOMAIN_ID, docId, 'config.yaml', Buffer.from(item.config), item.owner);
            }
            if (existing.content !== item.content || existing.config !== item.config) {
                if (!footerCleanupPids.has(item.pid)) throw new Error(`${item.pid}: unexpected update requested`);
                await ProblemModel.edit(DOMAIN_ID, docId, { content: item.content, config: item.config });
                existing = await ProblemModel.get(DOMAIN_ID, docId, ProblemModel.PROJECTION_PUBLIC.concat('data', 'additional_file'), true);
            }
        } else {
            docId = await ProblemModel.add(DOMAIN_ID, item.pid, item.title, item.content, item.owner, item.tags, { difficulty: item.difficulty, hidden: false });
            await ProblemModel.addTestdata(DOMAIN_ID, docId, 'config.yaml', Buffer.from(item.config), item.owner);
            await ProblemModel.edit(DOMAIN_ID, docId, { config: item.config });
            existing = await ProblemModel.get(DOMAIN_ID, docId, ProblemModel.PROJECTION_PUBLIC.concat('data', 'additional_file'), true);
        }
        docIdByPid.set(item.pid, docId);
        const targetFiles = 'targetFiles' in item ? item.targetFiles : item.imageFiles;
        const targetSet = new Set(targetFiles as string[]);
        const obsoleteFiles = (existing?.additional_file || []).map((file: any) => file.name)
            .filter((name: string) => name.startsWith(`GPY${item.level}-`) && !targetSet.has(name));
        if (obsoleteFiles.length) await ProblemModel.delAdditionalFile(DOMAIN_ID, docId, obsoleteFiles, item.owner);
        for (const targetName of targetFiles as string[]) {
            const entry = [...expectedImageCopies.entries()].find(([key]) => key.endsWith(`:${targetName}`))?.[1];
            if (!entry) throw new Error(`${item.pid}: no source attachment mapped to ${targetName}`);
            const targetPath = `problem/${DOMAIN_ID}/${docId}/additional_file/${targetName}`;
            if (!await StorageModel.exists(targetPath)) await StorageModel.copy(entry.sourcePath, targetPath);
            const latest = await ProblemModel.get(DOMAIN_ID, docId, ProblemModel.PROJECTION_PUBLIC.concat('additional_file'), true);
            if (!(latest.additional_file || []).some((file: any) => file.name === targetName)) {
                await ProblemModel.addAdditionalFile(DOMAIN_ID, docId, targetName, '', item.owner, true);
            }
        }
    }

    for (const item of allProblems) {
        const stored = await ProblemModel.get(DOMAIN_ID, docIdByPid.get(item.pid), ProblemModel.PROJECTION_PUBLIC.concat('data', 'additional_file'), true);
        if (!stored || !hasConfigFile(stored) || stored.config !== item.config || stored.content !== item.content) {
            throw new Error(`${item.pid}: stored content or config.yaml failed verification`);
        }
        const refs = extractFileRefs(item.content);
        const attached = new Set((stored.additional_file || []).map((file: any) => file.name));
        const missing = refs.filter((name) => !attached.has(name));
        if (missing.length) throw new Error(`${item.pid}: image references are missing from additional files: ${missing.join(', ')}`);
    }

    const domainKinds = domain?.dtojTraining?.pythonKinds || [];
    if (!domainKinds.includes(COURSE_KIND)) {
        await DomainModel.edit(DOMAIN_ID, { dtojTraining: { ...(domain?.dtojTraining || {}), pythonKinds: [...domainKinds, COURSE_KIND] } } as any);
    }
    const courseIds: Record<number, string> = {};
    for (const spec of courseSpecs) {
        const dag = spec.topics.map((topic, index) => ({
            _id: index + 1,
            title: topic.name,
            requireNids: [],
            pids: [docIdByPid.get(`GPY${spec.level}T${String(topic.id).padStart(2, '0')}-PAPER`)],
        }));
        const questionCount = topicGroups.filter((group) => group.level === spec.level).reduce((sum, group) => sum + group.problems.length, 0);
        const description = `按 8 个知识专题整理 GESP Python ${spec.level} 级理论真题。每章一张客观题专项卷，题目和答案保留原卷场次、题号及插图，共 ${questionCount} 道。`;
        const existing = coursesByTitle.get(spec.title) as any;
        let courseId: any;
        if (existing) {
            courseId = existing.docId;
            await TrainingModel.edit(DOMAIN_ID, courseId, {
                dag,
                description,
                dtoj: { ...(existing.dtoj || {}), language: 'python', direction: spec.stage, kind: COURSE_KIND, pythonTask: 'comprehensive' },
            } as any);
        } else {
            courseId = await TrainingModel.add(DOMAIN_ID, spec.title, '', 3, dag, description, 0);
            await TrainingModel.edit(DOMAIN_ID, courseId, {
                dtoj: { language: 'python', direction: spec.stage, kind: COURSE_KIND, pythonTask: 'comprehensive' },
            } as any);
        }
        const saved = await TrainingModel.get(DOMAIN_ID, courseId);
        const paperCount = saved.dag.reduce((sum: number, node: any) => sum + node.pids.length, 0);
        if (saved.dag.length !== 8 || paperCount !== 8 || saved.dtoj?.kind !== COURSE_KIND || saved.dtoj?.language !== 'python') {
            throw new Error(`${spec.title}: saved course metadata or chapter count is incorrect`);
        }
        courseIds[spec.level] = courseId.toString();
    }
    return { ...plan, mode: 'applied', courseIds, storedIndependentQuestions: questionItems.length, storedTopicPapers: papers.length };
}
