import { db, ProblemModel } from 'hydrooj';
import {
    buildIneligibleProblemRpPrediction,
    checkProblemRpIneligibleReason,
    createUserProblemRpPredictor,
    predictProblemPassRp,
    type ProblemPassRpPrediction,
    type ProblemRpEntry,
    type UserProblemRpPredictor,
} from 'hydrooj/src/lib/rpMath';

const SCRATCH_PROBLEM_SUBMISSION_COLL = 'dtoj_scratch_problem_submission';
const TURTLE_ARTWORK_COLL = 'dtoj_turtle_artwork';

function normalizePidList(raw: unknown[]): number[] {
    const out: number[] = [];
    for (const item of raw) {
        const pid = Number(item);
        if (Number.isSafeInteger(pid) && pid > 0) out.push(pid);
    }
    return out;
}

export async function loadUserProblemRpPredictor(
    domainId: string,
    uid: number,
): Promise<UserProblemRpPredictor> {
    const [
        psdocs,
        approvedScratchRaw,
        partialScratchRaw,
        approvedPythonRaw,
        partialPythonRaw,
        domainUserDoc,
    ] = await Promise.all([
        ProblemModel.getMultiStatus(domainId, {
            uid,
            rid: { $ne: null },
            score: { $gt: 0 },
        }).project<{ docId: number, score?: number }>({ docId: 1, score: 1 }).toArray(),
        db.collection(SCRATCH_PROBLEM_SUBMISSION_COLL as any).distinct('pid', {
            domainId,
            uid,
            status: 'approved',
        }),
        db.collection(SCRATCH_PROBLEM_SUBMISSION_COLL as any).distinct('pid', {
            domainId,
            uid,
            status: 'partial',
        }),
        db.collection(TURTLE_ARTWORK_COLL).distinct('pid', {
            domainId,
            uid,
            outcome: 'accepted',
        }),
        db.collection(TURTLE_ARTWORK_COLL).distinct('pid', {
            domainId,
            uid,
            outcome: 'partial',
        }),
        db.collection('domain.user').findOne<{ rpInfo?: Record<string, unknown> }>(
            { domainId, uid },
            { projection: { rpInfo: 1 } },
        ),
    ]);

    const standardScores = new Map<number, number>();
    for (const psdoc of psdocs) {
        const score = Number(psdoc.score) || 0;
        if (score > 0) standardScores.set(psdoc.docId, score);
    }
    const approvedArtworkPids = new Set<number>([
        ...normalizePidList(approvedScratchRaw),
        ...normalizePidList(approvedPythonRaw),
    ]);
    const partialArtworkPids = new Set<number>(
        [
            ...normalizePidList(partialScratchRaw),
            ...normalizePidList(partialPythonRaw),
        ].filter((pid) => !approvedArtworkPids.has(pid)),
    );

    const allPids = [
        ...new Set<number>([
            ...standardScores.keys(),
            ...approvedArtworkPids,
            ...partialArtworkPids,
        ]),
    ];
    const pdocs = allPids.length
        ? await ProblemModel.getMulti('', {
            domainId,
            docId: { $in: allPids },
            hidden: false,
        }).project<ProblemRpEntry>({
            docId: 1,
            pid: 1,
            title: 1,
            tag: 1,
            owner: 1,
            difficulty: 1,
            nSubmit: 1,
            nAccept: 1,
            hidden: 1,
            config: 1,
        }).toArray()
        : [];
    const pmap = new Map<number, ProblemRpEntry>(pdocs.map((pdoc) => [pdoc.docId!, pdoc]));

    return createUserProblemRpPredictor(
        uid,
        standardScores,
        approvedArtworkPids,
        pmap,
        partialArtworkPids,
        domainUserDoc?.rpInfo,
    );
}

export async function loadUserProblemRpPreview(
    domainId: string,
    uid: number,
    pdoc: ProblemRpEntry,
): Promise<ProblemPassRpPrediction | null> {
    if (!domainId || !Number.isSafeInteger(uid) || uid <= 1 || !pdoc) return null;
    const ineligible = checkProblemRpIneligibleReason(uid, pdoc);
    if (ineligible) {
        return buildIneligibleProblemRpPrediction(ineligible);
    }
    const predictor = await loadUserProblemRpPredictor(domainId, uid);
    return predictProblemPassRp(predictor, uid, pdoc);
}
