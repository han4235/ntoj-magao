import {
    Context, PERM, PRIV, ProblemModel, Types, ValidationError, moment, param,
} from 'hydrooj';
import {
    DtojDataHandler, DtojPageHandler, buildRatingView, dropEarlierRoutes, getProblemRatingSummaries,
    myPendingHomework, parseObjectiveProblemConfig, queryString,
} from 'dtoj-ui';
import { wikiGroups } from 'dtoj-wiki';
import {
    brand, heroFontOptions, heroGradientOptions, heroLineVariantOptions, homeCardTitles, homeEditMenu, homeSectionIds, homeSectionTitles, places,
} from './data';
import { buildCountdownDisplay } from './countdown';
import { buildCheckinEvents, checkinCalendar } from './checkin';
import { checkinFortunes, fortuneIndexForDay } from './fortunes';
import { cardLookPicker, cardLookStyle, homeCardSizeOptions, homeEditSectionToCardId, spanOfSize } from './cardSize';
import { layoutCardsForEdit, layoutCatalog, splitHomeLayout } from './layout';
import {
    checkinFortuneCount,
} from './data';
import {
    countdownRowsForEdit, loadHomeConfig, patchHeroBackground, saveCardPlaces, saveHomeSection,
} from './store';
import { HERO_BG_PUBLIC_PATH, readHeroBackground, saveHeroBackgroundUpload } from './heroUpload';

import {
    DifficultyScale,
    LUOGU_DIFFICULTY_LABELS,
    resolveProblemDifficulty,
    SCRATCH_DIFFICULTY_LABELS,
} from 'hydrooj/src/lib/difficultyDisplay';
import {
    getUserDailyCheckinStatus,
    getUserDiamondBadgesBatch,
    getUserDiamondSummary,
    isDiamondStaffUid,
    type UserDiamondSummary,
} from '../dtoj-diamond/store';
import { hasUserAcOnShanghaiDay } from '../dtoj-study/store';
import { DIAMOND_DECORATION_CSS, DIAMOND_SVG_ICON } from '../dtoj-diamond/catalog';
import { getUserRankHonor } from '../dtoj-rank/index';

const levelNames = [...LUOGU_DIFFICULTY_LABELS];
const scratchLevelNames = [...SCRATCH_DIFFICULTY_LABELS];
const displayHomeCardTitles = { ...homeCardTitles, asset: '紫钻升级之路' };
const displayHomeSectionTitles = { ...homeSectionTitles, asset: '紫钻升级之路' };
const displayHomeEditMenu = homeEditMenu.map((item) => (
    item.section === 'asset' ? { ...item, hint: '紫钻升级之路卡片外观与说明' } : item
));

function passRate(nSubmit = 0, nAccept = 0) {
    if (!nSubmit) return null;
    return Math.round((nAccept / nSubmit) * 100);
}

