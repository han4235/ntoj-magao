import {
    db, DomainModel, ForbiddenError, MessageModel, PERM, PRIV,
} from 'hydrooj';
import {
    appendSubjectTracks,
    applyBatchTracksWithinScope,
    canAccessSubjectTrack,
    firstAllowedSubjectTrack,
    mergeTracksWithinScope,
    normalizeSubjectTrack,
    normalizeSubjectTracks,
    resolveAllowedTracks,
    SUBJECT_TRACK_LABELS,
    SUBJECT_TRACK_TRAINING_LABELS,
    SUBJECT_TRACKS,
    subjectTrackTrainingRoute,
    type SubjectTrack,
    type SubjectTrackActor,
} from './subjectTrackRules';

export {
    appendSubjectTracks,
    applyBatchTracksWithinScope,
    canAccessSubjectTrack,
    firstAllowedSubjectTrack,
    mergeTracksWithinScope,
    normalizeSubjectTrack,
    normalizeSubjectTracks,
    resolveAllowedTracks,
    SUBJECT_TRACK_LABELS,
    SUBJECT_TRACK_TRAINING_LABELS,
    SUBJECT_TRACKS,
    subjectTrackTrainingRoute,
    type SubjectTrack,
    type SubjectTrackActor,
};

export function isSubjectTrackAdmin(actor?: SubjectTrackActor | null): boolean {
    if (!actor || !actor._id) return false;
    if (actor.hasPriv?.(PRIV.PRIV_ALL)) return true;
    return actor.hasPerm(PERM.PERM_EDIT_DOMAIN);
}

export async function getUserSubjectTracks(domainId: string, uid: number): Promise<SubjectTrack[]> {
    if (!Number.isSafeInteger(uid) || uid <= 0) return [];
    const dudoc = await DomainModel.getMultiUserInDomain(domainId, { uid })
        .project<{ tracks?: unknown }>({ tracks: 1 })
        .limit(1)
        .next();
    return normalizeSubjectTracks(dudoc?.tracks);
}

export async function getUserSubjectTracksMap(
    domainId: string,
    uids: number[],
): Promise<Record<number, SubjectTrack[]>> {
    const wanted = [...new Set(uids.filter((uid) => Number.isSafeInteger(uid) && uid > 0))];
    if (!wanted.length) return {};
    const dudocs = await DomainModel.getMultiUserInDomain(domainId, { uid: { $in: wanted } })
        .project<{ uid: number; tracks?: unknown }>({ uid: 1, tracks: 1 })
        .toArray();
    const out: Record<number, SubjectTrack[]> = {};
    for (const uid of wanted) out[uid] = [];
    for (const dudoc of dudocs) {
        out[dudoc.uid] = normalizeSubjectTracks(dudoc.tracks);
    }
    return out;
}

export async function getAllowedSubjectTracks(
    domainId: string,
    actor?: SubjectTrackActor | null,
): Promise<SubjectTrack[]> {
    if (!actor || !actor._id) return [];
    if (isSubjectTrackAdmin(actor)) return [...SUBJECT_TRACKS];
    const stored = await getUserSubjectTracks(domainId, actor._id);
    return resolveAllowedTracks(false, stored);
}

export async function assertSubjectTrackAccess(
    domainId: string,
    actor: SubjectTrackActor | null | undefined,
    track: SubjectTrack,
): Promise<SubjectTrack[]> {
    const allowed = await getAllowedSubjectTracks(domainId, actor);
    if (!canAccessSubjectTrack(allowed, track)) {
        throw new ForbiddenError(`你暂未开通「${SUBJECT_TRACK_LABELS[track]}」学科权限，请联系老师或管理员分配。`);
    }
    return allowed;
}

export async function setUserSubjectTracks(
    domainId: string,
    actor: SubjectTrackActor,
    targetUid: number,
    requestedTracks: unknown,
): Promise<SubjectTrack[]> {
    const operatorIsAdmin = isSubjectTrackAdmin(actor);
    const operatorAllowed = await getAllowedSubjectTracks(domainId, actor);
    if (!operatorIsAdmin && !operatorAllowed.length) {
        throw new ForbiddenError('你当前没有可分配的学科权限。');
    }
    const current = await getUserSubjectTracks(domainId, targetUid);
    const next = mergeTracksWithinScope(current, requestedTracks, operatorAllowed, operatorIsAdmin);
    await DomainModel.setUserInDomain(domainId, targetUid, { tracks: next });
    return next;
}

