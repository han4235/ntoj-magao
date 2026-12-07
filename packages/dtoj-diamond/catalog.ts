import { getTierByPoints, type DiamondTierId, type ItemRarity } from './rules';

export { getTierByPoints };

/**
 * 主视觉紫钻 SVG 图标（切面紫钻，渐变紫-粉紫高光，无内部 <defs> ID 冲突，可全站多处复用）。
 */
export const DIAMOND_SVG_ICON = `<svg class="dtoj-dm-gem-svg" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<polygon points="18,10 46,10 58,24 32,56 6,24" fill="#9333ea"/>
<polygon points="18,10 32,10 24,24 6,24" fill="#e879f9"/>
<polygon points="32,10 46,10 58,24 40,24" fill="#c084fc"/>
<polygon points="32,10 40,24 24,24" fill="#f5d0fe"/>
<polygon points="6,24 24,24 32,56" fill="#7e22ce"/>
<polygon points="24,24 40,24 32,56" fill="#a855f7"/>
<polygon points="40,24 58,24 32,56" fill="#6b21a8"/>
<polygon points="26,24 32,13 38,24" fill="#ffffff" fill-opacity="0.45"/>
<path d="M51 7l1.6 3.8 3.8 1.6-3.8 1.6L51 17.8l-1.6-3.8-3.8-1.6 3.8-1.6L51 7z" fill="#fde047"/>
<circle cx="13" cy="13" r="2.2" fill="#f5d0fe"/>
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
}

export type DiamondCatalogItem = DiamondFrameItem | DiamondTitleItem | DiamondCardItem;

export const DIAMOND_FRAMES: readonly DiamondFrameItem[] = [
    // N (4)
    {
        id: 'frame_amethyst_ring',
        kind: 'frame',
        name: '紫晶微光圈',
        rarity: 'N',
        description: '简洁清透的紫水晶光环，青石矿工入门款。',
        accentColor: '#a855f7',
        animated: false,
        cssClass: 'dtoj-dm-frame-n',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46" stroke="#a855f7" stroke-width="4"/><circle cx="50" cy="50" r="42" stroke="#e9d5ff" stroke-width="1.5" stroke-dasharray="6 4"/><polygon points="50,1 55,8 50,14 45,8" fill="#c084fc"/></svg>`,
    },
    {
        id: 'frame_code_brackets',
        kind: 'frame',
        name: '代码尖括号框',
        rarity: 'N',
        description: '四角嵌入 < / > 代码尖括号，一眼认出程序员。',
        accentColor: '#6366f1',
        animated: false,
        cssClass: 'dtoj-dm-frame-n',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45" stroke="#6366f1" stroke-width="3.5"/><path d="M16 26L8 34L16 42M84 26L92 34L84 42" stroke="#818cf8" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="50" cy="5" r="3" fill="#a5b4fc"/><circle cx="50" cy="95" r="3" fill="#a5b4fc"/></svg>`,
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
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45" stroke="#10b981" stroke-width="4"/><rect x="46" y="1" width="8" height="8" rx="1.5" fill="#34d399"/><rect x="46" y="91" width="8" height="8" rx="1.5" fill="#34d399"/><rect x="1" y="46" width="8" height="8" rx="1.5" fill="#6ee7b7"/><rect x="91" y="46" width="8" height="8" rx="1.5" fill="#6ee7b7"/></svg>`,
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
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45" stroke="#c084fc" stroke-width="3"/><circle cx="20" cy="18" r="3.5" fill="#f0abfc"/><circle cx="82" cy="20" r="2.8" fill="#fde047"/><circle cx="80" cy="82" r="3.5" fill="#e879f9"/><circle cx="18" cy="80" r="2.5" fill="#c4b5fd"/></svg>`,
    },
    // R (4)
    {
        id: 'frame_binary_pulse',
        kind: 'frame',
        name: '二进制脉冲环',
        rarity: 'R',
        description: '蓝紫双层电路轨道与数据节点，科技范拉满。',
        accentColor: '#3b82f6',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46" stroke="#2563eb" stroke-width="4"/><circle cx="50" cy="50" r="41" stroke="#60a5fa" stroke-width="2" stroke-dasharray="10 5"/><circle cx="50" cy="4" r="4.5" fill="#38bdf8" stroke="#fff" stroke-width="1.5"/><circle cx="96" cy="50" r="4" fill="#818cf8" stroke="#fff" stroke-width="1.2"/><circle cx="4" cy="50" r="4" fill="#818cf8" stroke="#fff" stroke-width="1.2"/><circle cx="50" cy="96" r="4.5" fill="#38bdf8" stroke="#fff" stroke-width="1.5"/></svg>`,
    },
    {
        id: 'frame_sakura_prism',
        kind: 'frame',
        name: '樱紫棱镜框',
        rarity: 'R',
        description: '粉紫晶瓣环绕，明亮灵动。',
        accentColor: '#ec4899',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45" stroke="#ec4899" stroke-width="4"/><circle cx="50" cy="50" r="41" stroke="#fbcfe8" stroke-width="1.5"/><path d="M50 2l4 8 8 4-8 4-4 8-4-8-8-4 8-4 4-8z" fill="#f472b6"/><circle cx="17" cy="79" r="5" fill="#f9a8d4"/><circle cx="83" cy="79" r="5" fill="#c084fc"/></svg>`,
    },
    {
        id: 'frame_circuit_gold',
        kind: 'frame',
        name: '金电路徽环',
        rarity: 'R',
        description: '荣耀金边搭配晶片纹路，黄金段位绝配。',
        accentColor: '#eab308',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46" stroke="#ca8a04" stroke-width="4.5"/><circle cx="50" cy="50" r="41" stroke="#fde047" stroke-width="1.8"/><polygon points="50,1 58,9 50,15 42,9" fill="#facc15" stroke="#fff" stroke-width="1"/><path d="M22 86h56" stroke="#fbbf24" stroke-width="3" stroke-linecap="round"/></svg>`,
    },
    {
        id: 'frame_frost_crystal',
        kind: 'frame',
        name: '冰晶菱花框',
        rarity: 'R',
        description: '冷冽青蓝冰晶切面，冷静沉着 AC 每道题。',
        accentColor: '#06b6d4',
        animated: false,
        cssClass: 'dtoj-dm-frame-r',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45" stroke="#0891b2" stroke-width="4"/><polygon points="50,2 56,11 50,18 44,11" fill="#67e8f9"/><polygon points="98,50 89,56 82,50 89,44" fill="#22d3ee"/><polygon points="2,50 11,44 18,50 11,56" fill="#22d3ee"/><polygon points="50,98 44,89 50,82 56,89" fill="#67e8f9"/></svg>`,
    },
    // SR (4, animated)
    {
        id: 'frame_nebula_flow',
        kind: 'frame',
        name: '星云流光环',
        rarity: 'SR',
        description: '深空紫与玫红星云流转微动效，钻石段位热门款。',
        accentColor: '#9333ea',
        animated: true,
        minTier: 'diamond',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46" stroke="#9333ea" stroke-width="4.5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="43" stroke="#e879f9" stroke-width="2.5" stroke-dasharray="16 10 4 10" stroke-linecap="round"/><polygon points="50,1 57,10 50,17 43,10" fill="#e879f9" stroke="#fff" stroke-width="1"/><circle cx="15" cy="22" r="3.5" fill="#fde047"/><circle cx="86" cy="76" r="4" fill="#c084fc"/></svg>`,
    },
    {
        id: 'frame_cyber_dragon',
        kind: 'frame',
        name: '赛博青龙环',
        rarity: 'SR',
        description: '霓虹青金能量环与龙鳞锋芒，自带流光脉冲。',
        accentColor: '#14b8a6',
        animated: true,
        minTier: 'diamond',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46" stroke="#0d9488" stroke-width="4.5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="42" stroke="#2dd4bf" stroke-width="2.5" stroke-dasharray="22 8"/><path d="M36 6L50 1L64 6L56 14H44L36 6Z" fill="#fbbf24" stroke="#fff" stroke-width="1"/><path d="M12 72L6 58L16 62Z M88 72L94 58L84 62Z" fill="#2dd4bf"/></svg>`,
    },
    {
        id: 'frame_aurora_crown',
        kind: 'frame',
        name: '极光皇冠框',
        rarity: 'SR',
        description: '星耀极光折射与顶端迷你皇冠，气场全开。',
        accentColor: '#ec4899',
        animated: true,
        minTier: 'star',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45" stroke="#db2777" stroke-width="4"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="42" stroke="#38bdf8" stroke-width="2" stroke-dasharray="14 12"/><path d="M35 14L40 3L50 10L60 3L65 14Z" fill="#fbbf24" stroke="#fff" stroke-width="1.2"/><circle cx="50" cy="94" r="4" fill="#f472b6"/></svg>`,
    },
    {
        id: 'frame_phoenix_ember',
        kind: 'frame',
        name: '炽羽星环',
        rarity: 'SR',
        description: '暖金火羽与紫电交织，越战越勇。',
        accentColor: '#f97316',
        animated: true,
        minTier: 'star',
        cssClass: 'dtoj-dm-frame-sr',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="45" stroke="#ea580c" stroke-width="4.5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="42" stroke="#fde047" stroke-width="2.2" stroke-dasharray="18 8 6 8"/><path d="M14 26C6 40 6 60 14 74" stroke="#fb923c" stroke-width="4" stroke-linecap="round"/><path d="M86 26C94 40 94 60 86 74" stroke="#fb923c" stroke-width="4" stroke-linecap="round"/><polygon points="50,1 56,11 50,16 44,11" fill="#fde047"/></svg>`,
    },
    // SSR (2, animated legendary)
    {
        id: 'frame_royal_amethyst',
        kind: 'frame',
        name: '王者神钻圣环',
        rarity: 'SSR',
        description: '紫钻王冠加冕 + 旋转星辉圣环，最强王者荣耀象征！',
        accentColor: '#fbbf24',
        animated: true,
        minTier: 'star',
        cssClass: 'dtoj-dm-frame-ssr',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="46" stroke="#9333ea" stroke-width="5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="43" stroke="#fbbf24" stroke-width="3" stroke-dasharray="20 8 6 8" stroke-linecap="round"/><path d="M32 15L38 2L50 11L62 2L68 15Z" fill="#fbbf24" stroke="#fff" stroke-width="1.2"/><polygon points="50,4 55,11 50,17 45,11" fill="#e879f9"/><path d="M24 88L50 97L76 88L50 91Z" fill="#f59e0b"/><circle cx="12" cy="24" r="3.5" fill="#fde047"/><circle cx="88" cy="24" r="3.5" fill="#fde047"/></svg>`,
    },
    {
        id: 'frame_cosmos_sovereign',
        kind: 'frame',
        name: '星河代码主宰',
        rarity: 'SSR',
        description: '传说级星河棱镜光环，双轨逆向星辰环绕全站闪耀！',
        accentColor: '#c084fc',
        animated: true,
        minTier: 'king',
        cssClass: 'dtoj-dm-frame-ssr',
        svgMarkup: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="47" stroke="#7e22ce" stroke-width="4.5"/><circle class="dtoj-dm-spin-slow" cx="50" cy="50" r="44" stroke="#e879f9" stroke-width="2.6" stroke-dasharray="16 6 4 6"/><circle class="dtoj-dm-spin-rev" cx="50" cy="50" r="40" stroke="#38bdf8" stroke-width="1.8" stroke-dasharray="10 10"/><polygon points="50,0 57,10 50,18 43,10" fill="#f5d0fe" stroke="#9333ea" stroke-width="1.2"/><path d="M8 50L15 44L15 56Z M92 50L85 44L85 56Z" fill="#fbbf24"/><polygon points="50,84 56,93 50,99 44,93" fill="#38bdf8"/></svg>`,
    },
];

export const DIAMOND_TITLES: readonly DiamondTitleItem[] = [
    // N (4)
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
    // R (4)
    {
        id: 'title_ac_striker',
        kind: 'title',
        name: '首杀收割者',
        rarity: 'R',
        description: '新题一出手，绿灯 AC 紧跟上。',
        textColor: '#0f766e',
        bgStyle: 'linear-gradient(135deg,#ccfbf1,#99f6e4)',
        borderColor: '#2dd4bf',
        icon: '⚡',
    },
    {
        id: 'title_zero_wa',
        kind: 'title',
        name: '零失误大师',
        rarity: 'R',
        description: '边界条件考虑周全，一发入魂！',
        textColor: '#1d4ed8',
        bgStyle: 'linear-gradient(135deg,#dbeafe,#c7d2fe)',
        borderColor: '#60a5fa',
        icon: '🎯',
    },
    {
        id: 'title_scratch_maker',
        kind: 'title',
        name: '创意积木师',
        rarity: 'R',
        description: '用 Scratch 积木搭出奇思妙想的小世界。',
        textColor: '#b45309',
        bgStyle: 'linear-gradient(135deg,#fef3c7,#fde68a)',
        borderColor: '#f59e0b',
        icon: '🧩',
    },
    {
        id: 'title_py_explorer',
        kind: 'title',
        name: '蟒蛇探险家',
        rarity: 'R',
        description: '简洁优雅的 Python 魔法运用自如。',
        textColor: '#0369a1',
        bgStyle: 'linear-gradient(135deg,#e0f2fe,#bae6fd)',
        borderColor: '#38bdf8',
        icon: '🐍',
    },
    // SR (4)
    {
        id: 'title_algo_alchemist',
        kind: 'title',
        name: '算法炼金师',
        rarity: 'SR',
        description: '化繁为简，将暴力点石成金为最优复杂度。',
        textColor: '#ffffff',
        bgStyle: 'linear-gradient(135deg,#7c3aed,#c026d3)',
        borderColor: '#e879f9',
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
        bgStyle: 'linear-gradient(135deg,#2563eb,#7c3aed)',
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
        bgStyle: 'linear-gradient(135deg,#0891b2,#6366f1)',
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
        bgStyle: 'linear-gradient(135deg,#db2777,#9333ea)',
        borderColor: '#f472b6',
        icon: '🌟',
        minTier: 'star',
    },
    // SSR (2)
    {
        id: 'title_qingshi_king',
        kind: 'title',
        name: '青石王者',
        rarity: 'SSR',
        description: '傲视群雄的月度王者，全站金色紫钻流光尊享！',
        textColor: '#fef08a',
        bgStyle: 'linear-gradient(135deg,#581c87,#9333ea 55%,#d97706)',
        borderColor: '#fbbf24',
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
        bgStyle: 'linear-gradient(135deg,#3b0764,#a21caf 50%,#f59e0b)',
        borderColor: '#fde047',
        icon: '💎',
        minTier: 'king',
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
        categoryLabel: 'Scratch',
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
        categoryLabel: 'C++',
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
        categoryLabel: 'Python',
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
        categoryLabel: 'C++',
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
        categoryLabel: 'C++',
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
        categoryLabel: 'Scratch',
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
        categoryLabel: 'Python',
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
        categoryLabel: 'Python',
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
        categoryLabel: 'C++',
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
        rarity: 'R',
        category: 'python',
        categoryLabel: 'Python',
        subtitle: 'key -> value 瞬间哈希',
        lore: '念出钥匙咒语，魔法书瞬间翻到对应页码，查重计数全靠它。',
        accentColor: '#16a34a',
        bgGradient: 'linear-gradient(135deg,#dcfce7,#bbf7d0)',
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
        categoryLabel: 'Scratch',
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
        minTier: 'diamond',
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
        minTier: 'diamond',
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
        minTier: 'diamond',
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
        categoryLabel: 'C++',
        subtitle: 'vector / set / priority_queue',
        lore: '掌管 C++ 标准模板库百宝箱，一行 sort 与优先队列省下百行手写代码。',
        accentColor: '#f97316',
        bgGradient: 'linear-gradient(135deg,#ea580c,#facc15)',
        minTier: 'diamond',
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
        minTier: 'star',
        svgMarkup: makeCardSvg('#065f46', '#34d399',
            `<line x1="60" y1="30" x2="38" y2="54" stroke="#a7f3d0" stroke-width="3"/><line x1="60" y1="30" x2="82" y2="54" stroke="#a7f3d0" stroke-width="3"/><line x1="38" y1="54" x2="26" y2="74" stroke="#a7f3d0" stroke-width="2.5"/><line x1="38" y1="54" x2="50" y2="74" stroke="#a7f3d0" stroke-width="2.5"/><circle cx="60" cy="30" r="9" fill="#fde047"/><circle cx="38" cy="54" r="7" fill="#ffffff"/><circle cx="82" cy="54" r="7" fill="#ffffff"/><circle cx="26" cy="74" r="5" fill="#6ee7b7"/><circle cx="50" cy="74" r="5" fill="#6ee7b7"/>`,
            'SEG TREE'),
    },
    {
        id: 'card_scratch_mecha',
        kind: 'card',
        name: '积木星际机甲',
        rarity: 'SR',
        category: 'scratch',
        categoryLabel: 'Scratch',
        subtitle: '自制积木 · 模块化大师',
        lore: '把复杂动画封装成自制积木块，像搭乐高一样拼出星际级大作！',
        accentColor: '#db2777',
        bgGradient: 'linear-gradient(135deg,#be185d,#a855f7)',
        minTier: 'star',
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
        minTier: 'star',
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
        minTier: 'star',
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
        categoryLabel: 'C++',
        subtitle: 'O2 全开 · 1ms 瞬杀',
        lore: '手握模板元编程圣剑，复杂度分析精准至毫秒，所过之处皆是满屏 AC！',
        accentColor: '#38bdf8',
        bgGradient: 'linear-gradient(135deg,#0f172a,#4f46e5 55%,#38bdf8)',
        minTier: 'king',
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
        minTier: 'king',
        svgMarkup: makeCardSvg('#881337', '#fbbf24',
            `<path d="M28 60Q44 26 74 44Q92 54 78 68Q54 80 28 60Z" fill="#fde047"/><path d="M76 52L94 38L90 66Z" fill="#f472b6"/><circle cx="44" cy="52" r="4" fill="#ffffff"/><circle cx="44" cy="52" r="2" fill="#0f172a"/><circle cx="30" cy="34" r="4" fill="#f5d0fe"/><circle cx="88" cy="28" r="3" fill="#fde047"/>`,
            'SSR KOI'),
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

/**
 * 全站通用紫钻装扮 CSS（头像框、个性称号、段位徽章、SR/SSR 微动效），
 * 供 dtoj_diamond.html / dtoj_rank.html / user_detail.html / dtoj_home.html 共享注入。
 */
export const DIAMOND_DECORATION_CSS = `
.dtoj-dm-gem-svg { display: inline-block; vertical-align: -0.15em; width: 1.15em; height: 1.15em; flex-shrink: 0; }
.dtoj-dm-avatar-wrap { position: relative; display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; flex-shrink: 0; }
.dtoj-dm-avatar-wrap > img, .dtoj-dm-avatar-wrap > .dtoj-dm-avatar-fallback { border-radius: 50%; display: block; width: 100%; height: 100%; object-fit: cover; }
.dtoj-dm-frame-overlay { position: absolute; inset: -14%; width: 128%; height: 128%; pointer-events: none; z-index: 2; display: flex; align-items: center; justify-content: center; }
.dtoj-dm-frame-overlay svg { width: 100%; height: 100%; overflow: visible; }
.dtoj-dm-frame-sr { filter: drop-shadow(0 0 6px rgba(168, 85, 247, 0.55)); }
.dtoj-dm-frame-ssr { filter: drop-shadow(0 0 8px rgba(251, 191, 36, 0.72)); }
.dtoj-dm-spin-slow { transform-origin: 50px 50px; animation: dtoj-dm-orbit 12s linear infinite; }
.dtoj-dm-spin-rev { transform-origin: 50px 50px; animation: dtoj-dm-orbit 16s linear infinite reverse; }
.dtoj-dm-tier-badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; line-height: 1.35; color: #fff; white-space: nowrap; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.14); }
.dtoj-dm-title-pill { display: inline-flex; align-items: center; gap: 3px; padding: 1px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; line-height: 1.4; border: 1px solid transparent; white-space: nowrap; }
.dtoj-dm-title-pill.dtoj-dm-rarity-ssr { box-shadow: 0 0 10px rgba(251, 191, 36, 0.45); animation: dtoj-dm-shimmer 3.2s ease-in-out infinite; }
.dtoj-dm-title-pill.dtoj-dm-rarity-sr { box-shadow: 0 2px 8px rgba(147, 51, 234, 0.3); }
@keyframes dtoj-dm-orbit { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes dtoj-dm-shimmer { 0%, 100% { filter: brightness(1); } 50% { filter: brightness(1.16); } }
@media (prefers-reduced-motion: reduce) {
  .dtoj-dm-spin-slow, .dtoj-dm-spin-rev, .dtoj-dm-title-pill.dtoj-dm-rarity-ssr { animation: none !important; }
}
`.trim();