class DtojHomeHandler extends DtojPageHandler {
    async get() {
        const domainId = this.args.domainId;
        const u = this.user;
        const guest = !u || !u._id;
        // 已登录用户直接进入学习中心（原首页仅保留给未登录访客展示登录入口）
        if (!guest && u.hasPriv(PRIV.PRIV_USER_PROFILE)) {
            this.response.redirect = domainId === 'system'
                ? '/study'
                : `/d/${encodeURIComponent(domainId)}/study`;
            return;
        }
        const name = guest ? '示例同学' : String(u.uname || '示例同学');
        const cfg = await loadHomeConfig(domainId);
        const zone = 'Asia/Shanghai';
        const coin = cfg.asset.coin;
        const cal = checkinCalendar(zone);
        const uid = guest ? 0 : Number(u._id) || 0;
        const pending = guest ? [] : await myPendingHomework(domainId, uid);
        const hwPending = pending.map((tdoc) => ({
            title: String(tdoc.title || ''),
            deadline: moment(tdoc.penaltySince).tz(zone).format('MM-DD HH:mm'),
        }));
        const fortuneIndex = fortuneIndexForDay(uid, cal.dayKey);
        const checkinFortune = checkinFortunes[fortuneIndex] || checkinFortunes[0];
        const { boardLayout, bandLayout } = splitHomeLayout(cfg.layout);
        const diamondBase = domainId === 'system'
            ? '/diamond'
            : `/d/${encodeURIComponent(domainId)}/diamond`;
        const studyBase = domainId === 'system'
            ? '/study'
            : `/d/${encodeURIComponent(domainId)}/study`;
        let diamondSummary: UserDiamondSummary | null = null;
        let rawCheckinStatus: Awaited<ReturnType<typeof getUserDailyCheckinStatus>> | null = null;
        let hasAcToday = false;
        if (!guest && uid > 1) {
            const [ds, cs, acToday] = await Promise.all([
                getUserDiamondSummary(domainId, uid).catch(() => null),
                getUserDailyCheckinStatus(domainId, uid, cal.dayKey, checkinFortune.level).catch(() => null),
                hasUserAcOnShanghaiDay(domainId, uid).catch(() => false),
            ]);
            diamondSummary = ds;
            rawCheckinStatus = cs;
            hasAcToday = acToday;
        }
        const dailyCheckinStatus = {
            checkedInToday: Boolean(rawCheckinStatus?.checkedInToday),
            streak: rawCheckinStatus?.streak ?? 0,
            hasAcToday,
            baseAmount: rawCheckinStatus?.baseAmount ?? 2,
            bonusAmount: rawCheckinStatus?.bonusAmount ?? 0,
            bonusClaimed: Boolean(rawCheckinStatus?.bonusClaimed),
            canClaimBonus: Boolean(
                rawCheckinStatus?.checkedInToday
                && rawCheckinStatus?.isBad
                && !rawCheckinStatus?.bonusClaimed
                && hasAcToday,
            ),
            isGreat: Boolean(rawCheckinStatus?.isGreat),
            isBad: Boolean(rawCheckinStatus?.isBad),
            checkinUrl: `${studyBase}/daily-checkin`,
            bonusUrl: `${studyBase}/daily-checkin/fortune-bonus`,
        };
        const streak = guest ? 0 : dailyCheckinStatus.streak;
        this.view('dtoj_home', {
            brand,
            hero: cfg.hero,
            coin,
            streak,
            who: name,
            mark: name.slice(0, 1),
            diamondGuest: guest,
            diamondSummary,
            diamondSvgIcon: DIAMOND_SVG_ICON,
            diamondDecorationCss: DIAMOND_DECORATION_CSS,
            diamondUrl: diamondBase,
            diamondCollectionUrl: `${diamondBase}#collection`,
            diamondCardsUrl: `${diamondBase}#cards`,
            hwPending,
            checkinUid: uid,
            checkinDayKey: cal.dayKey,
            checkinCalendar: cal,
            checkinEvents: buildCheckinEvents(cfg.countdowns, zone),
            checkinFortuneJson: JSON.stringify(checkinFortune),
            dailyCheckinStatus,
            checkinWelcomeText: cfg.checkin.welcomeText,
            checkinFortuneSuffix: cfg.checkin.fortuneTitleSuffix,
            checkinFooterTemplate: cfg.checkin.footerTemplate,
            checkinEmptyEventsText: cfg.checkin.emptyEventsText,
            checkinFortuneCount,
            boardLayout,
            bandLayout,
            homeLayout: cfg.layout,
            cardSizes: cfg.cardSizes,
            cardLookStyle: Object.fromEntries(cfg.layout.map((id) => [id, cardLookStyle(cfg.cardLooks[id])])),
            checkinGoodColor: cfg.checkin.goodColor,
            checkinBadColor: cfg.checkin.badColor,
            cardPlacesJson: JSON.stringify(cfg.layout.map((id) => ({
                id,
                row: cfg.cardPlaces[id].row,
                col: cfg.cardPlaces[id].col,
                span: spanOfSize(cfg.cardSizes[id]),
            }))),
            homeCardTitles: displayHomeCardTitles,
            countdownSubtitle: cfg.countdownSubtitle,
            countdowns: buildCountdownDisplay(cfg.countdowns, zone),
            assetNote: cfg.asset.note,
            activities: cfg.activities,
            announcements: cfg.announcements,
            paths: cfg.paths,
            wikiGroups,
            canEditHome: this.user.hasPerm(PERM.PERM_EDIT_DOMAIN),
        });
    }
}

function sectionOk(section: string) {
    return (homeSectionIds as readonly string[]).includes(section);
}

