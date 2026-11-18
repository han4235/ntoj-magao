import crypto from 'node:crypto';
import fs from 'node:fs';
import { db, ObjectId, PERM, RecordModel, STATUS } from 'hydrooj';
import { aiServerUrl } from './aiServer';

/**
 * 题目多维评分。
 *
 * 三个指标各自 1~5 星：思维难度、代码难度、题目质量。
 * 每条用户评分按「可信度」加权：通过题数越多权重越高，出题人 / 教师有身份下限，
 * 但个人权重整体压低且封顶，避免单人拉分。
 * AI 基准按题面 + 难度档 + 通过率生成，固定权重高于任何个人，用户评分只做微调。
 * 聚合结果不落冗余字段，读的时候按 (domainId, pid) 分组算加权平均。
 */

export const PROBLEM_RATING_COLL = 'dtoj_problem_rating';
export const AI_RATING_COLL = 'dtoj_problem_rating_ai';
/** AI 基准的固定权重，永远比单个用户重 */
export const AI_RATING_WEIGHT = 2;

export const RATING_DIMS = [
    { key: 'thinking', label: '思维难度', hint: '读懂题意、想出解法的难度' },
    { key: 'coding', label: '代码难度', hint: '把思路实现成能过数据的代码的难度' },
    { key: 'quality', label: '题目质量', hint: '题意清晰度、数据强度与教学价值' },
] as const;

export type RatingDimKey = typeof RATING_DIMS[number]['key'];
export type RatingRole = 'owner' | 'teacher' | 'user';

export interface ProblemRatingDoc {
    _id?: ObjectId;
    domainId: string;
    /** 域内题号，与 record.pid 同口径 */
    pid: number;
    uid: number;
    thinking: number;
    coding: number;
    quality: number;
    /** 提交评分时结算的可信度权重，聚合直接用它 */
    weight: number;
    /** 提交评分时的通过题数，便于展示与追溯 */
    solved: number;
    role: RatingRole;
    /** 提交时的星级上限，聚合时超出部分按它截断 */
    ceiling?: number;
    createdAt: Date;
    updatedAt: Date;
}

export interface AiRatingBaseline {
    thinking: number;
    coding: number;
    quality: number;
    reason: string;
}

export interface RatingSummary {
    count: number;
    dims: Record<RatingDimKey, number>;
    overall: number;
    /** 用户权重合计，不含 AI 基准 */
    weight: number;
    ai: AiRatingBaseline | null;
}

export const EMPTY_RATING: RatingSummary = {
    count: 0,
    dims: { thinking: 0, coding: 0, quality: 0 },
    overall: 0,
    weight: 0,
    ai: null,
};

/** 通过题数 → 权重。整体压低并封顶 1.2，单人影响有限；AI 基准权重固定 2。 */
const SOLVE_TIERS: Array<[number, number]> = [
    [400, 1.2],
    [200, 1],
    [100, 0.9],
    [60, 0.8],
    [30, 0.7],
    [10, 0.6],
    [3, 0.45],
    [0, 0.3],
];

export function solveWeight(solved: number): number {
    for (const [threshold, weight] of SOLVE_TIERS) {
        if (solved >= threshold) return weight;
    }
    return 0.5;
}

export function ratingRole(
    pdoc: { owner?: number; maintainer?: number[] },
    udoc: { _id: number; hasPerm(perm: bigint): boolean },
): RatingRole {
    if (pdoc.owner === udoc._id || pdoc.maintainer?.includes(udoc._id)) return 'owner';
    if (udoc.hasPerm(PERM.PERM_EDIT_PROBLEM)) return 'teacher';
    return 'user';
}

/** 身份给出的权重下限：出题人最懂这道题，教师次之，同样低于 AI 基准。 */
const ROLE_FLOOR: Record<RatingRole, number> = { owner: 1.5, teacher: 1.2, user: 0 };

export function ratingWeight(solved: number, role: RatingRole): number {
    return Math.min(1.5, Math.max(solveWeight(solved), ROLE_FLOOR[role]));
}

