import { getTierByPoints, type DiamondTierId, type ItemRarity } from './rules';

export { getTierByPoints };

/**
 * 主视觉紫钻 SVG 图标（方案 3 · 扁平几何矢量紫钻，4 切面 + 深紫描边，无内部 <defs> ID 冲突，全站统一复用）。
 */
export const DIAMOND_SVG_ICON = `<svg class="dtoj-dm-gem-svg" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<polygon points="9,6 23,6 28,13 16,27 4,13" fill="#A855F7" stroke="#6B21A8" stroke-width="1.8" stroke-linejoin="round"/>
<polygon points="9,6 23,6 20,13 12,13" fill="#E9D5FF"/>
<polygon points="12,13 20,13 16,27" fill="#C084FC"/>
<polygon points="20,13 28,13 16,27" fill="#7E22CE"/>
<line x1="4" y1="13" x2="28" y2="13" stroke="#6B21A8" stroke-width="1.4"/>
</svg>`;

export interface DiamondFrameItem {
    id: string;
    kind: 'frame';
    name: string;
    rarity: ItemRarity;
    description: string;
    accentColor: string;
    animated: boolean;
    minTier?: DiamondTierId;
    cssClass: string;
    svgMarkup: string;
}

export interface DiamondTitleItem {
    id: string;
    kind: 'title';
    name: string;
    rarity: ItemRarity;
    description: string;
    textColor: string;
    bgStyle: string;
    borderColor: string;
    icon: string;
    minTier?: DiamondTierId;
    /** 考纲全通等活动限定称号，不进入盲盒随机奖池 */
    exclusive?: boolean;
}

export type FlashcardCategory = 'cpp' | 'python' | 'scratch' | 'algo';

export interface DiamondCardItem {
    id: string;
    kind: 'card';
    name: string;
    rarity: ItemRarity;
    category: FlashcardCategory;
    categoryLabel: string;
    subtitle: string;
    lore: string;
    accentColor: string;
    bgGradient: string;
    minTier?: DiamondTierId;
    svgMarkup: string;
    imageUrl?: string;
    thumbUrl?: string;
}

export type BannerCategory =
    | 'cute'
    | 'scifi'
    | 'nature'
    | 'anime'
    | 'sports'
    | 'fairytale'
    | 'pokemon'
    | 'onepiece'
    | 'nba2026'
    | 'worldcup'
    | 'fanren';

export interface BannerCategoryDef {
    id: BannerCategory;
    label: string;
    icon: string;
    seriesMinTier?: DiamondTierId;
    seriesMinTierLabel?: string;
}

export const BANNER_CATEGORIES: readonly BannerCategoryDef[] = [
    { id: 'cute', label: '可爱风', icon: '🐾' },
    { id: 'scifi', label: '科幻风', icon: '🚀' },
    { id: 'nature', label: '自然风', icon: '🌿' },
    { id: 'anime', label: '二次元', icon: '✨' },
    { id: 'sports', label: '运动风', icon: '🏀' },
    { id: 'fairytale', label: '梦幻童话', icon: '🏰', seriesMinTier: 'silver', seriesMinTierLabel: '秩序白银' },
    { id: 'pokemon', label: '宝可梦', icon: '⚡', seriesMinTier: 'gold', seriesMinTierLabel: '荣耀黄金' },
    { id: 'onepiece', label: '海贼王', icon: '🏴‍☠️', seriesMinTier: 'platinum', seriesMinTierLabel: '尊贵铂金' },
    { id: 'nba2026', label: '2026 NBA', icon: '🏀', seriesMinTier: 'diamond', seriesMinTierLabel: '永恒钻石' },
    { id: 'worldcup', label: '世界杯', icon: '⚽', seriesMinTier: 'star', seriesMinTierLabel: '至尊星耀' },
    { id: 'fanren', label: '凡人修仙传', icon: '⚔️', seriesMinTier: 'king', seriesMinTierLabel: '最强王者' },
];

export interface DiamondBannerItem {
    id: string;
    kind: 'banner';
    category: BannerCategory;
    categoryLabel: string;
    name: string;
    rarity: ItemRarity;
    description: string;
    unlockType: 'free' | 'diamond' | 'tier';
    price: number;
    seriesMinTier?: DiamondTierId;
    seriesMinTierLabel?: string;
    minTier?: DiamondTierId;
    minTierLabel?: string;
    minKingStars?: number;
    accentColor: string;
    animated: boolean;
    tone: 'light' | 'dark';
    cssClass: string;
    imageUrl?: string;
    thumbUrl?: string;
    svgMarkup: string;
}

export type DiamondCatalogItem = DiamondFrameItem | DiamondTitleItem | DiamondCardItem;