function cardSizeFields(section: string, cfg: Awaited<ReturnType<typeof loadHomeConfig>>) {
    const cardId = homeEditSectionToCardId[section];
    if (!cardId) {
        if (section === 'layout') {
            return {
                cardSizeOptions: homeCardSizeOptions,
                docsCardSize: cfg.cardSizes.docs,
                ...lookFields('docs', cfg),
            };
        }
        return {};
    }
    return {
        cardSizeOptions: homeCardSizeOptions,
        cardSize: cfg.cardSizes[cardId],
        ...lookFields(cardId, cfg),
    };
}

function lookFields(cardId: string, cfg: Awaited<ReturnType<typeof loadHomeConfig>>) {
    const id = cardId as keyof typeof cfg.cardLooks;
    const look = cfg.cardLooks[id];
    if (!look) return {};
    const picker = cardLookPicker(id, look);
    return {
        cardBorder: picker.border,
        cardBackground: picker.background,
        cardColorOn: picker.on,
    };
}

function editForm(section: string, cfg: Awaited<ReturnType<typeof loadHomeConfig>>) {
    const sizeFields = cardSizeFields(section, cfg);
    if (section === 'hero') {
        return {
            hero: cfg.hero,
            heroFonts: heroFontOptions,
            heroFontsJson: JSON.stringify(heroFontOptions),
            heroGradients: heroGradientOptions,
            heroGradientsJson: JSON.stringify(heroGradientOptions),
            heroLineVariants: heroLineVariantOptions,
            heroLineVariantsJson: JSON.stringify(heroLineVariantOptions),
        };
    }
    if (section === 'countdown') {
        return {
            ...sizeFields,
            countdownSubtitle: cfg.countdownSubtitle,
            countdownRows: countdownRowsForEdit(cfg.countdowns),
        };
    }
    if (section === 'checkin') {
        return {
            ...sizeFields,
            welcomeText: cfg.checkin.welcomeText,
            fortuneTitleSuffix: cfg.checkin.fortuneTitleSuffix,
            footerTemplate: cfg.checkin.footerTemplate,
            goodColor: cfg.checkin.goodColor,
            badColor: cfg.checkin.badColor,
            checkinFortuneCount,
        };
    }
    if (section === 'asset') {
        return { ...sizeFields, coin: cfg.asset.coin, note: cfg.asset.note };
    }
    if (section === 'activities') {
        const acts = cfg.activities.length
            ? cfg.activities.map((item) => ({
                id: item.id,
                href: item.href,
                title: item.title,
                about: item.about,
            }))
            : [{ id: '', href: '', title: '', about: '' }];
        return { ...sizeFields, acts };
    }
    if (section === 'news') {
        const news = cfg.announcements.length
            ? cfg.announcements.map((item) => ({ title: item.title, body: item.body }))
            : [{ title: '', body: '' }];
        return { ...sizeFields, news };
    }
    if (section === 'paths') {
        return { ...sizeFields, pathRows: cfg.paths };
    }
    if (section === 'layout') {
        return {
            ...sizeFields,
            layoutCards: layoutCardsForEdit(cfg.layout),
            layoutCatalog: layoutCatalog(cfg.layout),
        };
    }
    return { ...sizeFields };
}

class DtojHomeEditHubHandler extends DtojDataHandler {
    async get() {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        this.view('dtoj_home_edit_hub', {
            page_name: 'dtoj_home_edit',
            homeEditMenu: displayHomeEditMenu,
            homeSectionTitles: displayHomeSectionTitles,
            currentSection: '',
        });
    }
}

class DtojHomeEditHandler extends DtojDataHandler {
    section = '';

    @param('section', Types.String)
    async prepare(_domainId: string, section = '') {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        this.section = section;
    }

    async show(domainId: string, error = '') {
        const cfg = await loadHomeConfig(domainId);
        this.view('dtoj_home_edit', {
            section: this.section,
            sectionTitle: displayHomeSectionTitles[this.section as keyof typeof displayHomeSectionTitles],
            homeCardTitlesJson: JSON.stringify(displayHomeCardTitles),
            homeEditMenu: displayHomeEditMenu,
            homeSectionTitles: displayHomeSectionTitles,
            currentSection: this.section,
            error,
            heroUploadUrl: this.section === 'hero' ? this.url('dtoj_home_hero_upload') : '',
            heroBgPublicPath: HERO_BG_PUBLIC_PATH,
            ...editForm(this.section, cfg),
        });
    }

    @param('section', Types.String)
    async get(domainId: string, section = '') {
        if (!sectionOk(section)) {
            this.response.redirect = this.url('homepage');
            return;
        }
        this.section = section;
        await this.show(domainId);
    }