export async function batchSetUserSubjectTracks(
    domainId: string,
    actor: SubjectTrackActor,
    targetUids: number[],
    requestedTracks: unknown,
    mode: 'replace' | 'add' | 'remove' = 'replace',
): Promise<number> {
    const uniqueUids = [...new Set(targetUids.filter((uid) => Number.isSafeInteger(uid) && uid > 0))];
    if (!uniqueUids.length) return 0;
    const operatorIsAdmin = isSubjectTrackAdmin(actor);
    const operatorAllowed = await getAllowedSubjectTracks(domainId, actor);
    if (!operatorIsAdmin && !operatorAllowed.length) {
        throw new ForbiddenError('你当前没有可分配的学科权限。');
    }
    const currentMap = await getUserSubjectTracksMap(domainId, uniqueUids);
    let updated = 0;
    for (const uid of uniqueUids) {
        const current = currentMap[uid] || [];
        const next = applyBatchTracksWithinScope(current, requestedTracks, mode, operatorAllowed, operatorIsAdmin);
        const unchanged = current.length === next.length && current.every((t, i) => t === next[i]);
        if (!unchanged) {
            // eslint-disable-next-line no-await-in-loop
            await DomainModel.setUserInDomain(domainId, uid, { tracks: next });
            updated++;
        }
    }
    return updated;
}

export async function appendTrackToUsers(
    domainId: string,
    uids: number[],
    track: SubjectTrack,
): Promise<number> {
    const uniqueUids = [...new Set(uids.filter((uid) => Number.isSafeInteger(uid) && uid > 0))];
    if (!uniqueUids.length) return 0;
    const currentMap = await getUserSubjectTracksMap(domainId, uniqueUids);
    let updated = 0;
    for (const uid of uniqueUids) {
        const current = currentMap[uid] || [];
        if (current.includes(track)) continue;
        const next = appendSubjectTracks(current, [track]);
        // eslint-disable-next-line no-await-in-loop
        await DomainModel.setUserInDomain(domainId, uid, { tracks: next });
        updated++;
    }
    return updated;
}

export async function getGroupSubjectTrackMap(domainId: string): Promise<Record<string, SubjectTrack>> {
    const docs = await db.collection('user.group')
        .find({ domainId })
        .project<{ name: string; track?: unknown }>({ name: 1, track: 1 })
        .toArray();
    const out: Record<string, SubjectTrack> = {};
    for (const doc of docs) {
        const track = normalizeSubjectTrack(doc.track);
        if (doc.name && track) out[doc.name] = track;
    }
    return out;
}

export async function getGroupSubjectTrack(
    domainId: string,
    groupName: string,
): Promise<SubjectTrack | undefined> {
    if (!groupName) return undefined;
    const doc = await db.collection('user.group')
        .findOne({ domainId, name: groupName }, { projection: { track: 1 } });
    return normalizeSubjectTrack(doc?.track);
}

export async function domainAdminUids(domainId: string): Promise<number[]> {
    const ddoc = await DomainModel.get(domainId);
    const roles = Object.entries(ddoc?.roles || {})
        .filter(([, perm]) => (BigInt(perm) & PERM.PERM_EDIT_DOMAIN) === PERM.PERM_EDIT_DOMAIN)
        .map(([role]) => role);
    roles.push('root');
    const dudocs = await DomainModel.getMultiUserInDomain(domainId, { role: { $in: roles } })
        .project<{ uid: number }>({ uid: 1 })
        .toArray();
    return [...new Set(dudocs.map((d) => d.uid).filter((uid) => Number.isSafeInteger(uid) && uid > 2))];
}

/**
 * 新生加入时给域管理员发送站内信，提醒前往「学科权限」或「管理小组」分配语言权限。
 */
export async function notifyAdminsNewStudents(
    domainId: string,
    students: Array<{ uid: number; uname: string }>,
    options?: { excludeUid?: number; source?: string },
): Promise<number> {
    if (!students.length) return 0;
    const admins = (await domainAdminUids(domainId))
        .filter((uid) => uid !== options?.excludeUid);
    if (!admins.length) return 0;

    const first = students[0];
    const fromUid = first.uid > 0 ? first.uid : 1;
    const prefix = options?.source ? `（${options.source}）` : '';
    const text = students.length === 1
        ? `新生「${first.uname}」（UID #${first.uid}）已加入${prefix}，当前暂未分配学科权限，请前往 [学科权限](/domain/tracks?q=${encodeURIComponent(first.uname)}) 或 [管理小组](/group) 为其分班/开通学科。`
        : `新增 ${students.length} 名学生${prefix}：${students.slice(0, 10).map((s) => `${s.uname}(#${s.uid})`).join('、')}${students.length > 10 ? ' 等' : ''}，请前往 [学科权限](/domain/tracks?track=none) 或 [管理小组](/group) 为其分班/开通学科。`;

    await Promise.all(admins.map((adminUid) => MessageModel.send(
        fromUid,
        adminUid,
        text,
        MessageModel.FLAG_UNREAD,
    )));
    return admins.length;
}

export async function setGroupSubjectTrack(
    domainId: string,
    groupName: string,
    rawTrack: unknown,
): Promise<SubjectTrack | ''> {
    const normalized = normalizeSubjectTrack(rawTrack) || '';
    if (normalized) {
        await db.collection('user.group').updateOne(
            { domainId, name: groupName },
            { $set: { track: normalized } },
        );
    } else {
        await db.collection('user.group').updateOne(
            { domainId, name: groupName },
            { $unset: { track: '' } },
        );
    }
    return normalized;
}
