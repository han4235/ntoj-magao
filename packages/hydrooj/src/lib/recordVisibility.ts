import { PERM, PRIV } from '../model/builtin';

function configuredTeacherRole(): string {
    const role = global.Hydro?.model?.system?.get('default.teacherRole');
    return typeof role === 'string' && role.trim() ? role.trim() : '教师';
}

/** 域内可查看全部用户评测记录（列表筛选他人、单条详情） */
export function canViewAllDomainRecords(user: { hasPerm: (perm: bigint) => boolean; role: string }): boolean {
    if (user.hasPerm(PERM.PERM_VIEW_RECORD)) return true;
    if (user.role === 'root') return true;
    return user.role === configuredTeacherRole();
}

/** 可绕过特殊记录“仅本人可看”限制的管理权限。 */
export function canReadAllRecordCodes(user: {
    hasPerm: (perm: bigint) => boolean;
    hasPriv: (priv: number) => boolean;
    role: string;
}): boolean {
    return canViewAllDomainRecords(user)
        || user.hasPriv(PRIV.PRIV_READ_RECORD_CODE)
        || user.hasPerm(PERM.PERM_READ_RECORD_CODE);
}

export function canViewSpecialRecord(
    user: Parameters<typeof canReadAllRecordCodes>[0],
    recordUid: number,
    viewerUid: number,
): boolean {
    return recordUid === viewerUid || canReadAllRecordCodes(user);
}