    @param('section', Types.String)
    async post(domainId: string, section = '') {
        if (!sectionOk(section)) {
            this.response.redirect = this.url('homepage');
            return;
        }
        this.section = section;
        try {
            await saveHomeSection(domainId, section, this.request.body || {});
            this.response.redirect = this.url('homepage');
        } catch (e) {
            await this.show(domainId, '保存失败，请检查填写内容。');
        }
    }
}

class DtojHomeLayoutHandler extends DtojDataHandler {
    @param('places', Types.String, true)
    async post(domainId: string, places = '') {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        let items: { id: string; row: number; col: number; span: number }[] = [];
        try { items = JSON.parse(String(places || '')); } catch (e) { items = []; }
        if (!Array.isArray(items)) items = [];
        await saveCardPlaces(domainId, items);
        this.response.template = null;
        this.response.body = { ok: true };
    }
}

class DtojHomeHeroUploadHandler extends DtojDataHandler {
    async post(domainId: string) {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const file = this.request.files?.file;
        if (!file) throw new ValidationError('file');
        const url = await saveHeroBackgroundUpload(domainId, file, this.user._id);
        await patchHeroBackground(domainId, url);
        this.response.template = null;
        this.response.body = { ok: true, url };
    }
}

class DtojHomeHeroBackgroundHandler extends DtojPageHandler {
    async get(domainId: string) {
        const asset = await readHeroBackground(domainId);
        this.response.type = asset.type;
        this.response.body = asset.body;
        this.response.addHeader('Cache-Control', 'public, max-age=3600');
    }
}

class DtojPlaceHandler extends DtojPageHandler {
    place = 'bugfind';
    pageName = 'dtoj_bugfind';

    async get() {
        this.view('dtoj_place', { ...places[this.place], pageName: this.pageName });
    }
}
class DtojBugfindHandler extends DtojPlaceHandler {
    place = 'bugfind';
    pageName = 'dtoj_bugfind';
}
class DtojJigsawHandler extends DtojPlaceHandler {
    place = 'jigsaw';
    pageName = 'dtoj_jigsaw';
}
class DtojBlackboxHandler extends DtojPlaceHandler {
    place = 'blackbox';
    pageName = 'dtoj_blackbox';
}
class DtojFarmHandler extends DtojPlaceHandler {
    place = 'farm';
    pageName = 'dtoj_farm';
}

const bankCategories = [
    { name: '动态规划', children: ['最长公共子序列', '最长上升子序列', '背包', '单调性DP', '环上动态规划', '树形动态规划', '状态压缩动态规划'] },
    { name: '枚举', children: [] },
    { name: '搜索', children: ['搜索与剪枝', '启发式搜索', 'DLX', '双向搜索', '折半搜索', '记忆化搜索', '模拟退火'] },
    { name: '计算几何', children: ['半平面交', '凸包', '几何图形的交与并', '旋转卡壳', '点定位', '坐标变换', '离散化与扫描', '反演', '几何知识'] },
    { name: '贪心', children: [] },
    { name: '树', children: ['最近公共祖先', '生成树', '次小生成树', 'DFS序列', '树上倍增', '树的分治', '树链剖分', 'Link-Cut-Tree'] },
    { name: '图论', children: ['Floyd', 'Dijkstra', 'SPFA', '负权边', '平面图', '二分图', '二分图匹配', '最短路', '差分约束', '拓扑排序', '网络流', '强连通分量', '割点割边', '欧拉回路', '2-SAT'] },
    { name: '数论', children: ['素数判定', '欧几里得算法', '不定方程', '数位统计', '解线性同余方程', '积性函数', 'Fibonacci数列'] },
    { name: '模拟', children: [] },
    { name: '数据结构', children: ['栈', '队列', '链表', '单调队列', '并查集', '堆', '平衡树', '线段树', '树状数组', 'Hashing'] },
    { name: '博弈论', children: ['巴什博弈', '尼姆博弈', '威佐夫博弈', '斐波那契博弈', 'SG定理'] },
    { name: '字符串', children: ['KMP', '后缀数据结构', 'Trie树', 'AC自动机', 'Manacher', '表达式处理', '最小表示法'] },
    { name: '差分', children: [] },
    { name: '组合数学', children: ['鸽笼', '生成函数', '容斥原理', '康托展开', 'Catalan数列', 'Stirling数', 'Polya定理'] },
    { name: '线性代数', children: ['矩阵乘法', '高斯消元', '线性规划'] },
    { name: '高精度', children: ['FFT'] },
    { name: '递推', children: [] },
    { name: '概率论', children: ['随机化'] },
    { name: 'NPC', children: [] },
    { name: '其他', children: ['二分查找', '三分查找', '双指针扫描', '分治', '分块', 'RMQ', '快速幂', '数学', '排序', '构造', '打表', '位运算', '离散化', '莫队'] },
];