/**
 * 思维 / 代码的星级上限：难度档 1~7（红…黑）对应 3、3.5、4、4.5、5、5、5，
 * 通过率不低于 70% 时再降 0.5。题目质量不设上限。
 */
export function ratingCeiling(difficulty = 0, passRate = -1): number {
    let ceiling = difficulty > 0 ? 2.5 + difficulty * 0.5 : 5;
    if (passRate >= 0.7) ceiling -= 0.5;
    return Math.min(5, Math.max(1, Math.round(ceiling * 10) / 10));
}

export function problemPassRate(pdoc: { nSubmit?: number; nAccept?: number }): number {
    if (!pdoc.nSubmit) return -1;
    return (pdoc.nAccept || 0) / pdoc.nSubmit;
}

export async function countSolved(domainId: string, uid: number): Promise<number> {
    if (!uid) return 0;
    const pids = await RecordModel.coll.distinct('pid', {
        domainId,
        uid,
        status: STATUS.STATUS_ACCEPTED,
    });
    return pids.length;
}

let indexReady: Promise<unknown> | null = null;

function ratingColl(): any {
    // 与 dtoj-ui 里其它自建集合一致，直接用未登记的集合名。
    const coll = db.collection(PROBLEM_RATING_COLL as any);
    // 一人一题一条，重复提交走 upsert；索引失败（如已存在同名索引）不影响功能。
    indexReady ||= coll.createIndex({ domainId: 1, pid: 1, uid: 1 }, { unique: true }).catch(() => null);
    return coll;
}

function round1(value: number) {
    return Math.round(value * 10) / 10;
}

function toSummary(row: {
    _id: number;
    count: number;
    weight: number;
    thinking: number;
    coding: number;
    quality: number;
} | undefined, ai: AiRatingBaseline | null): RatingSummary {
    const userWeight = row?.weight || 0;
    if (!userWeight && !ai) return { ...EMPTY_RATING, count: row?.count || 0 };
    let thinking = row?.thinking || 0;
    let coding = row?.coding || 0;
    let quality = row?.quality || 0;
    let weight = userWeight;
    if (ai) {
        thinking += ai.thinking * AI_RATING_WEIGHT;
        coding += ai.coding * AI_RATING_WEIGHT;
        quality += ai.quality * AI_RATING_WEIGHT;
        weight += AI_RATING_WEIGHT;
    }
    return {
        count: row?.count || 0,
        dims: {
            thinking: round1(thinking / weight),
            coding: round1(coding / weight),
            quality: round1(quality / weight),
        },
        overall: round1((thinking + coding + quality) / (weight * 3)),
        weight: round1(userWeight),
        ai,
    };
}

export async function getProblemRatingSummaries(
    domainId: string, pids: number[],
): Promise<Record<number, RatingSummary>> {
    if (!pids.length) return {};
    const [rows, aiMap] = await Promise.all([
        ratingColl().aggregate([
            { $match: { domainId, pid: { $in: pids } } },
            {
                $group: {
                    _id: '$pid',
                    count: { $sum: 1 },
                    weight: { $sum: '$weight' },
                    // 思维/代码超上限的部分不计入加权，质量不设上限
                    thinking: {
                        $sum: {
                            $multiply: [{ $min: ['$thinking', { $ifNull: ['$ceiling', 5] }] }, '$weight'],
                        },
                    },
                    coding: {
                        $sum: {
                            $multiply: [{ $min: ['$coding', { $ifNull: ['$ceiling', 5] }] }, '$weight'],
                        },
                    },
                    quality: { $sum: { $multiply: ['$quality', '$weight'] } },
                },
            },
        ]).toArray() as Promise<Array<Parameters<typeof toSummary>[0]>>,
        getAiRatings(domainId, pids),
    ]);
    const result: Record<number, RatingSummary> = {};
    for (const row of rows) result[row!._id] = toSummary(row, aiMap[row!._id] || null);
    for (const pid of Object.keys(aiMap).map(Number)) {
        if (!result[pid]) result[pid] = toSummary(undefined, aiMap[pid]);
    }
    return result;
}

