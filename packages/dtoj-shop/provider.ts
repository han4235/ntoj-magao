import crypto from 'node:crypto';
import { Context, db, DomainModel } from 'hydrooj';
import { loadShopConfig, type ShopConfig, type ShopProviderConfig } from './config';
import { clearUnpinnedApiItems, type ShopPlatform, upsertApiItems } from './store';

export interface ProviderItem {
    externalId: string;
    platform: ShopPlatform;
    title: string;
    price: number;
    sales: number;
    image: string;
    link: string;
    category: string;
    couponUrl?: string;
    couponAmount?: number;
}

export interface FetchHotItemsParams {
    keyword: string;
    minPrice: number;
    maxPrice: number;
    limit: number;
}

export interface ShopProductProvider {
    readonly platform: ShopPlatform;
    fetchHotItems(params: FetchHotItemsParams): Promise<ProviderItem[]>;
}

const FETCH_TIMEOUT_MS = 8000;
const SYNC_CHECK_INTERVAL_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_MAX_ITEMS_PER_CATEGORY = 8;
const UNLIMITED_FETCH_LIMIT = 400;

const BOOK_BLOCK_RE = /(教辅|练习册|同步练习|口算|应用题|试卷|测试卷|真题卷|黄冈|五三|53天天练|必刷题|实验班|学霸笔记|字帖|描红|控笔|练字|教材全解|课堂笔记|寒假作业|暑假作业|默写|0到3岁|0-3岁|1-3岁|0-6岁|2-4岁|3-6岁|一岁|二岁|三岁|早教|蒙氏|启蒙绘本|幼儿美绘本|点读版|撕不烂|翻翻书|洞洞书|触摸书|认知卡|识字卡|宝宝|婴幼儿|婴儿|新生儿|幼儿园小班|学前班|DeepSeek|ChatGPT|AI绘画|零基础学AI|少年学AI|从入门到精通|Python编程|C\+\+|Java编程|C语言|算法竞赛|编程入门|考公|公务员|考研|雅思|托福|四六级|会计|注会|法考|一建|二建|驾考|炒股|理财|股票|基金|职场|情商|口才|人性的弱点|鬼谷子|厚黑学|成功学|狼道|羊皮卷|赚钱|副业|耽美|腐漫|霸总|总裁|甜宠|言情|后宫|恐怖|惊悚|灵异|鬼故事|成人|18禁)/i;

const TOY_BLOCK_RE = /(非卖品|不可售|仅展示|空盒|展示盒|亚克力展示|防尘罩|保护套|保护壳|娃衣|手机壳|贴膜|数据线|充电宝|保温杯|水杯|马克杯|水壶|吸管杯|毛巾|浴巾|袜子|拖鞋|睡衣|短袖|T恤|卫衣|书包|雨伞|抱枕套|被套|床单|新生儿|婴幼儿|婴儿|宝宝|摇铃|牙胶|爬行垫|学步|奶瓶|健身架|0到3岁|0-3岁|1-3岁)/i;

const TOY_CATEGORY_QUERIES = [
    // 顶流潮玩 IP 盲盒 / 公仔
    '泡泡玛特盲盒',
    '吉伊卡哇公仔',
    '蜡笔小新盲盒',
    '三丽鸥公仔',
    '名创优品公仔',
    '宝可梦手办',
    // 大牌拼装 & 科技益智
    '乐高积木',
    '我的世界积木',
    '布鲁可积木人',
    '高达拼装模型',
    '计客华容道',
    '若客3D拼装',
    '磁力魔方',
    // 桌游 & 学生爆款卡牌 / 解压 / 手账
    '三国杀桌游',
    '小马宝莉卡游',
    '蛋仔派对盲盒',
    '捏捏乐解压',
    '咕卡手账',
];

function applyToySalesFloor(items: ProviderItem[], minSales = 50): ProviderItem[] {
    const hot = items.filter((it) => it.sales >= minSales);
    if (hot.length) return hot;
    const warm = items.filter((it) => it.sales >= 10);
    return warm.length ? warm : items;
}

const BOOK_CATEGORY_QUERIES = [
    // 近代名家经典小说与散文
    '鲁迅散文小说',
    '骆驼祥子老舍',
    '巴金家春秋',
    '边城沈从文',
    '围城钱钟书',
    '城南旧事呼兰河传',
    // 现当代与近几年热销名家小说
    '平凡的世界路遥',
    '活着余华',
    '我与地坛史铁生',
    '草房子曹文轩',
    '长安的荔枝马伯庸',
    '我的阿勒泰李娟',
    '人世间梁晓声',
    '人生海海麦家',
    // 中小学必读、中外典籍、科普、杂志、科幻、动漫
    '小学必读课外书',
    '初中必读名著',
    '四大名著',
    '世界名著',
    '青少年科普百科',
    '意林读者杂志',
    '三体科幻小说',
    '半小时漫画',
];

const BOOK_SET_RE = /(全套|全集|套装|三部曲|合订本|合集|礼盒|全[2-9]册|全[1-9]\d册|[2-9]册装|[1-9]\d册装|上下册|共[2-9]册)/;
const BOOK_KNOWN_TITLES = [
    '朝花夕拾', '呐喊', '彷徨', '阿q正传', '狂人日记', '骆驼祥子', '四世同堂', '茶馆',
    '家春秋', '激流三部曲', '边城', '围城', '呼兰河传', '城南旧事', '俗世奇人',
    '平凡的世界', '活着', '许三观卖血记', '文城', '我与地坛', '草房子', '青铜葵花', '人间草木',
    '长安的荔枝', '太白金星有点烦', '两京十五日', '我的阿勒泰', '人世间', '人生海海',
    '三体', '流浪地球', '四大名著', '西游记', '红楼梦', '三国演义', '水浒传', '史记', '古文观止',
    '红星照耀中国', '红岩', '钢铁是怎样炼成的', '海底两万里', '昆虫记', '鲁滨逊漂流记',
    '小王子', '哈利波特', '百年孤独', '福尔摩斯', '傲慢与偏见', '简爱', '老人与海',
    '巴黎圣母院', '悲惨世界', '安徒生童话', '格林童话', '伊索寓言', '十万个为什么',
    '半小时漫画', '如果历史是一群喵', '米小圈', '读者', '意林', '青年文摘', '博物', '好奇号', '万物',
];
const BOOK_NOISE_RE = /(官方正版|当当网|当当|新华书店|正版书籍|正版原著|正版书|正版|现货|包邮|完整版|无删减|精装版|平装版|精装|平装|硬壳|珍藏版|典藏版|青少版|青少年版|彩绘版|注音版|小学生|初中生|中学生|青少年|儿童|七年级|八年级|九年级|一年级|二年级|三年级|四年级|五年级|六年级|初一|初二|初三|上册|下册|必读|课外书|课外阅读|老师推荐|阅读推荐|人教版|部编版|人民文学出版社|人民教育出版社|作家出版社|202[4-9]新版|202[4-9]年|202[4-9]|新版|抖音同款|热销|畅销书|经典|原著|文学|小说|散文|作品集|全集|套装|原版|中文版|电影|电视剧|印签版|随机)/g;