const bankSources = [
    { id: 'cf', label: 'Codeforces', tags: /^(?:codeforces|cf)$/i, pid: /^cf[-_]?\d/i },
    { id: 'at', label: 'AtCoder', tags: /^(?:atcoder|at)$/i, pid: /^(?:at[-_]|atcoder[-_]|(?:abc|arc|agc|ahc)\d+(?:[-_]|[a-z]))/i },
    { id: 'dtoj', label: 'DTOJ', tags: /^dtoj$/i, pid: /^dtoj[-_]?\d/i },
    { id: 'luogu', label: '洛谷', tags: /^(?:洛谷|luogu)$/i, pid: /^(?:lg|luogu)[-_]?p?\d/i },
    { id: 'leetcode', label: 'LeetCode', tags: /^(?:力扣|leetcode)$/i, pid: /^lc[-_]?\d/i },
];
const bankAlgorithms = new Set(bankCategories.flatMap(({ name, children }) => [name, ...children]));

type ProblemKind = 'programming' | 'theory' | 'teaching';

interface CachedProblemCard {
    title: string;
    hang: boolean;
    pid: string;
    link: string | number;
    docId: number;
    hidden: boolean;
    tags: string[];
    objective: boolean;
    kind: ProblemKind;
    sourceId: string;
    level: string;
    scale: DifficultyScale;
    diff: number;
    rank: number;
    rate: number | null;
    searchBlob: string;
}

const TEACHING_TAGS = ['教学题', 'Python作品题', 'Turtle作品', 'Scratch作品题'];
const HOMEWORK_COPY_PID = /^(?:hwpaper[0-9a-f]{34}|hwq\d+q\d+)$/;
const PROBLEM_LIST_CACHE_TTL_MS = 60_000;
const PROBLEM_LIST_PROJECTION = [
    'docId', 'pid', 'title',
    'tag', 'hidden', 'difficulty', 'nSubmit', 'nAccept', 'config',
] as const;

const problemListCache = new Map<string, { expiresAt: number; cards: CachedProblemCard[] }>();
const problemListInflight = new Map<string, Promise<CachedProblemCard[]>>();
const problemListVersion = new Map<string, number>();
let problemListGlobalVersion = 0;

function getProblemListVersion(domainId: string) {
    return `${problemListGlobalVersion}:${problemListVersion.get(domainId) || 0}`;
}

function invalidateProblemListCache(domainId?: string) {
    if (domainId) {
        problemListVersion.set(domainId, (problemListVersion.get(domainId) || 0) + 1);
        problemListCache.delete(domainId);
        problemListInflight.delete(domainId);
        return;
    }
    problemListGlobalVersion += 1;
    problemListCache.clear();
    problemListInflight.clear();
}

function toCachedProblemCard(pdoc: any): CachedProblemCard {
    const pid = String(pdoc.pid || pdoc.docId);
    const title = String(pdoc.title || '');
    const tags: string[] = Array.isArray(pdoc.tag) ? pdoc.tag : [];
    const objective = !!parseObjectiveProblemConfig(pdoc.config);
    const teaching = tags.some((name) => TEACHING_TAGS.includes(name));
    const theory = objective || tags.includes('理论') || tags.includes('理论专项');
    const kind: ProblemKind = theory ? 'theory' : teaching ? 'teaching' : 'programming';
    const origin = bankSources.find((item) => tags.some((name) => item.tags.test(name.trim())))
        || bankSources.find((item) => item.pid.test(pid));
    const diffInfo = resolveProblemDifficulty({ ...pdoc, pid, tag: tags });
    return {
        title: pdoc.title,
        hang: title.startsWith('【'),
        pid,
        // 数字题号会被详情路由当成内部 ID，必须链接到这道题自己的 docId。
        link: pdoc.pid && !Number.isSafeInteger(+pdoc.pid) ? pdoc.pid : pdoc.docId,
        docId: pdoc.docId,
        hidden: !!pdoc.hidden,
        tags,
        objective,
        kind,
        sourceId: origin?.id || 'other',
        level: diffInfo ? diffInfo.label : '',
        scale: diffInfo ? diffInfo.scale : 'luogu',
        diff: Number.isInteger(Number(pdoc.difficulty)) ? Number(pdoc.difficulty) : 0,
        rank: Number(pdoc.difficulty) || 0,
        rate: passRate(pdoc.nSubmit, pdoc.nAccept),
        searchBlob: `${pid} ${pdoc.title} ${tags.join(' ')}`.toLowerCase(),
    };
}