export async function getProblemRatingSummary(domainId: string, pid: number): Promise<RatingSummary> {
    const summaries = await getProblemRatingSummaries(domainId, [pid]);
    return summaries[pid] || EMPTY_RATING;
}

export interface RatingView {
    count: number;
    overall: number;
    overallText: string;
    /** 题库列表鼠标悬停时的分项说明 */
    title: string;
    dims: Array<{
        key: RatingDimKey;
        label: string;
        hint: string;
        value: number;
        text: string;
        stars: Array<{ score: number; on: boolean }>;
    }>;
    /** AI 基准；未生成时为 null，页面会提示暂不可用 */
    ai: (AiRatingBaseline & { text: string }) | null;
    ceiling: number;
    ceilingText: string;
}

const LEVEL_NAMES = ['红', '橙', '黄', '绿', '蓝', '紫', '黑'];

export function buildRatingView(summary: RatingSummary = EMPTY_RATING, ceiling = 5, difficulty = 0): RatingView {
    const dims = RATING_DIMS.map((dim) => {
        const raw = summary.dims[dim.key];
        const value = dim.key === 'quality' ? raw : Math.min(raw, ceiling);
        return {
            key: dim.key,
            label: dim.label,
            hint: dim.hint,
            value,
            text: value ? value.toFixed(1) : '—',
            stars: [1, 2, 3, 4, 5].map((score) => ({ score, on: value >= score })),
        };
    });
    const ai = summary.ai ? {
        ...summary.ai,
        thinking: Math.min(summary.ai.thinking, ceiling),
        coding: Math.min(summary.ai.coding, ceiling),
        text: `思维 ${Math.min(summary.ai.thinking, ceiling).toFixed(1)} · 代码 ${Math.min(summary.ai.coding, ceiling).toFixed(1)} · 质量 ${summary.ai.quality.toFixed(1)}`,
    } : null;
    const overall = round1((dims[0].value + dims[1].value + dims[2].value) / 3);
    const level = LEVEL_NAMES[difficulty - 1];
    return {
        count: summary.count,
        overall,
        overallText: overall ? overall.toFixed(1) : '—',
        title: summary.count
            ? `${dims.map((dim) => `${dim.label} ${dim.text}`).join(' · ')}（${summary.count} 人评分，按可信度加权${ai ? '，AI 基准已纳入' : ''}）`
            : ai ? '暂无用户评分，当前按 AI 基准展示' : '暂无评分',
        dims,
        ai,
        ceiling,
        ceilingText: `${level ? `${level}题` : '本题'}思维/代码上限 ${ceiling} 星，超出上限的部分不计入`,
    };
}



export async function getMyProblemRating(domainId: string, pid: number, uid: number) {
    if (!uid) return null;
    const doc = await ratingColl().findOne({ domainId, pid, uid });
    if (!doc) return null;
    return {
        thinking: doc.thinking,
        coding: doc.coding,
        quality: doc.quality,
        weight: doc.weight,
        solved: doc.solved,
        role: doc.role,
        updatedAt: doc.updatedAt,
    };
}

export async function saveProblemRating(options: {
    domainId: string;
    pid: number;
    uid: number;
    thinking: number;
    coding: number;
    quality: number;
    solved: number;
    role: RatingRole;
    ceiling: number;
}) {
    const weight = ratingWeight(options.solved, options.role);
    const now = new Date();
    await ratingColl().updateOne(
        { domainId: options.domainId, pid: options.pid, uid: options.uid },
        {
            $set: {
                thinking: options.thinking,
                coding: options.coding,
                quality: options.quality,
                weight,
                solved: options.solved,
                role: options.role,
                ceiling: options.ceiling,
                updatedAt: now,
            },
            $setOnInsert: { createdAt: now },
        },
        { upsert: true },
    );
    return { weight, role: options.role };
}

