/**
 * 未登录访客入口与路由收口规则：
 * 题库、单题（含附件）、课程训练、作业与课堂练习要求登录后访问；
 * 未登录顶栏隐藏「题库」「课程与作业」，仅保留「首页、比赛、等级分」。
 */

const GUEST_LOGIN_REQUIRED_PATH = /^\/(dtoj\/p|p|problem|training|homework|classroom|study)(\/|$)/;
const GUEST_HIDDEN_NAV_NAMES = new Set([
    'dtoj_problems',
    'training_main',
    'homework_main',
    'dtoj_study',
]);

export function isGuestLoginRequiredPath(path: string): boolean {
    const normalized = (path || '/').startsWith('/') ? (path || '/') : `/${path}`;
    return GUEST_LOGIN_REQUIRED_PATH.test(normalized);
}

export function isGuestHiddenNav(name: string): boolean {
    return GUEST_HIDDEN_NAV_NAMES.has(name);
}