export const DIAMOND_FRAMES: readonly DiamondFrameItem[] = [
    // ==================== N (6) 清透简约入门 ====================
    {
        id: 'frame_amethyst_ring',
        kind: 'frame',
        name: '紫晶微光圈',
        rarity: 'N',
        description: '简洁清透的紫水晶单环，青石矿工入门款。',
        accentColor: '#a855f7',
        animated: false,
        cssClass: 'dtoj-dm-frame-n',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46" stroke="#a855f7" stroke-width="3.5"/><circle cx="50" cy="50" r="42.5" stroke="#e9d5ff" stroke-width="1.2" stroke-dasharray="5 4"/><polygon points="50,0 54.5,7 50,12.5 45.5,7" fill="#c084fc"/></svg>`,
    },
    {
        id: 'frame_code_brackets',
        kind: 'frame',
        name: '代码尖括号框',
        rarity: 'N',
        description: '两侧嵌入 < / > 代码尖括号，一眼认出程序员。',
        accentColor: '#6366f1',
        animated: false,
        cssClass: 'dtoj-dm-frame-n',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45.5" stroke="#6366f1" stroke-width="3.2"/><path d="M13 38L4 50L13 62M87 38L96 50L87 62" stroke="#818cf8" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="50" cy="4.5" r="2.8" fill="#a5b4fc"/><circle cx="50" cy="95.5" r="2.8" fill="#a5b4fc"/></svg>`,
    },
    {
        id: 'frame_pixel_mint',
        kind: 'frame',
        name: '像素薄荷框',
        rarity: 'N',
        description: '清新薄荷绿像素方点，复古街机感十足。',
        accentColor: '#10b981',
        animated: false,
        cssClass: 'dtoj-dm-frame-n',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45.5" stroke="#10b981" stroke-width="3.5"/><rect x="46" y="0" width="8" height="8" rx="1.5" fill="#34d399"/><rect x="46" y="92" width="8" height="8" rx="1.5" fill="#34d399"/><rect x="0" y="46" width="8" height="8" rx="1.5" fill="#6ee7b7"/><rect x="92" y="46" width="8" height="8" rx="1.5" fill="#6ee7b7"/></svg>`,
    },
    {
        id: 'frame_starlight_dot',
        kind: 'frame',
        name: '星尘点缀框',
        rarity: 'N',
        description: '环绕细碎淡紫星尘，安静又耐看。',
        accentColor: '#c084fc',
        animated: false,
        cssClass: 'dtoj-dm-frame-n',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45.5" stroke="#c084fc" stroke-width="3"/><circle cx="18" cy="18" r="3.5" fill="#f0abfc"/><circle cx="82" cy="18" r="2.8" fill="#fde047"/><circle cx="82" cy="82" r="3.5" fill="#e879f9"/><circle cx="18" cy="82" r="2.5" fill="#c4b5fd"/></svg>`,
    },
    {
        id: 'frame_candy_orbit',
        kind: 'frame',
        name: '彩虹糖豆环',
        rarity: 'N',
        description: '元气多彩糖果圆点点缀，清新活泼。',
        accentColor: '#f472b6',
        animated: false,
        cssClass: 'dtoj-dm-frame-n',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45.5" stroke="#f9a8d4" stroke-width="3"/><circle cx="50" cy="4" r="4" fill="#fb7185"/><circle cx="88" cy="26" r="3.5" fill="#fbbf24"/><circle cx="88" cy="74" r="3.5" fill="#34d399"/><circle cx="50" cy="96" r="4" fill="#60a5fa"/><circle cx="12" cy="74" r="3.5" fill="#c084fc"/><circle cx="12" cy="26" r="3.5" fill="#f472b6"/></svg>`,
    },
    {
        id: 'frame_chalk_notebook',
        kind: 'frame',
        name: '天蓝笔记环',
        rarity: 'N',
        description: '清爽天蓝虚线轨道，写满解题好灵感。',
        accentColor: '#38bdf8',
        animated: false,
        cssClass: 'dtoj-dm-frame-n',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46" stroke="#38bdf8" stroke-width="3.2" stroke-dasharray="10 5" stroke-linecap="round"/><circle cx="50" cy="50" r="42" stroke="#bae6fd" stroke-width="1.5"/><path d="M77 10l3 6 6 3-6 3-3 6-3-6-6-3 6-3 3-6z" fill="#38bdf8"/></svg>`,
    },
    // ==================== R (6) 双环金属宝石质感 ====================
    {
        id: 'frame_binary_pulse',
        kind: 'frame',
        name: '二进制脉冲环',
        rarity: 'R',
        description: '蓝紫双层电路轨道与数据节点，科技范拉满。',
        accentColor: '#3b82f6',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47" stroke="#2563eb" stroke-width="4.5"/><circle cx="50" cy="50" r="41.5" stroke="#60a5fa" stroke-width="2" stroke-dasharray="10 5"/><circle cx="50" cy="3" r="5" fill="#38bdf8" stroke="#fff" stroke-width="1.5"/><circle cx="97" cy="50" r="4.5" fill="#818cf8" stroke="#fff" stroke-width="1.4"/><circle cx="3" cy="50" r="4.5" fill="#818cf8" stroke="#fff" stroke-width="1.4"/><circle cx="50" cy="97" r="5" fill="#38bdf8" stroke="#fff" stroke-width="1.5"/></svg>`,
    },
    {
        id: 'frame_sakura_prism',
        kind: 'frame',
        name: '樱紫棱镜框',
        rarity: 'R',
        description: '粉紫晶瓣与星芒双环，明亮灵动。',
        accentColor: '#ec4899',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46.5" stroke="#ec4899" stroke-width="4.5"/><circle cx="50" cy="50" r="41.5" stroke="#fbcfe8" stroke-width="1.8"/><path d="M50 -4l4.5 9 9 4.5-9 4.5-4.5 9-4.5-9-9-4.5 9-4.5 4.5-9z" fill="#f472b6" stroke="#fff" stroke-width="1.2"/><circle cx="15" cy="81" r="5.5" fill="#f9a8d4" stroke="#fff" stroke-width="1.2"/><circle cx="85" cy="81" r="5.5" fill="#c084fc" stroke="#fff" stroke-width="1.2"/></svg>`,
    },
    {
        id: 'frame_circuit_gold',
        kind: 'frame',
        name: '金电路徽环',
        rarity: 'R',
        description: '荣耀金边搭配晶片纹路与底座绶带，黄金段位绝配。',
        accentColor: '#eab308',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47" stroke="#ca8a04" stroke-width="5"/><circle cx="50" cy="50" r="41.5" stroke="#fde047" stroke-width="2"/><polygon points="50,-4 59,7 50,15 41,7" fill="#facc15" stroke="#fff" stroke-width="1.4"/><path d="M22 89L50 99L78 89L50 93Z" fill="#f59e0b" stroke="#fef08a" stroke-width="1"/></svg>`,
    },
    {
        id: 'frame_frost_crystal',
        kind: 'frame',
        name: '冰晶菱花框',
        rarity: 'R',
        description: '四向冷冽青蓝冰晶切面，沉着冷静 AC 每道题。',
        accentColor: '#06b6d4',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46" stroke="#0891b2" stroke-width="4.5"/><circle cx="50" cy="50" r="41.5" stroke="#a5f3fc" stroke-width="1.6" stroke-dasharray="8 4"/><polygon points="50,-4 57,8 50,16 43,8" fill="#67e8f9" stroke="#fff" stroke-width="1"/><polygon points="104,50 92,57 84,50 92,43" fill="#22d3ee" stroke="#fff" stroke-width="1"/><polygon points="-4,50 8,43 16,50 8,57" fill="#22d3ee" stroke="#fff" stroke-width="1"/><polygon points="50,104 43,92 50,84 57,92" fill="#67e8f9" stroke="#fff" stroke-width="1"/></svg>`,
    },
    {
        id: 'frame_cat_ear_neon',
        kind: 'frame',
        name: '霓虹猫耳框',
        rarity: 'R',
        description: '萌系发光粉紫科技猫耳与金铃铛，可爱拉满！',
        accentColor: '#d946ef',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M14 26L10 -4L36 12Z" fill="#c026d3" stroke="#f5d0fe" stroke-width="2" stroke-linejoin="round"/><path d="M17 20L15 4L30 13Z" fill="#f9a8d4"/><path d="M86 26L90 -4L64 12Z" fill="#c026d3" stroke="#f5d0fe" stroke-width="2" stroke-linejoin="round"/><path d="M83 20L85 4L70 13Z" fill="#f9a8d4"/><circle cx="50" cy="50" r="46" stroke="#d946ef" stroke-width="4.5"/><circle cx="50" cy="50" r="41.5" stroke="#f5d0fe" stroke-width="1.6"/><circle cx="50" cy="96" r="6" fill="#fbbf24" stroke="#fff" stroke-width="1.4"/><path d="M46 96h8" stroke="#92400e" stroke-width="1.4"/></svg>`,
    },
    {
        id: 'frame_shield_knight',
        kind: 'frame',
        name: '青石骑士盾',
        rarity: 'R',
        description: '银蓝骑士荣耀盾徽与双侧翼纹，守护每次提交。',
        accentColor: '#4f46e5',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46.5" stroke="#4338ca" stroke-width="4.5"/><circle cx="50" cy="50" r="42" stroke="#c7d2fe" stroke-width="1.8"/><path d="M40 84h20v8c0 6-10 11-10 11s-10-5-10-11v-8z" fill="#38bdf8" stroke="#fff" stroke-width="1.5"/><path d="M50 86v14M43 91h14" stroke="#fff" stroke-width="1.4"/><path d="M6 34L-3 46L6 58M94 34L103 46L94 58" stroke="#818cf8" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    },
    // ==================== SR (6) 史诗全动态：旋转符文/机甲/羽翼 ====================
    {
        id: 'frame_nebula_flow',
        kind: 'frame',
        name: '星云流光环',
        rarity: 'SR',
        description: '深空紫与玫红星云双轨流转，脉冲星尘闪耀。',
        accentColor: '#9333ea',
        animated: true,
        minTier: 'diamond',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47" stroke="#9333ea" stroke-width="5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="51" stroke="#e879f9" stroke-width="2.5" stroke-dasharray="20 12 6 12" stroke-linecap="round"/><circle class="dtoj-dm-spin-rev" cx="50" cy="50" r="42" stroke="#c084fc" stroke-width="2" stroke-dasharray="12 10"/><polygon class="dtoj-dm-pulse" points="50,-8 58,5 50,15 42,5" fill="#e879f9" stroke="#fff" stroke-width="1.4"/><path d="M12 18l3 6 6 3-6 3-3 6-3-6-6-3 6-3 3-6z" fill="#fde047"/><path d="M88 74l2.5 5 5 2.5-5 2.5-2.5 5-2.5-5-5-2.5 5-2.5 2.5-5z" fill="#f0abfc"/></svg>`,
    },
    {
        id: 'frame_cyber_dragon',
        kind: 'frame',
        name: '赛博青龙环',
        rarity: 'SR',
        description: '霓虹青金电路龙翼与高速旋转能量核心。',
        accentColor: '#14b8a6',
        animated: true,
        minTier: 'diamond',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47" stroke="#0d9488" stroke-width="5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="51.5" stroke="#2dd4bf" stroke-width="2.6" stroke-dasharray="26 10 6 10" stroke-linecap="round"/><path d="M32 7L50 -6L68 7L58 15H42L32 7Z" fill="#fbbf24" stroke="#fff" stroke-width="1.4"/><path d="M6 34L-8 24L-2 46L-9 60L8 68" stroke="#2dd4bf" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M94 34L108 24L102 46L109 60L92 68" stroke="#2dd4bf" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><polygon points="50,91 58,99 50,106 42,99" fill="#5eead4" stroke="#0f766e" stroke-width="1.2"/></svg>`,
    },
    {
        id: 'frame_aurora_crown',
        kind: 'frame',
        name: '极光皇冠框',
        rarity: 'SR',
        description: '玫红极光双轨折射与悬浮宝石皇冠，气场全开。',
        accentColor: '#ec4899',
        animated: true,
        minTier: 'star',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46.5" stroke="#db2777" stroke-width="4.5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="51" stroke="#38bdf8" stroke-width="2.4" stroke-dasharray="18 10 6 10" stroke-linecap="round"/><circle class="dtoj-dm-spin-rev" cx="50" cy="50" r="42" stroke="#f472b6" stroke-width="1.8" stroke-dasharray="14 8"/><path d="M30 12L36 -6L50 5L64 -6L70 12Z" fill="#fbbf24" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/><circle cx="36" cy="-6" r="2.8" fill="#38bdf8"/><circle cx="50" cy="2" r="3" fill="#f472b6"/><circle cx="64" cy="-6" r="2.8" fill="#38bdf8"/><polygon points="50,90 56,99 50,106 44,99" fill="#f472b6" stroke="#fff" stroke-width="1"/></svg>`,
    },
    {
        id: 'frame_phoenix_ember',
        kind: 'frame',
        name: '炽羽星环',
        rarity: 'SR',
        description: '暖金赤焰羽翼环抱，越战越勇！',
        accentColor: '#f97316',
        animated: true,
        minTier: 'star',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46.5" stroke="#ea580c" stroke-width="5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="51" stroke="#fde047" stroke-width="2.4" stroke-dasharray="22 8 6 8" stroke-linecap="round"/><path d="M10 22C-6 36 -8 58 6 76C1 58 5 42 15 30Z" fill="#fb923c" stroke="#fef08a" stroke-width="1.2"/><path d="M90 22C106 36 108 58 94 76C99 58 95 42 85 30Z" fill="#fb923c" stroke="#fef08a" stroke-width="1.2"/><polygon class="dtoj-dm-pulse" points="50,-8 58,6 50,15 42,6" fill="#fde047" stroke="#ea580c" stroke-width="1.2"/></svg>`,
    },
    {
        id: 'frame_mecha_radar',
        kind: 'frame',
        name: '量子雷达环',
        rarity: 'SR',
        description: '赛博荧光量子雷达持续扫描，全自动锁定 AC！',
        accentColor: '#22c55e',
        animated: true,
        minTier: 'diamond',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47" stroke="#0f766e" stroke-width="4.5"/><circle cx="50" cy="50" r="43" stroke="#22c55e" stroke-width="2" stroke-dasharray="4 4"/><g class="dtoj-dm-spin-slow"><circle cx="50" cy="50" r="51.5" stroke="#4ade80" stroke-width="2.4" stroke-dasharray="32 90 14 90" stroke-linecap="round"/><circle cx="50" cy="-1.5" r="4" fill="#86efac"/></g><path d="M50 -9v8M50 101v8M-9 50h8M101 50h8" stroke="#4ade80" stroke-width="2.8" stroke-linecap="round"/></svg>`,
    },
    {
        id: 'frame_crystal_wings',
        kind: 'frame',
        name: '冰魄幻翼环',
        rarity: 'SR',
        description: '寒冰晶石双翼与旋转六角雪阵，清冷惊艳。',
        accentColor: '#38bdf8',
        animated: true,
        minTier: 'diamond',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="-12 -12 124 124" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46.5" stroke="#0284c7" stroke-width="4.5"/><circle class="dtoj-dm-spin-rev" cx="50" cy="50" r="51" stroke="#7dd3fc" stroke-width="2.2" stroke-dasharray="14 8 4 8"/><path d="M8 38L-10 26L-4 48L-10 66L10 62Z" fill="#38bdf8" fill-opacity="0.85" stroke="#e0f2fe" stroke-width="1.3"/><path d="M92 38L110 26L104 48L110 66L90 62Z" fill="#38bdf8" fill-opacity="0.85" stroke="#e0f2fe" stroke-width="1.3"/><polygon points="50,-7 56,5 50,14 44,5" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.2"/></svg>`,
    },
    // ==================== SSR (6) 至尊传说动态：超大外溢王冠/神龙/凤凰/机甲/星河/极光 ====================
    {
        id: 'frame_royal_amethyst',
        kind: 'frame',
        name: '王者神钻圣环',
        rarity: 'SSR',
        description: '悬浮紫金王冠 + 切面神钻 + 黄金羽翼双轨星芒，至尊王者象征！',
        accentColor: '#fbbf24',
        animated: true,
        minTier: 'star',
        cssClass: 'dtoj-dm-frame-ssr',
        svgMarkup: `<svg viewBox="-14 -14 128 128" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47.5" stroke="#7e22ce" stroke-width="5.5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="52.5" stroke="#fbbf24" stroke-width="3" stroke-dasharray="24 8 6 8" stroke-linecap="round"/><circle class="dtoj-dm-spin-rev" cx="50" cy="50" r="43" stroke="#e879f9" stroke-width="2" stroke-dasharray="14 8"/><path d="M8 30C-12 38 -12 62 6 76C-2 60 0 44 12 36Z" fill="#fbbf24" stroke="#fff" stroke-width="1.2"/><path d="M92 30C112 38 112 62 94 76C102 60 100 44 88 36Z" fill="#fbbf24" stroke="#fff" stroke-width="1.2"/><path d="M26 12L34 -10L50 3L66 -10L74 12Z" fill="#fbbf24" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/><polygon class="dtoj-dm-pulse" points="50,-8 57,4 50,15 43,4" fill="#e879f9" stroke="#fff" stroke-width="1.3"/><path d="M20 90L50 106L80 90L50 96Z" fill="#f59e0b" stroke="#fef08a" stroke-width="1.2"/><path class="dtoj-dm-pulse" d="M8 10l3 6 6 3-6 3-3 6-3-6-6-3 6-3 3-6z" fill="#fde047"/><path class="dtoj-dm-pulse" d="M92 10l3 6 6 3-6 3-3 6-3-6-6-3 6-3 3-6z" fill="#f5d0fe"/></svg>`,
    },
    {
        id: 'frame_cosmos_sovereign',
        kind: 'frame',
        name: '星河代码主宰',
        rarity: 'SSR',
        description: '传说级黑洞星云双旋涡 + 环绕行星轨道 + 切面晶刃，全站最耀眼！',
        accentColor: '#c084fc',
        animated: true,
        minTier: 'king',
        cssClass: 'dtoj-dm-frame-ssr',
        svgMarkup: `<svg viewBox="-14 -14 128 128" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47.5" stroke="#581c87" stroke-width="5.5"/><g class="dtoj-dm-spin-slow"><circle cx="50" cy="50" r="53" stroke="#e879f9" stroke-width="3" stroke-dasharray="22 8 5 8" stroke-linecap="round"/><circle cx="50" cy="-3" r="4.8" fill="#fde047" stroke="#fff" stroke-width="1.2"/><circle cx="50" cy="103" r="4.2" fill="#38bdf8" stroke="#fff" stroke-width="1.2"/></g><g class="dtoj-dm-spin-rev"><circle cx="50" cy="50" r="43" stroke="#38bdf8" stroke-width="2.2" stroke-dasharray="14 10"/><circle cx="93" cy="50" r="3.5" fill="#f0abfc"/><circle cx="7" cy="50" r="3.5" fill="#fde047"/></g><polygon class="dtoj-dm-pulse" points="50,-11 60,4 50,17 40,4" fill="#f5d0fe" stroke="#9333ea" stroke-width="1.6"/><path d="M-10 50L7 40L12 50L7 60Z M110 50L93 40L88 50L93 60Z" fill="#fbbf24" stroke="#fff" stroke-width="1.2"/><polygon points="50,86 58,98 50,109 42,98" fill="#38bdf8" stroke="#fff" stroke-width="1.2"/></svg>`,
    },
    {
        id: 'frame_golden_dragon',
        kind: 'frame',
        name: '神龙御天环',
        rarity: 'SSR',
        description: '帝王赤金龙角加冕 + 龙鳞逆转光环 + 炎金龙须，霸气震全场！',
        accentColor: '#f59e0b',
        animated: true,
        minTier: 'king',
        cssClass: 'dtoj-dm-frame-ssr',
        svgMarkup: `<svg viewBox="-14 -14 128 128" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47.5" stroke="#b45309" stroke-width="5.5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="53" stroke="#fbbf24" stroke-width="3.2" stroke-dasharray="16 6 4 6" stroke-linecap="round"/><circle class="dtoj-dm-spin-rev" cx="50" cy="50" r="43" stroke="#ef4444" stroke-width="2.2" stroke-dasharray="20 8"/><path d="M32 10C22 -4 14 -10 8 -8C14 -1 18 6 24 14Z" fill="#fbbf24" stroke="#fff" stroke-width="1.3"/><path d="M68 10C78 -4 86 -10 92 -8C86 -1 82 6 76 14Z" fill="#fbbf24" stroke="#fff" stroke-width="1.3"/><polygon class="dtoj-dm-pulse" points="50,-10 58,4 50,14 42,4" fill="#ef4444" stroke="#fde047" stroke-width="1.6"/><path d="M4 34L-11 26L-4 50L-11 72L6 66Z" fill="#f59e0b" stroke="#fef08a" stroke-width="1.2"/><path d="M96 34L111 26L104 50L111 72L94 66Z" fill="#f59e0b" stroke="#fef08a" stroke-width="1.2"/><path d="M26 92L50 107L74 92L50 97Z" fill="#dc2626" stroke="#fbbf24" stroke-width="1.4"/></svg>`,
    },
    {
        id: 'frame_phoenix_nirvana',
        kind: 'frame',
        name: '烈焰凤凰羽',
        rarity: 'SSR',
        description: '涅槃金红凤凰双翼展翅 + 顶冠烈羽 + 火星粒子旋轨！',
        accentColor: '#ef4444',
        animated: true,
        minTier: 'star',
        cssClass: 'dtoj-dm-frame-ssr',
        svgMarkup: `<svg viewBox="-14 -14 128 128" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47" stroke="#dc2626" stroke-width="5"/><g class="dtoj-dm-spin-slow"><circle cx="50" cy="50" r="52.5" stroke="#fb923c" stroke-width="2.8" stroke-dasharray="20 10 5 10" stroke-linecap="round"/><circle cx="14" cy="14" r="3.5" fill="#fde047"/><circle cx="86" cy="86" r="3.5" fill="#fde047"/></g><path d="M10 26C-14 18 -14 54 -2 76C-6 58 2 48 12 46C-4 40 -2 30 10 26Z" fill="#f97316" stroke="#fef08a" stroke-width="1.3"/><path d="M90 26C114 18 114 54 102 76C106 58 98 48 88 46C104 40 102 30 90 26Z" fill="#f97316" stroke="#fef08a" stroke-width="1.3"/><path class="dtoj-dm-pulse" d="M50 -12C57 -1 60 6 50 16C40 6 43 -1 50 -12Z" fill="#fde047" stroke="#ef4444" stroke-width="1.5"/><path d="M36 90L50 108L64 90L50 96Z" fill="#ef4444" stroke="#fde047" stroke-width="1.3"/></svg>`,
    },
    {
        id: 'frame_thunder_mecha',
        kind: 'frame',
        name: '雷霆机甲翼',
        rarity: 'SSR',
        description: '超能电蓝赛博机甲翼 + 高压雷电双轨 + 激光核芯，硬核满级！',
        accentColor: '#38bdf8',
        animated: true,
        minTier: 'king',
        cssClass: 'dtoj-dm-frame-ssr',
        svgMarkup: `<svg viewBox="-14 -14 128 128" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47.5" stroke="#1d4ed8" stroke-width="5.5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="53" stroke="#38bdf8" stroke-width="3" stroke-dasharray="18 6 4 6"/><circle class="dtoj-dm-spin-rev" cx="50" cy="50" r="43" stroke="#a855f7" stroke-width="2.2" stroke-dasharray="12 10"/><path d="M6 28L-12 20L-6 46L-12 66L8 72L2 50Z" fill="#0ea5e9" stroke="#e0f2fe" stroke-width="1.4"/><path d="M94 28L112 20L106 46L112 66L92 72L98 50Z" fill="#0ea5e9" stroke="#e0f2fe" stroke-width="1.4"/><path class="dtoj-dm-pulse" d="M54 -11L42 4H51L46 16L60 0H51L54 -11Z" fill="#fde047" stroke="#fff" stroke-width="1.2"/><rect x="34" y="92" width="32" height="9" rx="4.5" fill="#1e3a8a" stroke="#38bdf8" stroke-width="1.6"/><circle cx="50" cy="96.5" r="2.5" fill="#38bdf8"/></svg>`,
    },
    {
        id: 'frame_prism_aurora',
        kind: 'frame',
        name: '极光神钻翼',
        rarity: 'SSR',
        description: '梦幻七彩极光棱镜翼 + 双层悬浮星钻冠，闪耀彩虹星尘！',
        accentColor: '#e879f9',
        animated: true,
        minTier: 'star',
        cssClass: 'dtoj-dm-frame-ssr',
        svgMarkup: `<svg viewBox="-14 -14 128 128" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47.5" stroke="#a21caf" stroke-width="5"/><g class="dtoj-dm-spin-slow"><circle cx="50" cy="50" r="53" stroke="#f472b6" stroke-width="2.8" stroke-dasharray="16 8 6 8" stroke-linecap="round"/><circle cx="50" cy="50" r="49" stroke="#38bdf8" stroke-width="2" stroke-dasharray="10 14"/></g><circle class="dtoj-dm-spin-rev" cx="50" cy="50" r="43" stroke="#fde047" stroke-width="1.8" stroke-dasharray="8 12"/><path d="M9 32L-11 22L-4 48L-10 72L10 64L4 48Z" fill="#e879f9" fill-opacity="0.9" stroke="#fff" stroke-width="1.3"/><path d="M91 32L111 22L104 48L110 72L90 64L96 48Z" fill="#38bdf8" fill-opacity="0.9" stroke="#fff" stroke-width="1.3"/><polygon class="dtoj-dm-pulse" points="50,-12 60,2 50,15 40,2" fill="#f5d0fe" stroke="#fff" stroke-width="1.5"/><polygon points="50,-6 55,2 50,9 45,2" fill="#a855f7"/><path class="dtoj-dm-pulse" d="M50 88l3.5 7 7 3.5-7 3.5-3.5 7-3.5-7-7-3.5 7-3.5 3.5-7z" fill="#fde047"/></svg>`,
    },
];

export const DIAMOND_TITLES: readonly DiamondTitleItem[] = [
    // ==================== N (6) 清透素雅入门 ====================
    {
        id: 'title_miner',
        kind: 'title',
        name: '紫钻矿工',
        rarity: 'N',
        description: '辛勤刷题挖紫钻的快乐探索者。',
        textColor: '#6b21a8',
        bgStyle: 'linear-gradient(135deg,#f3e8ff,#e9d5ff)',
        borderColor: '#c084fc',
        icon: '⛏️',
    },
    {
        id: 'title_rookie_coder',
        kind: 'title',
        name: '代码萌新',
        rarity: 'N',
        description: '写下第一行 Hello World，星辰大海由此开启。',
        textColor: '#1e40af',
        bgStyle: 'linear-gradient(135deg,#eff6ff,#dbeafe)',
        borderColor: '#93c5fd',
        icon: '🌱',
    },
    {
        id: 'title_bug_hunter',
        kind: 'title',
        name: '除虫小能手',
        rarity: 'N',
        description: '没有一个 Bug 能躲过我的火眼金睛！',
        textColor: '#065f46',
        bgStyle: 'linear-gradient(135deg,#ecfdf5,#d1fae5)',
        borderColor: '#6ee7b7',
        icon: '🐞',
    },
    {
        id: 'title_daily_spark',
        kind: 'title',
        name: '每日火花',
        rarity: 'N',
        description: '每天进步一点点，紫钻慢慢变大山。',
        textColor: '#9a3412',
        bgStyle: 'linear-gradient(135deg,#fff7ed,#ffedd5)',
        borderColor: '#fdba74',
        icon: '✨',
    },
    {
        id: 'title_keyboard_cat',
        kind: 'title',
        name: '敲键盘小猫',
        rarity: 'N',
        description: '哒哒哒敲出最整齐的缩进和注释！',
        textColor: '#9d174d',
        bgStyle: 'linear-gradient(135deg,#fdf2f8,#fce7f3)',
        borderColor: '#f9a8d4',
        icon: '🐱',
    },
    {
        id: 'title_idea_bulb',
        kind: 'title',
        name: '脑洞小灯泡',
        rarity: 'N',
        description: '灵光一闪，卡住半天的题瞬间豁然开朗！',
        textColor: '#854d0e',
        bgStyle: 'linear-gradient(135deg,#fefce8,#fef9c3)',
        borderColor: '#fde047',
        icon: '💡',
    },
    // ==================== R (6) 金属双色高饱和 ====================
    {
        id: 'title_ac_striker',
        kind: 'title',
        name: '首杀收割者',
        rarity: 'R',
        description: '新题一出手，绿灯 AC 紧跟上。',
        textColor: '#0f766e',
        bgStyle: 'linear-gradient(135deg,#ccfbf1,#5eead4)',
        borderColor: '#14b8a6',
        icon: '⚡',
    },
    {
        id: 'title_zero_wa',
        kind: 'title',
        name: '零失误大师',
        rarity: 'R',
        description: '边界条件考虑周全，一发入魂！',
        textColor: '#1e3a8a',
        bgStyle: 'linear-gradient(135deg,#dbeafe,#93c5fd)',
        borderColor: '#3b82f6',
        icon: '🎯',
    },
    {
        id: 'title_scratch_maker',
        kind: 'title',
        name: '创意积木师',
        rarity: 'R',
        description: '用创意积木搭出奇思妙想的小世界。',
        textColor: '#92400e',
        bgStyle: 'linear-gradient(135deg,#fef3c7,#fcd34d)',
        borderColor: '#f59e0b',
        icon: '🧩',
    },
    {
        id: 'title_py_explorer',
        kind: 'title',
        name: '蟒蛇探险家',
        rarity: 'R',
        description: '简洁优雅的代码魔法运用自如。',
        textColor: '#0c4a6e',
        bgStyle: 'linear-gradient(135deg,#e0f2fe,#7dd3fc)',
        borderColor: '#0284c7',
        icon: '🐍',
    },
    {
        id: 'title_lucky_koi',
        kind: 'title',
        name: '暴击锦鲤王',
        rarity: 'R',
        description: '走哪儿都自带 10% 双倍暴击欧气加成！',
        textColor: '#9f1239',
        bgStyle: 'linear-gradient(135deg,#ffe4e6,#fda4af)',
        borderColor: '#f43f5e',
        icon: '🍀',
    },
    {
        id: 'title_night_owl',
        kind: 'title',
        name: '破阵智多星',
        rarity: 'R',
        description: '越烧脑的逻辑题越能激发我的斗志！',
        textColor: '#3730a3',
        bgStyle: 'linear-gradient(135deg,#e0e7ff,#a5b4fc)',
        borderColor: '#6366f1',
        icon: '🦉',
    },
    // ==================== SR (6) 史诗动态扫光 ====================
    {
        id: 'title_algo_alchemist',
        kind: 'title',
        name: '算法炼金师',
        rarity: 'SR',
        description: '化繁为简，将暴力点石成金为最优复杂度。',
        textColor: '#ffffff',
        bgStyle: 'linear-gradient(135deg,#6d28d9,#c026d3)',
        borderColor: '#f0abfc',
        icon: '🔮',
        minTier: 'diamond',
    },
    {
        id: 'title_dp_weaver',
        kind: 'title',
        name: '状态转移师',
        rarity: 'SR',
        description: '一眼看穿最优子结构与状态转移方程。',
        textColor: '#ffffff',
        bgStyle: 'linear-gradient(135deg,#1d4ed8,#7c3aed)',
        borderColor: '#a78bfa',
        icon: '🌀',
        minTier: 'diamond',
    },
    {
        id: 'title_graph_walker',
        kind: 'title',
        name: '图论漫游者',
        rarity: 'SR',
        description: '深搜广搜最短路，万千节点皆在掌中。',
        textColor: '#ffffff',
        bgStyle: 'linear-gradient(135deg,#0e7490,#4f46e5)',
        borderColor: '#67e8f9',
        icon: '🕸️',
        minTier: 'star',
    },
    {
        id: 'title_star_architect',
        kind: 'title',
        name: '星耀架构师',
        rarity: 'SR',
        description: '代码规范优雅，结构如星辰精密运转。',
        textColor: '#ffffff',
        bgStyle: 'linear-gradient(135deg,#be185d,#9333ea)',
        borderColor: '#f9a8d4',
        icon: '🌟',
        minTier: 'star',
    },
    {
        id: 'title_zero_tle',
        kind: 'title',
        name: '零超时极客',
        rarity: 'SR',
        description: '卡常优化炉火纯青，测试点全线 1ms 瞬过！',
        textColor: '#ecfdf5',
        bgStyle: 'linear-gradient(135deg,#047857,#0d9488 55%,#0284c7)',
        borderColor: '#5eead4',
        icon: '🚀',
        minTier: 'diamond',
    },
    {
        id: 'title_recursion_mage',
        kind: 'title',
        name: '递归大魔导',
        rarity: 'SR',
        description: '分治回溯信手拈来，在递归栈海自由穿梭。',
        textColor: '#fef3c7',
        bgStyle: 'linear-gradient(135deg,#c2410c,#be185d)',
        borderColor: '#fdba74',
        icon: '🪄',
        minTier: 'star',
    },
    // ==================== SSR (6) 至尊流金/极光/熔岩高速扫光 ====================
    {
        id: 'title_qingshi_king',
        kind: 'title',
        name: '青石王者',
        rarity: 'SSR',
        description: '傲视群雄的月度王者，全站金色紫钻流光尊享！',
        textColor: '#fef08a',
        bgStyle: 'linear-gradient(135deg,#3b0764,#7e22ce 50%,#d97706)',
        borderColor: '#fde047',
        icon: '👑',
        minTier: 'star',
    },
    {
        id: 'title_diamond_legend',
        kind: 'title',
        name: '紫钻传说',
        rarity: 'SSR',
        description: '极少数勤奋与实力兼备的传奇刷题家才能驾驭的称号。',
        textColor: '#ffffff',
        bgStyle: 'linear-gradient(135deg,#2e1065,#a21caf 50%,#f59e0b)',
        borderColor: '#fde047',
        icon: '💎',
        minTier: 'king',
    },
    {
        id: 'title_complexity_slayer',
        kind: 'title',
        name: '复杂度终结者',
        rarity: 'SSR',
        description: '雷霆算法降维打击，任何压轴难题皆一剑斩落！',
        textColor: '#e0f2fe',
        bgStyle: 'linear-gradient(135deg,#0f172a,#1d4ed8 48%,#7c3aed)',
        borderColor: '#38bdf8',
        icon: '⚔️',
        minTier: 'king',
    },
    {
        id: 'title_dragon_coder',
        kind: 'title',
        name: '龙吟代码神',
        rarity: 'SSR',
        description: '帝王赤金神龙流光，气吞山河的编程至尊！',
        textColor: '#fef9c3',
        bgStyle: 'linear-gradient(135deg,#7f1d1d,#dc2626 52%,#f59e0b)',
        borderColor: '#fde047',
        icon: '🐉',
        minTier: 'king',
    },
    {
        id: 'title_cosmic_ac',
        kind: 'title',
        name: '星海万题斩',
        rarity: 'SSR',
        description: '星河极光流转，以持之以恒踏平星辰大海！',
        textColor: '#ffffff',
        bgStyle: 'linear-gradient(135deg,#1e1b4b,#6d28d9 40%,#db2777 75%,#06b6d4)',
        borderColor: '#f0abfc',
        icon: '🌌',
        minTier: 'star',
    },
    {
        id: 'title_noip_glory',
        kind: 'title',
        name: '信息学大满贯',
        rarity: 'SSR',
        description: '荣誉加身的殿堂级代码宗师，全站鎏金璀璨！',
        textColor: '#fffbeb',
        bgStyle: 'linear-gradient(135deg,#451a03,#b45309 45%,#eab308 82%,#7e22ce)',
        borderColor: '#fef08a',
        icon: '🏆',
        minTier: 'king',
    },
    // ── 考纲 100% 通关限定称号（不进入盲盒随机奖池）──
    {
        id: 'title_syllabus_gesp1',
        kind: 'title',
        name: 'GESP 一级满星',
        rarity: 'R',
        description: '完成 GESP 一级全部考纲章节通关解锁的专属纪念称号。',
        textColor: '#f0fdf4',
        bgStyle: 'linear-gradient(135deg,#047857,#10b981 60%,#34d399)',
        borderColor: '#a7f3d0',
        icon: '⭐',
        exclusive: true,
    },
    {
        id: 'title_syllabus_gesp2',
        kind: 'title',
        name: 'GESP 二级满星',
        rarity: 'R',
        description: '完成 GESP 二级全部考纲章节通关解锁的专属纪念称号。',
        textColor: '#ecfeff',
        bgStyle: 'linear-gradient(135deg,#0369a1,#0ea5e9 60%,#38bdf8)',
        borderColor: '#bae6fd',
        icon: '🌟',
        exclusive: true,
    },
    {
        id: 'title_syllabus_gesp3',
        kind: 'title',
        name: 'GESP 三级领航员',
        rarity: 'R',
        description: '完成 GESP 三级全部考纲章节通关解锁的专属纪念称号。',
        textColor: '#eff6ff',
        bgStyle: 'linear-gradient(135deg,#1d4ed8,#3b82f6 60%,#60a5fa)',
        borderColor: '#bfdbfe',
        icon: '🧭',
        exclusive: true,
    },
    {
        id: 'title_syllabus_gesp4',
        kind: 'title',
        name: 'GESP 四级架构师',
        rarity: 'SR',
        description: '完成 GESP 四级全部考纲章节通关解锁的专属进阶称号。',
        textColor: '#f5f3ff',
        bgStyle: 'linear-gradient(135deg,#4338ca,#6366f1 55%,#8b5cf6)',
        borderColor: '#ddd6fe',
        icon: '🏛️',
        exclusive: true,
    },
    {
        id: 'title_syllabus_gesp5',
        kind: 'title',
        name: 'GESP 五级算法师',
        rarity: 'SR',
        description: '完成 GESP 五级全部考纲章节通关解锁的专属进阶称号。',
        textColor: '#faf5ff',
        bgStyle: 'linear-gradient(135deg,#6d28d9,#9333ea 55%,#c084fc)',
        borderColor: '#e9d5ff',
        icon: '⚡',
        exclusive: true,
    },
    {
        id: 'title_syllabus_gesp6',
        kind: 'title',
        name: 'GESP 六级破壁者',
        rarity: 'SR',
        description: '完成 GESP 六级全部考纲章节通关解锁的专属进阶称号。',
        textColor: '#fdf2f8',
        bgStyle: 'linear-gradient(135deg,#9d174d,#db2777 55%,#f472b6)',
        borderColor: '#fbcfe8',
        icon: '🗡️',
        exclusive: true,
    },
    {
        id: 'title_syllabus_gesp7',
        kind: 'title',
        name: 'GESP 七级宗师',
        rarity: 'SSR',
        description: '完成 GESP 七级全部考纲章节通关解锁的殿堂级专属称号。',
        textColor: '#fff7ed',
        bgStyle: 'linear-gradient(135deg,#9a3412,#ea580c 50%,#f59e0b)',
        borderColor: '#fed7aa',
        icon: '🔥',
        exclusive: true,
    },
    {
        id: 'title_syllabus_gesp8',
        kind: 'title',
        name: 'GESP 八级大满贯',
        rarity: 'SSR',
        description: '完成 GESP 八级全部考纲章节通关解锁的巅峰限定称号。',
        textColor: '#fffbeb',
        bgStyle: 'linear-gradient(135deg,#78350f,#d97706 48%,#facc15 85%,#7c3aed)',
        borderColor: '#fef08a',
        icon: '👑',
        exclusive: true,
    },
    {
        id: 'title_syllabus_csp_j',
        kind: 'title',
        name: 'CSP-J 考纲全通',
        rarity: 'SR',
        description: '完成 CSP-J 全部考纲章节通关解锁的竞赛限定称号。',
        textColor: '#f5f3ff',
        bgStyle: 'linear-gradient(135deg,#4c1d95,#7c3aed 55%,#a855f7)',
        borderColor: '#ddd6fe',
        icon: '🏅',
        exclusive: true,
    },
    {
        id: 'title_syllabus_csp_s',
        kind: 'title',
        name: 'CSP-S 考纲霸主',
        rarity: 'SSR',
        description: '完成 CSP-S 全部考纲章节通关解锁的高阶竞赛限定称号。',
        textColor: '#fffbeb',
        bgStyle: 'linear-gradient(135deg,#7f1d1d,#dc2626 48%,#f59e0b)',
        borderColor: '#fde68a',
        icon: '⚔️',
        exclusive: true,
    },
    {
        id: 'title_syllabus_noip',
        kind: 'title',
        name: 'NOIP 殿堂征服者',
        rarity: 'SSR',
        description: '完成 NOIP 全部考纲章节通关解锁的至高竞赛限定称号。',
        textColor: '#fffbeb',
        bgStyle: 'linear-gradient(135deg,#451a03,#b45309 45%,#eab308 82%,#6d28d9)',
        borderColor: '#fef08a',
        icon: '🏆',
        exclusive: true,
    },
    {
        id: 'title_syllabus_cie',
        kind: 'title',
        name: 'CIE 考纲全通',
        rarity: 'SR',
        description: '完成 CIE 全部考纲章节通关解锁的专属限定称号。',
        textColor: '#ecfeff',
        bgStyle: 'linear-gradient(135deg,#0f766e,#0d9488 55%,#14b8a6)',
        borderColor: '#99f6e4',
        icon: '🎖️',
        exclusive: true,
    },
    {
        id: 'title_syllabus_master',
        kind: 'title',
        name: '考纲全通大师',
        rarity: 'SR',
        description: '完成整套考纲全部章节通关解锁的专属限定称号。',
        textColor: '#f5f3ff',
        bgStyle: 'linear-gradient(135deg,#312e81,#4f46e5 55%,#7c3aed)',
        borderColor: '#c7d2fe',
        icon: '💎',
        exclusive: true,
    },
];

function makeCardSvg(bg1: string, bg2: string, motif: string, badgeText: string): string {
    return `<svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">`
        + `<rect x="4" y="4" width="112" height="112" rx="18" fill="${bg1}"/>`
        + `<circle cx="96" cy="24" r="24" fill="${bg2}" fill-opacity="0.35"/>`
        + `<circle cx="24" cy="96" r="20" fill="${bg2}" fill-opacity="0.25"/>`
        + motif
        + `<rect x="14" y="92" width="92" height="18" rx="9" fill="#0f172a" fill-opacity="0.32"/>`
        + `<text x="60" y="104" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="700" font-family="system-ui,sans-serif">${badgeText}</text>`
        + `</svg>`;
}

export const DIAMOND_CARDS: readonly DiamondCardItem[] = [
    // N (8)
    {
        id: 'card_hello_cat',
        kind: 'card',
        name: 'Hello World 橘猫',
        rarity: 'N',
        category: 'scratch',
        categoryLabel: '创意积木',
        subtitle: '绿旗一点，出发冒险',
        lore: '每当按下绿旗，它就会元气满满地喊出第一声“你好，编程世界！”。',
        accentColor: '#f59e0b',
        bgGradient: 'linear-gradient(135deg,#fef3c7,#fde68a)',
        svgMarkup: makeCardSvg('#f59e0b', '#fef08a',
            `<polygon points="34,44 42,26 52,40" fill="#fff7ed"/><polygon points="86,44 78,26 68,40" fill="#fff7ed"/><circle cx="60" cy="56" r="24" fill="#ffedd5"/><circle cx="51" cy="54" r="3.5" fill="#1e293b"/><circle cx="69" cy="54" r="3.5" fill="#1e293b"/><polygon points="60,60 56,64 64,64" fill="#f97316"/><path d="M53 68q7 5 14 0" stroke="#9a3412" stroke-width="2.5" stroke-linecap="round"/>`,
            'HELLO!'),
    },
    {
        id: 'card_loop_hamster',
        kind: 'card',
        name: '循环仓鼠轮',
        rarity: 'N',
        category: 'cpp',
        categoryLabel: '萌宠伙伴',
        subtitle: 'for(int i=1; i<=n; i++)',
        lore: '永不疲倦的小仓鼠，只要条件为真就会一圈圈跑完所有测试用例。',
        accentColor: '#6366f1',
        bgGradient: 'linear-gradient(135deg,#e0e7ff,#c7d2fe)',
        svgMarkup: makeCardSvg('#4f46e5', '#a5b4fc',
            `<circle cx="60" cy="54" r="26" stroke="#ffffff" stroke-width="5" stroke-dasharray="14 6"/><circle cx="60" cy="54" r="14" fill="#fde68a"/><circle cx="55" cy="52" r="2.5" fill="#1e293b"/><circle cx="65" cy="52" r="2.5" fill="#1e293b"/><path d="M84 42l6 10-11-2z" fill="#38bdf8"/>`,
            'FOR LOOP'),
    },
    {
        id: 'card_var_box',
        kind: 'card',
        name: '变量魔方兔',
        rarity: 'N',
        category: 'python',
        categoryLabel: '思维机关',
        subtitle: 'x = 42 万能收纳盒',
        lore: '往盒子里放进整数、字符串或列表，魔方兔都能牢牢记住它的值。',
        accentColor: '#0ea5e9',
        bgGradient: 'linear-gradient(135deg,#e0f2fe,#bae6fd)',
        svgMarkup: makeCardSvg('#0284c7', '#7dd3fc',
            `<rect x="36" y="42" width="48" height="36" rx="8" fill="#ffffff"/><ellipse cx="48" cy="30" rx="6" ry="14" fill="#e0f2fe"/><ellipse cx="72" cy="30" rx="6" ry="14" fill="#e0f2fe"/><text x="60" y="66" text-anchor="middle" fill="#0369a1" font-size="18" font-weight="800">x=42</text>`,
            'VARIABLE'),
    },
    {
        id: 'card_if_owl',
        kind: 'card',
        name: '分支猫头鹰',
        rarity: 'N',
        category: 'cpp',
        categoryLabel: '萌宠伙伴',
        subtitle: 'if / else 明辨真假',
        lore: '夜空中最理智的裁判，左眼看 True，右眼看 False，从不走错岔路口。',
        accentColor: '#8b5cf6',
        bgGradient: 'linear-gradient(135deg,#ede9fe,#ddd6fe)',
        svgMarkup: makeCardSvg('#7c3aed', '#c4b5fd',
            `<circle cx="60" cy="55" r="24" fill="#f5f3ff"/><circle cx="49" cy="52" r="9" fill="#ffffff" stroke="#6d28d9" stroke-width="2.5"/><circle cx="71" cy="52" r="9" fill="#ffffff" stroke="#6d28d9" stroke-width="2.5"/><circle cx="49" cy="52" r="3.5" fill="#10b981"/><circle cx="71" cy="52" r="3.5" fill="#ef4444"/><polygon points="60,57 55,65 65,65" fill="#f59e0b"/>`,
            'IF / ELSE'),
    },
    {
        id: 'card_array_train',
        kind: 'card',
        name: '数组小火车',
        rarity: 'N',
        category: 'cpp',
        categoryLabel: '萌宠伙伴',
        subtitle: 'a[0] a[1] a[2] 整齐排好',
        lore: '下标从 0 开始编号的连续车厢，O(1) 瞬间直达任意一节座位！',
        accentColor: '#10b981',
        bgGradient: 'linear-gradient(135deg,#d1fae5,#a7f3d0)',
        svgMarkup: makeCardSvg('#059669', '#6ee7b7',
            `<rect x="18" y="42" width="24" height="24" rx="5" fill="#ffffff"/><rect x="48" y="42" width="24" height="24" rx="5" fill="#fef08a"/><rect x="78" y="42" width="24" height="24" rx="5" fill="#ffffff"/><text x="30" y="58" text-anchor="middle" fill="#065f46" font-size="11" font-weight="800">[0]</text><text x="60" y="58" text-anchor="middle" fill="#854d0e" font-size="11" font-weight="800">[1]</text><text x="90" y="58" text-anchor="middle" fill="#065f46" font-size="11" font-weight="800">[2]</text><circle cx="26" cy="72" r="4" fill="#0f172a"/><circle cx="60" cy="72" r="4" fill="#0f172a"/><circle cx="94" cy="72" r="4" fill="#0f172a"/>`,
            'ARRAY O(1)'),
    },
    {
        id: 'card_scratch_stage',
        kind: 'card',
        name: '舞台小导演',
        rarity: 'N',
        category: 'scratch',
        categoryLabel: '创意积木',
        subtitle: '广播消息 · 全场联动',
        lore: '大喊一声“广播开始”，背景、角色、音效立刻齐刷刷响应演出。',
        accentColor: '#ec4899',
        bgGradient: 'linear-gradient(135deg,#fce7f3,#fbcfe8)',
        svgMarkup: makeCardSvg('#db2777', '#f9a8d4',
            `<rect x="24" y="30" width="72" height="46" rx="8" fill="#ffffff"/><polygon points="52,43 72,53 52,63" fill="#ec4899"/><circle cx="34" cy="38" r="3" fill="#22c55e"/><circle cx="44" cy="38" r="3" fill="#eab308"/>`,
            'BROADCAST'),
    },
    {
        id: 'card_turtle_painter',
        kind: 'card',
        name: '海龟画笔侠',
        rarity: 'N',
        category: 'python',
        categoryLabel: '思维机关',
        subtitle: 'turtle.forward(100)',
        lore: '背着几何魔法壳的小海龟，转几个角度就能画出炫丽分形星芒。',
        accentColor: '#14b8a6',
        bgGradient: 'linear-gradient(135deg,#ccfbf1,#99f6e4)',
        svgMarkup: makeCardSvg('#0d9488', '#5eead4',
            `<ellipse cx="60" cy="56" rx="22" ry="18" fill="#a7f3d0" stroke="#ffffff" stroke-width="3"/><circle cx="85" cy="56" r="8" fill="#d1fae5"/><circle cx="87" cy="54" r="2" fill="#0f172a"/><polygon points="60,44 68,56 60,68 52,56" fill="#0f766e"/>`,
            'TURTLE'),
    },
    {
        id: 'card_string_ribbon',
        kind: 'card',
        name: '字符串彩带鸟',
        rarity: 'N',
        category: 'python',
        categoryLabel: '思维机关',
        subtitle: 's[::-1] 优雅翻转',
        lore: '衔着彩色字符缎带飞翔，切片、拼接、判回文都在振翅之间完成。',
        accentColor: '#f43f5e',
        bgGradient: 'linear-gradient(135deg,#ffe4e6,#fecdd3)',
        svgMarkup: makeCardSvg('#e11d48', '#fda4af',
            `<path d="M22 66Q45 36 62 56T98 42" stroke="#fef08a" stroke-width="6" stroke-linecap="round"/><circle cx="58" cy="48" r="14" fill="#ffffff"/><circle cx="62" cy="46" r="2.8" fill="#1e293b"/><polygon points="71,48 81,45 72,53" fill="#f59e0b"/>`,
            'STRING'),
    },
    // R (8)
    {
        id: 'card_binary_fox',
        kind: 'card',
        name: '二分查找灵狐',
        rarity: 'R',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: 'O(log N) 一刀切半',
        lore: '机敏的蓝紫灵狐，每次只看正中间，百万数据二十步就能锁定答案！',
        accentColor: '#3b82f6',
        bgGradient: 'linear-gradient(135deg,#dbeafe,#bfdbfe)',
        svgMarkup: makeCardSvg('#1d4ed8', '#60a5fa',
            `<polygon points="34,36 46,20 54,42" fill="#f8fafc"/><polygon points="86,36 74,20 66,42" fill="#f8fafc"/><polygon points="32,46 60,78 88,46 60,34" fill="#eff6ff"/><line x1="60" y1="22" x2="60" y2="82" stroke="#38bdf8" stroke-width="2.5" stroke-dasharray="4 3"/><circle cx="48" cy="52" r="3" fill="#1e3a8a"/><circle cx="72" cy="52" r="3" fill="#1e3a8a"/>`,
            'BINARY O(logN)'),
    },
    {
        id: 'card_stack_pancake',
        kind: 'card',
        name: '栈顶松饼熊',
        rarity: 'R',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: 'LIFO 后进先出',
        lore: '抱着一摞香甜松饼的小熊，每次 push 放到最顶上，pop 也只拿最顶块。',
        accentColor: '#d97706',
        bgGradient: 'linear-gradient(135deg,#fef3c7,#fed7aa)',
        svgMarkup: makeCardSvg('#b45309', '#fbbf24',
            `<rect x="30" y="64" width="60" height="10" rx="5" fill="#fde68a"/><rect x="30" y="50" width="60" height="10" rx="5" fill="#fcd34d"/><rect x="30" y="36" width="60" height="10" rx="5" fill="#fbbf24"/><path d="M60 18v12m-6-6l6-6 6 6" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
            'STACK LIFO'),
    },
    {
        id: 'card_queue_duck',
        kind: 'card',
        name: '队列鸭鸭船',
        rarity: 'R',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: 'FIFO 先进先出',
        lore: '最守秩序的小鸭舰队，队尾排好队，队头先出发，BFS 少不了它！',
        accentColor: '#0891b2',
        bgGradient: 'linear-gradient(135deg,#cffafe,#a5f3fc)',
        svgMarkup: makeCardSvg('#0e7490', '#22d3ee',
            `<circle cx="34" cy="54" r="11" fill="#fde047"/><circle cx="60" cy="54" r="11" fill="#facc15"/><circle cx="86" cy="54" r="11" fill="#fde047"/><polygon points="97,54 104,51 97,58" fill="#f97316"/><path d="M18 72q20 6 42 0t42 0" stroke="#e0f2fe" stroke-width="3" stroke-linecap="round"/>`,
            'QUEUE FIFO'),
    },
    {
        id: 'card_pointer_laser',
        kind: 'card',
        name: '指针激光猫',
        rarity: 'R',
        category: 'cpp',
        categoryLabel: '萌宠伙伴',
        subtitle: 'int *p = &x 精准直指',
        lore: '一束激光精准锁定内存地址，解引用一气呵成，绝不碰空指针！',
        accentColor: '#7c3aed',
        bgGradient: 'linear-gradient(135deg,#ede9fe,#f5d0fe)',
        svgMarkup: makeCardSvg('#6d28d9', '#e879f9',
            `<circle cx="42" cy="54" r="18" fill="#ffffff"/><circle cx="46" cy="52" r="3" fill="#6d28d9"/><path d="M60 54h34m-8-8l8 8-8 8" stroke="#fde047" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><rect x="86" y="42" width="16" height="24" rx="4" fill="#c084fc"/>`,
            'POINTER *P'),
    },
    {
        id: 'card_dict_wizard',
        kind: 'card',
        name: '字典魔法蛙',
        rarity: 'SR',
        category: 'python',
        categoryLabel: '思维机关',
        subtitle: 'key -> value 瞬间哈希',
        lore: '念出钥匙咒语，魔法书瞬间翻到对应页码，查重计数全靠它。',
        accentColor: '#10b981',
        bgGradient: 'linear-gradient(135deg,#064e3b,#059669 55%,#fbbf24)',
        svgMarkup: makeCardSvg('#15803d', '#4ade80',
            `<circle cx="48" cy="40" r="9" fill="#bbf7d0"/><circle cx="72" cy="40" r="9" fill="#bbf7d0"/><ellipse cx="60" cy="58" rx="26" ry="18" fill="#86efac"/><circle cx="48" cy="40" r="3.5" fill="#0f172a"/><circle cx="72" cy="40" r="3.5" fill="#0f172a"/><text x="60" y="64" text-anchor="middle" fill="#14532d" font-size="14" font-weight="800">{k:v}</text>`,
            'HASH DICT'),
    },
    {
        id: 'card_clone_bee',
        kind: 'card',
        name: '克隆蜂群舞',
        rarity: 'R',
        category: 'scratch',
        categoryLabel: '创意积木',
        subtitle: '克隆自己 · 弹幕漫天',
        lore: '一个小蜜蜂角色，靠克隆积木变出整支编队，别忘了及时删除克隆体哦。',
        accentColor: '#eab308',
        bgGradient: 'linear-gradient(135deg,#fef9c3,#fde047)',
        svgMarkup: makeCardSvg('#ca8a04', '#fef08a',
            `<ellipse cx="60" cy="44" rx="14" ry="10" fill="#fde047" stroke="#0f172a" stroke-width="2.5"/><ellipse cx="38" cy="66" rx="11" ry="8" fill="#fef08a" stroke="#0f172a" stroke-width="2"/><ellipse cx="82" cy="66" rx="11" ry="8" fill="#fef08a" stroke="#0f172a" stroke-width="2"/><line x1="56" y1="35" x2="56" y2="53" stroke="#0f172a" stroke-width="3"/><line x1="64" y1="35" x2="64" y2="53" stroke="#0f172a" stroke-width="3"/>`,
            'CLONE'),
    },
    {
        id: 'card_greedy_squirrel',
        kind: 'card',
        name: '贪心松鼠王',
        rarity: 'R',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: '步步挑最优 · 稳拿全局解',
        lore: '每一步都优先挑出性价比最高的坚果，排序加贪心所向披靡！',
        accentColor: '#ea580c',
        bgGradient: 'linear-gradient(135deg,#ffedd5,#fed7aa)',
        svgMarkup: makeCardSvg('#c2410c', '#fb923c',
            `<circle cx="60" cy="54" r="22" fill="#ffedd5"/><polygon points="48,38 54,26 60,36 66,26 72,38" fill="#fbbf24"/><circle cx="52" cy="52" r="3" fill="#1e293b"/><circle cx="68" cy="52" r="3" fill="#1e293b"/><ellipse cx="60" cy="66" rx="9" ry="7" fill="#d97706"/>`,
            'GREEDY'),
    },
    {
        id: 'card_prefix_abacus',
        kind: 'card',
        name: '前缀和算盘鹿',
        rarity: 'R',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: 's[r] - s[l-1] 区间秒算',
        lore: '预处理一遍前缀和，无论多长区间求和都能一步减法瞬间报数。',
        accentColor: '#9333ea',
        bgGradient: 'linear-gradient(135deg,#f3e8ff,#e9d5ff)',
        svgMarkup: makeCardSvg('#7e22ce', '#c084fc',
            `<rect x="24" y="32" width="72" height="44" rx="8" fill="#faf5ff" stroke="#e9d5ff" stroke-width="2"/><line x1="30" y1="45" x2="90" y2="45" stroke="#9333ea" stroke-width="2"/><line x1="30" y1="62" x2="90" y2="62" stroke="#9333ea" stroke-width="2"/><circle cx="42" cy="45" r="5" fill="#ec4899"/><circle cx="56" cy="45" r="5" fill="#ec4899"/><circle cx="76" cy="62" r="5" fill="#a855f7"/>`,
            'PREFIX SUM'),
    },
    // SR (6)
    {
        id: 'card_dfs_explorer',
        kind: 'card',
        name: '深搜探险龙',
        rarity: 'SR',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: '不撞南墙不回头的回溯大师',
        lore: '一路深入迷宫最深处，遇阻立刻优雅回溯剪枝，搜遍所有可能方案！',
        accentColor: '#7c3aed',
        bgGradient: 'linear-gradient(135deg,#6d28d9,#a855f7)',
        svgMarkup: makeCardSvg('#5b21b6', '#c084fc',
            `<path d="M60 24L36 52L60 44L84 52Z" fill="#fde047"/><circle cx="60" cy="58" r="18" fill="#e9d5ff"/><circle cx="53" cy="56" r="3" fill="#3b0764"/><circle cx="67" cy="56" r="3" fill="#3b0764"/><path d="M36 74L48 64L60 76L72 64L84 74" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>`,
            'DFS BACKTRACK'),
    },
    {
        id: 'card_bfs_wave',
        kind: 'card',
        name: '广搜海浪鲸',
        rarity: 'SR',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: '层层扩散 · 无权图最短步',
        lore: '如涟漪般按距离一层层推进，第一次触达终点就一定是步数最少之路。',
        accentColor: '#0284c7',
        bgGradient: 'linear-gradient(135deg,#0369a1,#38bdf8)',
        svgMarkup: makeCardSvg('#0369a1', '#38bdf8',
            `<circle cx="60" cy="54" r="30" stroke="#bae6fd" stroke-width="2" stroke-dasharray="6 4"/><circle cx="60" cy="54" r="20" stroke="#7dd3fc" stroke-width="2.5"/><ellipse cx="60" cy="54" rx="16" ry="11" fill="#ffffff"/><circle cx="66" cy="52" r="2.8" fill="#0369a1"/><path d="M40 54L30 46V62Z" fill="#e0f2fe"/>`,
            'BFS WAVE'),
    },
    {
        id: 'card_dp_butterfly',
        kind: 'card',
        name: '动规蝶变师',
        rarity: 'SR',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: 'dp[i] = max(dp[i-1], ...)',
        lore: '将大问题拆解为优雅递推表格，避免重复计算，完成华丽破茧！',
        accentColor: '#c026d3',
        bgGradient: 'linear-gradient(135deg,#9333ea,#ec4899)',
        svgMarkup: makeCardSvg('#86198f', '#f472b6',
            `<ellipse cx="42" cy="48" rx="18" ry="14" fill="#f0abfc"/><ellipse cx="78" cy="48" rx="18" ry="14" fill="#f0abfc"/><ellipse cx="46" cy="66" rx="12" ry="10" fill="#fde047"/><ellipse cx="74" cy="66" rx="12" ry="10" fill="#fde047"/><rect x="57" y="34" width="6" height="40" rx="3" fill="#ffffff"/>`,
            'DYNAMIC PROG'),
    },
    {
        id: 'card_stl_phoenix',
        kind: 'card',
        name: 'STL 炎羽雀',
        rarity: 'SR',
        category: 'cpp',
        categoryLabel: '萌宠伙伴',
        subtitle: 'vector / set / priority_queue',
        lore: '掌管 C++ 标准模板库百宝箱，一行 sort 与优先队列省下百行手写代码。',
        accentColor: '#f97316',
        bgGradient: 'linear-gradient(135deg,#ea580c,#facc15)',
        svgMarkup: makeCardSvg('#c2410c', '#fde047',
            `<path d="M24 62Q40 28 60 44Q80 28 96 62Q76 58 60 76Q44 58 24 62Z" fill="#fde047"/><circle cx="60" cy="44" r="10" fill="#ffffff"/><polygon points="60,26 65,36 55,36" fill="#fb923c"/>`,
            'C++ STL'),
    },
    {
        id: 'card_tree_spirit',
        kind: 'card',
        name: '线段树灵鹿',
        rarity: 'SR',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: '区间修改与查询 O(log N)',
        lore: '鹿角化作平衡二叉树，lazy tag 懒标记一推，十万次区间操作行云流水。',
        accentColor: '#059669',
        bgGradient: 'linear-gradient(135deg,#047857,#34d399)',
        svgMarkup: makeCardSvg('#065f46', '#34d399',
            `<line x1="60" y1="30" x2="38" y2="54" stroke="#a7f3d0" stroke-width="3"/><line x1="60" y1="30" x2="82" y2="54" stroke="#a7f3d0" stroke-width="3"/><line x1="38" y1="54" x2="26" y2="74" stroke="#a7f3d0" stroke-width="2.5"/><line x1="38" y1="54" x2="50" y2="74" stroke="#a7f3d0" stroke-width="2.5"/><circle cx="60" cy="30" r="9" fill="#fde047"/><circle cx="38" cy="54" r="7" fill="#ffffff"/><circle cx="82" cy="54" r="7" fill="#ffffff"/><circle cx="26" cy="74" r="5" fill="#6ee7b7"/><circle cx="50" cy="74" r="5" fill="#6ee7b7"/>`,
            'SEG TREE'),
    },
    {
        id: 'card_scratch_mecha',
        kind: 'card',
        name: '积木星际机甲',
        rarity: 'SSR',
        category: 'scratch',
        categoryLabel: '创意积木',
        subtitle: '自制积木 · 模块化大师',
        lore: '把复杂动画封装成自制积木块，像搭乐高一样拼出星际级大作！',
        accentColor: '#fbbf24',
        bgGradient: 'linear-gradient(135deg,#3b0764,#be185d 52%,#fbbf24)',
        svgMarkup: makeCardSvg('#9d174d', '#f472b6',
            `<rect x="34" y="34" width="52" height="44" rx="10" fill="#fdf2f8"/><rect x="42" y="44" width="36" height="12" rx="6" fill="#0f172a"/><circle cx="52" cy="50" r="3.5" fill="#38bdf8"/><circle cx="68" cy="50" r="3.5" fill="#38bdf8"/><rect x="48" y="22" width="24" height="10" rx="4" fill="#fbbf24"/>`,
            'MY BLOCKS'),
    },
    // SSR (4)
    {
        id: 'card_dijkstra_pegasus',
        kind: 'card',
        name: '最短路天马',
        rarity: 'SSR',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: 'Dijkstra 优先队列疾驰',
        lore: '踏着堆优化星光振翅疾飞，在错综复杂的带权图上永远一眼找到最短路径！',
        accentColor: '#fbbf24',
        bgGradient: 'linear-gradient(135deg,#4c1d95,#9333ea 55%,#f59e0b)',
        svgMarkup: makeCardSvg('#4c1d95', '#fbbf24',
            `<path d="M22 54Q42 22 60 40Q78 22 98 54L76 60L60 76L44 60Z" fill="#fef08a"/><polygon points="60,18 66,34 60,42 54,34" fill="#e879f9"/><circle cx="60" cy="52" r="9" fill="#ffffff"/>`,
            'SSR DIJKSTRA'),
    },
    {
        id: 'card_noi_amethyst_dragon',
        kind: 'card',
        name: '紫晶算法神龙',
        rarity: 'SSR',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: '青石练习场镇馆传说',
        lore: '由万千首次 AC 凝聚而成的紫钻神龙，守护每一位不言放弃的追梦少年！',
        accentColor: '#e879f9',
        bgGradient: 'linear-gradient(135deg,#3b0764,#9333ea 50%,#ec4899)',
        svgMarkup: makeCardSvg('#3b0764', '#e879f9',
            `<polygon points="44,24 76,24 88,42 60,78 32,42" fill="#c084fc" stroke="#fde047" stroke-width="2.5"/><polygon points="60,24 70,42 50,42" fill="#ffffff" fill-opacity="0.7"/><polygon points="50,42 70,42 60,78" fill="#9333ea"/><path d="M24 30l4 8 8 4-8 4-4 8-4-8-8-4 8-4z" fill="#fde047"/>`,
            'SSR DRAGON'),
    },
    {
        id: 'card_cpp_grandmaster',
        kind: 'card',
        name: 'C++ 圣剑骑士',
        rarity: 'SSR',
        category: 'cpp',
        categoryLabel: '萌宠伙伴',
        subtitle: 'O2 全开 · 1ms 瞬杀',
        lore: '手握模板元编程圣剑，复杂度分析精准至毫秒，所过之处皆是满屏 AC！',
        accentColor: '#38bdf8',
        bgGradient: 'linear-gradient(135deg,#0f172a,#4f46e5 55%,#38bdf8)',
        svgMarkup: makeCardSvg('#1e1b4b', '#38bdf8',
            `<polygon points="60,16 68,58 60,70 52,58" fill="#e0f2fe" stroke="#38bdf8" stroke-width="2"/><rect x="40" y="54" width="40" height="8" rx="4" fill="#fbbf24"/><rect x="56" y="62" width="8" height="16" rx="3" fill="#f59e0b"/><circle cx="60" cy="58" r="4" fill="#e879f9"/>`,
            'SSR C++'),
    },
    {
        id: 'card_quantum_koi',
        kind: 'card',
        name: '量子锦鲤·满江红AC',
        rarity: 'SSR',
        category: 'algo',
        categoryLabel: '经典算法',
        subtitle: '幸运暴击守护神',
        lore: '传说集齐它的人，写题总能精准避开所有边界坑，紫钻暴击连连！',
        accentColor: '#f43f5e',
        bgGradient: 'linear-gradient(135deg,#881337,#db2777 55%,#fbbf24)',
        svgMarkup: makeCardSvg('#881337', '#fbbf24',
            `<path d="M28 60Q44 26 74 44Q92 54 78 68Q54 80 28 60Z" fill="#fde047"/><path d="M76 52L94 38L90 66Z" fill="#f472b6"/><circle cx="44" cy="52" r="4" fill="#ffffff"/><circle cx="44" cy="52" r="2" fill="#0f172a"/><circle cx="30" cy="34" r="4" fill="#f5d0fe"/><circle cx="88" cy="28" r="3" fill="#fde047"/>`,
            'SSR KOI'),
    },
];

export const DIAMOND_BANNERS: readonly DiamondBannerItem[] = [
    // ==================== 🐾 可爱风 (3) ====================
    {
        id: 'banner_cute_cloud_paw',
        kind: 'banner',
        category: 'cute',
        categoryLabel: '可爱风',
        name: '软萌猫爪云朵',
        rarity: 'N',
        description: '奶油柔雾云海搭配软萌橘猫爪与粉蓝泡泡，轻松治愈每一天。',
        unlockType: 'free',
        price: 0,
        accentColor: '#f59e0b',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--cute-cloud-paw',
        svgMarkup: '',
    },
    {
        id: 'banner_cute_shiba_tea',
        kind: 'banner',
        category: 'cute',
        categoryLabel: '可爱风',
        name: '草莓柴犬下午茶',
        rarity: 'SR',
        description: '粉嫩草莓奶昔暖底，元气微笑小柴犬陪你刷完今天的题单！',
        unlockType: 'diamond',
        price: 45,
        accentColor: '#ec4899',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--cute-shiba-tea',
        svgMarkup: '',
    },
    {
        id: 'banner_cute_moon_rabbit',
        kind: 'banner',
        category: 'cute',
        categoryLabel: '可爱风',
        name: '星月兔兔梦境',
        rarity: 'SSR',
        description: '梦幻薰衣草星空与弯月玉兔，伴随柔和流动星云光晕。',
        unlockType: 'tier',
        price: 120,
        minTier: 'diamond',
        minTierLabel: '永恒钻石',
        accentColor: '#c084fc',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--cute-moon-rabbit',
        svgMarkup: '',
    },
    // ==================== 🚀 科幻风 (3) ====================
    {
        id: 'banner_scifi_blueprint',
        kind: 'banner',
        category: 'scifi',
        categoryLabel: '科幻风',
        name: '工程蓝图星轨',
        rarity: 'R',
        description: '信息学极客风浅钴蓝工程图纸，带算法流程图与轨道圆规刻度。',
        unlockType: 'free',
        price: 0,
        accentColor: '#1d4ed8',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--blueprint',
        svgMarkup: '',
    },
    {
        id: 'banner_scifi_mecha_hud',
        kind: 'banner',
        category: 'scifi',
        categoryLabel: '科幻风',
        name: '赛博机甲驾驶舱',
        rarity: 'SR',
        description: '青黑赛博全息 HUD 雷达准星 + 霓虹翠绿二进制矩阵光柱。',
        unlockType: 'diamond',
        price: 55,
        accentColor: '#10b981',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--terminal-matrix',
        svgMarkup: '',
    },
    {
        id: 'banner_scifi_wormhole',
        kind: 'banner',
        category: 'scifi',
        categoryLabel: '科幻风',
        name: '深空跃迁星门',
        rarity: 'SSR',
        description: '深空星环虫洞与动态流光能量波，永恒钻石段位免费解锁。',
        unlockType: 'tier',
        price: 120,
        minTier: 'diamond',
        minTierLabel: '永恒钻石',
        accentColor: '#38bdf8',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--aurora-king',
        svgMarkup: '',
    },
    // ==================== 🌿 自然风 (3) ====================
    {
        id: 'banner_nature_mint_valley',
        kind: 'banner',
        category: 'nature',
        categoryLabel: '自然风',
        name: '青岚薄荷山谷',
        rarity: 'R',
        description: '清新薄荷青与天水蓝晨雾，层叠远山波纹清爽护眼。',
        unlockType: 'free',
        price: 0,
        accentColor: '#0d9488',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--mint-breeze',
        svgMarkup: '',
    },
    {
        id: 'banner_nature_shanhe',
        kind: 'banner',
        category: 'nature',
        categoryLabel: '自然风',
        name: '东方水墨山海',
        rarity: 'SR',
        description: '东方青绿水墨层峦叠嶂，点缀鎏金旭日与悠远山岚。',
        unlockType: 'diamond',
        price: 55,
        accentColor: '#0f766e',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--algo-shanhe',
        svgMarkup: '',
    },
    {
        id: 'banner_nature_aurora_snow',
        kind: 'banner',
        category: 'nature',
        categoryLabel: '自然风',
        name: '极光雪原星夜',
        rarity: 'SSR',
        description: '静谧极地雪山剪影映照流动翡翠极光幕，最强王者免费解锁。',
        unlockType: 'tier',
        price: 160,
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#34d399',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--nature-aurora',
        svgMarkup: '',
    },
    // ==================== ✨ 二次元 (3) ====================
    {
        id: 'banner_anime_sea_train',
        kind: 'banner',
        category: 'anime',
        categoryLabel: '二次元',
        name: '晴空海滨电车',
        rarity: 'R',
        description: '新海诚风通透蓝天积雨云与蔚蓝海岸线，清新动漫治愈感。',
        unlockType: 'free',
        price: 0,
        accentColor: '#0284c7',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--anime-sea-train',
        svgMarkup: '',
    },
    {
        id: 'banner_anime_sakura_dusk',
        kind: 'banner',
        category: 'anime',
        categoryLabel: '二次元',
        name: '樱落学院黄昏',
        rarity: 'SR',
        description: '晚霞粉橘渐层天空 + 飘舞樱花瓣，放学后的动漫悸动时刻。',
        unlockType: 'diamond',
        price: 60,
        accentColor: '#f43f5e',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--anime-sakura-dusk',
        svgMarkup: '',
    },
    {
        id: 'banner_anime_star_magic',
        kind: 'banner',
        category: 'anime',
        categoryLabel: '二次元',
        name: '星穹魔法星阵',
        rarity: 'SSR',
        description: '幻想深紫夜空 + 缓慢旋转鎏金六芒星阵，最强王者免费解锁。',
        unlockType: 'tier',
        price: 160,
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#fbbf24',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--gilded-nebula',
        svgMarkup: '',
    },
    // ==================== 🏀 运动风 · NBA & 足球致敬 (5) ====================
    {
        id: 'banner_sports_street_court',
        kind: 'banner',
        category: 'sports',
        categoryLabel: '运动风',
        name: '街头球场日落',
        rarity: 'N',
        description: '暖橘晚霞下的露天篮球场与三分线几何弧，热血青春百搭款。',
        unlockType: 'free',
        price: 0,
        accentColor: '#ea580c',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--sports-street',
        svgMarkup: '',
    },
    {
        id: 'banner_sports_nba_24',
        kind: 'banner',
        category: 'sports',
        categoryLabel: '运动风',
        name: '紫金传奇 · #24',
        rarity: 'SR',
        description: '致敬曼巴精神：紫金王朝暖光球场 + 经典后仰跳投剪影与鎏金 24 荣耀。',
        unlockType: 'diamond',
        price: 65,
        accentColor: '#9333ea',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--sports-nba-24',
        svgMarkup: '',
    },
    {
        id: 'banner_sports_nba_23',
        kind: 'banner',
        category: 'sports',
        categoryLabel: '运动风',
        name: '红黑飞人 · #23',
        rarity: 'SSR',
        description: '致敬篮球之神：晴空炽红笔触 + 空中暴扣飞人剪影，最强王者免费解锁。',
        unlockType: 'tier',
        price: 160,
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#ef4444',
        animated: true,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--sports-nba-23',
        svgMarkup: '',
    },
    {
        id: 'banner_sports_fb_10',
        kind: 'banner',
        category: 'sports',
        categoryLabel: '运动风',
        name: '蓝白球王 · #10',
        rarity: 'SR',
        description: '致敬潘帕斯传奇：晴空蓝白日光球场 + 三星绿茵盘带与 10 号荣耀。',
        unlockType: 'diamond',
        price: 65,
        accentColor: '#0284c7',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--sports-fb-10',
        svgMarkup: '',
    },
    {
        id: 'banner_sports_fb_7',
        kind: 'banner',
        category: 'sports',
        categoryLabel: '运动风',
        name: '传奇绝杀 · #7',
        rarity: 'SSR',
        description: '致敬绿茵传奇：金色晴空球场 + 凌空倒钩绝杀，最强王者免费解锁。',
        unlockType: 'tier',
        price: 160,
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#d97706',
        animated: true,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--sports-fb-7',
        svgMarkup: '',
    },
    // ==================== 🏰 梦幻童话系列 · 秩序白银开启 (12) ====================
    {
        id: 'banner_ft_lantern',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '晚霞天灯 · 魔法长发塔',
        rarity: 'R',
        description: '明媚粉金晚霞与湖畔万盏天灯，达到秩序白银即可免费领取。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        minTier: 'silver',
        minTierLabel: '秩序白银',
        accentColor: '#f59e0b',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-r',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_mermaid',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '晴海珊瑚 · 人鱼秘境',
        rarity: 'R',
        description: '清澈碧蓝海底阳光与七彩珊瑚宫殿，秩序白银免费解锁。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        minTier: 'silver',
        minTierLabel: '秩序白银',
        accentColor: '#06b6d4',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-r',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_lion',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '荣耀晨曦 · 草原雄狮',
        rarity: 'R',
        description: '金色朝阳普照荣耀石与辽阔大草原，元气满满的勇气象征。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        minTier: 'silver',
        minTierLabel: '秩序白银',
        accentColor: '#ea580c',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-r',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_cottage',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '童话森林 · 晨露木屋',
        rarity: 'R',
        description: '阳光林间鲜花小路与温馨童话木屋，治愈清新的白银专属。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        minTier: 'silver',
        minTierLabel: '秩序白银',
        accentColor: '#10b981',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-r',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_carpet',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '晨曦飞毯 · 苍穹神宫',
        rarity: 'SR',
        description: '明朗晨光映照穹顶神宫，乘着魔法飞毯掠过金色云海。',
        unlockType: 'diamond',
        price: 50,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        accentColor: '#6366f1',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_rose',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '晨光玫瑰 · 琉璃花房',
        rarity: 'SR',
        description: '沐浴晨光的透明玻璃花房与琉璃罩红玫瑰，浪漫典雅。',
        unlockType: 'diamond',
        price: 50,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        accentColor: '#ec4899',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_balloons',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '彩虹气球 · 云端飞屋',
        rarity: 'SR',
        description: '蔚蓝晴空与漫天彩色气球牵引的飞屋，向着梦想自由起航。',
        unlockType: 'diamond',
        price: 50,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        accentColor: '#0ea5e9',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_ship',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '碧海扬帆 · 奇幻海船',
        rarity: 'SR',
        description: '阳光海面与乘风破浪的梦幻帆船，满载奇遇与勇气。',
        unlockType: 'diamond',
        price: 50,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        accentColor: '#0284c7',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_carousel',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '晴日游园 · 魔法旋转木马',
        rarity: 'SR',
        description: '晴空彩旗飘扬的童话游乐园与鎏金旋转木马，欢乐定格。',
        unlockType: 'diamond',
        price: 50,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        accentColor: '#d946ef',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_ice',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '晴空晶殿 · 冰雪圣峰',
        rarity: 'SSR',
        description: '晴朗冰蓝天际下熠熠生辉的水晶冰殿，荣耀黄金免费解锁。',
        unlockType: 'tier',
        price: 100,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        minTier: 'gold',
        minTierLabel: '荣耀黄金',
        accentColor: '#38bdf8',
        animated: true,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_carriage',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '晨光星车 · 水晶盛典',
        rarity: 'SSR',
        description: '晨曦大道上流光溢彩的魔法水晶马车，荣耀黄金免费解锁。',
        unlockType: 'tier',
        price: 100,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        minTier: 'gold',
        minTierLabel: '荣耀黄金',
        accentColor: '#a855f7',
        animated: true,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_ft_castle',
        kind: 'banner',
        category: 'fairytale',
        categoryLabel: '梦幻童话',
        name: '晴空城堡 · 梦幻彩虹',
        rarity: 'SSR',
        description: '彩虹横跨晴空童话城堡与绚丽白昼礼花，荣耀黄金免费解锁。',
        unlockType: 'tier',
        price: 100,
        seriesMinTier: 'silver',
        seriesMinTierLabel: '秩序白银',
        minTier: 'gold',
        minTierLabel: '荣耀黄金',
        accentColor: '#f472b6',
        animated: true,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fairytale-ssr',
        svgMarkup: '',
    },
    // ==================== ⚡ 宝可梦系列 · 荣耀黄金开启 (12) ====================
    {
        id: 'banner_pkm_pikachu',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '十万伏特 · 皮卡丘',
        rarity: 'R',
        description: '晴空闪电与跃动电气火花，达到荣耀黄金即可免费领取的经典搭档。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        minTier: 'gold',
        minTierLabel: '荣耀黄金',
        accentColor: '#eab308',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-pokemon-r',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_bulbasaur',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '晨露藤鞭 · 妙蛙种子',
        rarity: 'R',
        description: '清晨常磐森林阳光与翠绿藤叶，元气治愈的草系御三家。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        minTier: 'gold',
        minTierLabel: '荣耀黄金',
        accentColor: '#10b981',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-pokemon-r',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_charmander',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '炽尾火光 · 小火龙',
        rarity: 'R',
        description: '跃动的尾巴烈焰映照赤金晚霞，燃起刷题冲分的热血斗志。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        minTier: 'gold',
        minTierLabel: '荣耀黄金',
        accentColor: '#f97316',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-pokemon-r',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_squirtle',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '碧波水炮 · 杰尼龟',
        rarity: 'R',
        description: '蔚蓝海浪与清凉气泡水花，酷炫墨镜杰尼龟清凉护航。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        minTier: 'gold',
        minTierLabel: '荣耀黄金',
        accentColor: '#0ea5e9',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-pokemon-r',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_eevee',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '虹彩伊布 · 全进化星环',
        rarity: 'SR',
        description: '九色进化之石星环环绕伊布，象征无限可能的算法成长之路。',
        unlockType: 'diamond',
        price: 60,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        accentColor: '#ec4899',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-pokemon-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_gengar',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '暗影恶作剧 · 耿鬼',
        rarity: 'SR',
        description: '紫雾月夜与霓虹暗影球，坏笑登场的幽灵系人气王。',
        unlockType: 'diamond',
        price: 60,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        accentColor: '#7c3aed',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-pokemon-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_snorlax',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '云端午睡 · 卡比兽',
        rarity: 'SR',
        description: '蓝天白云与柔软草坡上的悠闲午睡，松弛感拉满的治愈壁纸。',
        unlockType: 'diamond',
        price: 60,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        accentColor: '#0284c7',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-pokemon-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_lucario',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '波导剑气 · 路卡利欧',
        rarity: 'SR',
        description: '深蓝波导光束破空而出，冷静专注的格斗钢系武道大师。',
        unlockType: 'diamond',
        price: 60,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        accentColor: '#2563eb',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-pokemon-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_greninja',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '羁绊手里剑 · 甲贺忍蛙',
        rarity: 'SR',
        description: '高速旋转的巨大水流手里剑与忍道残影，帅气拉满的羁绊形态。',
        unlockType: 'diamond',
        price: 60,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        accentColor: '#0369a1',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-pokemon-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_charizard',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '炼狱龙炎 · 喷火龙',
        rarity: 'SSR',
        description: '熔岩苍穹下展翼咆哮的苍炎喷火龙，尊贵铂金免费解锁。',
        unlockType: 'tier',
        price: 120,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        minTier: 'platinum',
        minTierLabel: '尊贵铂金',
        accentColor: '#ea580c',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-pokemon-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_mewtwo',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '基因觉醒 · 超梦',
        rarity: 'SSR',
        description: '超能力紫电风暴与精神击破立场，传说级霸气登场，尊贵铂金免费。',
        unlockType: 'tier',
        price: 120,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        minTier: 'platinum',
        minTierLabel: '尊贵铂金',
        accentColor: '#9333ea',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-pokemon-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_pkm_rayquaza',
        kind: 'banner',
        category: 'pokemon',
        categoryLabel: '宝可梦',
        name: '苍穹裂空 · 烈空坐',
        rarity: 'SSR',
        description: '盘旋平流层翡翠流星云海的天空霸主，尊贵铂金免费解锁。',
        unlockType: 'tier',
        price: 120,
        seriesMinTier: 'gold',
        seriesMinTierLabel: '荣耀黄金',
        minTier: 'platinum',
        minTierLabel: '尊贵铂金',
        accentColor: '#10b981',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-pokemon-ssr',
        svgMarkup: '',
    },
    // ==================== 🏴‍☠️ 海贼王系列 · 尊贵铂金开启 (12) ====================
    {
        id: 'banner_op_luffy',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '东海起航 · 草帽路飞',
        rarity: 'R',
        description: '蔚蓝大海与迎风飘扬的草帽旗帜，尊贵铂金免费开启伟大航路！',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        minTier: 'platinum',
        minTierLabel: '尊贵铂金',
        accentColor: '#ef4444',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-onepiece-r',
        svgMarkup: '',
    },
    {
        id: 'banner_op_zoro',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '三刀流 · 索隆',
        rarity: 'R',
        description: '墨绿斩击剑气与和道一文字锋芒，向着世界第一大剑豪迈进。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        minTier: 'platinum',
        minTierLabel: '尊贵铂金',
        accentColor: '#16a34a',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-onepiece-r',
        svgMarkup: '',
    },
    {
        id: 'banner_op_nami',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '航海晴空 · 娜美',
        rarity: 'R',
        description: '橘色风车海风与记录指针星图，指引每一次精准航向。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        minTier: 'platinum',
        minTierLabel: '尊贵铂金',
        accentColor: '#f97316',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-onepiece-r',
        svgMarkup: '',
    },
    {
        id: 'banner_op_chopper',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '樱花雪国 · 乔巴',
        rarity: 'R',
        description: '磁鼓王国漫天粉色樱雪，温暖治愈的草帽团船医。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        minTier: 'platinum',
        minTierLabel: '尊贵铂金',
        accentColor: '#ec4899',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-onepiece-r',
        svgMarkup: '',
    },
    {
        id: 'banner_op_sanji',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '恶魔风脚 · 山治',
        rarity: 'SR',
        description: '炽热金焰踢击与蔚蓝 All Blue 憧憬，骑士风度拉满。',
        unlockType: 'diamond',
        price: 70,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        accentColor: '#eab308',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-onepiece-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_op_robin',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '花花古卷 · 罗宾',
        rarity: 'SR',
        description: '历史正文石碑与优雅飞舞的紫樱花瓣，探寻失落百年的真相。',
        unlockType: 'diamond',
        price: 70,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        accentColor: '#7c3aed',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-onepiece-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_op_ace',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '火拳炎帝 · 艾斯',
        rarity: 'SR',
        description: '炽烈橙红烧烧果实烈焰撕裂夜空，永不熄灭的热血传奇。',
        unlockType: 'diamond',
        price: 70,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        accentColor: '#ea580c',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-onepiece-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_op_law',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '手术空间 · 罗',
        rarity: 'SR',
        description: '湛蓝 ROOM 球形空间力场展开，鬼哭妖刀掌控全场节奏。',
        unlockType: 'diamond',
        price: 70,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        accentColor: '#0284c7',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-onepiece-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_op_brook',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '黄泉琴音 · 布鲁克',
        rarity: 'SR',
        description: '冰蓝灵魂音符与月下小提琴独奏，浪漫洒脱的灵魂之王。',
        unlockType: 'diamond',
        price: 70,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        accentColor: '#6366f1',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-onepiece-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_op_shanks',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '霸王色 · 红发香克斯',
        rarity: 'SSR',
        description: '暗红雷霆霸王色震慑新世界，永恒钻石免费解锁。',
        unlockType: 'tier',
        price: 140,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        minTier: 'diamond',
        minTierLabel: '永恒钻石',
        accentColor: '#dc2626',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-onepiece-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_op_zoro_king',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '阎魔地狱王 · 索隆',
        rarity: 'SSR',
        description: '黑绿霸王色缠绕与阎魔紫焰斩裂鬼岛夜空，永恒钻石免费解锁。',
        unlockType: 'tier',
        price: 140,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        minTier: 'diamond',
        minTierLabel: '永恒钻石',
        accentColor: '#15803d',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-onepiece-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_op_nika',
        kind: 'banner',
        category: 'onepiece',
        categoryLabel: '海贼王',
        name: '太阳神尼卡 · 五档觉醒',
        rarity: 'SSR',
        description: '白金云环、解放之鼓与满月剪影，自由之王震撼降临，永恒钻石免费。',
        unlockType: 'tier',
        price: 140,
        seriesMinTier: 'platinum',
        seriesMinTierLabel: '尊贵铂金',
        minTier: 'diamond',
        minTierLabel: '永恒钻石',
        accentColor: '#f59e0b',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-onepiece-ssr',
        svgMarkup: '',
    },
    // ==================== 🏀 2026 NBA 球星系列 · 永恒钻石开启 (12) ====================
    {
        id: 'banner_nba_sga',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '亚历山大 · #2',
        rarity: 'R',
        description: '雷霆蓝橙闪电配色与丝滑中投节奏，永恒钻石免费开启 2026 NBA 系列。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        minTier: 'diamond',
        minTierLabel: '永恒钻石',
        accentColor: '#0284c7',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-nba-r',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_tatum',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '塔图姆 · #0',
        rarity: 'R',
        description: '凯尔特人翡翠绿金冠军主场光束，稳健大心脏锋线领袖。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        minTier: 'diamond',
        minTierLabel: '永恒钻石',
        accentColor: '#16a34a',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-nba-r',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_edwards',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '爱德华兹 · #5',
        rarity: 'R',
        description: '森林狼冰蓝聚光灯与炸裂空接暴扣气场，新生代最强得分后卫。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        minTier: 'diamond',
        minTierLabel: '永恒钻石',
        accentColor: '#2563eb',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-nba-r',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_brunson',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '布伦森 · #11',
        rarity: 'R',
        description: '麦迪逊花园蓝橙灯火与关键先生绝杀时刻，硬汉控卫风采。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        minTier: 'diamond',
        minTierLabel: '永恒钻石',
        accentColor: '#ea580c',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-nba-r',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_jokic',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '约基奇 · #15',
        rarity: 'SR',
        description: '掘金海军蓝金球场视野与魔术师级妙传，联盟全能中锋标杆。',
        unlockType: 'diamond',
        price: 80,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        accentColor: '#ca8a04',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-nba-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_giannis',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '字母哥 · #34',
        rarity: 'SR',
        description: '雄鹿墨绿雷霆冲击波，希腊怪兽统治禁区的霸气时刻。',
        unlockType: 'diamond',
        price: 80,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        accentColor: '#15803d',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-nba-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_luka',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '东契奇 · #77',
        rarity: 'SR',
        description: '洛城紫金霓虹夜幕与标志性后撤步三分，球场魔术师锋芒毕露。',
        unlockType: 'diamond',
        price: 80,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        accentColor: '#7c3aed',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-nba-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_kd',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '杜兰特 · #35',
        rarity: 'SR',
        description: '夕阳炽金剪影与无解干拔跳投，死神降临般的冷血得分机器。',
        unlockType: 'diamond',
        price: 80,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        accentColor: '#d97706',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-nba-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_kyrie',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '欧文 · #11',
        rarity: 'SR',
        description: '炫蓝街球流光与极致运球美学，令人目不暇接的终结艺术。',
        unlockType: 'diamond',
        price: 80,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        accentColor: '#1d4ed8',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-nba-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_wemby',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '文班亚马 · #1',
        rarity: 'SSR',
        description: '银黑星际激光网格与外星人级遮天蔽日封盖，至尊星耀免费解锁。',
        unlockType: 'tier',
        price: 160,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        minTier: 'star',
        minTierLabel: '至尊星耀',
        accentColor: '#64748b',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-nba-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_lebron',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '詹姆斯 · #23',
        rarity: 'SSR',
        description: '紫金皇冠聚光灯与历史得分王的传奇荣耀，至尊星耀免费解锁。',
        unlockType: 'tier',
        price: 160,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        minTier: 'star',
        minTierLabel: '至尊星耀',
        accentColor: '#9333ea',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-nba-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_nba_curry',
        kind: 'banner',
        category: 'nba2026',
        categoryLabel: '2026 NBA',
        name: '库里 · #30',
        rarity: 'SSR',
        description: '金州蓝金超远三分弧光与经典晚安庆祝，至尊星耀免费解锁。',
        unlockType: 'tier',
        price: 160,
        seriesMinTier: 'diamond',
        seriesMinTierLabel: '永恒钻石',
        minTier: 'star',
        minTierLabel: '至尊星耀',
        accentColor: '#eab308',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-nba-ssr',
        svgMarkup: '',
    },
    // ==================== ⚽ 世界杯球星系列 · 至尊星耀开启 (12) ====================
    {
        id: 'banner_wc_yamal',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '亚马尔 · #19',
        rarity: 'R',
        description: '斗牛士红金旋风与边路灵动内切，至尊星耀免费开启世界杯系列。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        minTier: 'star',
        minTierLabel: '至尊星耀',
        accentColor: '#dc2626',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-wc-r',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_bellingham',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '贝林厄姆 · #10',
        rarity: 'R',
        description: '三狮晴空白蓝球场与张开双臂的经典庆祝，全能中场核心。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        minTier: 'star',
        minTierLabel: '至尊星耀',
        accentColor: '#2563eb',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-wc-r',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_vini',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '维尼修斯 · #7',
        rarity: 'R',
        description: '桑巴黄绿日光绿茵与极速变向过人，灵动闪耀世界赛场。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        minTier: 'star',
        minTierLabel: '至尊星耀',
        accentColor: '#eab308',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-wc-r',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_musiala',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '穆西亚拉 · #10',
        rarity: 'R',
        description: '日耳曼黑红金夜场灯光与丝滑盘带舞步，德国战车新核。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        minTier: 'star',
        minTierLabel: '至尊星耀',
        accentColor: '#475569',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-wc-r',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_haaland',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '哈兰德 · #9',
        rarity: 'SR',
        description: '北欧极光球场与雷霆爆射重炮，禁区内的魔人布欧。',
        unlockType: 'diamond',
        price: 90,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        accentColor: '#0284c7',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-wc-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_modric',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '莫德里奇 · #10',
        rarity: 'SR',
        description: '格子军团红白风华与外脚背大师级调度，不老中场指挥官。',
        unlockType: 'diamond',
        price: 90,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        accentColor: '#e11d48',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-wc-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_kane',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '凯恩 · #9',
        rarity: 'SR',
        description: '温布利星夜灯海与精准死角劲射，冷静稳健的锋线领袖。',
        unlockType: 'diamond',
        price: 90,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        accentColor: '#1d4ed8',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-wc-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_son',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '孙兴慜 · #7',
        rarity: 'SR',
        description: '太极赤红弧线兜射与标志性拍照庆祝，亚洲之光闪耀绿茵。',
        unlockType: 'diamond',
        price: 90,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        accentColor: '#dc2626',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-wc-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_pedri',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '佩德里 · #8',
        rarity: 'SR',
        description: '传控艺术与写意直塞撕裂防线，绿茵场上的中场节拍器。',
        unlockType: 'diamond',
        price: 90,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        accentColor: '#ea580c',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-wc-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_mbappe',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '姆巴佩 · #10',
        rarity: 'SSR',
        description: '高卢雄鸡深蓝极速残影与决赛帽子戏法气场，最强王者免费解锁。',
        unlockType: 'tier',
        price: 180,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#1d4ed8',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-wc-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_cr7',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: 'C罗 · #7',
        rarity: 'SSR',
        description: '红金传奇灯光与标志性 SIUUU 腾空庆祝，最强王者免费解锁。',
        unlockType: 'tier',
        price: 180,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#b91c1c',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-wc-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_wc_messi',
        kind: 'banner',
        category: 'worldcup',
        categoryLabel: '世界杯',
        name: '梅西 · #10',
        rarity: 'SSR',
        description: '蓝白三星荣耀与大力神杯鎏金盛景，加冕球王的最强王者专属。',
        unlockType: 'tier',
        price: 180,
        seriesMinTier: 'star',
        seriesMinTierLabel: '至尊星耀',
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#0ea5e9',
        animated: true,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-wc-ssr',
        svgMarkup: '',
    },
    // ==================== ⚔️ 凡人修仙传系列 · 最强王者开启 (12) ====================
    {
        id: 'banner_fr_bottle',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '掌天绿瓶 · 灵液初现',
        rarity: 'R',
        description: '月华凝聚碧绿灵液，最强王者免费开启韩立的逆天修仙之始。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#10b981',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-fanren-r',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_qixuan',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '七玄神手谷 · 少年问道',
        rarity: 'R',
        description: '青岚云雾缭绕七玄门，少年韩立初踏长生大道的水墨画卷。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#0d9488',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fanren-r',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_huangfeng',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '黄枫谷 · 筑基灵台',
        rarity: 'R',
        description: '漫山金红枫叶映照古朴洞府，潜心修炼一举筑基成道。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#d97706',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fanren-r',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_blood',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '血色禁地 · 墨蛟之战',
        rarity: 'R',
        description: '赤雾古潭与冲天法宝灵光，危机四伏却机缘无限的试炼之地。',
        unlockType: 'tier',
        price: 0,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        minTier: 'king',
        minTierLabel: '最强王者',
        accentColor: '#dc2626',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-fanren-r',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_sea',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '乱星海 · 御剑沧溟',
        rarity: 'SR',
        description: '星罗棋布的碧海仙岛与御剑破浪长虹，天星城外风云际会。',
        unlockType: 'diamond',
        price: 100,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        accentColor: '#0284c7',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fanren-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_nangong',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '掩月仙姿 · 南宫婉',
        rarity: 'SR',
        description: '素衣轻纱立于寒月花影之下，温婉如玉的掩月宗绝代佳人。',
        unlockType: 'diamond',
        price: 100,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        accentColor: '#ec4899',
        animated: false,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fanren-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_xutian',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '虚天殿 · 乾蓝冰焰',
        rarity: 'SR',
        description: '幽蓝乾蓝冰焰冻彻虚空古殿，虚天鼎现世震动乱星海。',
        unlockType: 'diamond',
        price: 100,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        accentColor: '#38bdf8',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-fanren-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_qinglei',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '辟邪神雷 · 噬金虫潮',
        rarity: 'SR',
        description: '万千金芒噬金虫与金弧辟邪神雷齐鸣，令妖魔闻风丧胆。',
        unlockType: 'diamond',
        price: 100,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        accentColor: '#eab308',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-fanren-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_sword',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '青竹蜂云剑 · 大庚剑阵',
        rarity: 'SR',
        description: '七十二口青竹蜂云剑结成青金大庚剑阵，剑气纵横三千里。',
        unlockType: 'diamond',
        price: 100,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        accentColor: '#16a34a',
        animated: false,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-fanren-sr',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_yuanying',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '元婴大成 · 韩老魔',
        rarity: 'SSR',
        description: '落云宗紫霄云海，凝婴大成震慑天南，最强王者 1★ 免费解锁。',
        unlockType: 'tier',
        price: 200,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        minTier: 'king',
        minTierLabel: '最强王者 1★',
        minKingStars: 1,
        accentColor: '#7c3aed',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-fanren-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_lingjie',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '灵界天渊 · 梵圣真魔',
        rarity: 'SSR',
        description: '三头六臂金光法相镇守灵界天渊城，最强王者 2★ 免费解锁。',
        unlockType: 'tier',
        price: 220,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        minTier: 'king',
        minTierLabel: '最强王者 2★',
        minKingStars: 2,
        accentColor: '#ca8a04',
        animated: true,
        tone: 'dark',
        cssClass: 'dtoj-dm-banner--series-fanren-ssr',
        svgMarkup: '',
    },
    {
        id: 'banner_fr_ascend',
        kind: 'banner',
        category: 'fanren',
        categoryLabel: '凡人修仙传',
        name: '飞升仙界 · 凡人成道',
        rarity: 'SSR',
        description: '九霄仙门大开、祥云金阶通天，凡人终成至尊大道，最强王者 3★ 免费。',
        unlockType: 'tier',
        price: 260,
        seriesMinTier: 'king',
        seriesMinTierLabel: '最强王者',
        minTier: 'king',
        minTierLabel: '最强王者 3★',
        minKingStars: 3,
        accentColor: '#f59e0b',
        animated: true,
        tone: 'light',
        cssClass: 'dtoj-dm-banner--series-fanren-ssr',
        svgMarkup: '',
    },
];

export const DIAMOND_ALL_ITEMS: readonly DiamondCatalogItem[] = [
    ...DIAMOND_FRAMES,
    ...DIAMOND_TITLES,
    ...DIAMOND_CARDS,
];

const ITEM_MAP = new Map<string, DiamondCatalogItem>(DIAMOND_ALL_ITEMS.map((item) => [item.id, item]));
const FRAME_MAP = new Map<string, DiamondFrameItem>(DIAMOND_FRAMES.map((item) => [item.id, item]));
const TITLE_MAP = new Map<string, DiamondTitleItem>(DIAMOND_TITLES.map((item) => [item.id, item]));
const CARD_MAP = new Map<string, DiamondCardItem>(DIAMOND_CARDS.map((item) => [item.id, item]));
const BANNER_MAP = new Map<string, DiamondBannerItem>(DIAMOND_BANNERS.map((item) => [item.id, item]));

const LEGACY_BANNER_ALIAS: Record<string, string> = {
    banner_morning_grid: 'banner_cute_cloud_paw',
    banner_blueprint: 'banner_scifi_blueprint',
    banner_mint_breeze: 'banner_nature_mint_valley',
    banner_code_galaxy: 'banner_scifi_wormhole',
    banner_terminal_matrix: 'banner_scifi_mecha_hud',
    banner_algo_shanhe: 'banner_nature_shanhe',
    banner_pixel_night: 'banner_anime_sakura_dusk',
    banner_aurora_king: 'banner_nature_aurora_snow',
    banner_gilded_nebula: 'banner_anime_star_magic',
};

export function getCatalogItemById(id: string | null | undefined): DiamondCatalogItem | null {
    if (!id) return null;
    return ITEM_MAP.get(String(id)) || null;
}

export function getFrameById(id: string | null | undefined): DiamondFrameItem | null {
    if (!id) return null;
    return FRAME_MAP.get(String(id)) || null;
}

export function getTitleById(id: string | null | undefined): DiamondTitleItem | null {
    if (!id) return null;
    return TITLE_MAP.get(String(id)) || null;
}

export function getCardById(id: string | null | undefined): DiamondCardItem | null {
    if (!id) return null;
    return CARD_MAP.get(String(id)) || null;
}

export function getBannerById(id: string | null | undefined): DiamondBannerItem | null {
    if (!id) return null;
    const raw = String(id);
    return BANNER_MAP.get(raw) || BANNER_MAP.get(LEGACY_BANNER_ALIAS[raw] || '') || null;
}

/**
 * 全站通用紫钻装扮 CSS（头像框、个性称号、段位徽章、五大风格主页壁纸与数据活壁纸、SR/SSR 微动效），
 * 供 dtoj_diamond.html / dtoj_rank.html / user_detail.html / dtoj_home.html / dtoj_study_overview.html 共享注入。
 */
export const DIAMOND_DECORATION_CSS = `
.dtoj-dm-gem-svg { display: inline-block; vertical-align: -0.15em; width: 1.15em; height: 1.15em; flex-shrink: 0; }
.dtoj-dm-avatar-wrap { position: relative; display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; flex-shrink: 0; }
.dtoj-dm-avatar-wrap > img, .dtoj-dm-avatar-wrap > .dtoj-dm-avatar-fallback { border-radius: 50%; display: block; width: 100%; height: 100%; object-fit: cover; }
.dtoj-dm-frame-overlay { position: absolute; inset: -18%; width: 136%; height: 136%; pointer-events: none; z-index: 2; display: flex; align-items: center; justify-content: center; }
.dtoj-dm-frame-overlay svg { width: 100%; height: 100%; overflow: visible; }
.dtoj-dm-frame-r { filter: drop-shadow(0 0 4px rgba(59, 130, 246, 0.35)); }
.dtoj-dm-frame-sr { filter: drop-shadow(0 0 8px rgba(168, 85, 247, 0.65)); animation: dtoj-dm-glow-sr 3s ease-in-out infinite; }
.dtoj-dm-frame-ssr { filter: drop-shadow(0 0 10px rgba(251, 191, 36, 0.85)) drop-shadow(0 0 16px rgba(192, 132, 252, 0.65)); animation: dtoj-dm-glow-ssr 2.6s ease-in-out infinite; }
.dtoj-dm-spin-slow { transform-origin: 50px 50px; animation: dtoj-dm-orbit 11s linear infinite; }
.dtoj-dm-spin-rev { transform-origin: 50px 50px; animation: dtoj-dm-orbit 15s linear infinite reverse; }
.dtoj-dm-pulse { transform-box: fill-box; transform-origin: center; animation: dtoj-dm-pulse-kf 2s ease-in-out infinite; }
.dtoj-dm-tier-badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; line-height: 1.35; color: #fff; white-space: nowrap; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.14); }
.dtoj-dm-title-pill { position: relative; overflow: hidden; display: inline-flex; align-items: center; gap: 3px; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; line-height: 1.4; border: 1px solid transparent; white-space: nowrap; }
.dtoj-dm-title-pill.dtoj-dm-rarity-r { box-shadow: 0 1px 5px rgba(37, 99, 235, 0.18); font-weight: 800; }
.dtoj-dm-title-pill.dtoj-dm-rarity-sr { box-shadow: 0 2px 10px rgba(147, 51, 234, 0.42); font-weight: 800; letter-spacing: 0.02em; }
.dtoj-dm-title-pill.dtoj-dm-rarity-sr::after { content: ''; position: absolute; inset: 0; width: 45%; background: linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.45) 50%, transparent 100%); transform: translateX(-160%); animation: dtoj-dm-sheen 3.6s ease-in-out infinite; pointer-events: none; }
.dtoj-dm-title-pill.dtoj-dm-rarity-ssr { padding: 2px 11px; font-weight: 900; letter-spacing: 0.03em; border-width: 1.5px; box-shadow: 0 0 12px rgba(251, 191, 36, 0.65), 0 2px 14px rgba(168, 85, 247, 0.55), inset 0 1px 0 rgba(255,255,255,0.45); animation: dtoj-dm-shimmer 2.4s ease-in-out infinite; text-shadow: 0 1px 3px rgba(15, 23, 42, 0.45); }
.dtoj-dm-title-pill.dtoj-dm-rarity-ssr::after { content: ''; position: absolute; inset: 0; width: 55%; background: linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.75) 48%, rgba(254,240,138,0.6) 58%, transparent 100%); transform: translateX(-160%); animation: dtoj-dm-sheen 2.2s ease-in-out infinite; pointer-events: none; }
.dtoj-rank__honor-pill.is-seat-1, .study-rank-honor.is-seat-1, .shop-honor-pill.is-seat-1, .dtoj-user-rank-honor.is-seat-1, .dtoj-rank__podium-card.is-rank-1 .dtoj-rank__podium-seat { position: relative; overflow: hidden; border: 1.5px solid #fde047; box-shadow: 0 0 12px rgba(251, 191, 36, 0.72), 0 2px 12px rgba(245, 158, 11, 0.45), inset 0 1px 0 rgba(255,255,255,0.55); animation: dtoj-dm-champion-shimmer 2.4s ease-in-out infinite; }
.dtoj-rank__honor-pill.is-seat-1::after, .study-rank-honor.is-seat-1::after, .shop-honor-pill.is-seat-1::after, .dtoj-user-rank-honor.is-seat-1::after, .dtoj-rank__podium-card.is-rank-1 .dtoj-rank__podium-seat::after { content: ''; position: absolute; inset: 0; width: 55%; background: linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.82) 48%, rgba(254,240,138,0.65) 58%, transparent 100%); transform: translateX(-160%); animation: dtoj-dm-sheen 2.2s ease-in-out infinite; pointer-events: none; }
.dtoj-rank__honor-pill.is-seat-2, .study-rank-honor.is-seat-2, .shop-honor-pill.is-seat-2, .dtoj-user-rank-honor.is-seat-2, .dtoj-rank__podium-card.is-rank-2 .dtoj-rank__podium-seat { position: relative; overflow: hidden; border: 1.5px solid #cbd5e1; box-shadow: 0 0 10px rgba(148, 163, 184, 0.65), 0 2px 10px rgba(100, 116, 139, 0.32), inset 0 1px 0 rgba(255,255,255,0.75); animation: dtoj-dm-silver-shimmer 2.8s ease-in-out infinite; }
.dtoj-rank__honor-pill.is-seat-2::after, .study-rank-honor.is-seat-2::after, .shop-honor-pill.is-seat-2::after, .dtoj-user-rank-honor.is-seat-2::after, .dtoj-rank__podium-card.is-rank-2 .dtoj-rank__podium-seat::after { content: ''; position: absolute; inset: 0; width: 52%; background: linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.88) 48%, rgba(226,232,240,0.65) 58%, transparent 100%); transform: translateX(-160%); animation: dtoj-dm-sheen 2.8s ease-in-out infinite; pointer-events: none; }
.dtoj-rank__honor-pill.is-seat-3, .study-rank-honor.is-seat-3, .shop-honor-pill.is-seat-3, .dtoj-user-rank-honor.is-seat-3, .dtoj-rank__podium-card.is-rank-3 .dtoj-rank__podium-seat { position: relative; overflow: hidden; border: 1.5px solid #fdba74; box-shadow: 0 0 10px rgba(251, 146, 60, 0.58), 0 2px 10px rgba(234, 88, 12, 0.3), inset 0 1px 0 rgba(255,255,255,0.6); animation: dtoj-dm-bronze-shimmer 3.1s ease-in-out infinite; }
.dtoj-rank__honor-pill.is-seat-3::after, .study-rank-honor.is-seat-3::after, .shop-honor-pill.is-seat-3::after, .dtoj-user-rank-honor.is-seat-3::after, .dtoj-rank__podium-card.is-rank-3 .dtoj-rank__podium-seat::after { content: ''; position: absolute; inset: 0; width: 50%; background: linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.78) 48%, rgba(254,215,170,0.62) 58%, transparent 100%); transform: translateX(-160%); animation: dtoj-dm-sheen 3.1s ease-in-out infinite; pointer-events: none; }