interface AiRatingDoc {
    domainId: string;
    pid: number;
    thinking: number;
    coding: number;
    quality: number;
    reason: string;
    ceiling: number;
    createdAt: Date;
    updatedAt: Date;
}

let aiIndexReady: Promise<unknown> | null = null;

function aiRatingColl(): any {
    const coll = db.collection(AI_RATING_COLL as any);
    aiIndexReady ||= coll.createIndex({ domainId: 1, pid: 1 }, { unique: true }).catch(() => null);
    return coll;
}

async function getAiRatings(domainId: string, pids: number[]): Promise<Record<number, AiRatingBaseline>> {
    if (!pids.length) return {};
    const docs = await aiRatingColl().find({ domainId, pid: { $in: pids } }).toArray() as AiRatingDoc[];
    const result: Record<number, AiRatingBaseline> = {};
    for (const doc of docs) {
        result[doc.pid] = {
            thinking: doc.thinking, coding: doc.coding, quality: doc.quality, reason: doc.reason,
        };
    }
    return result;
}

const aiPending = new Map<string, Promise<void>>();
const aiFailedAt = new Map<string, number>();
const AI_RETRY_MS = 10 * 60 * 1000;
const AI_MODEL = 'deepseek-flash';

interface AiProblemDoc {
    domainId: string;
    docId: number;
    title?: string;
    content?: string;
    difficulty?: number;
    nSubmit?: number;
    nAccept?: number;
}

/** 首次评分后后台生成 AI 基准；失败静默，10 分钟后才重试，不阻塞页面 */
export function ensureAiBaseline(pdoc: AiProblemDoc): void {
    const key = `${pdoc.domainId}/${pdoc.docId}`;
    if (aiPending.has(key)) return;
    if (Date.now() - (aiFailedAt.get(key) || 0) < AI_RETRY_MS) return;
    const task = generateAiBaseline(pdoc)
        .then(() => { aiFailedAt.delete(key); })
        .catch(() => { aiFailedAt.set(key, Date.now()); })
        .finally(() => { aiPending.delete(key); });
    aiPending.set(key, task);
}

function aiRatingConfig() {
    let file: { url?: string; secret?: string } = {};
    try {
        file = JSON.parse(fs.readFileSync('/root/.hydro/ai-server.json', 'utf8'));
    } catch { /* 本地没有这份配置时走环境变量 */ }
    return {
        url: aiServerUrl(file.url),
        secret: process.env.AI_SERVER_HMAC_SECRET || file.secret || 'dev-ai-secret',
    };
}

async function generateAiBaseline(pdoc: AiProblemDoc): Promise<void> {
    if (await aiRatingColl().findOne({ domainId: pdoc.domainId, pid: pdoc.docId })) return;
    const payload = JSON.stringify({
        title: pdoc.title || '',
        statement: String(pdoc.content || '').slice(0, 6000),
        difficulty: pdoc.difficulty || 0,
        passRate: problemPassRate(pdoc),
    });
    const digest = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
    const ts = String(Math.floor(Date.now() / 1000));
    const { url, secret } = aiRatingConfig();
    const signature = crypto.createHmac('sha256', secret)
        .update([ts, 'problem_rating', digest, AI_MODEL].join('\n')).digest('hex');
    const form = new FormData();
    form.append('payload', payload);
    form.append('model', AI_MODEL);
    const res = await fetch(`${url}/internal/problem-rating`, {
        method: 'POST',
        headers: { 'x-ai-timestamp': ts, 'x-ai-signature': signature },
        body: form,
        signal: AbortSignal.timeout(90000),
    });
    if (!res.ok) throw new Error(`AI 评分失败：${res.status} ${await res.text()}`);
    const body = await res.json() as Omit<AiRatingDoc, 'domainId' | 'pid' | 'createdAt' | 'updatedAt'>;
    const now = new Date();
    await aiRatingColl().updateOne(
        { domainId: pdoc.domainId, pid: pdoc.docId },
        { $set: { ...body, updatedAt: now }, $setOnInsert: { createdAt: now } },
        { upsert: true },
    );
}
