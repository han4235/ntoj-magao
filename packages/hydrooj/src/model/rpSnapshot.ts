import db from '../service/db';

interface RpSnapshot {
    _id: string;
    domainId: string;
    uid: number;
    day: Date;
    rp: number;
}

declare module '../service/db' {
    interface Collections {
        'domain.rp.snapshot': RpSnapshot;
    }
}

export async function saveRpSnapshot() {
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    const snapshots = db.collection('domain.rp.snapshot');
    const users = db.collection('domain.user').find({ join: true, uid: { $gt: 1 } })
        .project<{ domainId: string; uid: number; rp?: number }>({ domainId: 1, uid: 1, rp: 1 });
    let bulk = snapshots.initializeUnorderedBulkOp();
    let count = 0;
    let inserted = 0;
    for await (const { domainId, uid, rp } of users) {
        bulk.find({ _id: `${domainId}:${uid}:${day.getTime()}` }).upsert()
            .updateOne({ $setOnInsert: { domainId, uid, day, rp: rp ?? 0 } });
        if (++count % 1000 === 0) {
            inserted += (await bulk.execute()).upsertedCount;
            bulk = snapshots.initializeUnorderedBulkOp();
        }
    }
    if (count % 1000) inserted += (await bulk.execute()).upsertedCount;
    return { day, count, inserted };
}
