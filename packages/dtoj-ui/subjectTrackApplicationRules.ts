const TRACK_REQUIRED_RE = /^\/(study|dtoj\/p|p|problem|training|dtoj\/training|dtoj\/scratch|homework|classroom|courseware|record|contest|discussion|rank|dtoj\/rank|dtoj\/shop|diamond)(\/|$)/;

/**
 * 判断请求路径是否属于需要至少 1 个学科权限的学习/业务页面。
 * 兼容 /d/<domainId>/... 前缀；显式放行登录、注册、引导页、站内消息、个人资料与管理后台。
 */
export function isTrackRequiredPath(rawPath: string): boolean {
    const clean = String(rawPath || '').split('?')[0].replace(/^\/d\/[^/]+(?=\/|$)/, '') || '/';
    if (clean === '/') return true;
    return TRACK_REQUIRED_RE.test(clean);
}

export function normalizeApplicationNote(raw: unknown, maxLen: number): string {
    return String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, maxLen);
}