export function getBookDedupKey(title: string): string {
    const raw = String(title || '').trim();
    if (!raw) return '';
    const pack = BOOK_SET_RE.test(raw) ? 'set' : 'single';
    const lower = raw.toLowerCase();

    const bracketMatch = raw.match(/《([^》]{2,20})》/);
    if (bracketMatch && bracketMatch[1]) {
        const core = bracketMatch[1].toLowerCase().replace(/[\s·\-_:：,，。!！?？/\\]+/g, '');
        if (core.length >= 2) return `book:${pack}:${core}`;
    }

    const matchedKnown: string[] = [];
    for (const known of BOOK_KNOWN_TITLES) {
        if (lower.includes(known)) {
            matchedKnown.push(known);
            if (matchedKnown.length >= 2) break;
        }
    }
    if (matchedKnown.length) {
        matchedKnown.sort();
        return `book:${pack}:${matchedKnown.join('+')}`;
    }

    const cleaned = lower
        .replace(/【[^】]*】/g, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/（[^）]*）/g, ' ')
        .replace(/\([^)]*\)/g, ' ')
        .replace(BOOK_NOISE_RE, ' ')
        .replace(/[^\u4e00-\u9fa5a-z0-9]+/g, '');
    const fallback = cleaned.slice(0, 10) || lower.replace(/[^\u4e00-\u9fa5a-z0-9]+/g, '').slice(0, 12);
    return fallback ? `book:${pack}:${fallback}` : '';
}

const GENERAL_PROMO_NOISE_RE = /(官方旗舰店|旗舰店|官方正版|官方正品|官方授权|品牌直营|京东自营|自营|正品保障|正品|正版|现货速发|现货|包邮|顺丰包邮|秒杀|热销|爆款|必薅|抖音同款|网红同款|明星同款|百亿补贴|限时特价|限时|特价|清仓|立减|满减|券后|买一送一|拍一发二|202[4-9]新款|202[4-9]新版|202[4-9]新品|新品上市|热卖|推荐|好物)/g;

