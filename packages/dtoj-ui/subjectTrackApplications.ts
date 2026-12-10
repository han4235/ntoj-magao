import { db, ObjectId } from 'hydrooj';
import { normalizeSubjectTracks, type SubjectTrack } from './subjectTracks';
import { isTrackRequiredPath, normalizeApplicationNote } from './subjectTrackApplicationRules';

export { isTrackRequiredPath, normalizeApplicationNote };

export const TRACK_APPLICATION_COLL = 'dtoj.track_applications';

export interface SubjectTrackApplicationDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    uname: string;
    realName: string;
    note: string;
    requestedTracks: SubjectTrack[];
    status: 'pending' | 'approved' | 'rejected';
    assignedTracks?: SubjectTrack[];
    reviewerUid?: number;
    reviewNote?: string;
    createdAt: Date;
    updatedAt: Date;
    reviewedAt?: Date;
}

export async function submitTrackApplication(
    domainId: string,
    uid: number,
    uname: string,
    payload: { tracks: unknown; realName?: unknown; note?: unknown },
): Promise<SubjectTrackApplicationDoc> {
    const requestedTracks = normalizeSubjectTracks(payload.tracks);
    if (!requestedTracks.length) {
        throw new Error('请至少选择一个需要开通的学科');
    }
    const realName = normalizeApplicationNote(payload.realName, 40);
    const note = normalizeApplicationNote(payload.note, 200);
    const now = new Date();
    const coll = db.collection<SubjectTrackApplicationDoc>(TRACK_APPLICATION_COLL as any);
    const existing = await coll.findOne({ domainId, uid, status: 'pending' });
    if (existing) {
        await coll.updateOne(
            { _id: existing._id },
            {
                $set: {
                    uname,
                    realName,
                    note,
                    requestedTracks,
                    updatedAt: now,
                },
            },
        );
        return {
            ...existing,
            uname,
            realName,
            note,
            requestedTracks,
            updatedAt: now,
        };
    }
    const doc: SubjectTrackApplicationDoc = {
        _id: new ObjectId(),
        domainId,
        uid,
        uname,
        realName,
        note,
        requestedTracks,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
    };
    await coll.insertOne(doc);
    return doc;
}

export async function getLatestTrackApplication(
    domainId: string,
    uid: number,
): Promise<SubjectTrackApplicationDoc | null> {
    const coll = db.collection<SubjectTrackApplicationDoc>(TRACK_APPLICATION_COLL as any);
    return await coll.findOne({ domainId, uid }, { sort: { updatedAt: -1, _id: -1 } });
}

export async function listPendingTrackApplications(
    domainId: string,
): Promise<SubjectTrackApplicationDoc[]> {
    const coll = db.collection<SubjectTrackApplicationDoc>(TRACK_APPLICATION_COLL as any);
    return await coll.find({ domainId, status: 'pending' })
        .sort({ updatedAt: -1, _id: -1 })
        .limit(100)
        .toArray();
}

export async function resolveTrackApplication(
    domainId: string,
    appId: ObjectId,
    status: 'approved' | 'rejected',
    reviewerUid: number,
    assignedTracks?: SubjectTrack[],
    reviewNote = '',
): Promise<SubjectTrackApplicationDoc | null> {
    const coll = db.collection<SubjectTrackApplicationDoc>(TRACK_APPLICATION_COLL as any);
    const doc = await coll.findOne({ _id: appId, domainId });
    if (!doc) return null;
    const now = new Date();
    await coll.updateOne(
        { _id: appId, domainId },
        {
            $set: {
                status,
                reviewerUid,
                ...(assignedTracks ? { assignedTracks } : {}),
                reviewNote: normalizeApplicationNote(reviewNote, 200),
                reviewedAt: now,
                updatedAt: now,
            },
        },
    );
    return doc;
}

export async function markUserPendingApplicationsApproved(
    domainId: string,
    uids: number[],
    reviewerUid: number,
    assignedTracks: SubjectTrack[],
): Promise<void> {
    if (!uids.length || !assignedTracks.length) return;
    const coll = db.collection<SubjectTrackApplicationDoc>(TRACK_APPLICATION_COLL as any);
    const now = new Date();
    await coll.updateMany(
        { domainId, uid: { $in: uids }, status: 'pending' },
        {
            $set: {
                status: 'approved',
                reviewerUid,
                assignedTracks,
                reviewedAt: now,
                updatedAt: now,
            },
        },
    );
}
