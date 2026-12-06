export interface RecordVisibilityFilterInput {
    q: Record<string, any>;
    source?: string;
    canViewAllRecords: boolean;
    problemRecordList: boolean;
    fullStatus: boolean;
    hasContext: boolean;
    hasUserProfile: boolean;
    viewerUid: number;
    excludedContests: unknown[];
}

/**
 * 统一处理评测记录列表（含题目右侧抽屉 fullStatus=true）的来源与可见性过滤：
 * - fullStatus=true 且未指定 uid 时默认查本人记录（含作业/比赛，排除自测/生成）；
 * - 非管理员在来源为 contest 且未指定他人 uid 时，仅查本人的作业/比赛记录；
 * - 题目默认列表包含公开练习与本人作业/比赛记录，始终不泄露他人作业/比赛记录。
 */
export function applyRecordListVisibilityFilter(input: RecordVisibilityFilterInput): '' | 'practice' | 'contest' {
    const {
        q, source, canViewAllRecords, problemRecordList, fullStatus,
        hasContext, hasUserProfile, viewerUid, excludedContests,
    } = input;
    if (fullStatus && q.uid === undefined && hasUserProfile) {
        q.uid = viewerUid;
    }
    const selfOnly = q.uid !== undefined && q.uid === viewerUid;
    let src: '' | 'practice' | 'contest' = source === 'practice' || source === 'contest' ? source : '';
    if (!canViewAllRecords && !selfOnly) {
        if (src === 'contest' && q.uid === undefined && hasUserProfile) {
            q.uid = viewerUid;
            q.contest = { $ne: null, $nin: excludedContests };
        } else if (problemRecordList && q.uid === undefined && !src && !fullStatus
            && !hasContext && hasUserProfile) {
            q.$or = [
                { contest: null },
                {
                    uid: viewerUid,
                    contest: { $nin: excludedContests },
                },
            ];
        } else {
            src = 'practice';
        }
    }
    if (src === 'practice') {
        q.contest = null;
    } else if (src === 'contest') {
        if (!q.contest) q.contest = { $ne: null, $nin: excludedContests };
    } else if (fullStatus && selfOnly && !q.contest) {
        q.contest = { $nin: excludedContests };
    }
    return src;
}
