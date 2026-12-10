import { db, ObjectId } from 'hydrooj';

export type TurtleArtworkContextType = 'homework' | 'training' | 'classroom' | 'problem';
export type TurtleArtworkOutcome = 'pending' | 'accepted' | 'partial' | 'revise' | 'saved';
export type TurtleArtworkRunStatus = 'not_run' | 'completed' | 'failed' | 'timeout' | 'stopped';

export function isPythonArtworkProblem(pdoc: { tag?: string[] } | null | undefined) {
    const tags = pdoc?.tag || [];
    return tags.includes('Turtle作品') || tags.includes('Python作品题') || tags.includes('教学题');
}

export interface TurtleArtworkDoc {
    _id: ObjectId;
    domainId: string;
    /** Homework id retained for compatibility with existing artwork records. */
    tid?: ObjectId;
    contextType?: TurtleArtworkContextType;
    contextId?: ObjectId;
    uid: number;
    pid: number;
    version: number;
    code: string;
    previewPath?: string;
    runStatus: TurtleArtworkRunStatus;
    runOutput: string;
    runError: string;
    outcome: TurtleArtworkOutcome;
    feedback: string;
    reviewer?: number;
    reviewedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_turtle_artwork: TurtleArtworkDoc;
    }
}

const COLLECTION = 'dtoj_turtle_artwork';
let indexesReady = false;

function collection() {
    return db.collection(COLLECTION);
}

async function ensureIndexes() {
    if (indexesReady) return;
    await Promise.all([
        collection().createIndex({ domainId: 1, tid: 1, uid: 1, pid: 1, version: -1 }),
        collection().createIndex({ domainId: 1, tid: 1, uid: 1, pid: 1, createdAt: -1 }),
        collection().createIndex({ domainId: 1, contextType: 1, contextId: 1, uid: 1, pid: 1, version: -1 }),
        collection().createIndex({ domainId: 1, createdAt: -1, _id: -1 }),
        collection().createIndex({ domainId: 1, uid: 1, createdAt: -1, _id: -1 }),
    ]);
    indexesReady = true;
}

export async function latestTurtleArtwork(
    domainId: string, tid: ObjectId, uid: number, pid: number,
) {
    return await collection().findOne({ domainId, tid, uid, pid }, { sort: { version: -1 } }) as TurtleArtworkDoc | null;
}

export async function listLatestTurtleArtworks(
    domainId: string, tid: ObjectId, uids: number[], pids: number[],
) {
    if (!uids.length || !pids.length) return [] as TurtleArtworkDoc[];
    const rows = await collection().find({ domainId, tid, uid: { $in: uids }, pid: { $in: pids } })
        .sort({ version: -1 }).toArray() as TurtleArtworkDoc[];
    const latest = new Map<string, TurtleArtworkDoc>();
    for (const row of rows) {
        const key = `${row.uid}:${row.pid}`;
        if (!latest.has(key)) latest.set(key, row);
    }
    return [...latest.values()];
}

export async function listLatestTurtleArtworksForHomeworks(
    domainId: string, tids: ObjectId[], uids?: number[],
) {
    if (!tids.length) return [] as TurtleArtworkDoc[];
    const query: Record<string, any> = { domainId, tid: { $in: tids } };
    if (uids?.length) query.uid = { $in: uids };
    const rows = await collection().find(query).sort({ version: -1 }).toArray() as TurtleArtworkDoc[];
    const latest = new Map<string, TurtleArtworkDoc>();
    for (const row of rows) {
        const key = `${row.tid}:${row.uid}:${row.pid}`;
        if (!latest.has(key)) latest.set(key, row);
    }
    return [...latest.values()];
}

export async function getTurtleArtwork(domainId: string, id: ObjectId) {
    return await collection().findOne({ domainId, _id: id }) as TurtleArtworkDoc | null;
}

export async function createTurtleArtwork(data: Pick<
    TurtleArtworkDoc, 'domainId' | 'uid' | 'pid' | 'code' | 'previewPath' | 'runStatus' | 'runOutput' | 'runError'
> & {
    contextType: TurtleArtworkContextType;
    contextId?: ObjectId;
    tid?: ObjectId;
}) {
    await ensureIndexes();
    const query: Record<string, any> = {
        domainId: data.domainId, uid: data.uid, pid: data.pid,
    };
    if (data.contextType === 'homework') {
        const homeworkId = data.contextId || data.tid;
        query.$or = [
            { tid: homeworkId },
            { contextType: 'homework', contextId: homeworkId },
        ];
    } else {
        query.contextType = data.contextType;
        query.contextId = data.contextId || { $exists: false };
    }
    const previous = await collection().findOne(query, { sort: { version: -1 } }) as TurtleArtworkDoc | null;
    const now = new Date();
    const { contextId, ...fields } = data;
    const doc: TurtleArtworkDoc = {
        ...fields,
        ...(contextId ? { contextId } : {}),
        _id: new ObjectId(),
        version: (previous?.version || 0) + 1,
        outcome: ['homework', 'classroom'].includes(data.contextType) ? 'pending' : 'saved',
        feedback: '',
        createdAt: now,
        updatedAt: now,
    };
    await collection().insertOne(doc);
    return doc;
}

export async function listTurtleArtworksForProblem(
    domainId: string,
    pid: number,
    options: { uids?: number[]; contextType?: TurtleArtworkContextType; contextId?: ObjectId } = {},
) {
    const query: Record<string, any> = { domainId, pid };
    if (options.uids) {
        if (!options.uids.length) return [] as TurtleArtworkDoc[];
        query.uid = { $in: options.uids };
    }
    if (options.contextType === 'homework' && options.contextId) {
        query.$or = [
            { tid: options.contextId },
            { contextType: 'homework', contextId: options.contextId },
        ];
    } else {
        if (options.contextType) query.contextType = options.contextType;
        if (options.contextId) query.contextId = options.contextId;
    }
    const rows = await collection().find(query).sort({ createdAt: -1, _id: -1 }).limit(500).toArray();
    return rows as TurtleArtworkDoc[];
}

export async function listTurtleArtworksForRecordList(
    domainId: string,
    options: {
        uid?: number;
        pid?: number;
        source?: 'practice' | 'contest';
        limit?: number;
        offset?: number;
    } = {},
) {
    await ensureIndexes();
    const query: Record<string, any> = { domainId };
    if (options.uid !== undefined) query.uid = options.uid;
    if (options.pid !== undefined) query.pid = options.pid;
    if (options.source === 'contest') {
        query.$or = [
            { contextType: 'homework' },
            { tid: { $exists: true } },
        ];
    } else if (options.source === 'practice') {
        query.$and = [
            { contextType: { $ne: 'homework' } },
            { tid: { $exists: false } },
        ];
    }
    const limit = Math.max(1, Math.min(options.limit || 100, 500));
    const [rows, total] = await Promise.all([
        collection().find(query).sort({ createdAt: -1, _id: -1 }).skip(options.offset || 0).limit(limit).toArray(),
        collection().countDocuments(query),
    ]);
    return { rows: rows as TurtleArtworkDoc[], total };
}

export async function reviewTurtleArtwork(
    domainId: string, id: ObjectId, reviewer: number,
    outcome: Exclude<TurtleArtworkOutcome, 'pending' | 'saved'>, feedback: string,
) {
    const now = new Date();
    const result = await collection().updateOne(
        { domainId, _id: id },
        { $set: { outcome, feedback, reviewer, reviewedAt: now, updatedAt: now } },
    );
    return result.matchedCount > 0;
}
