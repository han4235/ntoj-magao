export interface RankCandidate {
    uid: number;
    rp: number;
    problemRp: number;
    joycodeRp: number;
    contestRp: number;
    mainLanguage?: string;
}

export type PodiumSeatKey = 'champion' | 'runner_up' | 'third';

export interface PodiumEntry {
    uid: number;
    rank: 1 | 2 | 3;
    seatKey: PodiumSeatKey;
    seatTitle: string;
    shortTitle: string;
    seatIcon: string;
    rp: number;
    problemRp: number;
    joycodeRp: number;
    contestRp: number;
    mainLanguage?: string;
}

export type MasterTrackKey = 'problem' | 'contest' | 'joycode' | 'lang_cpp' | 'lang_py' | 'lang_scratch';

export interface MasterTrackEntry {
    key: MasterTrackKey;
    title: string;
    icon: string;
    theme: 'blue' | 'rose' | 'emerald' | 'indigo' | 'amber' | 'orange';
    metricLabel: string;
    metricValue: number;
    metricText: string;
    uid: number;
    rp: number;
    mainLanguage?: string;
}

export interface RankHonorSummary {
    podiumRank?: 1 | 2 | 3;
    seatKey?: PodiumSeatKey;
    seatTitle?: string;
    shortTitle?: string;
    seatIcon?: string;
    masters: Array<{
        key: MasterTrackKey;
        title: string;
        icon: string;
        theme: MasterTrackEntry['theme'];
    }>;
    visibleMasters: Array<{
        key: MasterTrackKey;
        title: string;
        icon: string;
        theme: MasterTrackEntry['theme'];
    }>;
    extraMasterCount: number;
    extraMasterTooltip: string;
}

export interface RankHallOfFameResult {
    podium: PodiumEntry[];
    masters: MasterTrackEntry[];
    honorsByUid: Record<number, RankHonorSummary>;
}

const PODIUM_META: ReadonlyArray<{
    rank: 1 | 2 | 3;
    seatKey: PodiumSeatKey;
    seatTitle: string;
    shortTitle: string;
    seatIcon: string;
}> = [
    { rank: 1, seatKey: 'champion', seatTitle: '全站状元', shortTitle: '状元', seatIcon: '👑' },
    { rank: 2, seatKey: 'runner_up', seatTitle: '全站榜眼', shortTitle: '榜眼', seatIcon: '🥈' },
    { rank: 3, seatKey: 'third', seatTitle: '全站探花', shortTitle: '探花', seatIcon: '🥉' },
];

export function normalizeLangGroup(lang?: string): 'cpp' | 'py' | 'scratch' | null {
    if (!lang) return null;
    const s = lang.trim().toLowerCase();
    if (!s) return null;
    if (s.includes('c++') || s === 'cc' || s === 'cpp' || s.startsWith('g++')) return 'cpp';
    if (s.includes('python') || s.includes('pypy') || s === 'py') return 'py';
    if (s.includes('scratch')) return 'scratch';
    return null;
}

function formatMetric(value: number, integer = false): string {
    if (!Number.isFinite(value) || value <= 0) return '0';
    if (integer) return Math.round(value).toString();
    return Number(value.toFixed(1)).toString();
}

function pickLeader(
    candidates: RankCandidate[],
    metric: (c: RankCandidate) => number,
    tieBreaker: (c: RankCandidate) => number = (c) => c.rp,
): { candidate: RankCandidate; value: number } | null {
    let best: RankCandidate | null = null;
    let bestVal = 0;
    let bestTie = -Infinity;
    for (const c of candidates) {
        const val = metric(c);
        if (!Number.isFinite(val) || val <= 0) continue;
        const tie = tieBreaker(c);
        if (
            !best
            || val > bestVal + 1e-9
            || (Math.abs(val - bestVal) <= 1e-9 && (tie > bestTie + 1e-9 || (Math.abs(tie - bestTie) <= 1e-9 && c.uid < best.uid)))
        ) {
            best = c;
            bestVal = val;
            bestTie = tie;
        }
    }
    return best ? { candidate: best, value: bestVal } : null;
}