function toPublicProblemCard(card: CachedProblemCard) {
    return {
        title: card.title,
        hang: card.hang,
        pid: card.pid,
        link: card.link,
        docId: card.docId,
        hidden: card.hidden,
        tags: card.tags,
        objective: card.objective,
        level: card.level,
        scale: card.scale,
        diff: card.diff,
        rank: card.rank,
        rate: card.rate,
    };
}

function loadDomainProblemCards(domainId: string): Promise<CachedProblemCard[]> {
    const now = Date.now();
    const cached = problemListCache.get(domainId);
    if (cached && cached.expiresAt > now) return Promise.resolve(cached.cards);
    const existing = problemListInflight.get(domainId);
    if (existing) return existing;

    const loadVersion = getProblemListVersion(domainId);
    const promise = (async () => {
        const docs = await ProblemModel.getMulti(domainId, {}, [...PROBLEM_LIST_PROJECTION] as any).toArray();
        const cards = docs.map(toCachedProblemCard);
        if (getProblemListVersion(domainId) === loadVersion) {
            problemListCache.set(domainId, {
                expiresAt: Date.now() + PROBLEM_LIST_CACHE_TTL_MS,
                cards,
            });
        }
        return cards;
    })().finally(() => {
        if (problemListInflight.get(domainId) === promise) {
            problemListInflight.delete(domainId);
        }
    });

    problemListInflight.set(domainId, promise);
    return promise;
}

