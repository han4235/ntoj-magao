import { ObjectId } from 'mongodb';
import {
    db, Logger, MessageModel, UserModel,
} from 'hydrooj';
import {
    canManageGroups, manageableGroups, managesAllGroups,
    jumpURL, thingText, wechatTime,
} from 'dtoj-ui';
import type { HomeworkReviewAttachment } from 'dtoj-ui';
import {
    buildRecordNoteNotifications,
    type BuiltRecordNoteNotifications,
    type ManagedStudentScope,
} from './recordNoteRules';

export interface RecordNoteDoc {
    _id: ObjectId;
    domainId: string;
    rid: ObjectId;
    uid: number;
    pid: number;
    authorUid: number;
    source: 'manual' | 'ai';
    content: string;
    attachments: HomeworkReviewAttachment[];
    createdAt: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_record_note: RecordNoteDoc;
    }
}

const NOTE_COLL = 'dtoj_record_note';
const logger = new Logger('dtoj-record-note');
let noteIndexEnsured = false;

function noteColl() {
    return db.collection(NOTE_COLL);
}

async function ensureNoteIndex() {
    if (noteIndexEnsured) return;
    await noteColl().createIndex({ domainId: 1, rid: 1, createdAt: 1 });
    noteIndexEnsured = true;
}

export async function resolveManagedStudentScope(
    domainId: string,
    actor: { _id: number; hasPerm: (...perms: bigint[]) => boolean } | null | undefined,
): Promise<ManagedStudentScope> {
    if (!actor || !actor._id) return null;
    if (managesAllGroups(actor)) return 'all';
    if (!canManageGroups(actor)) return null;
    const groups = await manageableGroups(domainId, actor);
    const uids = new Set<number>();
    for (const gdoc of groups) {
        for (const uid of gdoc.uids || []) {
            if (Number.isInteger(uid) && uid > 0) uids.add(uid);
        }
    }
    return uids;
}

export async function listRecordNotes(domainId: string, rid: ObjectId): Promise<RecordNoteDoc[]> {
    return await noteColl()
        .find({ domainId, rid })
        .sort({ createdAt: 1, _id: 1 })
        .toArray() as RecordNoteDoc[];
}

export async function getRecordNote(domainId: string, rid: ObjectId, nid: ObjectId): Promise<RecordNoteDoc | null> {
    return await noteColl().findOne({ _id: nid, domainId, rid }) as RecordNoteDoc | null;
}

export async function createRecordNote(data: Omit<RecordNoteDoc, 'createdAt'> & { createdAt?: Date }): Promise<RecordNoteDoc> {
    await ensureNoteIndex();
    const doc: RecordNoteDoc = {
        ...data,
        createdAt: data.createdAt || new Date(),
    };
    await noteColl().insertOne(doc);
    return doc;
}

export async function deleteRecordNote(domainId: string, rid: ObjectId, nid: ObjectId): Promise<boolean> {
    const res = await noteColl().deleteOne({ _id: nid, domainId, rid });
    return res.deletedCount > 0;
}

export async function countRecordNotesByRids(domainId: string, rids: ObjectId[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (!rids.length) return counts;
    const rows = await noteColl()
        .find({ domainId, rid: { $in: rids } })
        .project<{ rid: ObjectId }>({ rid: 1 })
        .toArray();
    for (const row of rows) {
        const key = row.rid.toHexString();
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
}

export async function notifyRecordNoteCreated(
    ctx: { parallel?: (event: any, payload: any) => Promise<unknown> } | null | undefined,
    input: {
        domainId: string;
        rid: ObjectId;
        teacherUid: number;
        studentUid: number;
        problemTitle: string;
        pid: number;
        noteContent: string;
        hasAttachments?: boolean;
    },
): Promise<void> {
    if (!Number.isInteger(input.studentUid) || input.studentUid <= 0 || input.studentUid === input.teacherUid) return;
    let teacherName = `用户#${input.teacherUid}`;
    let studentName = `用户#${input.studentUid}`;
    try {
        const users = await UserModel.getListForRender(
            input.domainId,
            [input.teacherUid, input.studentUid],
            ['displayName'],
        );
        teacherName = String(users[input.teacherUid]?.displayName || users[input.teacherUid]?.uname || teacherName);
        studentName = String(users[input.studentUid]?.displayName || users[input.studentUid]?.uname || studentName);
    } catch {
        // Fallback to uid labels when user display lookup fails.
    }
    const built: BuiltRecordNoteNotifications = buildRecordNoteNotifications({
        domainId: input.domainId,
        rid: input.rid.toHexString(),
        teacherUid: input.teacherUid,
        teacherName,
        studentUid: input.studentUid,
        studentName,
        problemLabel: String(input.problemTitle || `P${input.pid}`).trim() || `P${input.pid}`,
        noteContent: input.noteContent,
        hasAttachments: input.hasAttachments,
        formatters: { thingText, wechatTime, jumpURL },
    });
    if (built.site && built.site.to.length) {
        try {
            await MessageModel.send(
                built.site.from,
                built.site.to,
                JSON.stringify(built.site.body),
                MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
            );
        } catch (err) {
            logger.warn('record note site message failed: %s', err instanceof Error ? err.message : String(err));
        }
    }
    if (built.wechat.length && ctx?.parallel) {
        void (async () => {
            for (const payload of built.wechat) {
                try {
                    // eslint-disable-next-line no-await-in-loop
                    await ctx.parallel!('wechat/homework-reviewed', payload);
                } catch (err) {
                    logger.warn('record note wechat notice failed: %s', err instanceof Error ? err.message : String(err));
                }
            }
        })();
    }
}
