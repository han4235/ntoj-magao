import {
    PERM, PRIV, ProblemModel, STATUS, TrainingModel,
} from 'hydrooj';

/**
 * 三级可见性（与 docs/community-plan.md §4 对应）：
 * 0 公开、1 域内登录用户、2 班级（本期复用训练课程）。
 */
export const VISIBILITY = {
    PUBLIC: 0,
    DOMAIN: 1,
    COURSE: 2,
} as const;

export const VISIBILITY_LABELS: Record<number, string> = {
    0: '所有人可见',
    1: '登录用户可见',
    2: '班级内可见',
};

export interface ViewScope {
    moderator: boolean;
    logged: boolean;
    uid: number;
    courseIds: string[];
    solvedPids: number[];
}

export function isModerator(user: any) {
    return !!user?.hasPerm?.(PERM.PERM_EDIT_DISCUSSION);
}

/** 当前用户报名的训练课程（本期「班级」即训练课程），返回 hex 字符串便于与 scopeId 比较。 */
export async function getEnrolledCourseIds(domainId: string, uid: number) {
    if (!uid) return [];
    const docs = await TrainingModel.getMultiStatus(domainId, { uid, enroll: 1 }).toArray();
    return docs.map((doc) => doc.docId.toHexString());
}

export async function buildViewScope(domainId: string, user: any): Promise<ViewScope> {
    const moderator = isModerator(user);
    const uid = Number(user?._id || 0);
    const logged = !!user?.hasPriv?.(PRIV.PRIV_USER_PROFILE);
    if (!logged || moderator) {
        return { moderator, logged, uid, courseIds: [], solvedPids: [] };
    }
    const [courseIds, psdocs] = await Promise.all([
        getEnrolledCourseIds(domainId, uid),
        ProblemModel.getMultiStatus(domainId, { uid, status: STATUS.STATUS_ACCEPTED })
            .project({ docId: 1 }).toArray(),
    ]);
    return {
        moderator, logged, uid, courseIds, solvedPids: psdocs.map((doc) => doc.docId),
    };
}

/** 生成列表查询的可见性 $or 条件；管理员返回空数组表示不过滤。 */
export function visibilityOr(scope: ViewScope) {
    if (scope.moderator) return [];
    const or: any[] = [{ visibility: { $in: [VISIBILITY.PUBLIC, null] } }];
    if (scope.logged) or.push({ visibility: VISIBILITY.DOMAIN });
    if (scope.courseIds.length) {
        or.push({ visibility: VISIBILITY.COURSE, scopeType: 'course', scopeId: { $in: scope.courseIds } });
    }
    if (scope.logged) or.push({ owner: scope.uid });
    return or;
}

/** 题解解锁：未 AC 的题解对普通用户不可见（自己发的除外）。 */
export function solutionOr(scope: ViewScope) {
    if (scope.moderator) return [];
    const or: any[] = [
        { kind: { $ne: 'solution' } },
        { kind: 'solution', pid: { $in: ['', null] } },
    ];
    if (scope.solvedPids.length) {
        or.push({ kind: 'solution', pid: { $in: scope.solvedPids.map(String) } });
    }
    if (scope.logged) or.push({ owner: scope.uid });
    return or;
}

export function canRead(ddoc: any, scope: ViewScope) {
    if (scope.moderator) return true;
    if (scope.logged && ddoc.owner === scope.uid) return true;
    const visibility = ddoc.visibility ?? VISIBILITY.PUBLIC;
    if (visibility === VISIBILITY.PUBLIC) return true;
    if (visibility === VISIBILITY.DOMAIN) return scope.logged;
    if (visibility === VISIBILITY.COURSE) {
        return scope.logged && !!ddoc.scopeId && scope.courseIds.includes(String(ddoc.scopeId));
    }
    return false;
}

export function isSolutionLocked(ddoc: any, scope: ViewScope) {
    if (ddoc.kind !== 'solution' || !ddoc.pid) return false;
    if (scope.moderator) return false;
    if (scope.logged && ddoc.owner === scope.uid) return false;
    if (!scope.logged) return true;
    const pid = Number(ddoc.pid);
    // pid 不是数字时无法判定，按未锁定处理，避免误伤。
    if (!Number.isFinite(pid)) return false;
    return !scope.solvedPids.includes(pid);
}
