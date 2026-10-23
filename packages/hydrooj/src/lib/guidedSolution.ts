import { STATUS } from '@hydrooj/common';

export interface GuidedSolutionSection {
    id: string;
    heading: string;
    level: number;
    content: string;
}

export interface GuidedSolutionStage {
    title: string;
    requiredScore: number;
    sectionIds: string[];
}

export interface GuidedSolutionConfig {
    sourceSolutionId: string;
    analysisSectionIds: string[];
    stages: GuidedSolutionStage[];
    /** Retained only so existing manually authored configurations keep their access gate during migration. */
    analysis?: string;
}

export interface GuidedSolutionView {
    analysis: string;
    bestScore: number;
    hasAttempt: boolean;
    teacherPreview: boolean;
    unlockedCount: number;
    stages: {
        title: string;
        requiredScore: number;
        unlocked: boolean;
        content?: string;
    }[];
}

const MAX_STAGES = 8;

export function parseSolutionSections(markdown: string): GuidedSolutionSection[] {
    const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
    const headings: { index: number, level: number, heading: string, id: string }[] = [];
    const occurrences = new Map<string, number>();
    let fence = '';

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const fenceMatch = line.match(/^ *(`{3,}|~{3,})/);
        if (fenceMatch) {
            const marker = fenceMatch[1][0];
            if (!fence) fence = marker;
            else if (fence === marker) fence = '';
            continue;
        }
        if (fence) continue;
        const match = line.match(/^ {0,3}(#{1,6})[ \t]/);
        if (!match) continue;
        const heading = line.slice(match[0].length).trim().replace(/[ \t]+#+[ \t]*$/, '');
        if (!heading) continue;
        const level = match[1].length;
        const slug = heading.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'section';
        const key = `${level}-${slug}`;
        const occurrence = (occurrences.get(key) || 0) + 1;
        occurrences.set(key, occurrence);
        headings.push({ index, level, heading, id: `${key}-${occurrence}` });
    }

    return headings.map((item, position) => {
        const next = headings[position + 1];
        const body = lines.slice(item.index + 1, next?.index ?? lines.length).join('\n').trim();
        return {
            id: item.id,
            heading: item.heading,
            level: item.level,
            content: `${'#'.repeat(item.level)} ${item.heading}${body ? `\n\n${body}` : ''}`,
        };
    });
}

function parseSectionIds(value: string, stageIndex?: number): string[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(value || '[]');
    } catch {
        throw new Error(stageIndex ? `第 ${stageIndex} 阶段的题解章节数据无效` : '题目分析章节数据无效');
    }
    if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== 'string')) {
        throw new Error(stageIndex ? `第 ${stageIndex} 阶段的题解章节数据无效` : '题目分析章节数据无效');
    }
    return [...new Set(parsed as string[])];
}

export function parseGuidedSolutionForm(
    sourceSolutionId = '',
    analysisSectionValue = '[]',
    titleValues: string[] = [],
    scoreValues: string[] = [],
    stageSectionValues: string[] = [],
    availableSectionIds: Set<string> = new Set(),
): GuidedSolutionConfig | null {
    if (titleValues.length !== scoreValues.length || titleValues.length !== stageSectionValues.length) {
        throw new Error('阶段信息不完整，请重新检查各阶段的标题、分数和题解章节');
    }
    const analysisSectionIds = parseSectionIds(analysisSectionValue);
    const stages: GuidedSolutionStage[] = [];
    const usedSections = new Set(analysisSectionIds);

    for (let i = 0; i < titleValues.length; i += 1) {
        const title = (titleValues[i] || '').trim();
        const rawScore = (scoreValues[i] || '').trim();
        const sectionIds = parseSectionIds(stageSectionValues[i], i + 1);
        if (!title && !rawScore && !sectionIds.length) continue;
        if (!title || !rawScore || !sectionIds.length) {
            throw new Error(`第 ${i + 1} 阶段需要填写标题、分数门槛并选择题解章节`);
        }
        if (!/^\d{1,3}$/.test(rawScore)) throw new Error(`第 ${i + 1} 阶段的分数必须是 0 到 100 的整数`);
        const requiredScore = Number(rawScore);
        if (requiredScore > 100) throw new Error(`第 ${i + 1} 阶段的分数必须是 0 到 100 的整数`);
        if (title.length > 80) throw new Error(`第 ${i + 1} 阶段的标题不能超过 80 个字符`);
        stages.push({ title, requiredScore, sectionIds });
        for (const id of sectionIds) {
            if (usedSections.has(id)) throw new Error('同一个题解章节不能重复分配到多个开放阶段');
            usedSections.add(id);
        }
    }

    if (stages.length > MAX_STAGES) throw new Error(`最多设置 ${MAX_STAGES} 个解锁阶段`);
    if (!sourceSolutionId) {
        if (analysisSectionIds.length || stages.length) throw new Error('请先选择一篇置顶题解作为内容来源');
        return null;
    }
    if (analysisSectionIds.length && analysisSectionIds.some((id) => !availableSectionIds.has(id))) {
        throw new Error('题目分析中包含不属于当前置顶题解的章节，请重新选择');
    }
    for (const stage of stages) {
        if (stage.sectionIds.some((id) => !availableSectionIds.has(id))) {
            throw new Error('解锁阶段中包含不属于当前置顶题解的章节，请重新选择');
        }
    }
    if (stages.length && !analysisSectionIds.length) throw new Error('设置阶段题解时，请先选择立即开放的题目分析章节');
    if (stages.length) {
        if (stages[0].requiredScore !== 0) throw new Error('第一阶段门槛应为 0，学生完成首次正式评测后即可查看');
        for (let i = 1; i < stages.length; i += 1) {
            if (stages[i].requiredScore <= stages[i - 1].requiredScore) {
                throw new Error('各阶段分数门槛必须从低到高递增');
            }
        }
    }

    return analysisSectionIds.length || stages.length
        ? { sourceSolutionId, analysisSectionIds, stages }
        : null;
}

export function buildGuidedSolutionView(
    config: GuidedSolutionConfig,
    sections: GuidedSolutionSection[],
    bestScore: number,
    hasAttempt: boolean,
    teacherPreview: boolean,
): GuidedSolutionView {
    const sectionById = new Map(sections.map((section) => [section.id, section]));
    const contentFor = (ids: string[]) => ids.map((id) => sectionById.get(id)?.content).filter(Boolean).join('\n\n');
    let unlockedCount = 0;
    const stages = config.stages.map((stage) => {
        const unlocked = teacherPreview || (hasAttempt && bestScore >= stage.requiredScore);
        if (unlocked) unlockedCount += 1;
        return {
            title: stage.title,
            requiredScore: stage.requiredScore,
            unlocked,
            ...(unlocked ? { content: contentFor(stage.sectionIds) } : {}),
        };
    });
    return {
        analysis: contentFor(config.analysisSectionIds),
        bestScore,
        hasAttempt,
        teacherPreview,
        unlockedCount,
        stages,
    };
}

export function canViewCompleteGuidedSolution(
    config: GuidedSolutionConfig,
    bestScore: number,
    hasAttempt: boolean,
    teacherPreview: boolean,
): boolean {
    const finalStage = config.stages[config.stages.length - 1];
    if (!finalStage || teacherPreview) return true;
    return hasAttempt && bestScore >= finalStage.requiredScore;
}

export function isFullScoreAccepted(status?: number, score?: number): boolean {
    return status === STATUS.STATUS_ACCEPTED && Number(score) >= 100;
}
