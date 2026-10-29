import crypto from 'node:crypto';
import fs from 'node:fs';
import { db, ObjectId } from 'hydrooj';
import type { HomeworkReviewAttachment } from './homeworkReviewAttachment';

export type HomeworkReviewOutcome = 'accepted' | 'revise';
export type HomeworkReviewSource = 'manual' | 'ai';

export interface HomeworkReviewDoc {
    _id: ObjectId;
    domainId: string;
    tid: ObjectId;
    uid: number;
    pid: number;
    rid: ObjectId;
    outcome: HomeworkReviewOutcome;
    source: HomeworkReviewSource;
    feedback: string;
    attachments?: HomeworkReviewAttachment[];
    reviewer: number;
    notifiedAt?: Date;
    notifiedKey?: string;
    createdAt: Date;
    updatedAt: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_homework_review: HomeworkReviewDoc;
    }
}

const REVIEW_COLL = 'dtoj_homework_review';
export const HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS = 20000;
let reviewIndexEnsured = false;

function collection() {
    return db.collection(REVIEW_COLL);
}

async function ensureReviewIndex() {
    if (reviewIndexEnsured) return;
    await collection().createIndex(
        { domainId: 1, tid: 1, uid: 1, pid: 1, rid: 1 },
        { unique: true },
    );
    reviewIndexEnsured = true;
}

export async function listHomeworkReviews(
    domainId: string, tid: ObjectId, uid: number, rids: ObjectId[],
) {
    if (!rids.length) return [] as HomeworkReviewDoc[];
    return await collection().find({ domainId, tid, uid, rid: { $in: rids } }).toArray() as HomeworkReviewDoc[];
}

export async function saveHomeworkReview(
    data: Omit<HomeworkReviewDoc, '_id' | 'createdAt' | 'updatedAt'>,
) {
    await ensureReviewIndex();
    const now = new Date();
    await collection().updateOne(
        {
            domainId: data.domainId,
            tid: data.tid,
            uid: data.uid,
            pid: data.pid,
            rid: data.rid,
        },
        {
            $set: { ...data, updatedAt: now },
            $setOnInsert: { _id: new ObjectId(), createdAt: now },
        },
        { upsert: true },
    );
}

export async function markHomeworkReviewNotified(
    domainId: string, tid: ObjectId, uid: number, pid: number, rid: ObjectId, notifiedKey: string,
) {
    await collection().updateOne(
        { domainId, tid, uid, pid, rid },
        { $set: { notifiedAt: new Date(), notifiedKey } },
    );
}

function aiServerConfig() {
    let file: { url?: string, secret?: string } = {};
    try {
        file = JSON.parse(fs.readFileSync('/root/.hydro/ai-server.json', 'utf8'));
    } catch {
        // Use the environment values when the local config file is absent.
    }
    return {
        url: (process.env.AI_SERVER_URL || file.url || 'http://host.docker.internal:8090').replace(/\/$/, ''),
        secret: process.env.AI_SERVER_HMAC_SECRET || file.secret || 'dev-ai-secret',
    };
}

export function truncateUtf8(value: string, maxBytes: number) {
    let result = '';
    for (const char of value) {
        if (Buffer.byteLength(result, 'utf8') + Buffer.byteLength(char, 'utf8') > maxBytes) break;
        result += char;
    }
    return result.length < value.length ? `${result}\n[内容过长，后续部分已省略]` : result;
}

function homeworkPromptForFormData(value: string) {
    const canonical = value.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n');
    return truncateUtf8(canonical, 58 * 1024)
        .replace(/\r\n?/g, '\n')
        .replace(/\n/g, '\r\n');
}

/** Ask the configured language model for feedback. The result remains a teacher-confirmed draft. */
export async function requestHomeworkAiFeedback(prompt: string, model = '') {
    // FormData normalizes line endings; sign the same CRLF text that the AI server receives.
    const data = homeworkPromptForFormData(prompt);
    const digest = crypto.createHash('sha256').update(data, 'utf8').digest('hex');
    const ts = String(Math.floor(Date.now() / 1000));
    const { url, secret } = aiServerConfig();
    const signature = crypto.createHmac('sha256', secret)
        .update([ts, 'homework_code_review', digest, ...(model ? [model] : [])].join('\n'))
        .digest('hex');
    const form = new FormData();
    form.append('prompt', data);
    form.append('model', model);
    const response = await fetch(`${url}/internal/homework-review`, {
        method: 'POST',
        headers: { 'x-ai-timestamp': ts, 'x-ai-signature': signature },
        body: form,
    });
    const raw = await response.text();
    let body: any = {};
    try {
        body = raw ? JSON.parse(raw) : {};
    } catch {
        body = { detail: raw };
    }
    if (!response.ok) {
        const detail = body.detail || body.error || raw || String(response.status);
        throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
    }
    const feedback = String(body.text || '').trim();
    if (!feedback) throw new Error('AI 没有返回批改建议');
    return truncateUtf8(feedback, 80 * 1024);
}