function normalizeImageDedupKey(image?: string): string {
    const raw = String(image || '').trim();
    if (!raw) return '';
    const cleaned = raw
        .replace(/^https?:\/\//i, '')
        .split('?')[0]
        .replace(/_\d+x\d+[^/]*$/i, '')
        .replace(/\.(jpg|jpeg|png|webp|avif)$/i, '')
        .toLowerCase();
    return cleaned ? `img:${cleaned}` : '';
}

function getGeneralTitleDedupKey(title: string): string {
    const raw = String(title || '').trim();
    if (!raw) return '';
    const cleaned = raw
        .toLowerCase()
        .replace(/【[^】]*】/g, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(GENERAL_PROMO_NOISE_RE, ' ')
        .replace(/[^\u4e00-\u9fa5a-z0-9]+/g, '');
    return cleaned.length >= 4 ? `title:${cleaned}` : '';
}

export function getItemDedupKeys(title: string, image?: string, category?: string): string[] {
    const keys: string[] = [];
    const imgKey = normalizeImageDedupKey(image);
    if (imgKey) keys.push(imgKey);
    if (category === '图书读物') {
        const bookKey = getBookDedupKey(title);
        if (bookKey) keys.push(bookKey);
    } else {
        const titleKey = getGeneralTitleDedupKey(title);
        if (titleKey) keys.push(titleKey);
    }
    return keys;
}

function dedupeItemsKeepCheapest(items: ProviderItem[], category?: string): ProviderItem[] {
    if (items.length <= 1) return items;
    const keyToGroup = new Map<string, number>();
    const groups: { item: ProviderItem; idx: number; keys: string[] }[] = [];

    items.forEach((item, idx) => {
        const keys = getItemDedupKeys(item.title, item.image, category || item.category);
        let groupIdx = -1;
        for (const k of keys) {
            const found = keyToGroup.get(k);
            if (found !== undefined) {
                groupIdx = found;
                break;
            }
        }
        if (groupIdx === -1) {
            groupIdx = groups.length;
            groups.push({ item, idx, keys });
            for (const k of keys) keyToGroup.set(k, groupIdx);
            return;
        }
        const entry = groups[groupIdx];
        for (const k of keys) keyToGroup.set(k, groupIdx);
        const isBetter = item.price < entry.item.price
            || (item.price === entry.item.price && item.sales > entry.item.sales);
        if (isBetter) {
            entry.item = item;
        }
    });

    return groups
        .sort((a, b) => a.idx - b.idx)
        .map((entry) => entry.item);
}

async function runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
    if (!items.length) return;
    let cursor = 0;
    const count = Math.min(Math.max(1, concurrency), items.length);
    await Promise.all(Array.from({ length: count }, async () => {
        while (cursor < items.length) {
            const idx = cursor++;
            // eslint-disable-next-line no-await-in-loop
            await worker(items[idx], idx);
        }
    }));
}

const K12_BLACKLIST_RE = /(电饭煲|电饭锅|空气炸锅|炒锅|平底锅|油烟机|洗衣机|冰箱|空调|扫地|拖把|微波炉|破壁机|电热水壶|烧水壶|养生壶|插座|插线板|排插|内衣|秋衣|秋裤|保暖衣|文胸|内裤|袜子|拖鞋|睡衣|丝袜|女鞋|男鞋|中老年|送长辈|奶粉|纸尿裤|尿不湿|拉拉裤|新生儿|婴幼儿|婴儿|宝宝|满月|连体衣|哈衣|爬服|奶瓶|安抚奶嘴|卫生巾|护垫|烟|酒|茅台|白酒|啤酒|红酒|医药|保健品|褪黑素|钙片|鱼油|洗洁精|洗衣液|柔顺剂|洗发水|沐浴露|牙膏|抽纸|卷纸|卫生纸|垃圾袋|猫粮|狗粮|猫砂|宠物|生鲜|猪肉|牛肉|鸡蛋|大米|食用油|酱油|蚝油|调料|燕麦片|麦片|机油|轮胎|汽车|监控|摄像头)/i;

const BLOCKED_CID1_NAMES = new Set<string>([
    '母婴', '家用电器', '厨具', '粮油调味', '生鲜', '水饮冲调', '传统滋补',
    '营养保健', '医药', '医疗保健', '个人护理', '美妆护肤', '家庭清洁/纸品',
    '宠物生活', '宠物健康', '汽车用品', '摩托车/电动车', '家装建材', '家具',
    '服饰内衣', '鞋靴', '农资园艺', '工业品', '五金/工具', '酒类',
    '二手商品', '本地生活/旅游出行',
]);

const STANDARD_CHANNELS: Record<string, number[]> = {
    外设数码: [24, 23, 109, 22, 41],
    图书读物: [30, 31, 129, 153, 210, 22],
    文具水杯: [40, 109, 315, 22, 238, 15, 32],
    益智潮玩: [26, 22, 32, 33, 41],
    运动户外: [22, 33, 41, 1, 108, 153],
    休闲零食: [4, 1, 10, 33, 315, 25],
};

const CUSTOM_KEYWORD_CHANNELS = [24, 23, 26, 30, 40, 109, 315, 4, 22, 33];

const CUSTOM_SYNONYMS: Record<string, string[]> = {
    机械键盘: ['机械键盘', '键盘'],
    电竞鼠标: ['电竞鼠标', '游戏鼠标', '无线鼠标'],
    蓝牙耳机: ['蓝牙耳机', '耳机', '耳麦'],
    护眼台灯: ['护眼台灯', '护眼灯', '台灯'],
    拼装积木: ['拼装积木', '积木', '乐高'],
    盲盒手办: ['盲盒', '手办', '潮玩'],
    磁力魔方: ['磁力魔方', '魔方'],
    保温水杯: ['保温杯', '保温水杯', '水杯'],
    护脊书包: ['护脊书包', '书包', '双肩包'],
    零食大礼包: ['零食大礼包', '零食礼盒'],
};

const STATIONERY_CUP_WHITELIST_CID1 = new Set<string>(['生活日用', '灯饰照明', '箱包皮具', '厨具']);

function getChannelsForCategory(keyword: string): number[] {
    const kw = keyword.trim();
    return STANDARD_CHANNELS[kw] || CUSTOM_KEYWORD_CHANNELS;
}

function matchesJdTaxonomy(keyword: string, row: any): boolean {
    const kw = keyword.trim();
    if (!kw || !row || typeof row !== 'object') return false;
    if (isBlacklistedRow(row)) return false;

    const cid1 = String(row.categoryInfo?.cid1Name || '').trim();
    const cid2 = String(row.categoryInfo?.cid2Name || '').trim();
    const cid3 = String(row.categoryInfo?.cid3Name || '').trim();
    const skuName = String(row.skuName || '').trim();
    const brandName = String(row.brandName || '').trim();
    const cid23 = `${cid2} ${cid3}`;
    const titleAndCid = `${skuName} ${cid2} ${cid3}`;

    if (kw === '外设数码') {
        if (BLOCKED_CID1_NAMES.has(cid1)) return false;
        if (/办公用纸|打印纸|打印|硒鼓|墨盒|监控|摄像头|安防|摄像机|插座|插线板|路由器/.test(titleAndCid)) {
            return false;
        }
        if (cid1 === '数码') return true;
        if (cid1 === '电脑、办公' && /外设产品|游戏设备|电脑配件|电脑整机/.test(cid2)) return true;
        if (cid1 === '手机通讯' && /手机配件/.test(cid2) && /耳机|耳麦|充电宝|移动电源|音箱|音响|蓝牙|u盘|存储卡/i.test(skuName)) {
            return true;
        }
        return false;
    }

    if (kw === '图书读物') {
        if (cid1 !== '图书') return false;
        return !BOOK_BLOCK_RE.test(titleAndCid);
    }

    if (kw === '文具水杯') {
        if (cid1 === '文教文化用品') {
            return !/打印纸|复印纸|办公用纸|收银纸|热敏纸|点钞机|碎纸机/.test(titleAndCid);
        }
        if (cid1 === '电脑、办公' || cid1 === '数码' || cid1 === '图书') return false;
        if (BLOCKED_CID1_NAMES.has(cid1) && !STATIONERY_CUP_WHITELIST_CID1.has(cid1)) return false;
        if (cid1 === '厨具' && !/保温杯|水杯|水壶|水具|塑料杯|吸管杯/.test(cid23)) return false;
        if (/酒具|一次|电热水壶|烧水壶|养生壶|茶具|咖啡|吊灯|吸顶灯|浴霸/.test(titleAndCid)) return false;
        return /保温杯|水杯|水壶|水具|塑料杯|吸管杯|书包|双肩包|台灯|护眼灯/.test(cid23);
    }

    if (kw === '益智潮玩') {
        if (cid1 === '母婴' || BLOCKED_CID1_NAMES.has(cid1)) return false;
        if (TOY_BLOCK_RE.test(titleAndCid)) return false;
        if (cid1 === '玩具乐器') return true;
        return /潮玩|盲盒|手办|动漫周边|桌游|魔方|积木|拼装模型|毛绒|公仔|玩偶|咕卡|手账|手帐|手工|DIY|贴纸|三丽鸥|库洛米|泡泡玛特|吉伊卡哇|卡游|宝可梦|蛋仔|捏捏乐/i.test(titleAndCid);
    }

    if (kw === '运动户外') {
        if (cid1 !== '运动户外') return false;
        return !/(运动服饰|户外服饰|户外鞋服|鞋靴|内衣|女鞋|男鞋|运动鞋|跑鞋|板鞋|拖鞋|凉鞋|T恤|短袖|长袖|半袖|速干衣|速干裤|运动裤|休闲裤|长裤|短裤|卫衣|外套|夹克|风衣|冲锋衣|防晒衣|防晒服|皮肤衣|羽绒服|抓绒衣|棉服|背心|马甲|上衣|裤子|男裤|女裤|裙子|运动套装|健身服|瑜伽服|球衣|泳衣|泳裤|运动内衣|袜)/i.test(titleAndCid);
    }

    if (kw === '休闲零食') {
        if (cid1 !== '休闲食品') return false;
        return !/中老年|送长辈|燕麦|代餐|酒|槟榔/.test(titleAndCid);
    }

    // Custom non-standard keyword: strict exact match only, zero macro-group fallback
    if (BLOCKED_CID1_NAMES.has(cid1)) return false;
    const kwLower = kw.toLowerCase();
    const matchers = CUSTOM_SYNONYMS[kw] || CUSTOM_SYNONYMS[kwLower] || [kwLower];
    const target = `${skuName} ${brandName} ${cid2} ${cid3}`.toLowerCase();
    return matchers.some((m) => target.includes(m.toLowerCase()));
}

function buildRowHaystack(row: any): string {
    return [
        row?.skuName,
        row?.dtitle,
        row?.title,
        row?.brandName,
        row?.categoryInfo?.cid1Name,
        row?.categoryInfo?.cid2Name,
        row?.categoryInfo?.cid3Name,
    ].filter(Boolean).join(' ').toLowerCase();
}

export function isBlacklistedText(text: string, category?: string): boolean {
    const s = String(text || '');
    if (K12_BLACKLIST_RE.test(s)) return true;
    if (category === '图书读物' && BOOK_BLOCK_RE.test(s)) return true;
    if (category === '益智潮玩' && TOY_BLOCK_RE.test(s)) return true;
    return false;
}

function isBlacklistedRow(row: any): boolean {
    return isBlacklistedText(buildRowHaystack(row));
}

let productSyncTimer: NodeJS.Timeout | null = null;

function md5Upper(input: string): string {
    return crypto.createHash('md5').update(input, 'utf8').digest('hex').toUpperCase();
}

function normalizeImageUrl(raw: unknown): string {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    if (s.startsWith('//')) return `https:${s}`;
    return /^https?:\/\//i.test(s) ? s : '';
}

function normalizeLinkUrl(raw: unknown): string {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    if (s.startsWith('//')) return `https:${s}`;
    return /^https?:\/\//i.test(s) ? s : '';
}

async function fetchJsonWithTimeout(url: string, init?: RequestInit): Promise<any> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const res = await fetch(url, { ...init, signal: controller.signal });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        return await res.json();
    } catch (err: any) {
        if (err?.name === 'AbortError') {
            throw new Error(`请求超时（>${FETCH_TIMEOUT_MS / 1000}s）`);
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

function extractJdExternalId(row: any): string {
    const skuId = String(row?.skuId ?? '').trim();
    if (/^\d+$/.test(skuId)) return skuId;
    const name = String(row?.skuName || '').trim();
    if (!name) return '';
    const img = normalizeImageUrl(row?.imageInfo?.imageList?.[0]?.url || row?.imageInfo?.whiteImage)
        .replace(/^https?:\/\//i, '');
    return `jd_${md5Upper(`${name}|${img}`).slice(0, 24)}`;
}

function mapJdGoodsRows(list: any[], params: FetchHotItemsParams): ProviderItem[] {
    const items: ProviderItem[] = [];
    for (const row of list) {
        if (!row || typeof row !== 'object') continue;
        if (isBlacklistedRow(row)) continue;
        const externalId = extractJdExternalId(row);
        const title = String(row.skuName || '').trim();
        const price = Number(row.priceInfo?.lowestCouponPrice ?? row.priceInfo?.lowestPrice ?? row.priceInfo?.price ?? NaN);
        const sales = Math.max(0, Math.floor(Number(row.inOrderCount30Days ?? 0) || 0));
        const image = normalizeImageUrl(row.imageInfo?.imageList?.[0]?.url || row.imageInfo?.whiteImage);
        const rawUrl = row.materialUrl ? (String(row.materialUrl).startsWith('http') ? row.materialUrl : `https://${row.materialUrl}`) : '';
        const link = normalizeLinkUrl(rawUrl || (row.skuId ? `https://item.jd.com/${encodeURIComponent(String(row.skuId))}.html` : ''));
        if (!externalId || !title || !image || !link || !Number.isFinite(price)) continue;
        if (price < params.minPrice || price > params.maxPrice) continue;
        const coupons = Array.isArray(row.couponInfo?.couponList) ? row.couponInfo.couponList : [];
        const bestCoupon = coupons.find((c: any) => c?.isBest === 1 && c?.link) || coupons.find((c: any) => c?.link);
        const couponUrl = bestCoupon?.link ? normalizeLinkUrl(String(bestCoupon.link)) : '';
        const couponAmount = Number(bestCoupon?.discount ?? 0) || 0;
        items.push({
            externalId,
            platform: 'jd',
            title,
            price: Math.round(price * 100) / 100,
            sales,
            image,
            link,
            category: params.keyword,
            ...(couponUrl ? { couponUrl } : {}),
            ...(couponAmount > 0 ? { couponAmount } : {}),
        });
    }
    return items;
}

export class JdUnionProvider implements ShopProductProvider {
    readonly platform: ShopPlatform = 'jd';
    private goodsQueryForbidden = false;
    private jingfenCache = new Map<number, any[]>();
    private jingfenChannelErrors = new Map<number, string>();

    constructor(
        private readonly appKey: string,
        private readonly appSecret: string,
        private readonly pid?: string,
    ) {}

    private sign(params: Record<string, string>): string {
        const concat = Object.keys(params)
            .sort()
            .map((k) => `${k}${params[k]}`)
            .join('');
        return md5Upper(`${this.appSecret}${concat}${this.appSecret}`);
    }

    private formatTimestamp(date: Date): string {
        const pad = (n: number) => String(n).padStart(2, '0');
        const utc8 = new Date(date.getTime() + 8 * 3600 * 1000);
        return `${utc8.getUTCFullYear()}-${pad(utc8.getUTCMonth() + 1)}-${pad(utc8.getUTCDate())} `
            + `${pad(utc8.getUTCHours())}:${pad(utc8.getUTCMinutes())}:${pad(utc8.getUTCSeconds())}`;
    }

    private async callJdApi(method: string, payload: Record<string, unknown>, respKey: string): Promise<any> {
        const sysParams: Record<string, string> = {
            method,
            app_key: this.appKey,
            timestamp: this.formatTimestamp(new Date()),
            format: 'json',
            v: '1.0',
            sign_method: 'md5',
            '360buy_param_json': JSON.stringify(payload),
        };
        sysParams.sign = this.sign(sysParams);

        const body = new URLSearchParams(sysParams).toString();
        const json = await fetchJsonWithTimeout('https://api.jd.com/routerjson', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
        });

        if (json?.error_response) {
            throw new Error(`京东联盟接口返回错误：${json.error_response.zh_desc || json.error_response.en_desc || '未知错误'}`);
        }
        const respRaw = json?.[respKey]?.queryResult;
        return typeof respRaw === 'string' ? JSON.parse(respRaw) : respRaw;
    }

    private extractExternalId(row: any): string {
        return extractJdExternalId(row);
    }

    private mapRows(list: any[], params: FetchHotItemsParams): ProviderItem[] {
        return mapJdGoodsRows(list, params);
    }

    private async fetchJingfenChannel(eliteId: number): Promise<any[]> {
        const cached = this.jingfenCache.get(eliteId);
        if (cached) return cached;
        const all: any[] = [];
        const pageSize = 50;
        for (let pageIndex = 1; pageIndex <= 10; pageIndex++) {
            try {
                // eslint-disable-next-line no-await-in-loop
                const parsed = await this.callJdApi(
                    'jd.union.open.goods.jingfen.query',
                    { goodsReq: { eliteId, pageIndex, pageSize, sortName: 'inOrderCount30Days', sort: 'desc' } },
                    'jd_union_open_goods_jingfen_query_responce',
                );
                if (parsed?.code !== 200) {
                    if (pageIndex === 1) {
                        this.jingfenChannelErrors.set(
                            eliteId,
                            `京东京粉频道(${eliteId})查询失败：${parsed?.message || `code=${parsed?.code}`}`,
                        );
                    }
                    break;
                }
                const rows = Array.isArray(parsed?.data) ? parsed.data : [];
                if (!rows.length) break;
                all.push(...rows);
                if (rows.length < pageSize) break;
            } catch (err: any) {
                if (pageIndex === 1) {
                    this.jingfenChannelErrors.set(
                        eliteId,
                        `京东京粉频道(${eliteId})请求失败：${err?.message || String(err)}`,
                    );
                }
                break;
            }
        }
        this.jingfenCache.set(eliteId, all);
        return all;
    }

    async prefetchChannels(eliteIds: number[], concurrency = 4): Promise<void> {
        const queue = Array.from(new Set(eliteIds)).filter((id) => !this.jingfenCache.has(id));
        if (!queue.length) return;
        const workerCount = Math.min(Math.max(1, concurrency), queue.length);
        let cursor = 0;
        const workers = Array.from({ length: workerCount }, async () => {
            while (cursor < queue.length) {
                const eliteId = queue[cursor++];
                // eslint-disable-next-line no-await-in-loop
                await this.fetchJingfenChannel(eliteId);
            }
        });
        await Promise.all(workers);
    }

    private async fetchViaJingfen(params: FetchHotItemsParams): Promise<ProviderItem[]> {
        const eliteIds = getChannelsForCategory(params.keyword);
        const seen = new Set<string>();
        const matchedRows: any[] = [];
        let failedChannels = 0;
        let firstError = '';

        for (const eliteId of eliteIds) {
            // eslint-disable-next-line no-await-in-loop
            const rows = await this.fetchJingfenChannel(eliteId);
            if (!rows.length && this.jingfenChannelErrors.has(eliteId)) {
                failedChannels++;
                if (!firstError) firstError = this.jingfenChannelErrors.get(eliteId) || '';
            }
            for (const row of rows) {
                const skuId = this.extractExternalId(row);
                if (!skuId || seen.has(skuId)) continue;
                seen.add(skuId);

                if (matchesJdTaxonomy(params.keyword, row)) {
                    matchedRows.push(row);
                }
            }
        }

        if (failedChannels === eliteIds.length && firstError) {
            throw new Error(firstError);
        }

        return this.mapRows(matchedRows, params)
            .sort((a, b) => b.sales - a.sales)
            .slice(0, params.limit);
    }

    async fetchHotItems(params: FetchHotItemsParams): Promise<ProviderItem[]> {
        if (!this.appKey || !this.appSecret) {
            throw new Error('京东联盟凭据未配置（缺少 appKey 或 appSecret）');
        }

        if (!this.goodsQueryForbidden) {
            const pageSize = 30;
            const maxPages = Math.min(Math.max(Math.ceil(params.limit / pageSize) + 1, 1), 10);
            const allRows: any[] = [];
            for (let pageIndex = 1; pageIndex <= maxPages; pageIndex++) {
                const reqPayload: Record<string, unknown> = {
                    goodsReqDTO: {
                        keyword: params.keyword,
                        pricefrom: params.minPrice,
                        priceto: params.maxPrice,
                        sortName: 'inOrderCount30Days',
                        sort: 'desc',
                        pageIndex,
                        pageSize,
                        ...(this.pid ? { pid: this.pid } : {}),
                    },
                };
                // eslint-disable-next-line no-await-in-loop
                const parsed = await this.callJdApi(
                    'jd.union.open.goods.query',
                    reqPayload,
                    'jd_union_open_goods_query_responce',
                );
                if (parsed?.code === 200) {
                    const list = Array.isArray(parsed?.data) ? parsed.data : [];
                    if (!list.length) break;
                    allRows.push(...list);
                    if (allRows.length >= params.limit * 2 || list.length < pageSize) break;
                    continue;
                }
                if (parsed?.code === 403 || String(parsed?.message || '').includes('无访问权限')) {
                    this.goodsQueryForbidden = true;
                    break;
                }
                if (pageIndex === 1) {
                    throw new Error(`京东联盟查询失败：${parsed?.message || `code=${parsed?.code}`}`);
                }
                break;
            }
            if (!this.goodsQueryForbidden) {
                return this.mapRows(allRows, params)
                    .sort((a, b) => b.sales - a.sales)
                    .slice(0, params.limit);
            }
        }

        return this.fetchViaJingfen(params);
    }
}

const DIGITAL_CATEGORY_QUERIES = [
    '机械键盘', '无线鼠标', '游戏鼠标', '蓝牙耳机', '头戴式耳机',
    '护眼台灯', 'U盘', '充电宝', '蓝牙音箱', '键盘鼠标垫',
    '科学计算器', '运动手环', '电子手表', '耳机支架',
];

const STATIONERY_CATEGORY_QUERIES = [
    '学生文具礼盒', '中性笔', '钢笔', '大容量笔袋', '保温杯',
    '学生水杯', '运动水壶', '护脊书包', '修正带', '荧光笔',
    '笔记本礼盒', '电动削笔机', '桌面收纳盒', '书立支架',
];

const SPORTS_CATEGORY_QUERIES = [
    '中考跳绳', '篮球', '羽毛球拍', '乒乓球拍', '足球',
    '排球', '滑板', '握力器', '拉力器', '护腕护膝',
    '羽毛球', '运动水壶', '健身弹力带', '飞盘',
];

const SNACK_CATEGORY_QUERIES = [
    '零食大礼包', '薯片', '魔芋爽', '曲奇饼干', '每日坚果',
    '牛肉干', '肉松饼', '海苔脆', '冻干草莓', '巧克力',
    '果冻布丁', '辣条', '膨化零食', '芒果干', '锅巴', '旺旺大礼包',
];

const ZHETAOKE_CATEGORY_QUERIES: Record<string, string[]> = {
    外设数码: DIGITAL_CATEGORY_QUERIES,
    图书读物: BOOK_CATEGORY_QUERIES,
    文具水杯: STATIONERY_CATEGORY_QUERIES,
    益智潮玩: TOY_CATEGORY_QUERIES,
    运动户外: SPORTS_CATEGORY_QUERIES,
    休闲零食: SNACK_CATEGORY_QUERIES,
};

export class ZhetaokeJdProvider implements ShopProductProvider {
    readonly platform: ShopPlatform = 'jd';

    constructor(
        private readonly appKey: string,
        private readonly unionId?: string,
    ) {}

    async fetchHotItems(params: FetchHotItemsParams): Promise<ProviderItem[]> {
        if (!this.appKey) {
            throw new Error('折淘客凭据未配置（缺少 AppKey）');
        }
        if (!this.unionId) {
            throw new Error('折淘客凭据未配置（缺少京东联盟 ID / unionId）');
        }

        const kw = params.keyword.trim();
        const searchKeywords = ZHETAOKE_CATEGORY_QUERIES[kw] || [kw];
        const filterByTaxonomy = Boolean(ZHETAOKE_CATEGORY_QUERIES[kw]);
        const pageSize = searchKeywords.length > 10 ? 20 : 30;
        const maxPages = searchKeywords.length > 1
            ? Math.min(Math.max(Math.ceil(params.limit / Math.max(1, searchKeywords.length * pageSize)) + 1, 2), 3)
            : Math.min(Math.max(Math.ceil(params.limit / pageSize), 1), 10);
        const rawBuckets: ProviderItem[][] = new Array(searchKeywords.length);
        const seen = new Set<string>();

        await runWithConcurrency(searchKeywords, 4, async (searchKw, idx) => {
            const kwRows: any[] = [];
            for (let pageIndex = 1; pageIndex <= maxPages; pageIndex++) {
                const qs = new URLSearchParams({
                    appkey: this.appKey,
                    unionId: this.unionId!,
                    keyword: searchKw,
                    pricefrom: String(params.minPrice),
                    priceto: String(params.maxPrice),
                    sortName: 'inOrderCount30Days',
                    sort: 'desc',
                    pageIndex: String(pageIndex),
                    pageSize: String(pageSize),
                }).toString();

                // eslint-disable-next-line no-await-in-loop
                const json = await fetchJsonWithTimeout(
                    `http://api.zhetaoke.com:20000/api/open_jing_union_open_goods_query.ashx?${qs}`,
                );

                if (json?.status !== undefined && Number(json.status) !== 200) {
                    throw new Error(`折淘客接口错误：${json.content || `status=${json.status}`}`);
                }

                const resp = json?.jd_union_open_goods_query_response || json?.jd_union_open_goods_query_responce;
                if (resp?.code !== undefined && String(resp.code) !== '0') {
                    throw new Error(`折淘客京东查询错误：${resp.msg || resp.message || `code=${resp.code}`}`);
                }
                const rawResult = resp?.result ?? resp?.queryResult;
                if (!rawResult) {
                    if (pageIndex === 1 && searchKeywords.length === 1) {
                        throw new Error('折淘客接口返回格式异常（缺少 result）');
                    }
                    break;
                }
                const parsed = typeof rawResult === 'string' ? JSON.parse(rawResult) : rawResult;
                if (parsed?.code !== 200) {
                    if (pageIndex === 1 && searchKeywords.length === 1) {
                        throw new Error(`折淘客京东查询失败：${parsed?.message || `code=${parsed?.code}`}`);
                    }
                    break;
                }
                const rows = Array.isArray(parsed?.data) ? parsed.data : [];
                if (!rows.length) break;
                for (const row of rows) {
                    if (filterByTaxonomy && !matchesJdTaxonomy(kw, row)) continue;
                    const id = extractJdExternalId(row);
                    if (!id || seen.has(id)) continue;
                    seen.add(id);
                    kwRows.push(row);
                }
                if (rows.length < pageSize) break;
            }
            const mapped = mapJdGoodsRows(kwRows, params).sort((a, b) => b.sales - a.sales);
            const filtered = kw === '益智潮玩' ? applyToySalesFloor(mapped, 50) : mapped;
            rawBuckets[idx] = dedupeItemsKeepCheapest(filtered, kw);
        });

        const buckets = rawBuckets.filter((b) => Array.isArray(b) && b.length > 0);
        const merged = interleaveBuckets(buckets, params.limit * 2);
        return dedupeItemsKeepCheapest(merged, kw).slice(0, params.limit);
    }
}

const ZHETAOKE_TAOBAO_CATEGORY_QUERIES: Record<string, string[]> = {
    外设数码: DIGITAL_CATEGORY_QUERIES,
    图书读物: BOOK_CATEGORY_QUERIES,
    文具水杯: STATIONERY_CATEGORY_QUERIES,
    益智潮玩: TOY_CATEGORY_QUERIES,
    运动户外: SPORTS_CATEGORY_QUERIES,
    休闲零食: SNACK_CATEGORY_QUERIES,
};

const TAOBAO_INFANT_RE = /(0到3岁|0-3岁|1-3岁|一岁|二岁|早教|蒙氏|学步|奶瓶|摇铃|牙胶|爬行垫|新生儿|婴幼儿|婴儿|宝宝|幼儿园小班)/i;
const TAOBAO_SPORTS_APPAREL_RE = /(运动服饰|户外服饰|户外鞋服|鞋靴|内衣|女鞋|男鞋|运动鞋|跑鞋|板鞋|拖鞋|凉鞋|T恤|短袖|长袖|半袖|速干衣|速干裤|运动裤|休闲裤|长裤|短裤|卫衣|外套|夹克|风衣|冲锋衣|防晒衣|防晒服|皮肤衣|羽绒服|抓绒衣|棉服|背心|马甲|上衣|裤子|男裤|女裤|裙子|运动套装|健身服|瑜伽服|球衣|泳衣|泳裤|运动内衣|袜)/i;

function matchesTaobaoTaxonomy(keyword: string, row: any): boolean {
    const kw = keyword.trim();
    if (!kw || !row || typeof row !== 'object') return false;
    const title = String(row.tao_title || row.title || '').trim();
    const cat1 = String(row.level_one_category_name || '').trim();
    const cat2 = String(row.category_name || '').trim();
    const text = `${title} ${cat1} ${cat2}`;
    if (!title || isBlacklistedText(text)) return false;

    if (kw === '外设数码') {
        if (/打印纸|复印纸|硒鼓|墨盒|监控|摄像头|安防|插座|插线板|路由器|贴膜|手机壳/.test(text)) return false;
    } else if (kw === '图书读物') {
        if (BOOK_BLOCK_RE.test(text)) return false;
    } else if (kw === '文具水杯') {
        if (/打印纸|复印纸|收银纸|热敏纸|酒具|电热水壶|烧水壶|养生壶|茶具|咖啡|一次性/.test(text)) return false;
    } else if (kw === '益智潮玩') {
        if (TAOBAO_INFANT_RE.test(text) || TOY_BLOCK_RE.test(text)) return false;
    } else if (kw === '运动户外') {
        if (TAOBAO_SPORTS_APPAREL_RE.test(text) || TAOBAO_INFANT_RE.test(text)) return false;
    } else if (kw === '休闲零食') {
        if (/中老年|送长辈|燕麦|代餐|酒|槟榔|婴儿|宝宝/.test(text)) return false;
    }
    return true;
}

function normalizeHttpUrl(raw: unknown): string {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (s.startsWith('//')) return `https:${s}`;
    if (/^https?:\/\//i.test(s)) return s;
    return '';
}

function mapTaobaoRows(rows: any[], params: FetchHotItemsParams): ProviderItem[] {
    const out: ProviderItem[] = [];
    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const externalId = String(row.tao_id || row.code || '').trim();
        const title = String(row.title || row.tao_title || '').trim();
        const image = normalizeHttpUrl(row.white_image) || normalizeHttpUrl(row.pict_url);
        const rawUrl = normalizeHttpUrl(row.item_url);
        const link = rawUrl || (/^\d+$/.test(externalId) ? `https://item.taobao.com/item.htm?id=${externalId}` : '');
        const price = Number(row.quanhou_jiage ?? row.size ?? NaN);
        const sales = Math.max(0, Math.floor(Number(row.volume ?? row.sellCount ?? 0) || 0));
        if (!externalId || !title || !image || !link || !Number.isFinite(price) || price <= 0) continue;
        if (price < params.minPrice || price > params.maxPrice) continue;
        const couponAmount = Number(row.coupon_info_money ?? 0) || 0;
        out.push({
            externalId,
            platform: 'taobao',
            title: title.slice(0, 120),
            price: Math.round(price * 100) / 100,
            sales,
            image,
            link,
            category: params.keyword,
            ...(couponAmount > 0 ? { couponAmount } : {}),
        });
    }
    return out;
}

function interleaveBuckets(buckets: ProviderItem[][], limit: number): ProviderItem[] {
    if (buckets.length <= 1) return (buckets[0] || []).slice(0, limit);
    const out: ProviderItem[] = [];
    for (let i = 0; out.length < limit; i++) {
        let added = false;
        for (const bucket of buckets) {
            if (i < bucket.length) {
                out.push(bucket[i]);
                added = true;
                if (out.length >= limit) break;
            }
        }
        if (!added) break;
    }
    return out;
}

export class ZhetaokeTaobaoProvider implements ShopProductProvider {
    readonly platform: ShopPlatform = 'taobao';

    constructor(private readonly appKey: string) {}

    async fetchHotItems(params: FetchHotItemsParams): Promise<ProviderItem[]> {
        if (!this.appKey) {
            throw new Error('折淘客凭据未配置（缺少 AppKey）');
        }

        const kw = params.keyword.trim();
        const searchKeywords = ZHETAOKE_TAOBAO_CATEGORY_QUERIES[kw] || [kw];
        const pageSize = searchKeywords.length > 10 ? 25 : 40;
        const maxPages = searchKeywords.length > 1
            ? Math.min(Math.max(Math.ceil(params.limit / Math.max(1, searchKeywords.length * pageSize)) + 1, 2), 3)
            : Math.min(Math.max(Math.ceil(params.limit / pageSize), 1), 10);
        const rawBuckets: ProviderItem[][] = new Array(searchKeywords.length);
        const seen = new Set<string>();

        await runWithConcurrency(searchKeywords, 4, async (searchKw, idx) => {
            const kwRows: any[] = [];
            for (let page = 1; page <= maxPages; page++) {
                const qs = new URLSearchParams({
                    appkey: this.appKey,
                    page: String(page),
                    page_size: String(pageSize),
                    q: searchKw,
                    start_price: String(params.minPrice),
                    end_price: String(params.maxPrice),
                    sort: 'sale_num_desc',
                }).toString();

                // eslint-disable-next-line no-await-in-loop
                const json = await fetchJsonWithTimeout(
                    `https://api.zhetaoke.com:10001/api/api_all.ashx?${qs}`,
                );

                if (json?.status !== undefined && Number(json.status) !== 200) {
                    if (page === 1 && searchKeywords.length === 1) {
                        throw new Error(`折淘客淘宝接口错误：${json.content || `status=${json.status}`}`);
                    }
                    break;
                }
                const rows = Array.isArray(json?.content) ? json.content : [];
                if (!rows.length) break;
                for (const row of rows) {
                    if (!matchesTaobaoTaxonomy(kw, row)) continue;
                    const id = String(row.tao_id || row.code || '').trim();
                    if (!id || seen.has(id)) continue;
                    seen.add(id);
                    kwRows.push(row);
                }
                if (rows.length < pageSize) break;
            }
            const mapped = mapTaobaoRows(kwRows, params).sort((a, b) => b.sales - a.sales);
            const filtered = kw === '益智潮玩' ? applyToySalesFloor(mapped, 50) : mapped;
            rawBuckets[idx] = dedupeItemsKeepCheapest(filtered, kw);
        });

        const buckets = rawBuckets.filter((b) => Array.isArray(b) && b.length > 0);
        const merged = interleaveBuckets(buckets, params.limit * 2);
        return dedupeItemsKeepCheapest(merged, kw).slice(0, params.limit);
    }
}

export class CombinedShopProvider implements ShopProductProvider {
    readonly platform: ShopPlatform = 'jd';

    constructor(private readonly providers: ShopProductProvider[]) {}

    async fetchHotItems(params: FetchHotItemsParams): Promise<ProviderItem[]> {
        const perSourceLimit = Math.max(4, Math.ceil(params.limit / Math.max(1, this.providers.length)) + 20);
        const results = await Promise.allSettled(
            this.providers.map((p) => p.fetchHotItems({ ...params, limit: perSourceLimit })),
        );
        const buckets: ProviderItem[][] = [];
        const errors: string[] = [];
        for (const r of results) {
            if (r.status === 'fulfilled') {
                if (r.value.length) buckets.push(r.value);
            } else {
                errors.push(r.reason?.message || String(r.reason));
            }
        }
        if (!buckets.length && errors.length === this.providers.length) {
            throw new Error(errors.join('；'));
        }
        const merged = interleaveBuckets(buckets, params.limit * 2);
        return dedupeItemsKeepCheapest(merged, params.keyword.trim()).slice(0, params.limit);
    }
}

export function createShopProvider(
    provider: ShopProviderConfig,
    options?: { ignoreEnabled?: boolean },
): ShopProductProvider | null {
    if ((!options?.ignoreEnabled && !provider.enabled) || provider.type === 'none') return null;
    if (provider.type === 'jd_union') {
        return new JdUnionProvider(provider.appKey, provider.appSecret, provider.pid);
    }
    if (provider.type === 'zhetaoke_jd') {
        return new ZhetaokeJdProvider(provider.appKey, provider.unionId);
    }
    if (provider.type === 'zhetaoke_taobao') {
        return new ZhetaokeTaobaoProvider(provider.appKey);
    }
    if (provider.type === 'zhetaoke_both') {
        const sources: ShopProductProvider[] = [new ZhetaokeTaobaoProvider(provider.appKey)];
        if (provider.unionId) {
            sources.unshift(new ZhetaokeJdProvider(provider.appKey, provider.unionId));
        }
        return sources.length > 1 ? new CombinedShopProvider(sources) : sources[0];
    }
    return null;
}

export interface ShopSyncProgress {
    completedBatches: number;
    totalBatches: number;
    currentLabel: string;
    synced: number;
    added: number;
}

export interface ShopSyncJobStatus {
    state: 'idle' | 'running' | 'done' | 'error';
    mode: 'sync' | 'reset' | 'config' | 'preset';
    scopeLabel?: string;
    totalBatches: number;
    completedBatches: number;
    currentLabel: string;
    synced: number;
    added: number;
    startedAt?: string;
    finishedAt?: string;
    error?: string;
}

export interface ShopSyncTask {
    tier: ShopConfig['tiers'][number];
    category: string;
    label: string;
}

export interface ShopSyncFilter {
    tierId?: string;
    category?: string;
}

export function selectSyncTasks(
    tiers: ShopConfig['tiers'],
    filter?: ShopSyncFilter,
): ShopSyncTask[] {
    const filterTierId = String(filter?.tierId || '').trim();
    const filterCategory = String(filter?.category || '').trim();
    const tasks: ShopSyncTask[] = [];
    for (const tier of tiers) {
        if (filterTierId && tier.id !== filterTierId) continue;
        for (const category of tier.categories) {
            if (filterCategory && category !== filterCategory) continue;
            tasks.push({ tier, category, label: `${tier.name} / ${category}` });
        }
    }
    return tasks;
}

export function formatSyncScopeLabel(
    tiers: ShopConfig['tiers'],
    filter?: ShopSyncFilter,
): string {
    const filterTierId = String(filter?.tierId || '').trim();
    const filterCategory = String(filter?.category || '').trim();
    const tierName = filterTierId
        ? (tiers.find((t) => t.id === filterTierId)?.name || filterTierId)
        : '';
    if (tierName && filterCategory) return `${tierName} / ${filterCategory}`;
    if (tierName) return `${tierName}（全部品类）`;
    if (filterCategory) return `${filterCategory}（全部档位）`;
    return '';
}

const syncJobStatuses = new Map<string, ShopSyncJobStatus>();

export function getShopSyncStatus(domainId: string): ShopSyncJobStatus {
    return syncJobStatuses.get(domainId) || {
        state: 'idle',
        mode: 'sync',
        totalBatches: 0,
        completedBatches: 0,
        currentLabel: '',
        synced: 0,
        added: 0,
    };
}

export interface SyncShopProductsOptions {
    reset?: boolean;
    manual?: boolean;
    tierId?: string;
    category?: string;
    onProgress?: (progress: ShopSyncProgress) => void;
    providerClient?: ShopProductProvider;
}

export async function syncShopProducts(
    domainId: string,
    configInput?: ShopConfig,
    options?: SyncShopProductsOptions,
): Promise<{ synced: number; added: number; error?: string }> {
    const config = configInput || await loadShopConfig(domainId);
    const { provider } = config;
    const isManual = Boolean(options?.manual);
    const filterTierId = String(options?.tierId || '').trim();
    const filterCategory = String(options?.category || '').trim();
    const isPartialSync = Boolean(filterTierId || filterCategory);

    const recordEarlyError = async (msg: string) => {
        if (isManual) {
            await DomainModel.edit(domainId, { 'dtojShopConfig.provider.lastSyncError': msg });
        }
        return { synced: 0, added: 0, error: msg };
    };

    const client = options?.providerClient || (() => {
        if (provider.type === 'none' || !provider.appKey) return null;
        if (!isManual && !provider.enabled) return null;
        return createShopProvider(provider, { ignoreEnabled: isManual });
    })();

    if (!options?.providerClient) {
        if (provider.type === 'none' || !provider.appKey) {
            return recordEarlyError('未选择外部商品数据源或缺少 AppKey');
        }
        if (!isManual && !provider.enabled) {
            return { synced: 0, added: 0, error: '未启用定时自动同步' };
        }
    }
    if (!client) {
        return recordEarlyError('不支持的商品数据源类型');
    }

    const tasks = selectSyncTasks(config.tiers, {
        tierId: filterTierId || undefined,
        category: filterCategory || undefined,
    });
    if (!tasks.length) {
        return recordEarlyError(
            isPartialSync
                ? '所选档位下不包含该品类，请重新选择后再同步'
                : '当前未配置任何可同步的档位与品类',
        );
    }

    if (options?.reset) {
        await clearUnpinnedApiItems(domainId);
    }

    if (client instanceof JdUnionProvider) {
        const eliteIds = new Set<number>();
        for (const task of tasks) {
            for (const id of getChannelsForCategory(task.category)) {
                eliteIds.add(id);
            }
        }
        await client.prefetchChannels(Array.from(eliteIds), 4);
    }

    const maxPerCategory = typeof provider.maxItemsPerCategory === 'number' && provider.maxItemsPerCategory >= 0
        ? Math.floor(provider.maxItemsPerCategory)
        : DEFAULT_MAX_ITEMS_PER_CATEGORY;
    const fetchLimit = maxPerCategory > 0 ? maxPerCategory : UNLIMITED_FETCH_LIMIT;

    let synced = 0;
    let added = 0;
    let completedBatches = 0;
    const errors: string[] = [];

    options?.onProgress?.({
        completedBatches: 0,
        totalBatches: tasks.length,
        currentLabel: tasks[0]?.label || '',
        synced: 0,
        added: 0,
    });

    await runWithConcurrency(tasks, 2, async (task) => {
        try {
            const fetched = await client.fetchHotItems({
                keyword: task.category,
                minPrice: task.tier.minPrice,
                maxPrice: task.tier.maxPrice,
                limit: fetchLimit,
            });
            const items = fetched.slice(0, fetchLimit);
            if (items.length) {
                const upsertRes = await upsertApiItems(
                    domainId,
                    task.tier.id,
                    task.category,
                    items,
                    maxPerCategory,
                    { getDedupKeys: getItemDedupKeys, pruneOverflow: false },
                );
                synced += upsertRes.synced;
                added += upsertRes.added;
            }
        } catch (err: any) {
            errors.push(`${task.tier.name}/${task.category}: ${err?.message || String(err)}`);
        } finally {
            completedBatches++;
            options?.onProgress?.({
                completedBatches,
                totalBatches: tasks.length,
                currentLabel: task.label,
                synced,
                added,
            });
        }
    });

    const error = errors.length ? errors.slice(0, 3).join('；') : undefined;
    const domainPatch: Record<string, unknown> = {
        'dtojShopConfig.provider.lastSyncError': error || '',
    };
    if (!isPartialSync) {
        domainPatch['dtojShopConfig.provider.lastSyncAt'] = new Date().toISOString();
    }
    await DomainModel.edit(domainId, domainPatch);

    return { synced, added, error };
}

export async function resetAndSyncShopProducts(
    domainId: string,
    configInput?: ShopConfig,
    options?: { manual?: boolean; onProgress?: (progress: ShopSyncProgress) => void },
): Promise<{ synced: number; added: number; error?: string }> {
    return syncShopProducts(domainId, configInput, {
        reset: true,
        manual: options?.manual,
        onProgress: options?.onProgress,
    });
}

export function startShopSyncJob(
    domainId: string,
    configInput?: ShopConfig,
    options?: {
        reset?: boolean;
        manual?: boolean;
        mode?: ShopSyncJobStatus['mode'];
        tierId?: string;
        category?: string;
    },
): { started: boolean; alreadyRunning: boolean; status: ShopSyncJobStatus } {
    const existing = syncJobStatuses.get(domainId);
    if (existing && existing.state === 'running') {
        return { started: false, alreadyRunning: true, status: existing };
    }

    const totalBatches = configInput
        ? selectSyncTasks(configInput.tiers, { tierId: options?.tierId, category: options?.category }).length
        : 0;
    const scopeLabel = configInput
        ? formatSyncScopeLabel(configInput.tiers, { tierId: options?.tierId, category: options?.category })
        : '';
    const status: ShopSyncJobStatus = {
        state: 'running',
        mode: options?.mode || (options?.reset ? 'reset' : 'sync'),
        ...(scopeLabel ? { scopeLabel } : {}),
        totalBatches,
        completedBatches: 0,
        currentLabel: '准备同步…',
        synced: 0,
        added: 0,
        startedAt: new Date().toISOString(),
    };
    syncJobStatuses.set(domainId, status);

    void syncShopProducts(domainId, configInput, {
        reset: options?.reset,
        manual: options?.manual,
        tierId: options?.tierId,
        category: options?.category,
        onProgress: (p) => {
            const cur = syncJobStatuses.get(domainId);
            if (!cur || cur.state !== 'running') return;
            cur.totalBatches = p.totalBatches;
            cur.completedBatches = p.completedBatches;
            cur.currentLabel = p.currentLabel;
            cur.synced = p.synced;
            cur.added = p.added;
        },
    }).then((res) => {
        const cur = syncJobStatuses.get(domainId);
        if (!cur) return;
        cur.synced = res.synced;
        cur.added = res.added;
        cur.finishedAt = new Date().toISOString();
        if (res.error) {
            cur.state = 'error';
            cur.error = res.error;
        } else {
            cur.state = 'done';
            cur.error = undefined;
        }
    }).catch((err: any) => {
        const cur = syncJobStatuses.get(domainId);
        if (!cur) return;
        cur.state = 'error';
        cur.error = err?.message || String(err);
        cur.finishedAt = new Date().toISOString();
    });

    return { started: true, alreadyRunning: false, status };
}

export interface CouponPurchaseResolution {
    url: string;
    fallbackUrl: string;
    tkl?: string;
    couponInfo?: string;
    isTaobaoCoupon: boolean;
}

const PROMO_LINK_CACHE_TTL_MS = 10 * 60 * 1000;
const promoLinkCache = new Map<string, { value: CouponPurchaseResolution; expiresAt: number }>();

export async function resolveCouponPurchase(
    provider: ShopProviderConfig,
    item: { platform: ShopPlatform; externalId?: string; link: string; couponUrl?: string },
): Promise<CouponPurchaseResolution> {
    const fallbackUrl = normalizeLinkUrl(item.link);
    const defaultRes: CouponPurchaseResolution = {
        url: fallbackUrl,
        fallbackUrl,
        isTaobaoCoupon: false,
    };
    if (!fallbackUrl || !provider.appKey) return defaultRes;

    const cacheKey = `${item.platform}|${provider.unionId || ''}|${provider.taobaoSid || ''}|${provider.pid || ''}|${item.externalId || ''}|${fallbackUrl}|${item.couponUrl || ''}`;
    const cached = promoLinkCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
    }

    try {
        if (item.platform === 'jd' && provider.unionId) {
            const qs = new URLSearchParams({
                appkey: provider.appKey,
                unionId: provider.unionId,
                materialId: fallbackUrl,
                chainType: '3',
                ...(item.couponUrl ? { couponUrl: item.couponUrl } : {}),
            }).toString();
            const json = await fetchJsonWithTimeout(
                `http://api.zhetaoke.com:20000/api/open_jing_union_open_promotion_byunionid_get.ashx?${qs}`,
            );
            const resp = json?.jd_union_open_promotion_byunionid_get_response
                || json?.jd_union_open_promotion_byunionid_get_responce;
            const rawResult = resp?.result;
            if (rawResult) {
                const parsed = typeof rawResult === 'string' ? JSON.parse(rawResult) : rawResult;
                const url = normalizeLinkUrl(parsed?.data?.shortURL || parsed?.data?.clickURL);
                if (url) {
                    const value: CouponPurchaseResolution = { url, fallbackUrl, isTaobaoCoupon: false };
                    promoLinkCache.set(cacheKey, { value, expiresAt: Date.now() + PROMO_LINK_CACHE_TTL_MS });
                    return value;
                }
            }
        }

        if (item.platform === 'taobao' && provider.taobaoSid && provider.pid && item.externalId) {
            const qs = new URLSearchParams({
                appkey: provider.appKey,
                sid: provider.taobaoSid,
                pid: provider.pid,
                num_iid: item.externalId,
                signurl: '5',
            }).toString();
            const json = await fetchJsonWithTimeout(
                `https://api.zhetaoke.com:10001/api/open_gaoyongzhuanlian.ashx?${qs}`,
            );
            const tbkData = json?.tbk_privilege_get_response?.result?.data;
            const contentItem = Array.isArray(json?.content) ? json.content[0] : null;
            const url = normalizeLinkUrl(
                tbkData?.coupon_click_url
                || tbkData?.item_url
                || contentItem?.coupon_click_url
                || contentItem?.shorturl
                || contentItem?.item_url,
            );
            if (url) {
                const tkl = String(contentItem?.tkl || tbkData?.tkl || json?.tkl || '').trim() || undefined;
                const couponInfo = String(tbkData?.coupon_info || contentItem?.coupon_info || '').trim() || undefined;
                const isTaobaoCoupon = /uland\.taobao\.com|s\.click\.taobao\.com/i.test(url);
                const value: CouponPurchaseResolution = { url, fallbackUrl, tkl, couponInfo, isTaobaoCoupon };
                promoLinkCache.set(cacheKey, { value, expiresAt: Date.now() + PROMO_LINK_CACHE_TTL_MS });
                return value;
            }
        }
    } catch {
        // Fallback silently to original link on timeout/auth expiry
    }

    return defaultRes;
}

export async function resolveCouponPurchaseUrl(
    provider: ShopProviderConfig,
    item: { platform: ShopPlatform; externalId?: string; link: string; couponUrl?: string },
): Promise<string> {
    const resolved = await resolveCouponPurchase(provider, item);
    return resolved.url;
}

export function registerProductSyncJob(ctx: Context): void {
    if (productSyncTimer) return;

    let running = false;
    const run = async () => {
        if (running) return;
        running = true;
        try {
            const domains = await db.collection('domain')
                .find({ 'dtojShopConfig.provider.enabled': true } as any)
                .project({ _id: 1 })
                .toArray();
            for (const doc of domains) {
                const domainId = String(doc._id || '');
                if (!domainId) continue;
                try {
                    const config = await loadShopConfig(domainId);
                    const { provider } = config;
                    if (!provider.enabled || !provider.appKey) continue;
                    const lastSyncMs = Date.parse(provider.lastSyncAt || '');
                    if (Number.isFinite(lastSyncMs)
                        && (Date.now() - lastSyncMs) / HOUR_MS < provider.syncIntervalHours) continue;
                    await syncShopProducts(domainId, config);
                } catch (err) {
                    console.error('[dtoj-shop] automatic product sync failed for domain:', domainId, err);
                }
            }
        } catch (err) {
            console.error('[dtoj-shop] automatic product sync scan failed:', err);
        } finally {
            running = false;
        }
    };

    productSyncTimer = setInterval(() => {
        void run();
    }, SYNC_CHECK_INTERVAL_MS);
    productSyncTimer.unref();

    (ctx as any)?.on?.('dispose', () => {
        if (productSyncTimer) {
            clearInterval(productSyncTimer);
            productSyncTimer = null;
        }
    });
}