class DtojProblemHandler extends DtojDataHandler {
    @param('page', Types.PositiveInt, true)
    @param('q', Types.String, true)
    @param('tag', Types.String, true)
    @param('diff', Types.String, true)
    @param('sort', Types.String, true)
    @param('tags', Types.String, true)
    @param('kind', Types.String, true)
    @param('source', Types.String, true)
    @param('algorithm', Types.String, true)
    async get(domainId: string, page = 1, q = '', tag = '', diff = '', sort = '', tags = '', kind = '', source = '', algorithm = '') {
        const canViewHidden = this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN);
        const hookQuery: any = {};
        await this.ctx.parallel('problem/list', hookQuery, this, []);
        let cards: CachedProblemCard[];
        if (Object.keys(hookQuery).length > 0) {
            const docs = await ProblemModel.getMulti(domainId, hookQuery, [...PROBLEM_LIST_PROJECTION] as any).toArray();
            cards = docs.map(toCachedProblemCard);
        } else {
            cards = await loadDomainProblemCards(domainId);
        }
        // 目录卡片可缓存，但显示权限必须以当前题库数据为准。
        const visibleIds = canViewHidden ? null : new Set((await ProblemModel.getMulti(domainId, {
            $or: [
                { hidden: { $in: [false, null] } },
                { owner: this.user._id },
                { maintainer: this.user._id },
            ],
        }, ['docId']).toArray()).map((doc) => doc.docId));
        const queryParts = q.trim().split(/\s+/).filter(Boolean);
        const selectedCategories = queryParts
            .filter((part) => part.startsWith('category:'))
            .flatMap((part) => part.slice('category:'.length).replace(/，/g, ',').split(',').map((category) => category.trim()).filter(Boolean));
        const searchText = queryParts.filter((part) => !part.startsWith('category:')).join(' ');
        const keyword = searchText.toLowerCase();
        const isScratchFilter = /^(?:scratch|scratch作品题|图形化)$/i.test(tag.trim())
            || selectedCategories.some((c) => /^(?:scratch|scratch作品题|图形化)$/i.test(c.trim()));
        const activeLevels = isScratchFilter ? scratchLevelNames : levelNames;
        const wanted = activeLevels.includes(diff) ? diff : '';
        const wantedNum = wanted ? activeLevels.indexOf(wanted) + 1 : 0;
        const order = ['old', 'id', 'easy', 'hard'].includes(sort) ? sort : 'new';
        const kinds = [
            { id: '', label: '全部' },
            { id: 'programming', label: '编程题' },
            { id: 'theory', label: '理论题' },
            { id: 'teaching', label: '教学与作品' },
        ];
        const activeKind = kinds.some((item) => item.id === kind) ? kind : '';
        const sources = [...bankSources.map(({ id, label }) => ({ id, label })), { id: 'other', label: '其他 / 未标注' }];
        const activeSource = activeKind === 'programming' && sources.some((item) => item.id === source) ? source : '';
        const activeAlgorithm = activeKind === 'programming' && bankAlgorithms.has(algorithm) ? algorithm : '';
        const matched = cards.filter((card) => {
            if (HOMEWORK_COPY_PID.test(card.pid)) return false;
            if (visibleIds && !visibleIds.has(card.docId)) return false;
            if (activeKind && card.kind !== activeKind) return false;
            if (wantedNum) {
                if (isScratchFilter) {
                    if (card.scale !== 'scratch' || card.diff !== wantedNum) return false;
                } else if (card.diff !== wantedNum) {
                    return false;
                }
            }
            if (tag && !card.tags.includes(tag)) return false;
            if (activeAlgorithm && !card.tags.includes(activeAlgorithm)) return false;
            if (activeSource && card.sourceId !== activeSource) return false;
            if (selectedCategories.some((category) => !card.tags.includes(category))) return false;
            if (!keyword) return true;
            return card.searchBlob.includes(keyword);
        });
        matched.sort((a, b) => {
            if (order === 'id') return a.pid.localeCompare(b.pid, 'en');
            if (order === 'easy' || order === 'hard') {
                const unset = order === 'easy' ? 1e9 : -1;
                const ar = a.rank || unset;
                const br = b.rank || unset;
                if (ar !== br) return order === 'easy' ? ar - br : br - ar;
                return a.pid.localeCompare(b.pid, 'en');
            }
            const delta = a.docId - b.docId;
            return order === 'old' ? delta : -delta;
        });
        const size = 30;
        const pages = Math.max(1, Math.ceil(matched.length / size));
        const safePage = Math.min(page, pages);
        const lucky = matched.length ? matched[Math.floor(Math.random() * matched.length)] : null;
        const collapsed = tags === '0';
        const listQuery = {
            q, tag, diff: wanted, sort: order, kind: activeKind,
            source: activeSource, algorithm: activeAlgorithm, tags: collapsed ? '0' : undefined,
        };
        const pageCards = matched.slice((safePage - 1) * size, safePage * size);
        // 评分只在当前页批量查一次，避免逐行查库；没评过的题也返回空视图，模板统一判断 count
        const ratingMap = await getProblemRatingSummaries(domainId, pageCards.map((card) => card.docId));
        this.view('dtoj_problems', {
            problems: pageCards.map((card) => ({ ...toPublicProblemCard(card), rating: buildRatingView(ratingMap[card.docId]) })),
            categories: bankCategories,
            activeKind,
            kindTabs: kinds.map((item) => ({
                ...item,
                qs: queryString({
                    ...listQuery, kind: item.id,
                    source: item.id === 'programming' ? activeSource : '',
                    algorithm: item.id === 'programming' ? activeAlgorithm : '',
                }),
            })),
            sources,
            source: activeSource,
            algorithm: activeAlgorithm,
            clearFilterQs: queryString({ ...listQuery, q: searchText, tag: '', diff: '', source: '', algorithm: '' }),
            difficultySortQs: queryString({ ...listQuery, sort: order === 'easy' ? 'hard' : 'easy' }),
            levels: activeLevels,
            total: matched.length,
            q,
            searchText,
            selectedCategories,
            tag,
            diff: wanted,
            sort: order,
            showTags: !collapsed,
            lucky: lucky ? lucky.link : '',
            page: safePage,
            pages,
            qs: queryString(listQuery),
            toggleQs: queryString({ ...listQuery, tags: collapsed ? undefined : '0' }),
            canCreate: this.user.hasPerm(PERM.PERM_CREATE_PROBLEM),
            canDelete: this.user.hasPerm(PERM.PERM_EDIT_PROBLEM),
            loggedIn: this.user.hasPriv(PRIV.PRIV_USER_PROFILE),
        });
    }
}

