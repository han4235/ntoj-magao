/* eslint-disable no-await-in-loop */
import { gesp1TheoryPaperNames, gesp1TheoryQuestionInventory, gesp1TheoryTopics } from '../data';

const DOMAIN_ID = 'system';
const SOURCE_TRAINING_ID = '6accb598d13c6e9317e283b1';
const COURSE_TITLE = 'GESP一级理论专项训练';

const topicCodes = Object.fromEntries(gesp1TheoryTopics.map((topic, index) => [topic.id, String(index + 1).padStart(2, '0')]));

function parseLocales(content: string) {
    try {
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, string>;
    } catch { /* content may be a single-language Markdown string */ }
    return { zh: content };
}

function splitQuestionSet(markdown: string, pid: string) {
    const headings = [...markdown.matchAll(/^[ \t]*(?:#{1,6}[ \t]*)?第[ \t]*(\d+)[ \t]*题[^\r\n]*$/gm)];
    const markers = [...markdown.matchAll(/\{\{\s*select\((\d+)\)\s*\}\}/g)];
    if (headings.length !== 25 || markers.length !== 25) {
        throw new Error(`${pid}: expected 25 numbered questions and objective markers, got ${headings.length}/${markers.length}`);
    }
    const questions = [];
    for (let index = 0; index < 25; index++) {
        const number = index + 1;
        const sectionNumber = number <= 15 ? number : number - 15;
        const heading = headings[index];
        const marker = markers[index];
        const headingNumber = +heading[1];
        if (![number, sectionNumber].includes(headingNumber) || +marker[1] !== number || marker.index < heading.index) {
            throw new Error(`${pid}: question ${number} does not align with its heading/answer marker`);
        }
        const end = headings[index + 1]?.index ?? markdown.length;
        let text = markdown.slice(heading.index, end).trim();
        text = text.replace(/^[ \t]*(?:#{1,6}[ \t]*)?(?:一|二|三|四|五|六|七|八|九|十|\d+)[、.．][^\r\n]*(?:单选|判断)[^\r\n]*\n+/gm, '');
        text = text.replace(new RegExp(`^([ \\t]*(?:#{1,6}[ \\t]*)?)第[ \\t]*${headingNumber}[ \\t]*题[ \\t]*`), '$1');
        text = text.replace(new RegExp(`\\{\\{\\s*select\\(${number}\\)\\s*\\}\\}`, 'g'), '{{ select(1) }}');
        if ([...text.matchAll(/\{\{\s*select\(\d+\)\s*\}\}/g)].length !== 1) {
            throw new Error(`${pid}: extracted question ${number} must contain exactly one objective marker`);
        }
        questions.push({ number, text });
    }
    return questions;
}

function sameArray(a: unknown, b: unknown) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]);
}

function hasConfigTestdata(problem: any) {
    return (problem?.data || []).some((file: any) => ['config.yaml', 'config.yml'].includes(String(file.name).toLowerCase()));
}

export async function run(api: any, options: { apply?: boolean } = {}) {
    const { ProblemModel, TrainingModel } = api;
    const yaml = require('js-yaml');
    const sourceCourse = await TrainingModel.get('system', new (require('mongodb').ObjectId)(SOURCE_TRAINING_ID));
    const sourceDocIds = [...new Set(sourceCourse.dag.flatMap((node: any) => node.pids.map(Number)))];
    const sourceDocs = await ProblemModel.getMulti(DOMAIN_ID, { docId: { $in: sourceDocIds } }, ProblemModel.PROJECTION_PUBLIC.concat('owner', 'config'))
        .toArray();
    const foundSourceDocIds = new Set(sourceDocs.map((doc: any) => Number(doc.docId)));
    const unresolvedSourceDocIds = sourceDocIds.filter((docId) => !foundSourceDocIds.has(docId));
    if (options.apply && unresolvedSourceDocIds.length) {
        throw new Error(`source course contains missing problem documents: ${unresolvedSourceDocIds.join(', ')}; refusing to import an incomplete inventory`);
    }
    const sourceByPid = new Map(sourceDocs.map((doc: any) => [doc.pid, doc]));
    const expectedSources = Object.keys(gesp1TheoryQuestionInventory).sort();
    const actualSources = [...sourceByPid.keys()].sort();
    if (JSON.stringify(expectedSources) !== JSON.stringify(actualSources)) {
        throw new Error(`source papers do not match inventory: ${actualSources.join(', ')}`);
    }

    const topicById = new Map(gesp1TheoryTopics.map((topic) => [topic.id, topic]));
    const topicCounters: Record<string, number> = {};
    const grouped = gesp1TheoryTopics.map((topic) => ({ ...topic, problems: [] as any[] }));
    const groupById = new Map(grouped.map((group) => [group.id, group]));
    const plan: any[] = [];

    for (const [sourcePid, inventory] of Object.entries(gesp1TheoryQuestionInventory)) {
        const source = sourceByPid.get(sourcePid) as any;
        const locales = parseLocales(source.content);
        const splitByLocale = new Map<string, { number: number, text: string }[]>();
        for (const [locale, markdown] of Object.entries(locales)) {
            if (typeof markdown !== 'string') throw new Error(`${sourcePid}: ${locale} content is not Markdown text`);
            splitByLocale.set(locale, splitQuestionSet(markdown, sourcePid));
        }
        const config = yaml.load(source.config || '{}');
        if (config.type !== 'objective' || Object.keys(config.answers || {}).length !== 25) {
            throw new Error(`${sourcePid}: expected 25 configured objective answers`);
        }
        if (source.html) throw new Error(`${sourcePid}: HTML source needs a separate extraction rule`);

        for (const [index, item] of inventory.entries()) {
            const number = index + 1;
            const topic = topicById.get(item.topic);
            if (!topic) throw new Error(`${sourcePid} #${number}: unknown topic ${item.topic}`);
            const answer = config.answers[String(number)];
            if (!Array.isArray(answer) || answer.length < 2) throw new Error(`${sourcePid} #${number}: answer key missing`);
            const questionTexts = Object.fromEntries([...splitByLocale].map(([locale, questions]) => [locale, questions[index].text]));
            topicCounters[item.topic] = (topicCounters[item.topic] || 0) + 1;
            const pid = `G1T${topicCodes[item.topic]}-Q${String(topicCounters[item.topic]).padStart(3, '0')}`;
            const paper = gesp1TheoryPaperNames[sourcePid];
            const sectionQuestion = number <= 15 ? `单选第${number}题` : `判断第${number - 15}题`;
            const sourceNote = `**来源：${paper}，原卷第${number}题（${sectionQuestion}）。**`;
            const content = Object.fromEntries([...splitByLocale].map(([locale, questions]) => [
                locale,
                `${sourceNote}\n\n${questions[index].text}`,
            ]));
            const title = `${item.title}（${paper}·第${number}题）`;
            const tags = [...new Set([
                'GESP一级',
                'GESP一级理论',
                topic.name,
                paper,
                sourcePid === 'H262' ? '模拟题' : '官方真题',
                number <= 15 ? '单选题' : '判断题',
            ])];
            const problemConfig = yaml.dump({ type: 'objective', answers: { '1': answer } }, { noRefs: true, lineWidth: -1 });
            const entry = {
                pid,
                sourcePid,
                sourceDocId: source.docId,
                number,
                title,
                content: JSON.stringify(content),
                config: problemConfig,
                tags,
                answer,
                sourceNote,
                questionTexts,
                topicId: item.topic,
                topicName: topic.name,
                difficulty: 1,
                owner: source.owner || sourceCourse.owner,
            };
            plan.push(entry);
            groupById.get(item.topic)!.problems.push(entry);
        }
    }

    const papers = grouped.map((topic) => {
        const firstQuestion = topic.problems[0];
        if (!firstQuestion) throw new Error(`${topic.id}: topic paper has no questions`);
        const locales = Object.keys(firstQuestion.questionTexts);
        const answers: Record<string, unknown> = {};
        const content: Record<string, string> = {};
        for (const [index, question] of topic.problems.entries()) {
            if (!sameArray(Object.keys(question.questionTexts), locales)) {
                throw new Error(`${topic.id}: questions have inconsistent language coverage`);
            }
            answers[String(index + 1)] = question.answer;
            for (const locale of locales) {
                const text = question.questionTexts[locale] as string;
                const markers = [...text.matchAll(/\{\{\s*select\(1\)\s*\}\}/g)];
                if (markers.length !== 1) throw new Error(`${topic.id} question ${index + 1}: expected one single-question answer marker`);
                const numberedQuestion = text.replace(/\{\{\s*select\(1\)\s*\}\}/, `{{ select(${index + 1}) }}`);
                content[locale] ||= '';
                content[locale] += `${content[locale] ? '\n\n---\n\n' : ''}### 第${index + 1}题\n\n${question.sourceNote}\n\n${numberedQuestion}`;
            }
        }
        const topicNumber = topicCodes[topic.id];
        const paperConfig = { type: 'objective', answers };
        const parsedPaperConfig = yaml.load(yaml.dump(paperConfig, { noRefs: true, lineWidth: -1 }));
        if (Object.keys(parsedPaperConfig.answers).length !== topic.problems.length) {
            throw new Error(`${topic.id}: combined paper answer count does not match its question count`);
        }
        for (const [index, question] of topic.problems.entries()) {
            if (JSON.stringify(parsedPaperConfig.answers[String(index + 1)]) !== JSON.stringify(question.answer)) {
                throw new Error(`${topic.id} question ${index + 1}: combined paper answer differs from its source answer`);
            }
        }
        return {
            pid: `G1T${topicNumber}-PAPER`,
            title: `GESP一级理论专项卷：${topic.name}`,
            content: JSON.stringify(content),
            config: yaml.dump(paperConfig, { noRefs: true, lineWidth: -1 }),
            tags: ['GESP一级', 'GESP一级理论', topic.name, '专项试卷', '单选题', '判断题'],
            topicId: topic.id,
            topicName: topic.name,
            questionCount: topic.problems.length,
            owner: firstQuestion.owner,
            difficulty: 1,
        };
    });

    const existingByPid = new Map<string, any>();
    for (const item of [...plan, ...papers]) {
        const existing = await ProblemModel.get(DOMAIN_ID, item.pid, ProblemModel.PROJECTION_PUBLIC.concat('owner', 'config'), true);
        if (existing) {
            if (existing.title !== item.title || existing.content !== item.content || existing.config !== item.config
                || !sameArray(existing.tag, item.tags)) {
                throw new Error(`${item.pid} already exists with different content; refusing to overwrite it`);
            }
            existingByPid.set(item.pid, existing);
        }
    }

    const existingCourses = await TrainingModel.getMulti(DOMAIN_ID, { title: COURSE_TITLE }).toArray();
    if (existingCourses.length > 1) throw new Error(`multiple courses named ${COURSE_TITLE} already exist`);
    const existingCourse = existingCourses[0];
    const expectedPaperDag = papers.map((paper, index) => ({
        title: grouped[index].name,
        pids: [existingByPid.get(paper.pid)?.docId],
    }));
    const expectedQuestionDag = grouped.map((group) => ({
        title: group.name,
        pids: group.problems.map((problem) => existingByPid.get(problem.pid)?.docId),
    }));
    const dagMatches = (actual: any[], expected: any[]) => actual.length === expected.length
        && actual.every((node: any, index: number) => node.title === expected[index].title
            && sameArray(node.pids, expected[index].pids));
    if (existingCourse) {
        if (papers.some((paper) => !existingByPid.has(paper.pid))) {
            throw new Error(`${COURSE_TITLE} exists but its generated topic papers are incomplete; refusing to overwrite it`);
        }
        const currentDag = existingCourse.dag || [];
        if (!dagMatches(currentDag, expectedPaperDag) && !dagMatches(currentDag, expectedQuestionDag)) {
            throw new Error(`${COURSE_TITLE} chapters do not match the generated topic papers or source questions; refusing to overwrite it`);
        }
    }

    const topicSummary = grouped.map((topic, index) => ({
        title: topic.name,
        count: topic.problems.length,
        paperPid: papers[index].pid,
    }));
    const report = {
        mode: options.apply ? 'apply' : 'dry-run',
        sourcePapers: expectedSources.length,
        unresolvedSourceDocIds,
        sourceQuestionAppearances: plan.length,
        existingGeneratedProblems: plan.filter((item) => existingByPid.has(item.pid)).length,
        newProblemsToCreate: plan.filter((item) => !existingByPid.has(item.pid)).length,
        existingTopicPapers: papers.filter((item) => existingByPid.has(item.pid)).length,
        newTopicPapersToCreate: papers.filter((item) => !existingByPid.has(item.pid)).length,
        testdataConfigsToAttach: [...plan, ...papers].filter((item) => !hasConfigTestdata(existingByPid.get(item.pid))).length,
        topicPapers: topicSummary,
        trainingCourse: COURSE_TITLE,
        existingTrainingCourse: !!existingCourse,
    };
    if (!options.apply) return report;

    const problemIds = new Map<string, number>();
    for (const item of [...plan, ...papers]) {
        const existing = existingByPid.get(item.pid);
        if (existing) {
            problemIds.set(item.pid, existing.docId);
            if (!hasConfigTestdata(existing)) {
                await ProblemModel.addTestdata(DOMAIN_ID, existing.docId, 'config.yaml', Buffer.from(item.config), item.owner);
            }
            continue;
        }
        const docId = await ProblemModel.add(
            DOMAIN_ID, item.pid, item.title, item.content, item.owner, item.tags,
            { difficulty: item.difficulty, hidden: false },
        );
        await ProblemModel.addTestdata(DOMAIN_ID, docId, 'config.yaml', Buffer.from(item.config), item.owner);
        problemIds.set(item.pid, docId);
    }

    for (const item of [...plan, ...papers]) {
        const stored = await ProblemModel.get(DOMAIN_ID, item.pid, ProblemModel.PROJECTION_PUBLIC, true);
        if (!stored || !hasConfigTestdata(stored) || stored.config !== item.config) {
            throw new Error(`${item.pid}: stored config.yaml does not match the source-derived objective answers`);
        }
    }

    const finalDag = grouped.map((group, index) => ({
        _id: index + 1,
        title: group.name,
        requireNids: [],
        pids: [problemIds.get(papers[index].pid)],
    }));
    let courseId: any;
    const description = `把 GESP 一级理论题目按 8 个知识专题组成独立试卷。每个专题卷包含本专题全部题目，标准答案同步自原始真题，共 ${plan.length} 道题。`;
    if (existingCourse) {
        courseId = existingCourse.docId;
        const currentDag = existingCourse.dag || [];
        if (!dagMatches(currentDag, expectedPaperDag) || existingCourse.description !== description) {
            await TrainingModel.edit(DOMAIN_ID, courseId, { dag: finalDag, description });
        }
    } else {
        courseId = await TrainingModel.add(
            DOMAIN_ID,
            COURSE_TITLE,
            '',
            sourceCourse.owner,
            finalDag,
            description,
            0,
        );
        await TrainingModel.edit(DOMAIN_ID, courseId, {
            dtoj: { direction: 'GESP', kind: '真题训练' },
        } as any);
    }
    const created = await TrainingModel.get(DOMAIN_ID, courseId);
    const actualPidCount = created.dag.reduce((sum: number, node: any) => sum + node.pids.length, 0);
    if (created.dag.length !== papers.length || actualPidCount !== papers.length) {
        throw new Error(`course saved with ${actualPidCount}/${papers.length} one-paper topic chapters`);
    }
    return {
        ...report,
        mode: 'applied',
        courseId: courseId.toString(),
        storedProblems: plan.length,
        storedTopicPapers: papers.length,
        storedCoursePapers: actualPidCount,
    };
}