/* ==================== 个人主页 & 学习中心双页联动五大风格壁纸系统（1+4 透明悬浮整卡） ==================== */
.dtoj-dm-banner-host { position: relative; overflow: hidden; transition: background 0.25s ease; }
.dtoj-dm-banner-host > .dtoj-user-hero-top,
.dtoj-dm-banner-host > .dtoj-user-stats,
.dtoj-dm-banner-host > .study-hero-card__top,
.dtoj-dm-banner-host > .study-hero-card__stats,
.dtoj-dm-banner-host > .dtoj-user-identity,
.dtoj-dm-banner-host > .dtoj-user-actions,
.dtoj-dm-banner-host > .study-hero-card__identity,
.dtoj-dm-banner-host > .study-hero-card__actions { position: relative; z-index: 3; }
.dtoj-dm-banner-host.is-banner-active > .dtoj-user-hero-top,
.dtoj-dm-banner-host.is-banner-active > .study-hero-card__top { background: transparent !important; }
.dtoj-dm-banner-bg { position: absolute; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; opacity: 0; transition: opacity 0.28s ease; }
.dtoj-dm-banner-host.is-banner-active .dtoj-dm-banner-bg { opacity: 1; }
.dtoj-dm-banner-bg svg { width: 100%; height: 100%; display: block; }
.dtoj-dm-banner-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 82% center; display: block; }
.dtoj-dm-banner-living { position: absolute; inset: 0; z-index: 1; pointer-events: none; overflow: hidden; }
.dtoj-dm-banner-veil { position: absolute; inset: 0; z-index: 2; pointer-events: none; opacity: 0; transition: opacity 0.25s ease; }
.dtoj-dm-banner-host.is-banner-active.is-banner-light .dtoj-dm-banner-veil {
  opacity: 1;
  background: linear-gradient(90deg, rgba(255,255,255,0.62) 0%, rgba(255,255,255,0.24) 44%, rgba(255,255,255,0) 76%),
              linear-gradient(180deg, rgba(255,255,255,0) 56%, rgba(255,255,255,0.44) 100%);
}
.dtoj-dm-banner-host.is-banner-active.is-banner-dark .dtoj-dm-banner-veil {
  opacity: 1;
  background: linear-gradient(90deg, rgba(15,23,42,0.62) 0%, rgba(15,23,42,0.28) 46%, rgba(15,23,42,0.04) 80%),
              linear-gradient(180deg, rgba(15,23,42,0) 52%, rgba(15,23,42,0.56) 100%);
}
/* 底部 4 列战绩完全去边框、去底条，直接透明悬浮在完整画布上 */
.dtoj-dm-banner-host.is-banner-active > .study-hero-card__stats,
.dtoj-dm-banner-host.is-banner-active > .dtoj-user-stats {
  background: transparent !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  border-top: 0 !important;
  padding: 2px 10px 10px !important;
  gap: 6px;
}
.dtoj-dm-banner-host.is-banner-active > .study-hero-card__stats .study-hero-stat,
.dtoj-dm-banner-host.is-banner-active > .dtoj-user-stats > div {
  border-right: 0 !important;
  border-bottom: 0 !important;
  border-radius: 12px;
  padding: 10px 12px;
  background: transparent !important;
  transition: background 0.16s ease, transform 0.14s ease;
}
.dtoj-dm-banner-host.is-banner-active.is-banner-light > .study-hero-card__stats a.study-hero-stat:hover {
  background: rgba(255, 255, 255, 0.56) !important;
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}
.dtoj-dm-banner-host.is-banner-active.is-banner-dark > .study-hero-card__stats a.study-hero-stat:hover {
  background: rgba(15, 23, 42, 0.42) !important;
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}
.dtoj-dm-banner-host.is-banner-active.is-banner-light > .study-hero-card__stats dt,
.dtoj-dm-banner-host.is-banner-active.is-banner-light > .dtoj-user-stats dt,
.dtoj-dm-banner-host.is-banner-active.is-banner-light > .study-hero-card__stats dd,
.dtoj-dm-banner-host.is-banner-active.is-banner-light > .dtoj-user-stats dd,
.dtoj-dm-banner-host.is-banner-active.is-banner-light > .study-hero-card__stats .study-hero-stat__sub,
.dtoj-dm-banner-host.is-banner-active.is-banner-light > .dtoj-user-stats .dtoj-user-rank,
.dtoj-dm-banner-host.is-banner-active.is-banner-light > .dtoj-user-stats .dtoj-user-rp-breakdown {
  text-shadow: 0 1px 6px rgba(255, 255, 255, 0.92), 0 0 2px rgba(255, 255, 255, 0.85);
}
.dtoj-dm-banner-host.is-banner-active.is-banner-dark > .study-hero-card__stats dt,
.dtoj-dm-banner-host.is-banner-active.is-banner-dark > .dtoj-user-stats dt,
.dtoj-dm-banner-host.is-banner-active.is-banner-dark > .study-hero-card__stats .study-hero-stat__sub,
.dtoj-dm-banner-host.is-banner-active.is-banner-dark > .dtoj-user-stats .dtoj-user-rank,
.dtoj-dm-banner-host.is-banner-active.is-banner-dark > .dtoj-user-stats .dtoj-user-rp-breakdown {
  color: rgba(241, 245, 249, 0.9) !important;
  text-shadow: 0 1px 5px rgba(15, 23, 42, 0.72);
}
.dtoj-dm-banner-host.is-banner-active.is-banner-dark > .study-hero-card__stats dd,
.dtoj-dm-banner-host.is-banner-active.is-banner-dark > .dtoj-user-stats dd {
  color: #ffffff !important;
  text-shadow: 0 1px 6px rgba(15, 23, 42, 0.78);
}
/* 右上角轻玻璃悬浮小胶囊按钮，静默不抢画面 */
.dtoj-dm-banner-host.is-banner-active .study-hero-btn {
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  font-size: 12px;
  background: rgba(255, 255, 255, 0.64);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  border-color: rgba(255, 255, 255, 0.76);
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
}
.dtoj-dm-banner-host.is-banner-active .study-hero-btn:hover {
  background: rgba(255, 255, 255, 0.94);
}
.dtoj-dm-banner-host.is-banner-active .study-hero-btn--spark {
  background: rgba(239, 246, 255, 0.76);
  border-color: rgba(147, 197, 253, 0.85);
}
/* 17 款壁纸底色渐变（可爱 / 科幻 / 自然 / 二次元 / 运动） */
.dtoj-dm-banner--cute-cloud-paw { background: linear-gradient(135deg, #fffdf8 0%, #eff6ff 52%, #fce7f3 100%); }
.dtoj-dm-banner--cute-shiba-tea { background: linear-gradient(135deg, #fff8f8 0%, #ffe4ec 52%, #fef3c7 100%); }
.dtoj-dm-banner--cute-moon-rabbit {
  background: linear-gradient(125deg, #1e1b4b 0%, #3b1d6c 48%, #6d28d9 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 15s ease-in-out infinite;
}
.dtoj-dm-banner--blueprint { background: linear-gradient(135deg, #f0f6ff 0%, #dceaff 56%, #cfe2ff 100%); }
.dtoj-dm-banner--terminal-matrix { background: linear-gradient(135deg, #041516 0%, #072826 52%, #0c3b36 100%); }
.dtoj-dm-banner--aurora-king {
  background: linear-gradient(125deg, #0b1120 0%, #1e1b4b 36%, #312e81 66%, #4c1d95 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 14s ease-in-out infinite;
}
.dtoj-dm-banner--mint-breeze { background: linear-gradient(135deg, #f2fdfa 0%, #dcfaf2 52%, #e0f2fe 100%); }
.dtoj-dm-banner--algo-shanhe { background: linear-gradient(135deg, #f3faf8 0%, #dff3ec 54%, #fef7e6 100%); }
.dtoj-dm-banner--nature-aurora {
  background: linear-gradient(125deg, #04101c 0%, #0b2538 42%, #134e4a 74%, #1e1b4b 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 16s ease-in-out infinite;
}
.dtoj-dm-banner--anime-sea-train { background: linear-gradient(135deg, #f0f9ff 0%, #bae6fd 52%, #7dd3fc 100%); }
.dtoj-dm-banner--anime-sakura-dusk { background: linear-gradient(135deg, #fff5f5 0%, #fed7e2 48%, #fde68a 100%); }
.dtoj-dm-banner--gilded-nebula {
  background: linear-gradient(125deg, #140a24 0%, #2e1065 40%, #581c87 72%, #78350f 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 16s ease-in-out infinite;
}
.dtoj-dm-banner--sports-street { background: linear-gradient(135deg, #fffaf5 0%, #ffedd5 52%, #fed7aa 100%); }
.dtoj-dm-banner--sports-nba-24 { background: linear-gradient(135deg, #1e0b36 0%, #4c1d95 56%, #854d0e 100%); }
.dtoj-dm-banner--sports-nba-23 {
  background: linear-gradient(125deg, #0b0b0f 0%, #3b0a12 48%, #991b1b 82%, #18181b 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 14s ease-in-out infinite;
}
.dtoj-dm-banner--sports-fb-10 { background: linear-gradient(135deg, #082032 0%, #0c4a6e 52%, #0369a1 100%); }
.dtoj-dm-banner--sports-fb-7 {
  background: linear-gradient(125deg, #090d1a 0%, #172554 46%, #312e81 78%, #064e3b 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 15s ease-in-out infinite;
}
/* 6 大特殊段位限定系列壁纸底色渐变（梦幻童话 / 宝可梦 / 海贼王 / 2026 NBA / 世界杯 / 凡人修仙传） */
.dtoj-dm-banner--series-fairytale-r { background: linear-gradient(135deg, #fffdf5 0%, #fef3c7 48%, #fce7f3 100%); }
.dtoj-dm-banner--series-fairytale-sr { background: linear-gradient(135deg, #f0f9ff 0%, #e0e7ff 48%, #fce7f3 100%); }
.dtoj-dm-banner--series-fairytale-ssr {
  background: linear-gradient(125deg, #e0f2fe 0%, #f3e8ff 38%, #fce7f3 72%, #fef9c3 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 14s ease-in-out infinite;
}
.dtoj-dm-banner--series-pokemon-r { background: linear-gradient(135deg, #fefce8 0%, #fef08a 46%, #bae6fd 100%); }
.dtoj-dm-banner--series-pokemon-sr { background: linear-gradient(135deg, #1e1b4b 0%, #4338ca 52%, #0284c7 100%); }
.dtoj-dm-banner--series-pokemon-ssr {
  background: linear-gradient(125deg, #1c1917 0%, #9a3412 38%, #6d28d9 72%, #065f46 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 14s ease-in-out infinite;
}
.dtoj-dm-banner--series-onepiece-r { background: linear-gradient(135deg, #f0f9ff 0%, #bae6fd 48%, #fed7aa 100%); }
.dtoj-dm-banner--series-onepiece-sr { background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 48%, #9a3412 100%); }
.dtoj-dm-banner--series-onepiece-ssr {
  background: linear-gradient(125deg, #180909 0%, #7f1d1d 40%, #b45309 74%, #312e81 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 14s ease-in-out infinite;
}
.dtoj-dm-banner--series-nba-r { background: linear-gradient(135deg, #f8fafc 0%, #dbeafe 52%, #ffedd5 100%); }
.dtoj-dm-banner--series-nba-sr { background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 48%, #6b21a8 100%); }
.dtoj-dm-banner--series-nba-ssr {
  background: linear-gradient(125deg, #090d1a 0%, #3b0764 42%, #b45309 76%, #1d4ed8 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 14s ease-in-out infinite;
}
.dtoj-dm-banner--series-wc-r { background: linear-gradient(135deg, #f0f9ff 0%, #fef9c3 50%, #dcfce7 100%); }
.dtoj-dm-banner--series-wc-sr { background: linear-gradient(135deg, #082f49 0%, #1e3a8a 52%, #065f46 100%); }
.dtoj-dm-banner--series-wc-ssr {
  background: linear-gradient(125deg, #0c192c 0%, #1d4ed8 42%, #ca8a04 76%, #0369a1 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 15s ease-in-out infinite;
}
.dtoj-dm-banner--series-fanren-r { background: linear-gradient(135deg, #f0fdfa 0%, #ccfbf1 48%, #fef3c7 100%); }
.dtoj-dm-banner--series-fanren-sr { background: linear-gradient(135deg, #042f2e 0%, #115e59 50%, #1e3a8a 100%); }
.dtoj-dm-banner--series-fanren-ssr {
  background: linear-gradient(125deg, #130b24 0%, #4c1d95 40%, #b45309 74%, #0f766e 100%);
  background-size: 200% 200%;
  animation: dtoj-dm-banner-drift 16s ease-in-out infinite;
}
.dtoj-dm-banner-wave { transform-origin: center; animation: dtoj-dm-banner-float 9s ease-in-out infinite; }
.dtoj-dm-banner-wave-2 { transform-origin: center; animation: dtoj-dm-banner-float 12s ease-in-out infinite reverse; }
.dtoj-dm-banner-spin { transform-box: fill-box; transform-origin: center; animation: dtoj-dm-orbit 28s linear infinite; }
/* 深色壁纸高对比度护眼文字与毛玻璃按钮 */
.dtoj-dm-banner-host.is-banner-dark .dtoj-user-kicker,
.dtoj-dm-banner-host.is-banner-dark .study-hero-card__kicker { color: rgba(226, 232, 240, 0.84) !important; }
.dtoj-dm-banner-host.is-banner-dark .dtoj-user-title,
.dtoj-dm-banner-host.is-banner-dark .study-hero-card__title { color: #ffffff !important; text-shadow: 0 1px 4px rgba(15, 23, 42, 0.45); }
.dtoj-dm-banner-host.is-banner-dark .dtoj-user-subtitle,
.dtoj-dm-banner-host.is-banner-dark .dtoj-user-meta,
.dtoj-dm-banner-host.is-banner-dark .study-hero-card__subname,
.dtoj-dm-banner-host.is-banner-dark .study-hero-card__meta { color: rgba(226, 232, 240, 0.88) !important; }
.dtoj-dm-banner-host.is-banner-dark .dtoj-user-dot { background: rgba(226, 232, 240, 0.55); }
.dtoj-dm-banner-host.is-banner-active .dtoj-user-btn,
.dtoj-dm-banner-host.is-banner-active .study-hero-btn,
.dtoj-dm-banner-host.is-banner-active .study-select--compact {
  background: rgba(255, 255, 255, 0.84);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  border-color: rgba(255, 255, 255, 0.72);
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
}
.dtoj-dm-banner-host.is-banner-active .dtoj-user-btn:hover,
.dtoj-dm-banner-host.is-banner-active .study-hero-btn:hover {
  background: rgba(255, 255, 255, 0.96);
}
.dtoj-dm-banner-host.is-banner-active .study-hero-btn--spark {
  background: rgba(239, 246, 255, 0.9);
  border-color: rgba(147, 197, 253, 0.85);
}
/* 数据活壁纸：星光颗粒与「今日大吉」鎏金祥云光环 */
.dtoj-dm-living-star { position: absolute; border-radius: 50%; background: #ffffff; pointer-events: none; animation: dtoj-dm-star-twinkle 3.6s ease-in-out infinite; }
.dtoj-dm-banner-host.is-banner-light .dtoj-dm-living-star,
.dtoj-dm-banner-host:not(.is-banner-active) .dtoj-dm-living-star { background: #3b82f6; }
.dtoj-dm-fortune-aura {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(ellipse 46% 78% at 96% 8%, rgba(251, 191, 36, 0.28) 0%, rgba(254, 240, 138, 0.08) 48%, transparent 76%);
}
.dtoj-dm-fortune-tag {
  position: absolute;
  right: 12px;
  bottom: 10px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(255, 251, 235, 0.88);
  border: 1px solid rgba(245, 158, 11, 0.45);
  color: #b45309;
  font-size: 11px;
  font-weight: 800;
  backdrop-filter: blur(6px);
  pointer-events: none;
  box-shadow: 0 2px 8px rgba(245, 158, 11, 0.16);
}
@keyframes dtoj-dm-banner-drift { 0%, 100% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } }
@keyframes dtoj-dm-banner-float { 0%, 100% { transform: translateY(0px) scale(1); } 50% { transform: translateY(-6px) scale(1.02); } }
@keyframes dtoj-dm-star-twinkle { 0%, 100% { opacity: 0.25; transform: scale(0.85); } 50% { opacity: 0.9; transform: scale(1.2); } }
@keyframes dtoj-dm-orbit { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes dtoj-dm-pulse-kf { 0%, 100% { opacity: 0.85; transform: scale(0.94); } 50% { opacity: 1; transform: scale(1.1); } }
@keyframes dtoj-dm-glow-sr { 0%, 100% { filter: drop-shadow(0 0 6px rgba(168, 85, 247, 0.55)); } 50% { filter: drop-shadow(0 0 12px rgba(232, 121, 249, 0.85)); } }
@keyframes dtoj-dm-glow-ssr { 0%, 100% { filter: drop-shadow(0 0 8px rgba(251, 191, 36, 0.75)) drop-shadow(0 0 14px rgba(168, 85, 247, 0.55)); } 50% { filter: drop-shadow(0 0 14px rgba(254, 240, 138, 0.98)) drop-shadow(0 0 22px rgba(232, 121, 249, 0.85)); } }
@keyframes dtoj-dm-shimmer { 0%, 100% { filter: brightness(1); box-shadow: 0 0 10px rgba(251, 191, 36, 0.55), 0 2px 12px rgba(168, 85, 247, 0.45); } 50% { filter: brightness(1.18); box-shadow: 0 0 16px rgba(254, 240, 138, 0.9), 0 2px 18px rgba(232, 121, 249, 0.78); } }
@keyframes dtoj-dm-champion-shimmer { 0%, 100% { filter: brightness(1); box-shadow: 0 0 10px rgba(251, 191, 36, 0.6), 0 2px 10px rgba(245, 158, 11, 0.4); } 50% { filter: brightness(1.14); box-shadow: 0 0 16px rgba(254, 240, 138, 0.95), 0 2px 16px rgba(245, 158, 11, 0.72); } }
@keyframes dtoj-dm-silver-shimmer { 0%, 100% { filter: brightness(1); box-shadow: 0 0 8px rgba(148, 163, 184, 0.52), 0 2px 8px rgba(100, 116, 139, 0.28); } 50% { filter: brightness(1.1); box-shadow: 0 0 14px rgba(203, 213, 225, 0.92), 0 2px 14px rgba(148, 163, 184, 0.62); } }
@keyframes dtoj-dm-bronze-shimmer { 0%, 100% { filter: brightness(1); box-shadow: 0 0 8px rgba(251, 146, 60, 0.48), 0 2px 8px rgba(234, 88, 12, 0.26); } 50% { filter: brightness(1.1); box-shadow: 0 0 14px rgba(253, 186, 116, 0.88), 0 2px 14px rgba(249, 115, 22, 0.55); } }
@keyframes dtoj-dm-sheen { 0% { transform: translateX(-180%); } 55%, 100% { transform: translateX(320%); } }
.dtoj-dm-featured-card {
  position: relative; display: inline-flex; align-items: center; gap: 6px;
  padding: 2px 10px 2px 3px; border-radius: 999px; font-size: 11px; font-weight: 800;
  line-height: 1.3; text-decoration: none !important; overflow: hidden; vertical-align: middle;
  transition: transform .18s ease, box-shadow .18s ease;
}
.dtoj-dm-featured-card:hover { transform: translateY(-1px); }
.dtoj-dm-featured-card__thumb {
  width: 22px; height: 22px; border-radius: 50%; overflow: hidden; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
}
.dtoj-dm-featured-card__thumb img, .dtoj-dm-featured-card__thumb svg { width: 100%; height: 100%; object-fit: cover; display: block; }
.dtoj-dm-featured-card__tag {
  font-size: 9px; font-weight: 900; padding: 1px 5px; border-radius: 999px; letter-spacing: .04em;
}
.dtoj-dm-featured-card--sr {
  background: linear-gradient(135deg, #2e1065, #581c87 60%, #7e22ce);
  color: #f3e8ff !important; border: 1px solid rgba(233, 213, 255, 0.55);
  box-shadow: 0 2px 10px rgba(147, 51, 234, 0.35);
}
.dtoj-dm-featured-card--sr .dtoj-dm-featured-card__tag { background: rgba(250, 204, 21, 0.22); color: #fde68a; }
.dtoj-dm-featured-card--ssr {
  background: linear-gradient(125deg, #1e1038 0%, #581c87 42%, #9a3412 76%, #ca8a04 100%);
  color: #fef9c3 !important; border: 1px solid rgba(253, 224, 71, 0.78);
  box-shadow: 0 0 12px rgba(251, 191, 36, 0.45), 0 2px 10px rgba(168, 85, 247, 0.38);
  animation: dtoj-dm-shimmer 2.8s ease-in-out infinite;
}
.dtoj-dm-featured-card--ssr::after {
  content: ''; position: absolute; top: 0; bottom: 0; left: -40%; width: 42%;
  background: linear-gradient(110deg, transparent 15%, rgba(254, 240, 138, 0.52) 50%, transparent 85%);
  animation: dtoj-dm-sheen 3.2s ease-in-out infinite; pointer-events: none;
}
.dtoj-dm-featured-card--ssr .dtoj-dm-featured-card__tag { background: linear-gradient(135deg, #f59e0b, #fde047); color: #3b0764; }
@media (prefers-reduced-motion: reduce) {
  .dtoj-dm-banner--cute-moon-rabbit, .dtoj-dm-banner--aurora-king, .dtoj-dm-banner--nature-aurora, .dtoj-dm-banner--gilded-nebula, .dtoj-dm-banner--sports-nba-23, .dtoj-dm-banner--sports-fb-7, .dtoj-dm-banner--series-fairytale-ssr, .dtoj-dm-banner--series-pokemon-ssr, .dtoj-dm-banner--series-onepiece-ssr, .dtoj-dm-banner--series-nba-ssr, .dtoj-dm-banner--series-wc-ssr, .dtoj-dm-banner--series-fanren-ssr, .dtoj-dm-banner-wave, .dtoj-dm-banner-wave-2, .dtoj-dm-banner-spin, .dtoj-dm-living-star, .dtoj-dm-spin-slow, .dtoj-dm-spin-rev, .dtoj-dm-pulse, .dtoj-dm-frame-sr, .dtoj-dm-frame-ssr, .dtoj-dm-title-pill.dtoj-dm-rarity-ssr, .dtoj-dm-title-pill::after, .dtoj-rank__honor-pill.is-seat-1, .study-rank-honor.is-seat-1, .shop-honor-pill.is-seat-1, .dtoj-user-rank-honor.is-seat-1, .dtoj-rank__podium-card.is-rank-1 .dtoj-rank__podium-seat, .dtoj-rank__honor-pill.is-seat-1::after, .study-rank-honor.is-seat-1::after, .shop-honor-pill.is-seat-1::after, .dtoj-user-rank-honor.is-seat-1::after, .dtoj-rank__podium-card.is-rank-1 .dtoj-rank__podium-seat::after, .dtoj-rank__honor-pill.is-seat-2, .study-rank-honor.is-seat-2, .shop-honor-pill.is-seat-2, .dtoj-user-rank-honor.is-seat-2, .dtoj-rank__podium-card.is-rank-2 .dtoj-rank__podium-seat, .dtoj-rank__honor-pill.is-seat-2::after, .study-rank-honor.is-seat-2::after, .shop-honor-pill.is-seat-2::after, .dtoj-user-rank-honor.is-seat-2::after, .dtoj-rank__podium-card.is-rank-2 .dtoj-rank__podium-seat::after, .dtoj-rank__honor-pill.is-seat-3, .study-rank-honor.is-seat-3, .shop-honor-pill.is-seat-3, .dtoj-user-rank-honor.is-seat-3, .dtoj-rank__podium-card.is-rank-3 .dtoj-rank__podium-seat, .dtoj-rank__honor-pill.is-seat-3::after, .study-rank-honor.is-seat-3::after, .shop-honor-pill.is-seat-3::after, .dtoj-user-rank-honor.is-seat-3::after, .dtoj-rank__podium-card.is-rank-3 .dtoj-rank__podium-seat::after { animation: none !important; }
}
`.trim();
