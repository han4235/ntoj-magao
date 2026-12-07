export const SUBJECT_TRACKS = ['cpp', 'python', 'scratch'] as const;

export type SubjectTrack = typeof SUBJECT_TRACKS[number];

export const SUBJECT_TRACK_LABELS: Record<SubjectTrack, string> = {
    cpp: 'C++',
    python: 'Python',
    scratch: 'Scratch',
};

export const SUBJECT_TRACK_SHORT_LABELS: Record<SubjectTrack, string> = {
    cpp: 'C++',
    python: 'Python',
    scratch: 'Scratch',
};

export const SUBJECT_TRACK_TRAINING_LABELS: Record<SubjectTrack, string> = {
    cpp: 'C++训练',
    python: 'Python训练',
    scratch: 'Scratch训练',
};

export interface SubjectTrackActor {
    _id: number;
    hasPerm(...perms: bigint[]): boolean;
    hasPriv?(...privs: number[]): boolean;
}

export function normalizeSubjectTrack(raw: unknown): SubjectTrack | undefined {
    const val = String(raw ?? '').trim().toLowerCase();
    if (val === 'cpp' || val === 'c++') return 'cpp';
    if (val === 'python' || val === 'py') return 'python';
    if (val === 'scratch') return 'scratch';
    return undefined;
}

export function normalizeSubjectTracks(raw: unknown): SubjectTrack[] {
    const items = Array.isArray(raw)
        ? raw
        : typeof raw === 'string'
            ? raw.split(/[,，\s]+/)
            : [];
    const set = new Set<SubjectTrack>();
    for (const item of items) {
        const track = normalizeSubjectTrack(item);
        if (track) set.add(track);
    }
    return SUBJECT_TRACKS.filter((t) => set.has(t));
}

export function resolveAllowedTracks(isAdmin: boolean, storedTracks: unknown): SubjectTrack[] {
    if (isAdmin) return [...SUBJECT_TRACKS];
    return normalizeSubjectTracks(storedTracks);
}

export function canAccessSubjectTrack(
    allowedTracks: readonly SubjectTrack[],
    track: SubjectTrack,
): boolean {
    return allowedTracks.includes(track);
}

export function firstAllowedSubjectTrack(
    allowedTracks: readonly SubjectTrack[],
): SubjectTrack | undefined {
    return SUBJECT_TRACKS.find((t) => allowedTracks.includes(t));
}

/**
 * 范围受限的学科合并（防越权核心规则）：
 * - 域管理员可自由设置任意学科组合。
 * - 非管理员（教师）只能增删「操作者自己拥有」的学科，
 *   目标学生已有的、但操作者不拥有的学科必须原封不动保留。
 */
export function mergeTracksWithinScope(
    currentTargetTracks: unknown,
    requestedTracks: unknown,
    operatorAllowedTracks: readonly SubjectTrack[],
    operatorIsAdmin: boolean,
): SubjectTrack[] {
    const desired = new Set(normalizeSubjectTracks(requestedTracks));
    if (operatorIsAdmin) {
        return SUBJECT_TRACKS.filter((t) => desired.has(t));
    }
    const current = new Set(normalizeSubjectTracks(currentTargetTracks));
    const scope = new Set(operatorAllowedTracks);
    const out: SubjectTrack[] = [];
    for (const track of SUBJECT_TRACKS) {
        if (scope.has(track)) {
            if (desired.has(track)) out.push(track);
        } else if (current.has(track)) {
            out.push(track);
        }
    }
    return out;
}

export function applyBatchTracksWithinScope(
    currentTargetTracks: unknown,
    requestedTracks: unknown,
    mode: 'replace' | 'add' | 'remove',
    operatorAllowedTracks: readonly SubjectTrack[],
    operatorIsAdmin: boolean,
): SubjectTrack[] {
    const current = new Set(normalizeSubjectTracks(currentTargetTracks));
    const scope = new Set(operatorIsAdmin ? SUBJECT_TRACKS : operatorAllowedTracks);
    const req = normalizeSubjectTracks(requestedTracks).filter((t) => scope.has(t));

    if (mode === 'replace') {
        return mergeTracksWithinScope(currentTargetTracks, req, operatorAllowedTracks, operatorIsAdmin);
    }
    if (mode === 'add') {
        for (const t of req) current.add(t);
        return SUBJECT_TRACKS.filter((t) => current.has(t));
    }
    for (const t of req) current.delete(t);
    return SUBJECT_TRACKS.filter((t) => current.has(t));
}

export function appendSubjectTracks(
    currentTracks: unknown,
    toAdd: readonly SubjectTrack[],
): SubjectTrack[] {
    const set = new Set(normalizeSubjectTracks(currentTracks));
    for (const t of toAdd) {
        const normalized = normalizeSubjectTrack(t);
        if (normalized) set.add(normalized);
    }
    return SUBJECT_TRACKS.filter((t) => set.has(t));
}

export function subjectTrackTrainingRoute(track: SubjectTrack): string {
    if (track === 'python') return 'dtoj_training_python';
    if (track === 'scratch') return 'dtoj_scratch_training';
    return 'training_main';
}

export function inferTrackFromGroupName(name: string): SubjectTrack | undefined {
    const s = String(name || '').trim().toLowerCase();
    if (!s) return undefined;
    if (/(scratch|图形化|少儿编程|积木编程)/i.test(s)) return 'scratch';
    if (/(python|\bpy\b|蟒蛇)/i.test(s)) return 'python';
    if (/(c\+\+|cpp|csp|noip|noi|信奥|信息学|算法|提高组|普及组)/i.test(s)) return 'cpp';
    return undefined;
}

export function inferTrackFromRecordLang(lang: string): SubjectTrack | undefined {
    const s = String(lang || '').trim().toLowerCase();
    if (!s) return undefined;
    if (s === 'scratch' || s.startsWith('scratch.')) return 'scratch';
    if (s === 'py' || s.startsWith('py.') || s.startsWith('python')) return 'python';
    if (s === 'cc' || s.startsWith('cc.') || s === 'c' || s.startsWith('c.') || s.includes('cpp') || s.includes('c++')) return 'cpp';
    return undefined;
}
