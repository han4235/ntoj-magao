import { ProblemModel, RecordModel, STATUS } from 'hydrooj';
import { getProblemRatingSummaries, problemPassRate } from '../dtoj-ui/problemRating';
import { familyRelation } from '../dtoj-ui/problemTag';
import {
    extractProblemMeta,
    extractSpecificTopicTags,
    inferProblemLanguageTrack,
    inferTheoryTopicHintsFromQuestion,
    isArtworkOrTeachingProblem,
    isCandidateLevelAllowed,
    isCleanTheorySingleProblem,
    isLanguageCompatibleCandidate,
    isObjectiveProblem,
    isSameObjectiveQuestionText,
    parseObjectiveConfig,
    selectBatchFromQualityPool,
} from './rules';
import { MIGRATION_TARGET_COUNT } from './types';
import { resolveExamDifficultyBand } from './syllabus';
import type { ExamTrack, ProblemStudyMeta } from './types';

const CANDIDATE_LIMIT = 240;
const OBJECTIVE_CONFIG_RE = /['"]?type['"]?\s*:\s*['"]?objective['"]?/i;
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

export interface MatchConsolidationResult {
    pids: number[];
    nextSeenPids: number[];
    exhausted: boolean;
    poolSize: number;
}

/**
 * 为错题匹配高质量同考点同级别巩固题，并在锁定池内轮换（绝不为了换一批而降级或跨考点退化）。
 */
export async function matchConsolidationBatch(
    domainId: string,
    uid: number,
    sourcePdoc: any,
    meta: ProblemStudyMeta,
    options?: {
        limit?: number;
        excludePids?: number[];
        prevPids?: number[];
        seenPids?: number[];
        targetExamTrack?: ExamTrack;
        targetExamLevel?: string;
        questionPreview?: string;
        theoryTopic?: string;
    },
): Promise<MatchConsolidationResult> {
    const limit = Math.max(1, options?.limit ?? MIGRATION_TARGET_COUNT);

    const solvedPids = uid
        ? await RecordModel.coll.distinct('pid', {
            domainId,
            uid,
            status: STATUS.STATUS_ACCEPTED,
        }) as number[]
        : [];

    const hardExcludeSet = new Set<number>();
    for (const pid of solvedPids) {
        if (Number.isSafeInteger(pid) && pid > 0) hardExcludeSet.add(pid);
    }
    const sourceDocId = Number(sourcePdoc?.docId);
    if (Number.isSafeInteger(sourceDocId) && sourceDocId > 0) hardExcludeSet.add(sourceDocId);
    for (const pid of options?.excludePids || []) {
        if (Number.isSafeInteger(pid) && pid > 0) hardExcludeSet.add(pid);
    }

    const prevPids = (options?.prevPids || []).filter((p) => Number.isSafeInteger(p) && p > 0);
    const seenPids = (options?.seenPids || []).filter((p) => Number.isSafeInteger(p) && p > 0);

    const sourceTags = meaningfulTags(sourcePdoc);
    const sourceTagSet = normalizedTagSet(sourceTags);
    const objectiveMode = isObjectiveProblem(sourcePdoc);
    const artworkMode = !objectiveMode && isArtworkOrTeachingProblem(sourcePdoc);
    const sourceTrack = inferProblemLanguageTrack(sourcePdoc);
    const targetLanguage: 'cpp' | 'python' | 'scratch' = sourceTrack === 'python'
        ? 'python'
        : sourceTrack === 'scratch'
            ? 'scratch'
            : 'cpp';
    const isCompatibleObjective = (doc: any) => isObjectiveProblem(doc) && isLanguageCompatibleCandidate(targetLanguage, doc);
    const isCompatibleProgramming = (doc: any) => (
        !isObjectiveProblem(doc)
        && isLanguageCompatibleCandidate(targetLanguage, doc, { allowArtwork: artworkMode })
    );

    const collected: any[] = [];
    const seenDocIds = new Set<number>(hardExcludeSet);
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
            pid: { $not: /^(?:hwq\d+q\d+|hwpaper|clpaper)/i },
            $or: [
                { config: OBJECTIVE_CONFIG_RE },
                { 'config.type': 'objective' },
            ],
        };
        const { primaryTags } = extractSpecificTopicTags(sourcePdoc);
        const questionTopicHints = inferTheoryTopicHintsFromQuestion(options?.questionPreview);
        const explicitTopicTags = [
            ...(options?.theoryTopic ? [options.theoryTopic] : []),
            ...primaryTags,
        ];
        // 若错题来自综合真题卷（卷子本身无单一专项标签），优先使用当前错题小题题干推断的理论专项考点
        const queryTopicTags = [...new Set(
            explicitTopicTags.length > 0 && explicitTopicTags.length <= 2
                ? [...explicitTopicTags, ...questionTopicHints]
                : (questionTopicHints.length > 0 ? [...questionTopicHints, ...explicitTopicTags] : explicitTopicTags),
        )];
        const primaryTopicSet = normalizedTagSet(queryTopicTags);

        const sourceNumericLevels = meta.gespLevels
            .map((lv) => Number(lv))
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= 8);
        const targetLevelNum = sourceNumericLevels.length
            ? Math.max(...sourceNumericLevels)
            : (options?.targetExamTrack === 'GESP' && /^[1-8]$/.test(String(options?.targetExamLevel || ''))
                ? Number(options?.targetExamLevel)
                : 0);
        const pidPrefixPattern = targetLevelNum > 0
            ? (targetLanguage === 'python'
                ? new RegExp(`^GPY${targetLevelNum}T`, 'i')
                : targetLanguage === 'scratch'
                    ? new RegExp(`^GSC${targetLevelNum}T`, 'i')
                    : new RegExp(`^G${targetLevelNum}T`, 'i'))
            : (targetLanguage === 'python'
                ? /^GPY[1-8]T/i
                : targetLanguage === 'scratch'
                    ? /^GSC[1-4]T/i
                    : /^(?:G[1-8]T|CSP[JS]TQ)/i);

        const effectiveLevels = meta.gespLevels.length
            ? meta.gespLevels
            : (targetLevelNum > 0 ? [String(targetLevelNum)] : []);

        const isCleanSingleForLang = (doc: any) => (
            isCompatibleObjective(doc)
            && isCleanTheorySingleProblem(doc).ok
            && isCandidateLevelAllowed(effectiveLevels, extractProblemMeta(doc).gespLevels).allowed
            && !isSameObjectiveQuestionText(options?.questionPreview, doc)
        );

        const projectionWithContent = [...ProblemModel.PROJECTION_LIST, 'config', 'content'] as any;
        const queryTheoryCandidates = async (filter: Record<string, any>, maxN: number) => {
            if (maxN <= 0) return [];
            return await ProblemModel.getMulti(domainId, filter, projectionWithContent)
                .sort({ nAccept: -1, docId: -1 })
                .limit(maxN)
                .toArray();
        };

        // 第 1 优先级：同 GESP 级别理论专项单题 + 命中目标专项考点标签
        if (queryTopicTags.length) {
            const exactSpecSingles = await queryTheoryCandidates({
                ...objectiveFilter,
                ...buildExcludeFilter(),
                pid: pidPrefixPattern,
                tag: { $in: queryTopicTags },
            }, CANDIDATE_LIMIT);
            appendUnique(exactSpecSingles, isCleanSingleForLang);
        }

        // 第 2 优先级：跨相邻不降级级别的同专项考点理论单题
        if (collected.length < Math.max(limit * 4, 16) && queryTopicTags.length) {
            const topicSingles = await queryTheoryCandidates({
                ...objectiveFilter,
                ...buildExcludeFilter(),
                tag: { $in: queryTopicTags },
            }, CANDIDATE_LIMIT - collected.length);
            appendUnique(topicSingles, isCleanSingleForLang);
        }

        // 第 3 优先级：若综合卷小题题干未能命中显式专项标签，拉取同 GESP 级别理论专项单题池（仍严格 1 题 1 练）
        if (collected.length < Math.max(limit * 2, 8) && targetLevelNum > 0) {
            const levelSingles = await queryTheoryCandidates({
                ...objectiveFilter,
                ...buildExcludeFilter(),
                pid: pidPrefixPattern,
            }, CANDIDATE_LIMIT - collected.length);
            appendUnique(levelSingles, isCleanSingleForLang);
        }

        if (!collected.length) {
            return { pids: [], nextSeenPids: [], exhausted: true, poolSize: 0 };
        }

        const scored = collected
            .map((cand) => {
                const candMeta = extractProblemMeta(cand);
                const levelCheck = isCandidateLevelAllowed(effectiveLevels, candMeta.gespLevels);
                if (!levelCheck.allowed) return null;
                const singleInfo = isCleanTheorySingleProblem(cand);
                if (!singleInfo.ok) return null;

                const candTags = meaningfulTags(cand);
                const candTagSet = normalizedTagSet(candTags);
                const topicOverlap = computeTagOverlapScore(primaryTopicSet, candTagSet);
                const exactTopicHit = topicOverlap > 0
                    || (Boolean(meta.theoryTopic) && candMeta.theoryTopic === meta.theoryTopic);
                const gespScore = computeGespScore(effectiveLevels, candMeta.gespLevels);
                const familyScore = computeFamilyScore(meta.tagFamilies, candMeta.tagFamilies);
                const passScore = computePassRateScore(cand);

                const score = (exactTopicHit ? 5.0 : 0)
                    + topicOverlap * 3.0
                    + (singleInfo.isStandardSpec ? 2.0 : 0)
                    + gespScore * 2.5
                    + familyScore * 1.2
                    + passScore * 0.3;

                return {
                    docId: Number(cand.docId),
                    exactTopicAndLevel: exactTopicHit && levelCheck.exact,
                    exactLevel: levelCheck.exact,
                    score,
                    nAccept: Number(cand.nAccept) || 0,
                };
            })
            .filter((item): item is NonNullable<typeof item> => item !== null);

        if (!scored.length) {
            return { pids: [], nextSeenPids: [], exhausted: true, poolSize: 0 };
        }

        scored.sort((a, b) => (
            Number(b.exactTopicAndLevel) - Number(a.exactTopicAndLevel)
            || Number(b.exactLevel) - Number(a.exactLevel)
            || b.score - a.score
            || b.nAccept - a.nAccept
            || a.docId - b.docId
        ));

        // 优先锁定「同专项考点 + 同 GESP 级别」理论单题池内循环，不足再放宽至同级/同考点单题池（绝不退化为大卷或降级）
        const tier1 = scored.filter((item) => item.exactTopicAndLevel);
        const tier2 = scored.filter((item) => item.exactLevel);
        const lockedPool = (
            tier1.length >= limit
                ? tier1
                : tier2.length >= limit
                    ? tier2
                    : scored
        ).map((item) => item.docId);

        const rotated = selectBatchFromQualityPool(lockedPool, prevPids, seenPids, limit);
        return { ...rotated, poolSize: lockedPool.length };
    }

    // 编程题模式：锁死细粒度考点（剔除「基础语法」「C++」「GESP」等宽泛标签）+ 原题 GESP 级别不降级保护
    const nonObjectiveFilter = {
        hidden: false,
        config: { $not: OBJECTIVE_CONFIG_RE },
        'config.type': { $ne: 'objective' },
    };
    const isProgrammingDoc = isCompatibleProgramming;
    const diff = meta.difficulty || Number(sourcePdoc?.difficulty) || 0;

    // 若原题自身带有明确的 GESP 级别（如 GESP三级），优先使用原题级别对应的真题难度区间，避免被低级规划压低
    const sourceNumericLevels = meta.gespLevels
        .map((lv) => Number(lv))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 8);
    const sourceLevelBand = sourceNumericLevels.length
        ? resolveExamDifficultyBand('GESP', String(Math.max(...sourceNumericLevels)))
        : null;
    const examBand = sourceLevelBand || resolveExamDifficultyBand(options?.targetExamTrack, options?.targetExamLevel);

    const resolveDiffWindow = () => {
        const maxScale = targetLanguage === 'scratch' ? 5 : 7;
        let minDiff = diff > 0 ? Math.max(1, diff - 1) : (artworkMode ? 1 : (examBand?.min || 1));
        let maxDiff = diff > 0 ? Math.min(maxScale, diff + 1) : (artworkMode ? maxScale : (examBand?.max || maxScale));
        if (examBand && !artworkMode) {
            minDiff = Math.max(minDiff, examBand.min);
            maxDiff = Math.min(maxDiff, examBand.max);
            if (minDiff > maxDiff) {
                minDiff = examBand.min;
                maxDiff = examBand.max;
            }
        }
        return { minDiff, maxDiff };
    };

    const { primaryTags } = extractSpecificTopicTags(sourcePdoc);
    if (primaryTags.length) {
        const { minDiff, maxDiff } = resolveDiffWindow();
        const tagMatched = await queryCandidates(domainId, {
            ...nonObjectiveFilter,
            ...buildExcludeFilter(),
            tag: { $in: primaryTags },
            ...(diff > 0 || (examBand && !artworkMode) ? { difficulty: { $gte: minDiff, $lte: maxDiff } } : {}),
        }, CANDIDATE_LIMIT);
        appendUnique(tagMatched, isProgrammingDoc);

        // 若严格难度窗口内同考点题较少，在同级真题难度区间内（作品题则不限难度差）放宽单题难度差，绝不放开细粒度考点标签约束
        if (collected.length < Math.max(limit * 2, 6) && (artworkMode || examBand)) {
            const bandMatched = await queryCandidates(domainId, {
                ...nonObjectiveFilter,
                ...buildExcludeFilter(),
                tag: { $in: primaryTags },
                ...(!artworkMode && examBand ? { difficulty: { $gte: examBand.min, $lte: examBand.max } } : {}),
            }, CANDIDATE_LIMIT - collected.length);
            appendUnique(bandMatched, isProgrammingDoc);
        }
    }

    if (!collected.length) {
        return { pids: [], nextSeenPids: [], exhausted: true, poolSize: 0 };
    }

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

    const primaryTagSet = normalizedTagSet(primaryTags);
    const targetGespLevels = meta.gespLevels.length
        ? meta.gespLevels
        : (examBand?.gespLevel ? [examBand.gespLevel] : []);
    const refDiff = diff > 0
        ? (examBand ? clamp(diff, examBand.min, examBand.max) : diff)
        : (examBand?.preferred || 0);

    const scored = collected
        .map((cand) => {
            const candMeta = extractProblemMeta(cand);
            const levelCheck = isCandidateLevelAllowed(meta.gespLevels, candMeta.gespLevels);
            // 严禁三级错题退化到二级/一级，也避免跨高多级
            if (!levelCheck.allowed) return null;

            const candTagSet = normalizedTagSet(meaningfulTags(cand));
            const candDiff = candMeta.difficulty;

            const primaryOverlap = computeTagOverlapScore(primaryTagSet, candTagSet);
            const familyScore = computeFamilyScore(meta.tagFamilies, candMeta.tagFamilies);
            const tagOverlap = computeTagOverlapScore(sourceTagSet, candTagSet);
            const gespScore = computeGespScore(targetGespLevels, candMeta.gespLevels);
            const diffScore = (refDiff > 0 && candDiff > 0)
                ? Math.exp(-((candDiff - refDiff) ** 2) / (2 * 0.75 ** 2))
                : 0.35;
            const passScore = computePassRateScore(cand);

            const summary = ratings[Number(cand.docId)];
            const count = summary?.count || 0;
            const overall = summary?.overall || 0;
            const qualityScore = clamp(((overall * count) + ratingPrior * 3) / (count + 3) / 5, 0, 1);

            const score = primaryOverlap * 0.34
                + tagOverlap * 0.14
                + familyScore * 0.16
                + diffScore * 0.18
                + gespScore * 0.12
                + passScore * 0.03
                + qualityScore * 0.03;

            return {
                docId: Number(cand.docId),
                exact: levelCheck.exact,
                score,
                nAccept: Number(cand.nAccept) || 0,
            };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

    if (!scored.length) {
        return { pids: [], nextSeenPids: [], exhausted: true, poolSize: 0 };
    }

    scored.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || b.nAccept - a.nAccept || a.docId - b.docId);

    // 若同考点 + 完全同级别的未 AC 题已足够构成高质量池（>= limit），则严格锁定在该池内轮换，绝不滑落到无级别或低质量尾池
    const exactPool = scored.filter((item) => item.exact);
    const lockedPool = (exactPool.length >= limit ? exactPool : scored).map((item) => item.docId);
    const rotated = selectBatchFromQualityPool(lockedPool, prevPids, seenPids, limit);
    return { ...rotated, poolSize: lockedPool.length };
}

/** 为错题自动匹配巩固迁移练习题（兼容调用：直接返回推荐题号数组）。 */
export async function matchConsolidationProblems(
    domainId: string,
    uid: number,
    sourcePdoc: any,
    meta: ProblemStudyMeta,
    options?: { limit?: number; excludePids?: number[]; targetExamTrack?: ExamTrack; targetExamLevel?: string },
): Promise<number[]> {
    const res = await matchConsolidationBatch(domainId, uid, sourcePdoc, meta, options);
    return res.pids;
}