export function buildRankHallOfFame(candidates: RankCandidate[]): RankHallOfFameResult {
    const valid = candidates.filter((c) => Number.isFinite(c.rp) && c.rp > 0);
    const byTotalRp = [...valid].sort((a, b) => {
        if (Math.abs(b.rp - a.rp) > 1e-9) return b.rp - a.rp;
        return a.uid - b.uid;
    });

    const podium: PodiumEntry[] = byTotalRp.slice(0, 3).map((c, idx) => {
        const meta = PODIUM_META[idx];
        return {
            uid: c.uid,
            rank: meta.rank,
            seatKey: meta.seatKey,
            seatTitle: meta.seatTitle,
            shortTitle: meta.shortTitle,
            seatIcon: meta.seatIcon,
            rp: Math.round(c.rp),
            problemRp: c.problemRp,
            joycodeRp: c.joycodeRp,
            contestRp: c.contestRp,
            mainLanguage: c.mainLanguage,
        };
    });

    const masters: MasterTrackEntry[] = [];
    const pushTrack = (
        spec: {
            key: MasterTrackKey;
            title: string;
            icon: string;
            theme: MasterTrackEntry['theme'];
            metricLabel: string;
            integer?: boolean;
        },
        pool: RankCandidate[],
        metric: (c: RankCandidate) => number,
        tieBreaker?: (c: RankCandidate) => number,
    ) => {
        const picked = pickLeader(pool, metric, tieBreaker);
        if (!picked) return;
        masters.push({
            key: spec.key,
            title: spec.title,
            icon: spec.icon,
            theme: spec.theme,
            metricLabel: spec.metricLabel,
            metricValue: picked.value,
            metricText: formatMetric(picked.value, Boolean(spec.integer)),
            uid: picked.candidate.uid,
            rp: Math.round(picked.candidate.rp),
            mainLanguage: picked.candidate.mainLanguage,
        });
    };

    pushTrack(
        { key: 'problem', title: '题海宗师', icon: '📚', theme: 'blue', metricLabel: '题目 RP' },
        valid,
        (c) => c.problemRp,
    );
    pushTrack(
        { key: 'contest', title: '赛场战神', icon: '⚔️', theme: 'rose', metricLabel: '比赛 RP' },
        valid,
        (c) => c.contestRp,
    );
    pushTrack(
        { key: 'joycode', title: '闯关达人', icon: '🏝️', theme: 'emerald', metricLabel: '乐叮岛闯关' },
        valid,
        (c) => c.joycodeRp,
    );
    pushTrack(
        { key: 'lang_cpp', title: 'C++ 首席', icon: '⚡', theme: 'indigo', metricLabel: 'C++ 总 RP', integer: true },
        valid.filter((c) => normalizeLangGroup(c.mainLanguage) === 'cpp'),
        (c) => c.rp,
        (c) => c.problemRp,
    );
    pushTrack(
        { key: 'lang_py', title: 'Python 首席', icon: '🐍', theme: 'amber', metricLabel: 'Python 总 RP', integer: true },
        valid.filter((c) => normalizeLangGroup(c.mainLanguage) === 'py'),
        (c) => c.rp,
        (c) => c.problemRp,
    );
    pushTrack(
        { key: 'lang_scratch', title: 'Scratch 首席', icon: '🧩', theme: 'orange', metricLabel: 'Scratch 总 RP', integer: true },
        valid.filter((c) => normalizeLangGroup(c.mainLanguage) === 'scratch'),
        (c) => c.rp,
        (c) => c.problemRp,
    );

    const honorsByUid: Record<number, RankHonorSummary> = {};
    const ensure = (uid: number): RankHonorSummary => {
        if (!honorsByUid[uid]) {
            honorsByUid[uid] = {
                masters: [],
                visibleMasters: [],
                extraMasterCount: 0,
                extraMasterTooltip: '',
            };
        }
        return honorsByUid[uid];
    };

    for (const p of podium) {
        const h = ensure(p.uid);
        h.podiumRank = p.rank;
        h.seatKey = p.seatKey;
        h.seatTitle = p.seatTitle;
        h.shortTitle = p.shortTitle;
        h.seatIcon = p.seatIcon;
    }

    for (const m of masters) {
        const h = ensure(m.uid);
        h.masters.push({
            key: m.key,
            title: m.title,
            icon: m.icon,
            theme: m.theme,
        });
    }

    for (const h of Object.values(honorsByUid)) {
        h.visibleMasters = h.masters.slice(0, 2);
        h.extraMasterCount = Math.max(0, h.masters.length - 2);
        h.extraMasterTooltip = h.extraMasterCount > 0
            ? `更多实时专项称号：${h.masters.slice(2).map((m) => m.title).join('、')}`
            : '';
    }

    return { podium, masters, honorsByUid };
}
