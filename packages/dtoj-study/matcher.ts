import { ProblemModel, RecordModel, STATUS } from 'hydrooj';
import { getProblemRatingSummaries, problemPassRate } from '../dtoj-ui/problemRating';
import { familyRelation } from '../dtoj-ui/problemTag';
import {
    extractProblemMeta,
    inferProblemLanguageTrack,
    isLanguageCompatibleCandidate,
    isObjectiveProblem,
    parseObjectiveConfig,
} from './rules';
import { MIGRATION_TARGET_COUNT } from './types';
import type { ProblemStudyMeta } from './types';

const CANDIDATE_LIMIT = 240;
const OBJECTIVE_CONFIG_RE = /type:\s*['"]?objective['"]?/i;
const BOILERPLATE_TAGS = new Set(['官方真题', '模拟题', '综合']);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function normalizeTagKey(tag: string): string {
    return String(tag || '').trim().toLowerCase().replace(/\s+/g, '');
}

function meaningfulTags(pdoc: any): string[] {
    if (!Array.isArray(pdoc?.tag)) return [];
    return pdoc.tag
        .map((t: unknown) => String(t ?? '').trim())
        .filter((t: string) => t && !BOILERPLATE_TAGS.has(t));
}

function normalizedTagSet(tags: string[]): Set<string> {
    const set = new Set<string>();
    for (const tag of tags) {
        const key = normalizeTagKey(tag);
        if (key) set.add(key);
    }
    return set;
}

function computeTagOverlapScore(sourceSet: Set<string>, candSet: Set<string>): number {
    if (!sourceSet.size || !candSet.size) return 0;
    let overlap = 0;
    for (const tag of sourceSet) {
        if (candSet.has(tag)) overlap += 1;
    }
    return overlap / Math.max(1, Math.min(sourceSet.size, candSet.size));
}

function computeFamilyScore(sourceFamilies: string[], candFamilies: string[]): number {
    if (!sourceFamilies.length || !candFamilies.length) return 0;
    let sumBest = 0;
    let maxBest = 0;
    for (const sf of sourceFamilies) {
        let best = 0;
        for (const cf of candFamilies) {
            best = Math.max(best, familyRelation(sf, cf));
        }
        sumBest += best;
        if (best > maxBest) maxBest = best;
    }
    const avgBest = sumBest / sourceFamilies.length;
    return maxBest * 0.6 + avgBest * 0.4;
}

function computeGespScore(sourceLevels: string[], candLevels: string[]): number {
    if (!sourceLevels.length) return 0.5;
    if (!candLevels.length) return 0.1;
    const candSet = new Set(candLevels);
    for (const lv of sourceLevels) {
        if (candSet.has(lv)) return 1;
    }
    // 相邻数字等级给予部分相关性得分
    const srcNums = sourceLevels.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 8);
    const candNums = candLevels.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 8);
    for (const s of srcNums) {
        for (const c of candNums) {
            if (Math.abs(s - c) === 1) return 0.5;
        }
    }
    return 0;
}

function computePassRateScore(pdoc: any): number {
    const rate = problemPassRate(pdoc);
    if ((pdoc?.nSubmit || 0) >= 5 && rate >= 0) {
        return clamp(1 - Math.abs(rate - 0.55) * 2, 0, 1);
    }
    return 0.6;
}

async function queryCandidates(
    domainId: string,
    query: Record<string, any>,
    limit: number,
): Promise<any[]> {
    if (limit <= 0) return [];
    const projection = [...ProblemModel.PROJECTION_LIST, 'config'] as any;
    return await ProblemModel.getMulti(domainId, query, projection)
        .sort({ nAccept: -1, docId: -1 })
        .limit(limit)
        .toArray();
}