const titles = {
    dtoj_home: '首页',
    dtoj_place: '说明',
    dtoj_bugfind: '找茬',
    dtoj_jigsaw: '拼图',
    dtoj_blackbox: '黑盒',
    dtoj_farm: '农场',
    dtoj_problems: '题库',
    dtoj_home_edit: '首页配置',
    dtoj_home_edit_hub: '首页配置',
};

export async function apply(ctx: Context) {
    ctx.on('problem/add', (doc) => invalidateProblemListCache(doc?.domainId));
    ctx.on('problem/edit', (doc) => invalidateProblemListCache(doc?.domainId));
    ctx.on('problem/delete', (domainId) => invalidateProblemListCache(domainId));
    ctx.Route('homepage', '/', DtojHomeHandler);
    ctx.Route('dtoj_home_edit_hub', '/home/edit', DtojHomeEditHubHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_home_edit', '/home/edit/:section', DtojHomeEditHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_home_layout', '/home/layout', DtojHomeLayoutHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_home_hero_upload', '/home/hero/upload', DtojHomeHeroUploadHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_home_hero_background', '/home/hero/background', DtojHomeHeroBackgroundHandler);
    ctx.Route('dtoj_bugfind', '/bugfind', DtojBugfindHandler);
    ctx.Route('dtoj_jigsaw', '/jigsaw', DtojJigsawHandler);
    ctx.Route('dtoj_blackbox', '/blackbox', DtojBlackboxHandler);
    ctx.Route('dtoj_farm', '/farm', DtojFarmHandler);
    ctx.Route('dtoj_problems', '/dtoj/p', DtojProblemHandler, PERM.PERM_VIEW_PROBLEM);
    ctx.on('handler/before/ProblemMain#get', (handler) => {
        const { query, querystring, json } = handler.request;
        if (json || query.quick || query.pjax) return;
        const target = handler.url('dtoj_problems');
        handler.response.redirect = querystring ? `${target}?${querystring}` : target;
        return 'cleanup';
    });
    ctx.on('handler/after/UserDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        const uid = Number(body?.udoc?._id || 0);
        if (!body || !uid || uid <= 1 || body.diamondSummary || body.diamondBadge) return;
        const domainId = String(that.args?.domainId || that.domain?._id || 'system');
        const diamondBase = domainId === 'system'
            ? '/diamond'
            : `/d/${encodeURIComponent(domainId)}/diamond`;
        body.diamondDecorationCss = DIAMOND_DECORATION_CSS;
        body.diamondSvgIcon = DIAMOND_SVG_ICON;
        body.diamondHallUrl = diamondBase;
        try {
            const cal = checkinCalendar('Asia/Shanghai');
            const fIdx = fortuneIndexForDay(uid, cal.dayKey);
            const fLevel = (checkinFortunes[fIdx] || checkinFortunes[0])?.level || '吉';
            const [badgeMap, rankHonor, checkinStatus] = await Promise.all([
                getUserDiamondBadgesBatch(domainId, [uid]),
                getUserRankHonor(domainId, uid).catch(() => null),
                getUserDailyCheckinStatus(domainId, uid, cal.dayKey, fLevel).catch(() => null),
            ]);
            const badge = badgeMap[uid] || null;
            body.diamondBadge = badge;
            body.rankHonor = rankHonor;
            body.userDailyFortuneGreat = Boolean(checkinStatus?.checkedInToday && checkinStatus?.isGreat);
            if (badge || (body.isSelfProfile && !(await isDiamondStaffUid(domainId, uid)))) {
                const summary = await getUserDiamondSummary(domainId, uid);
                body.diamondSummary = summary;
                if (!body.diamondBadge && summary) {
                    body.diamondBadge = {
                        uid,
                        tierId: summary.tier.tierId,
                        tierName: summary.tier.tierName,
                        subTier: summary.tier.subTier,
                        fullTierName: summary.tier.fullName,
                        tierColor: summary.tier.color,
                        tierBgGradient: summary.tier.bgGradient,
                        seasonPoints: summary.seasonPoints,
                        kingStars: summary.tier.kingStars,
                        kingMarkCount: summary.kingMarkCount,
                        frame: summary.equippedFrame,
                        title: summary.equippedTitle,
                        banner: summary.equippedBanner,
                    };
                }
            }
        } catch {
            // 紫钻数据读取失败绝不影响个人主页打开
        }
    });
    dropEarlierRoutes(ctx, ['/']);
    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, titles);
    }
}