/** 为错题自动匹配巩固迁移练习题（排除已 AC 题、原题及指定排除题）。 */
export async function matchConsolidationProblems(
    domainId: string,
    uid: number,
    sourcePdoc: any,
    meta: ProblemStudyMeta,
    options?: { limit?: number; excludePids?: number[] },
): Promise<number[]> {
    const limit = Math.max(1, options?.limit ?? MIGRATION_TARGET_COUNT);

    const solvedPids = uid
        ? await RecordModel.coll.distinct('pid', {
            domainId,
            uid,
            status: STATUS.STATUS_ACCEPTED,
        }) as number[]
        : [];

    const excludeSet = new Set<number>();
    for (const pid of solvedPids) {
        if (Number.isSafeInteger(pid) && pid > 0) excludeSet.add(pid);
    }
    const sourceDocId = Number(sourcePdoc?.docId);
    if (Number.isSafeInteger(sourceDocId) && sourceDocId > 0) excludeSet.add(sourceDocId);
    for (const pid of options?.excludePids || []) {
        if (Number.isSafeInteger(pid) && pid > 0) excludeSet.add(pid);
    }

    const sourceTags = meaningfulTags(sourcePdoc);
    const sourceTagSet = normalizedTagSet(sourceTags);
    const objectiveMode = isObjectiveProblem(sourcePdoc);
    const sourceTrack = inferProblemLanguageTrack(sourcePdoc);
    const targetLanguage: 'cpp' | 'python' | 'scratch' = sourceTrack === 'python'
        ? 'python'
        : sourceTrack === 'scratch'
            ? 'scratch'
            : 'cpp';
    const isCompatibleObjective = (doc: any) => isObjectiveProblem(doc) && isLanguageCompatibleCandidate(targetLanguage, doc);
    const isCompatibleProgramming = (doc: any) => !isObjectiveProblem(doc) && isLanguageCompatibleCandidate(targetLanguage, doc);

    const collected: any[] = [];
    const seenDocIds = new Set<number>(excludeSet);
    const appendUnique = (docs: any[], predicate: (doc: any) => boolean) => {
        for (const doc of docs) {
            const id = Number(doc?.docId);
            if (!Number.isSafeInteger(id) || id <= 0 || seenDocIds.has(id)) continue;
            if (!predicate(doc)) continue;
            seenDocIds.add(id);
            collected.push(doc);
            if (collected.length >= CANDIDATE_LIMIT) break;
        }
    };

    const buildExcludeFilter = () => (seenDocIds.size ? { docId: { $nin: [...seenDocIds] } } : {});

    if (objectiveMode) {
        const objectiveFilter = {
            hidden: false,
            $or: [
                { config: OBJECTIVE_CONFIG_RE },
                { 'config.type': 'objective' },
            ],
        };
        if (sourceTags.length) {
            const focused = await queryCandidates(domainId, {
                ...objectiveFilter,
                ...buildExcludeFilter(),
                tag: { $in: sourceTags },
            }, CANDIDATE_LIMIT);
            appendUnique(focused, isCompatibleObjective);
        }
        if (collected.length < Math.max(limit * 6, 30)) {
            const broader = await queryCandidates(domainId, {
                ...objectiveFilter,
                ...buildExcludeFilter(),
            }, CANDIDATE_LIMIT - collected.length);
            appendUnique(broader, isCompatibleObjective);
        }

        if (!collected.length) return [];

        const scored = collected.map((cand) => {
            const candMeta = extractProblemMeta(cand);
            const candTagSet = normalizedTagSet(meaningfulTags(cand));
            const topicMatch = (meta.theoryTopic && candMeta.theoryTopic === meta.theoryTopic) ? 1 : 0;
            const gespScore = computeGespScore(meta.gespLevels, candMeta.gespLevels);
            const familyScore = computeFamilyScore(meta.tagFamilies, candMeta.tagFamilies);
            const tagOverlap = computeTagOverlapScore(sourceTagSet, candTagSet);
            const passScore = computePassRateScore(cand);
            const answerCount = Object.keys(parseObjectiveConfig(cand.config).answers).length;
            // 巩固练习优先匹配精炼的单题/小题组，而非整套 25 题大卷
            const conciseBonus = answerCount >= 1 && answerCount <= 5 ? 0.35 : 0;

            const score = topicMatch * 4.0
                + gespScore * 2.5
                + familyScore * 1.5
                + tagOverlap * 1.5
                + passScore * 0.3
                + conciseBonus;

            return {
                docId: Number(cand.docId),
                score,
                nAccept: Number(cand.nAccept) || 0,
            };
        });

        scored.sort((a, b) => b.score - a.score || b.nAccept - a.nAccept || a.docId - b.docId);
        return scored.slice(0, limit).map((item) => item.docId);
    }

    // 编程题模式：排除客观题，优先按难度窗口 [diff-1, diff+1] 检索并向同标签倾斜
    const nonObjectiveFilter = {
        hidden: false,
        config: { $not: OBJECTIVE_CONFIG_RE },
        'config.type': { $ne: 'objective' },
    };
    const isProgrammingDoc = isCompatibleProgramming;
    const diff = meta.difficulty || Number(sourcePdoc?.difficulty) || 0;

    if (diff > 0) {
        const minDiff = Math.max(1, diff - 1);
        const maxDiff = Math.min(7, diff + 1);
        const windowFilter = {
            ...nonObjectiveFilter,
            difficulty: { $gte: minDiff, $lte: maxDiff },
        };

        if (sourceTags.length) {
            const tagMatched = await queryCandidates(domainId, {
                ...windowFilter,
                ...buildExcludeFilter(),
                tag: { $in: sourceTags },
            }, Math.floor(CANDIDATE_LIMIT / 2));
            appendUnique(tagMatched, isProgrammingDoc);
        }

        if (collected.length < CANDIDATE_LIMIT) {
            const windowDocs = await queryCandidates(domainId, {
                ...windowFilter,
                ...buildExcludeFilter(),
            }, CANDIDATE_LIMIT - collected.length);
            appendUnique(windowDocs, isProgrammingDoc);
        }

        // 窄难度窗口候选不足时逐级放宽，保证尽量给出巩固题
        if (collected.length < Math.max(limit * 4, 12)) {
            const widerMin = Math.max(1, diff - 2);
            const widerMax = Math.min(7, diff + 2);
            const widerDocs = await queryCandidates(domainId, {
                ...nonObjectiveFilter,
                ...buildExcludeFilter(),
                difficulty: { $gte: widerMin, $lte: widerMax },
            }, CANDIDATE_LIMIT - collected.length);
            appendUnique(widerDocs, isProgrammingDoc);
        }
    } else if (sourceTags.length) {
        const tagMatched = await queryCandidates(domainId, {
            ...nonObjectiveFilter,
            ...buildExcludeFilter(),
            tag: { $in: sourceTags },
        }, Math.floor(CANDIDATE_LIMIT / 2));
        appendUnique(tagMatched, isProgrammingDoc);
    }

    if (collected.length < Math.max(limit * 4, 12)) {
        const fallbackDocs = await queryCandidates(domainId, {
            ...nonObjectiveFilter,
            ...buildExcludeFilter(),
        }, CANDIDATE_LIMIT - collected.length);
        appendUnique(fallbackDocs, isProgrammingDoc);
    }

    if (!collected.length) return [];

    let ratings: Record<number, { count: number; overall: number }> = {};
    try {
        ratings = await getProblemRatingSummaries(domainId, collected.map((cand) => Number(cand.docId)));
    } catch {
        ratings = {};
    }
    const ratedValues = Object.values(ratings).filter((row) => row.overall > 0);
    const ratingPrior = ratedValues.length
        ? ratedValues.reduce((sum, row) => sum + row.overall, 0) / ratedValues.length
        : 3.6;

    const scored = collected.map((cand) => {
        const candMeta = extractProblemMeta(cand);
        const candTagSet = normalizedTagSet(meaningfulTags(cand));
        const candDiff = candMeta.difficulty;

        const familyScore = computeFamilyScore(meta.tagFamilies, candMeta.tagFamilies);
        const tagOverlap = computeTagOverlapScore(sourceTagSet, candTagSet);
        const gespScore = computeGespScore(meta.gespLevels, candMeta.gespLevels);
        const diffScore = (diff > 0 && candDiff > 0)
            ? Math.exp(-((candDiff - diff) ** 2) / (2 * 0.9 ** 2))
            : 0.35;
        const passScore = computePassRateScore(cand);

        const summary = ratings[Number(cand.docId)];
        const count = summary?.count || 0;
        const overall = summary?.overall || 0;
        const qualityScore = clamp(((overall * count) + ratingPrior * 3) / (count + 3) / 5, 0, 1);

        const score = familyScore * 0.38
            + tagOverlap * 0.20
            + gespScore * 0.14
            + diffScore * 0.14
            + passScore * 0.08
            + qualityScore * 0.06;

        return {
            docId: Number(cand.docId),
            score,
            nAccept: Number(cand.nAccept) || 0,
        };
    });

    scored.sort((a, b) => b.score - a.score || b.nAccept - a.nAccept || a.docId - b.docId);
    return scored.slice(0, limit).map((item) => item.docId);
}
