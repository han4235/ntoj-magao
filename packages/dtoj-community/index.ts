import { ObjectId } from 'mongodb';
import {
    Context, DiscussionLockedError, DiscussionModel, DiscussionNotFoundError,
    DocumentModel, MessageModel, PERM, PRIV, PermissionError, TrainingModel, Types, UserModel, ValidationError, db, param,
} from 'hydrooj';
import { DtojPageHandler } from 'dtoj-ui';
import { addContribution, applyContribution } from './contribution';
import {
    VISIBILITY, VISIBILITY_LABELS, buildViewScope, canRead, getEnrolledCourseIds,
    isModerator, isSolutionLocked, solutionOr, visibilityOr,
} from './visibility';

const TABS = [
    { id: 'latest', label: '最新' },
    { id: 'hot', label: '最热' },
    { id: 'best', label: '精华' },
    { id: 'unsolved', label: '待解决' },
];

/**
 * 五个版块用 DiscussionNode 落地：node.docId 是下面这个 id，node.title 是展示名。
 * audit=1 表示该版块的学生发帖需要教师审核后才能公开。
 */
const NODES = [
    { id: 'announcement', title: '公告', desc: '教师发布的通知，默认置顶', audit: 1 },
    { id: 'qa', title: '问答', desc: '做题时卡住的地方，可以采纳一条回复', audit: 0 },
    { id: 'solution', title: '题解', desc: '绑定题目的思路与代码', audit: 1 },
    { id: 'review', title: '复盘', desc: '比赛或训练之后的总结', audit: 0 },
    { id: 'group', title: '班级圈', desc: '班级内部的协作与打卡', audit: 0 },
];

const NODE_IDS = NODES.map((item) => item.id);
const REACTIONS = ['👍', '🎉', '💡', '❤️', '🤔'];
const QUOTE_LIMIT = 200;
const MENTION_RE = /@([A-Za-z0-9_\u4e00-\u9fa5-]{2,20})/g;
const reportColl = (db as any).collection('community.report');

async function ensureNodes(domainId: string) {
    const docs = await DiscussionModel.getNodes(domainId);
    const existing = new Map(docs.map((doc) => [String(doc.docId), doc]));
    for (const seed of NODES) {
        const doc = existing.get(seed.id);
        if (!doc) {
            await DiscussionModel.addNode(domainId, seed.id, seed.title, {
                title: seed.title, kind: seed.id, audit: seed.audit,
            });
            continue;
        }
        const patch: any = {};
        // 兼容之前 dtoj-discuss 建过的节点：只补缺失字段，不动其它字段。
        if (!doc.title) patch.title = seed.title;
        if (doc.audit === undefined) patch.audit = seed.audit;
        if (Object.keys(patch).length) {
            await DocumentModel.set(domainId, DocumentModel.TYPE_DISCUSSION_NODE, seed.id, patch);
        }
    }
}

async function getNodeDict(domainId: string) {
    await ensureNodes(domainId);
    const docs = await DiscussionModel.getNodes(domainId);
    const dict: Record<string, any> = {};
    for (const doc of docs) dict[String(doc.docId)] = doc;
    return dict;
}

function nodeTitle(dict: Record<string, any>, id: any) {
    const key = String(id);
    return dict[key]?.title || dict[key]?.content || key || '讨论';
}

function parseTags(raw: string) {
    return [...new Set(String(raw || '').split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean))]
        .slice(0, 5).map((item) => item.slice(0, 20));
}

function cleanQuote(raw: string) {
    return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, QUOTE_LIMIT);
}

function cleanSource(raw: string) {
    const source = String(raw || '').trim();
    if (!source.startsWith('/') || source.startsWith('//')) return '';
    return source.slice(0, 300);
}

function escapeRegExp(str: string) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 搜索结果摘要：围绕关键词截一段纯文本，转义交给模板。 */
function makeSnippet(content: string, keyword: string) {
    const text = String(content || '').replace(/[#>*`_~[\]()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!keyword) return text.slice(0, 120);
    const index = text.toLowerCase().indexOf(keyword.toLowerCase());
    if (index < 0) return text.slice(0, 120);
    const start = Math.max(0, index - 40);
    const end = Math.min(text.length, start + 140);
    return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

function csvCell(value: any) {
    return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

/** Excel 需要 BOM 才能正确识别 UTF-8 中文。 */
function csvText(rows: any[][]) {
    return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function formatDuration(ms: number) {
    if (!ms || ms < 0) return '—';
    const minutes = Math.round(ms / 60000);
    if (minutes < 1) return '1 分钟内';
    if (minutes < 60) return `${minutes} 分钟`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} 小时`;
    return `${Math.round(hours / 24)} 天`;
}

/** 教师看板与统计导出共用同一套口径。 */
async function collectCommunityStats(domainId: string) {
    const coll = (db as any).collection('document');
    const [totalPosts, totalReplies, qaTotal, qaSolved, pending, hiddenCount, openReports] = await Promise.all([
        DocumentModel.count(domainId, DocumentModel.TYPE_DISCUSSION, { hidden: false }),
        DocumentModel.count(domainId, DocumentModel.TYPE_DISCUSSION_REPLY, {}),
        DocumentModel.count(domainId, DocumentModel.TYPE_DISCUSSION, { hidden: false, kind: 'qa' }),
        DocumentModel.count(domainId, DocumentModel.TYPE_DISCUSSION, {
            hidden: false, kind: 'qa', acceptedReplyId: { $exists: true },
        }),
        DocumentModel.count(domainId, DocumentModel.TYPE_DISCUSSION, { pending: true }),
        DocumentModel.count(domainId, DocumentModel.TYPE_DISCUSSION, { hidden: true }),
        reportColl.countDocuments({ domainId, status: 'open' }),
    ]);
    // 首次响应：按回复分组取最早一条，再和发帖时间相减（只看最近 500 个已发布帖）。
    const recentPosts = await DocumentModel.getMulti(
        domainId, DocumentModel.TYPE_DISCUSSION, { hidden: false }, ['_id', 'docId'] as any,
    ).sort({ _id: -1 }).limit(500).toArray() as any[];
    const replyAgg = await coll.aggregate([
        { $match: { domainId, docType: DocumentModel.TYPE_DISCUSSION_REPLY } },
        { $group: { _id: '$parentId', first: { $min: '$_id' } } },
    ]).toArray();
    const firstReply: Record<string, Date> = {};
    for (const item of replyAgg) firstReply[String(item._id)] = item.first.getTimestamp();
    const gaps = recentPosts
        .map((ddoc) => {
            const first = firstReply[String(ddoc._id)];
            return first ? first.getTime() - ddoc._id.getTimestamp().getTime() : 0;
        })
        .filter((gap) => gap > 0);
    const avgGap = gaps.length ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : 0;

    // 近 7 天发帖/回复趋势。
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    since.setDate(since.getDate() - 6);
    const sinceId = ObjectId.createFromTime(Math.floor(since.getTime() / 1000));
    const [postTrend, replyTrend] = await Promise.all([
        coll.aggregate([
            { $match: { domainId, docType: DocumentModel.TYPE_DISCUSSION, hidden: false, _id: { $gte: sinceId } } },
            {
                $group: {
                    _id: { $dateToString: { format: '%Y-%m-%d', date: { $toDate: '$_id' }, timezone: 'Asia/Shanghai' } },
                    n: { $sum: 1 },
                },
            },
        ]).toArray(),
        coll.aggregate([
            { $match: { domainId, docType: DocumentModel.TYPE_DISCUSSION_REPLY, _id: { $gte: sinceId } } },
            {
                $group: {
                    _id: { $dateToString: { format: '%Y-%m-%d', date: { $toDate: '$_id' }, timezone: 'Asia/Shanghai' } },
                    n: { $sum: 1 },
                },
            },
        ]).toArray(),
    ]);
    const postMap = Object.fromEntries(postTrend.map((item: any) => [item._id, item.n]));
    const replyMap = Object.fromEntries(replyTrend.map((item: any) => [item._id, item.n]));
    const trend: any[] = [];
    for (let i = 0; i < 7; i++) {
        const day = new Date(since);
        day.setDate(since.getDate() + i);
        const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
        trend.push({ label: key.slice(5), posts: postMap[key] || 0, replies: replyMap[key] || 0 });
    }
    const maxTrend = Math.max(1, ...trend.flatMap((item) => [item.posts, item.replies]));

    // 版块分布。
    const nodeAgg = await coll.aggregate([
        { $match: { domainId, docType: DocumentModel.TYPE_DISCUSSION, hidden: false } },
        { $group: { _id: '$parentId', posts: { $sum: 1 }, pending: { $sum: { $cond: ['$pending', 1, 0] } } } },
    ]).toArray();
    const nodes = NODES.map((seed) => {
        const hit = nodeAgg.find((item: any) => String(item._id) === seed.id);
        return { title: seed.title, posts: hit?.posts || 0, pending: hit?.pending || 0 };
    });

    // 活跃班级：班级可见帖子数。
    const courseAgg = await coll.aggregate([
        {
            $match: {
                domainId, docType: DocumentModel.TYPE_DISCUSSION, hidden: false,
                visibility: VISIBILITY.COURSE, scopeId: { $nin: ['', null] },
            },
        },
        { $group: { _id: '$scopeId', posts: { $sum: 1 } } },
        { $sort: { posts: -1 } },
        { $limit: 5 },
    ]).toArray();
    const courses: any[] = [];
    for (const item of courseAgg) {
        const tid = ObjectId.isValid(String(item._id)) ? new ObjectId(String(item._id)) : null;
        const tdoc = tid ? await TrainingModel.get(domainId, tid) : null;
        courses.push({ title: tdoc?.title || String(item._id).slice(-6), posts: item.posts });
    }

    return {
        totalPosts,
        totalReplies,
        qaTotal,
        qaSolved,
        pending,
        hiddenCount,
        openReports,
        answerRate: qaTotal ? Math.round((qaSolved / qaTotal) * 100) : 0,
        avgResponse: formatDuration(avgGap),
        trend: trend.map((item) => ({
            ...item,
            postPct: Math.round((item.posts / maxTrend) * 100),
            replyPct: Math.round((item.replies / maxTrend) * 100),
        })),
        nodes,
        courses,
        weekPosts: trend.reduce((sum, item) => sum + item.posts, 0),
        weekReplies: trend.reduce((sum, item) => sum + item.replies, 0),
    };
}

function quotePrefill(quote: string, source: string, sourceTitle: string) {
    if (!quote) return '';
    const lines = quote.split(/(?<=。|？|！|；)/).map((item) => item.trim()).filter(Boolean);
    const quoted = lines.length > 1 ? lines.join('\n> ') : quote;
    const from = sourceTitle
        ? `引自：${source ? `[《${sourceTitle}》](${source})` : `《${sourceTitle}》`}`
        : (source ? `引自：${source}` : '');
    return `> ${quoted}\n\n${from}\n\n`.replace(/\n{3,}/g, '\n\n');
}

function notify(uid: number, text: string) {
    if (!uid || uid <= 1) return;
    return MessageModel.send(1, uid, text, MessageModel.FLAG_UNREAD);
}

/** @提及：只认已注册用户名，找不到就静默跳过，避免拼错用户名时报错。 */
async function notifyMentions(domainId: string, text: string, fromUname: string, link: string, skipUid: number) {
    const names = [...new Set(Array.from(String(text || '').matchAll(MENTION_RE), (match) => match[1]))].slice(0, 10);
    const uids = new Set<number>();
    for (const name of names) {
        const udoc = await UserModel.getByUname(domainId, name).catch(() => null);
        if (udoc?._id && udoc._id > 1 && udoc._id !== skipUid) uids.add(udoc._id);
    }
    if (!uids.size) return;
    await MessageModel.send(1, [...uids], `${fromUname} 在社区提到了你：${link}`, MessageModel.FLAG_UNREAD);
}

/** 公告群发：给域内所有注册用户投递一条站内信（一次性插入，避免逐条写库）。 */
async function broadcastAnnouncement(domainId: string, title: string, link: string, skipUid: number) {
    const udocs = await UserModel.getMulti({ _id: { $gt: 1 } }, ['_id']).limit(500).toArray();
    const uids = udocs.map((udoc: any) => udoc._id).filter((uid: number) => uid > 1 && uid !== skipUid);
    if (!uids.length) return;
    await MessageModel.send(1, uids, `新公告：${title} ${link}`, MessageModel.FLAG_UNREAD);
}

const VISIBILITY_OPTIONS = [
    { value: VISIBILITY.PUBLIC, label: VISIBILITY_LABELS[VISIBILITY.PUBLIC] },
    { value: VISIBILITY.DOMAIN, label: VISIBILITY_LABELS[VISIBILITY.DOMAIN] },
    { value: VISIBILITY.COURSE, label: VISIBILITY_LABELS[VISIBILITY.COURSE] },
];

/** 班级下拉框：管理员看到全部训练课程，其他人只看自己报名的。 */
async function listCourses(domainId: string, user: any) {
    const enrolled = isModerator(user) ? null : new Set(await getEnrolledCourseIds(domainId, user._id));
    const docs = await TrainingModel.getMulti(domainId, {})
        .project({ docId: 1, title: 1 } as any)
        .sort({ updateAt: -1 })
        .limit(200)
        .toArray();
    return docs
        .filter((doc) => !enrolled || enrolled.has(doc.docId.toHexString()))
        .map((doc) => ({ id: doc.docId.toHexString(), title: doc.title }));
}

/** 校验并归一化发帖/编辑提交的可见性；班级范围必须是自己报名的课程（管理员例外）。 */
async function resolvePostScope(domainId: string, user: any, rawVisibility: any, rawScopeId: string) {
    const allowedVisibility: number[] = [VISIBILITY.PUBLIC, VISIBILITY.DOMAIN, VISIBILITY.COURSE];
    const visibility = allowedVisibility.includes(Number(rawVisibility))
        ? Number(rawVisibility)
        : VISIBILITY.DOMAIN;
    if (visibility !== VISIBILITY.COURSE) return { visibility, scopeType: '', scopeId: '' };
    const tid = ObjectId.isValid(String(rawScopeId || '')) ? new ObjectId(String(rawScopeId)) : null;
    if (!tid || !(await TrainingModel.get(domainId, tid))) throw new ValidationError('scopeId');
    if (!isModerator(user)) {
        const tsdoc = await TrainingModel.getStatus(domainId, tid, user._id);
        if (!tsdoc?.enroll) throw new ValidationError('scopeId');
    }
    return { visibility, scopeType: 'course', scopeId: tid.toHexString() };
}

/** 默认值：班级圈必须带班级；学生发帖默认自己第一个班，教师默认域内。 */
function defaultScope(user: any, node: string, courses: Array<{ id: string }>) {
    if (node === 'group') return { visibility: VISIBILITY.COURSE, scopeId: courses[0]?.id || '' };
    if (isModerator(user) || !courses.length) return { visibility: VISIBILITY.DOMAIN, scopeId: '' };
    return { visibility: VISIBILITY.COURSE, scopeId: courses[0].id };
}

class DtojCommunityHandler extends DtojPageHandler {
    @param('tab', Types.String, true)
    @param('node', Types.String, true)
    @param('pid', Types.String, true)
    @param('q', Types.String, true)
    @param('page', Types.PositiveInt, true)
    async get(domainId: string, tab = 'latest', node = '', pid = '', q = '', page = 1) {
        const keyword = String(q || '').trim().slice(0, 50);
        const nodeDict = await getNodeDict(domainId);
        const activeTab = TABS.find((item) => item.id === tab) || TABS[0];
        const activeNode = NODE_IDS.includes(node) ? node : '';
        const query: any = {
            parentType: DocumentModel.TYPE_DISCUSSION_NODE,
            parentId: { $in: NODE_IDS },
            hidden: false,
        };
        if (activeNode) query.parentId = activeNode;
        if (pid) query.pid = pid;
        if (activeTab.id === 'best') query.highlight = true;
        if (activeTab.id === 'unsolved') {
            query.kind = 'qa';
            query.acceptedReplyId = { $exists: false };
        }
        const sort: any = { pin: -1 };
        if (activeTab.id === 'hot') sort.nReply = -1;
        else sort.updateAt = -1;
        // 可见性与题解解锁必须写进查询条件，而不是在模板里隐藏。
        const scope = await buildViewScope(domainId, this.user);
        const vOr = visibilityOr(scope);
        if (vOr.length) query.$or = vOr;
        const and: any[] = [];
        const sOr = solutionOr(scope);
        if (sOr.length) and.push({ $or: sOr });
        // 待审帖只对作者本人与教师可见。
        const canModerate = isModerator(this.user);
        if (!canModerate) and.push({ $or: [{ pending: { $ne: true } }, { owner: this.user._id }] });
        // 关键词同时匹配标题与正文；和可见性条件放在 $and 里，避免覆盖上面的 $or。
        if (keyword) {
            const re = new RegExp(escapeRegExp(keyword), 'i');
            and.push({ $or: [{ title: re }, { content: re }] });
        }
        if (and.length) query.$and = and;
        const cursor = DocumentModel.getMulti(domainId, DocumentModel.TYPE_DISCUSSION, query)
            .project({
                _id: 1, docId: 1, title: 1, owner: 1, parentId: 1, updateAt: 1,
                nReply: 1, views: 1, pin: 1, highlight: 1, tags: 1, kind: 1,
                pid: 1, acceptedReplyId: 1, lock: 1, pending: 1,
                ...(keyword ? { content: 1 } : {}),
            } as any)
            .sort(sort);
        const [ddocs, pages] = await this.paginate(cursor as any, page, 'discussion') as [any[], number, number];
        const udict = await UserModel.getList(domainId, ddocs.map((ddoc: any) => ddoc.owner));
        const posts = ddocs.map((ddoc: any) => ({
            id: ddoc.docId,
            title: ddoc.title,
            author: udict[ddoc.owner]?.uname || '—',
            time: ddoc.updateAt,
            node: nodeTitle(nodeDict, ddoc.parentId),
            kind: ddoc.kind || 'qa',
            tags: ddoc.tags || [],
            pid: ddoc.pid || '',
            solved: !!ddoc.acceptedReplyId,
            pin: !!ddoc.pin,
            highlight: !!ddoc.highlight,
            locked: !!ddoc.lock,
            pending: !!ddoc.pending,
            replies: ddoc.nReply || 0,
            views: ddoc.views || 0,
            snippet: keyword ? makeSnippet(ddoc.content, keyword) : '',
        }));
        const qs = [
            activeNode ? `node=${encodeURIComponent(activeNode)}` : '',
            pid ? `pid=${encodeURIComponent(pid)}` : '',
            keyword ? `q=${encodeURIComponent(keyword)}` : '',
            activeTab.id !== 'latest' ? `tab=${activeTab.id}` : '',
        ].filter(Boolean).join('&');
        const pendingCount = canModerate
            ? await DocumentModel.count(domainId, DocumentModel.TYPE_DISCUSSION, { pending: true })
            : 0;
        this.view('dtoj_community', {
            tabs: TABS,
            tab: activeTab.id,
            nodes: NODES,
            node: activeNode,
            nodeDict,
            pid,
            q: keyword,
            posts,
            page,
            pages,
            qs,
            canCreate: this.user.hasPerm(PERM.PERM_CREATE_DISCUSSION),
            canModerate,
            auditNodes: NODES.map((item) => ({
                id: item.id, title: item.title, audit: !!nodeDict[item.id]?.audit,
            })),
            pendingCount,
        });
    }
}

class DtojCommunityDetailHandler extends DtojPageHandler {
    @param('did', Types.ObjectId)
    @param('page', Types.PositiveInt, true)
    async get(domainId: string, did: ObjectId, page = 1) {
        const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, did) as any;
        if (!ddoc) throw new DiscussionNotFoundError(domainId, did);
        const canModerate = this.user.hasPerm(PERM.PERM_EDIT_DISCUSSION);
        if (ddoc.hidden && !this.user.own(ddoc) && !canModerate) {
            throw new DiscussionNotFoundError(domainId, did);
        }
        // 待审帖只允许作者与教师打开。
        if (ddoc.pending && !this.user.own(ddoc) && !canModerate) {
            throw new PermissionError(PERM.PERM_VIEW_DISCUSSION);
        }
        const scope = await buildViewScope(domainId, this.user);
        if (!canRead(ddoc, scope)) throw new PermissionError(PERM.PERM_VIEW_DISCUSSION);
        if (isSolutionLocked(ddoc, scope)) {
            this.view('dtoj_community_locked', { ddoc });
            return;
        }
        const visibilityLabel = VISIBILITY_LABELS[ddoc.visibility ?? VISIBILITY.PUBLIC] || VISIBILITY_LABELS[VISIBILITY.PUBLIC];
        let scopeTitle = '';
        if ((ddoc.visibility ?? VISIBILITY.PUBLIC) === VISIBILITY.COURSE && ddoc.scopeId) {
            const tid = ObjectId.isValid(String(ddoc.scopeId)) ? new ObjectId(String(ddoc.scopeId)) : null;
            const tdoc = tid ? await TrainingModel.get(domainId, tid) : null;
            scopeTitle = tdoc?.title || '';
        }
        const nodeDict = await getNodeDict(domainId);
        const logged = this.user.hasPriv(PRIV.PRIV_USER_PROFILE);
        const dsdoc = logged ? await DiscussionModel.getStatus(domainId, did, this.user._id) : null;
        if (!dsdoc?.view && logged) {
            await Promise.all([
                DiscussionModel.inc(domainId, did, 'views', 1),
                DiscussionModel.setStatus(domainId, did, this.user._id, { view: true }),
            ]);
        }
        const [drdocs, pcount, drcount] = await this.paginate(
            DiscussionModel.getMultiReply(domainId, did), page, 'reply',
        );
        const replies = [...drdocs].sort((a: any, b: any) => (a._id < b._id ? -1 : 1));
        const postReactions = dsdoc?.react || {};
        const replyReactions: Record<string, any> = {};
        const uids = [ddoc.owner, ...replies.map((reply) => reply.owner)];
        for (const reply of replies as any) {
            if (reply.reply) uids.push(...reply.reply.map((item) => item.owner));
        }
        await Promise.all((replies as any[]).map(async (reply) => {
            replyReactions[reply._id.toHexString()] = logged
                ? await DiscussionModel.getReaction(domainId, DocumentModel.TYPE_DISCUSSION_REPLY, reply._id, this.user._id)
                : {};
        }));
        const udict = await UserModel.getList(domainId, uids);
        const canAccept = (ddoc.kind === 'qa')
            && (this.user.own(ddoc) || this.user.hasPerm(PERM.PERM_EDIT_DISCUSSION));
        const isOwner = this.user.own(ddoc);
        const reportCount = canModerate
            ? await reportColl.countDocuments({ domainId, did, status: 'open' })
            : 0;
        const rows = (replies as any[]).map((reply) => ({
            id: reply._id,
            owner: reply.owner,
            author: udict[reply.owner]?.uname || '—',
            content: reply.content,
            time: reply._id,
            edited: !!reply.edited,
            react: reply.react || {},
            myReactions: replyReactions[reply._id.toHexString()] || {},
            accepted: ddoc.acceptedReplyId && String(ddoc.acceptedReplyId) === String(reply._id),
            canEdit: this.user.own(reply) && this.user.hasPerm(PERM.PERM_EDIT_DISCUSSION_REPLY_SELF),
            canDelete: this.user.hasPerm(PERM.PERM_DELETE_DISCUSSION_REPLY)
                || (this.user.own(reply) && this.user.hasPerm(PERM.PERM_DELETE_DISCUSSION_REPLY_SELF))
                || (this.user.own(ddoc) && this.user.hasPerm(PERM.PERM_DELETE_DISCUSSION_REPLY_SELF_DISCUSSION)),
            canAccept: canAccept && !ddoc.acceptedReplyId,
            tails: (reply.reply || []).map((item) => ({
                content: item.content,
                author: udict[item.owner]?.uname || '—',
                time: item._id,
            })),
        }));
        this.view('dtoj_community_detail', {
            ddoc,
            node: nodeTitle(nodeDict, ddoc.parentId),
            nodeId: String(ddoc.parentId),
            visibilityLabel,
            scopeTitle,
            replies: rows,
            drcount,
            page,
            pages: pcount,
            udict,
            reactions: REACTIONS,
            postReactions,
            canReply: logged && this.user.hasPerm(PERM.PERM_REPLY_DISCUSSION),
            canReact: logged && this.user.hasPerm(PERM.PERM_ADD_REACTION),
            canEdit: this.user.own(ddoc)
                ? this.user.hasPerm(PERM.PERM_EDIT_DISCUSSION_SELF)
                : this.user.hasPerm(PERM.PERM_EDIT_DISCUSSION),
            canDelete: this.user.own(ddoc)
                ? this.user.hasPerm(PERM.PERM_DELETE_DISCUSSION_SELF)
                : this.user.hasPerm(PERM.PERM_DELETE_DISCUSSION),
            canModerate,
            isOwner,
            canReport: logged && !isOwner && !canModerate,
            canAudit: canModerate && !!ddoc.pending,
            reportCount,
            canPin: this.user.hasPerm(PERM.PERM_PIN_DISCUSSION),
            canHighlight: this.user.hasPerm(PERM.PERM_HIGHLIGHT_DISCUSSION),
            canLock: this.user.own(ddoc) || this.user.hasPerm(PERM.PERM_LOCK_DISCUSSION),
            canAccept,
            askUrl: logged
                ? `/community/new?node=qa${ddoc.pid ? `&pid=${encodeURIComponent(ddoc.pid)}` : ''}`
                    + `&source=${encodeURIComponent(`/community/p/${did.toHexString()}`)}`
                    + `&title=${encodeURIComponent(ddoc.title)}`
                : '',
        });
    }
}

class DtojCommunityNewHandler extends DtojPageHandler {
    @param('node', Types.String, true)
    @param('pid', Types.String, true)
    @param('quote', Types.String, true)
    @param('source', Types.String, true)
    @param('title', Types.String, true)
    async get(domainId: string, node = '', pid = '', quote = '', source = '', sourceTitle = '') {
        await ensureNodes(domainId);
        const activeNode = NODE_IDS.includes(node) && node !== 'announcement' ? node : 'qa';
        const clean = cleanQuote(quote);
        const sourcePath = cleanSource(source);
        const courses = await listCourses(domainId, this.user);
        const scope = defaultScope(this.user, activeNode, courses);
        this.view('dtoj_community_new', {
            nodes: NODES.filter((item) => item.id !== 'announcement'
                || this.user.hasPerm(PERM.PERM_EDIT_DISCUSSION)),
            node: activeNode,
            pid: String(pid || '').slice(0, 50),
            quote: clean,
            quoteSource: sourcePath,
            quoteTitle: String(sourceTitle || '').slice(0, 100),
            prefill: quotePrefill(clean, sourcePath, String(sourceTitle || '').slice(0, 100)),
            visibilityOptions: VISIBILITY_OPTIONS,
            visibility: scope.visibility,
            scopeId: scope.scopeId,
            courses,
        });
    }

    @param('node', Types.String)
    @param('title', Types.String)
    @param('content', Types.Content)
    @param('tags', Types.String, true)
    @param('pid', Types.String, true)
    @param('quote', Types.String, true)
    @param('quoteSource', Types.String, true)
    @param('quoteText', Types.String, true)
    @param('visibility', Types.String, true)
    @param('scopeId', Types.String, true)
    async post(
        domainId: string, node: string, title: string, content: string,
        tags = '', pid = '', quote = '', quoteSource = '', quoteText = '',
        visibility = '', scopeId = '',
    ) {
        await ensureNodes(domainId);
        if (!NODE_IDS.includes(node)) throw new ValidationError('node');
        if (node === 'announcement') {
            if (!this.user.hasPerm(PERM.PERM_EDIT_DISCUSSION)) throw new PermissionError(PERM.PERM_EDIT_DISCUSSION);
        } else if (!this.user.hasPerm(PERM.PERM_CREATE_DISCUSSION)) {
            throw new PermissionError(PERM.PERM_CREATE_DISCUSSION);
        }
        const cleanTitle = String(title || '').trim();
        if (!cleanTitle || cleanTitle.length > 100) throw new ValidationError('title');
        const text = String(content || '').trim();
        if (!text) throw new ValidationError('content');
        const nodeDict = await getNodeDict(domainId);
        // 版块开启审核时，学生的帖子先进入待审队列；教师发帖直接公开。
        const pending = !!nodeDict[node]?.audit && !isModerator(this.user);
        // 班级圈必须落在某个班级里；其余版块按提交的可见性（失败时回落到登录可见）。
        const scope = await resolvePostScope(
            domainId, this.user,
            node === 'group' ? VISIBILITY.COURSE : visibility,
            scopeId,
        );
        await this.limitRate('add_discussion', 3600, 60);
        const did = await DiscussionModel.add(
            domainId, DocumentModel.TYPE_DISCUSSION_NODE, node, this.user._id,
            cleanTitle, text, this.request.ip, false, node === 'announcement', false,
        );
        const quoteClean = cleanQuote(quoteText || quote);
        const sourceClean = cleanSource(quoteSource);
        await DiscussionModel.edit(domainId, did, {
            kind: node, tags: parseTags(tags), ...scope, pending,
            pid: String(pid || '').trim().slice(0, 50),
            quoteText: quoteClean, quoteSource: sourceClean,
        } as any);
        await addContribution(domainId, this.user._id, 2, 'post', { did });
        const link = this.url('dtoj_community_detail', { did });
        if (!pending) {
            await notifyMentions(domainId, `${cleanTitle}\n${text}`, this.user.uname, link, this.user._id);
            if (node === 'announcement') await broadcastAnnouncement(domainId, cleanTitle, link, this.user._id);
        }
        this.response.redirect = link;
    }
}

class DtojCommunityEditHandler extends DtojPageHandler {
    @param('did', Types.ObjectId)
    async get(domainId: string, did: ObjectId) {
        const ddoc = await loadEditablePost(this, domainId, did);
        const courses = await listCourses(domainId, this.user);
        this.view('dtoj_community_edit', {
            ddoc,
            courses,
            canChangeScope: isModerator(this.user),
            visibilityOptions: VISIBILITY_OPTIONS,
            visibility: ddoc.visibility ?? VISIBILITY.PUBLIC,
            scopeId: String(ddoc.scopeId || ''),
        });
    }

    @param('did', Types.ObjectId)
    @param('title', Types.String)
    @param('content', Types.Content)
    @param('visibility', Types.String, true)
    @param('scopeId', Types.String, true)
    async post(domainId: string, did: ObjectId, title: string, content: string, visibility = '', scopeId = '') {
        const ddoc = await loadEditablePost(this, domainId, did);
        const cleanTitle = String(title || '').trim();
        if (!cleanTitle || cleanTitle.length > 100) throw new ValidationError('title');
        const text = String(content || '').trim();
        if (!text) throw new ValidationError('content');
        const patch: any = {
            title: cleanTitle, content: text, editor: this.user._id, edited: true,
        };
        // 只有教师/管理员能改可见性与班级，其余人编辑时保持原值。
        if (isModerator(this.user)) {
            Object.assign(patch, await resolvePostScope(
                domainId, this.user,
                String(ddoc.parentId) === 'group' ? VISIBILITY.COURSE : visibility,
                scopeId || String(ddoc.scopeId || ''),
            ));
        }
        await DiscussionModel.edit(domainId, ddoc.docId, patch);
        this.response.redirect = this.url('dtoj_community_detail', { did });
    }
}

class DtojCommunityDeleteHandler extends DtojPageHandler {
    @param('did', Types.ObjectId)
    async post(domainId: string, did: ObjectId) {
        const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, did) as any;
        if (!ddoc) throw new DiscussionNotFoundError(domainId, did);
        if (this.user.own(ddoc)) this.checkPerm(PERM.PERM_DELETE_DISCUSSION_SELF);
        else this.checkPerm(PERM.PERM_DELETE_DISCUSSION);
        await DiscussionModel.del(domainId, did);
        if (ddoc.owner !== this.user._id) {
            notify(ddoc.owner, `你的帖子「${ddoc.title}」已被管理员删除。`);
        }
        this.response.redirect = this.url('dtoj_community');
    }
}

class DtojCommunityReplyHandler extends DtojPageHandler {
    @param('did', Types.ObjectId)
    @param('content', Types.Content)
    async post(domainId: string, did: ObjectId, content: string) {
        this.checkPerm(PERM.PERM_REPLY_DISCUSSION);
        const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, did) as any;
        if (!ddoc) throw new DiscussionNotFoundError(domainId, did);
        const scope = await buildViewScope(domainId, this.user);
        if (!canRead(ddoc, scope)) throw new PermissionError(PERM.PERM_VIEW_DISCUSSION);
        if (ddoc.pending && !this.user.own(ddoc) && !isModerator(this.user)) {
            throw new PermissionError(PERM.PERM_VIEW_DISCUSSION);
        }
        if (ddoc.lock) throw new DiscussionLockedError(domainId, did);
        const text = String(content || '').trim();
        if (!text) throw new ValidationError('content');
        await this.limitRate('add_discussion', 3600, 60);
        await DiscussionModel.addReply(domainId, did, this.user._id, text, this.request.ip);
        const link = this.url('dtoj_community_detail', { did });
        if (ddoc.owner !== this.user._id) {
            notify(ddoc.owner, `${this.user.uname} 回复了你的帖子「${ddoc.title}」：${link}`);
        }
        await notifyMentions(domainId, text, this.user.uname, link, this.user._id);
        this.response.redirect = `${this.url('dtoj_community_detail', { did })}#replies`;
    }
}

class DtojCommunityReplyEditHandler extends DtojPageHandler {
    @param('drid', Types.ObjectId)
    @param('content', Types.Content)
    async post(domainId: string, drid: ObjectId, content: string) {
        this.checkPerm(PERM.PERM_EDIT_DISCUSSION_REPLY_SELF);
        const drdoc = await DiscussionModel.getReply(domainId, drid);
        if (!drdoc) throw new DiscussionNotFoundError(domainId, drid);
        if (!this.user.own(drdoc)) throw new PermissionError(PERM.PERM_EDIT_DISCUSSION_REPLY_SELF);
        const text = String(content || '').trim();
        if (!text) throw new ValidationError('content');
        await DiscussionModel.editReply(domainId, drid, text, this.user._id, this.request.ip);
        this.response.redirect = this.url('dtoj_community_detail', { did: drdoc.parentId });
    }
}

class DtojCommunityReplyDeleteHandler extends DtojPageHandler {
    @param('drid', Types.ObjectId)
    async post(domainId: string, drid: ObjectId) {
        const drdoc = await DiscussionModel.getReply(domainId, drid);
        if (!drdoc) throw new DiscussionNotFoundError(domainId, drid);
        const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, drdoc.parentId) as any;
        const allowed = this.user.hasPerm(PERM.PERM_DELETE_DISCUSSION_REPLY)
            || (this.user.own(drdoc) && this.user.hasPerm(PERM.PERM_DELETE_DISCUSSION_REPLY_SELF))
            || (this.user.own(ddoc) && this.user.hasPerm(PERM.PERM_DELETE_DISCUSSION_REPLY_SELF_DISCUSSION));
        if (!allowed) throw new PermissionError(PERM.PERM_DELETE_DISCUSSION_REPLY);
        await DiscussionModel.delReply(domainId, drid);
        this.response.redirect = this.url('dtoj_community_detail', { did: drdoc.parentId });
    }
}

class DtojCommunityAcceptHandler extends DtojPageHandler {
    @param('did', Types.ObjectId)
    @param('drid', Types.ObjectId)
    async post(domainId: string, did: ObjectId, drid: ObjectId) {
        const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, did) as any;
        if (!ddoc) throw new DiscussionNotFoundError(domainId, did);
        if (ddoc.kind !== 'qa') throw new ValidationError('drid');
        if (!this.user.own(ddoc) && !this.user.hasPerm(PERM.PERM_EDIT_DISCUSSION)) {
            throw new PermissionError(PERM.PERM_EDIT_DISCUSSION);
        }
        if (ddoc.acceptedReplyId) throw new ValidationError('drid');
        const drdoc = await DiscussionModel.getReply(domainId, drid);
        if (!drdoc || String(drdoc.parentId) !== String(did)) throw new DiscussionNotFoundError(domainId, drid);
        await DiscussionModel.edit(domainId, did, { acceptedReplyId: drid } as any);
        await addContribution(domainId, drdoc.owner, 10, 'accepted', { did, drid });
        const link = this.url('dtoj_community_detail', { did });
        if (drdoc.owner !== this.user._id) {
            notify(drdoc.owner, `你的回答被采纳了：「${ddoc.title}」${link}`);
        }
        if (ddoc.owner !== this.user._id) {
            notify(ddoc.owner, `你帖子「${ddoc.title}」里的回答已被标为已解决。`);
        }
        this.response.redirect = this.url('dtoj_community_detail', { did });
    }
}

class DtojCommunityModerateHandler extends DtojPageHandler {
    @param('did', Types.ObjectId)
    @param('action', Types.String)
    async post(domainId: string, did: ObjectId, action: string) {
        const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, did) as any;
        if (!ddoc) throw new DiscussionNotFoundError(domainId, did);
        if (action === 'pin' || action === 'unpin') {
            this.checkPerm(PERM.PERM_PIN_DISCUSSION);
            await DiscussionModel.edit(domainId, did, { pin: action === 'pin' });
        } else if (action === 'highlight' || action === 'unhighlight') {
            this.checkPerm(PERM.PERM_HIGHLIGHT_DISCUSSION);
            const on = action === 'highlight';
            await DiscussionModel.edit(domainId, did, { highlight: on });
            if (on && !ddoc.highlight) {
                await addContribution(domainId, ddoc.owner, 20, 'highlight', { did });
                notify(ddoc.owner, `你的帖子「${ddoc.title}」被加精了。`);
            }
        } else if (action === 'lock' || action === 'unlock') {
            if (!this.user.own(ddoc)) this.checkPerm(PERM.PERM_LOCK_DISCUSSION);
            await DiscussionModel.edit(domainId, did, { lock: action === 'lock' });
        } else if (action === 'hide' || action === 'show') {
            this.checkPerm(PERM.PERM_EDIT_DISCUSSION);
            await DiscussionModel.edit(domainId, did, { hidden: action === 'hide' });
        } else {
            throw new ValidationError('action');
        }
        this.response.redirect = this.url('dtoj_community_detail', { did });
    }
}

class DtojCommunityReactHandler extends DtojPageHandler {
    @param('did', Types.ObjectId)
    @param('target', Types.String)
    @param('id', Types.ObjectId)
    @param('emoji', Types.String)
    async post(domainId: string, did: ObjectId, target: string, id: ObjectId, emoji: string) {
        this.checkPerm(PERM.PERM_ADD_REACTION);
        if (!REACTIONS.includes(emoji)) throw new ValidationError('emoji');
        if (target === 'reply') {
            const drdoc = await DiscussionModel.getReply(domainId, id);
            if (!drdoc || String(drdoc.parentId) !== String(did)) throw new DiscussionNotFoundError(domainId, id);
        } else if (target !== 'post') {
            throw new ValidationError('target');
        }
        const docType = target === 'reply'
            ? DocumentModel.TYPE_DISCUSSION_REPLY
            : DocumentModel.TYPE_DISCUSSION;
        const [, sdoc] = await DiscussionModel.react(domainId, docType, id, emoji, this.user._id);
        if (!sdoc) {
            // 已经有这条反应时再点一次就是取消。
            await DiscussionModel.react(domainId, docType, id, emoji, this.user._id, true);
        }
        this.response.redirect = this.url('dtoj_community_detail', { did });
    }
}

async function loadEditablePost(handler: DtojPageHandler, domainId: string, did: ObjectId) {
    const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, did) as any;
    if (!ddoc) throw new DiscussionNotFoundError(domainId, did);
    if (handler.user.own(ddoc)) handler.checkPerm(PERM.PERM_EDIT_DISCUSSION_SELF);
    else handler.checkPerm(PERM.PERM_EDIT_DISCUSSION);
    return ddoc;
}

class DtojCommunityAuditHandler extends DtojPageHandler {
    async get() {
        // 这个方法没有 @param，框架不会按位置传参，domainId 需要从 args 里取。
        const domainId = String((this.args as any)?.domainId || 'system');
        this.checkPerm(PERM.PERM_EDIT_DISCUSSION);
        const [pending, reports] = await Promise.all([
            DocumentModel.getMulti(domainId, DocumentModel.TYPE_DISCUSSION, { pending: true })
                .sort({ _id: 1 }).limit(100).toArray() as Promise<any[]>,
            reportColl.find({ domainId, status: 'open' }).sort({ time: -1 }).limit(100).toArray(),
        ]);
        const dids = [...new Set([
            ...pending.map((ddoc) => String(ddoc.docId)),
            ...reports.map((item) => String(item.did)),
        ])];
        const ddocs = dids.length
            ? await DocumentModel.getMulti(domainId, DocumentModel.TYPE_DISCUSSION, {
                docId: { $in: dids.map((id) => new ObjectId(id)) },
            }).toArray() as any[]
            : [];
        const dict: Record<string, any> = {};
        for (const ddoc of ddocs) dict[ddoc.docId.toHexString()] = ddoc;
        const nodeDict = await getNodeDict(domainId);
        const owners = [...new Set([
            ...pending.map((ddoc) => ddoc.owner),
            ...reports.map((item) => item.reporter),
        ])];
        const udict = await UserModel.getList(domainId, owners);
        this.view('dtoj_community_audit', {
            pending: pending.map((ddoc) => ({
                did: ddoc.docId,
                title: ddoc.title,
                owner: ddoc.owner,
                author: udict[ddoc.owner]?.uname || '—',
                node: nodeTitle(nodeDict, ddoc.parentId),
                time: ddoc._id.getTimestamp(),
            })),
            reports: reports.map((item) => ({
                rid: item._id,
                did: item.did,
                title: dict[String(item.did)]?.title || '（帖子已删除）',
                reporter: udict[item.reporter]?.uname || '—',
                reason: item.reason,
                time: item.time,
            })),
        });
    }
}

class DtojCommunityNodeAuditHandler extends DtojPageHandler {
    @param('node', Types.String)
    @param('audit', Types.String)
    async post(domainId: string, node: string, audit: string) {
        this.checkPerm(PERM.PERM_EDIT_DISCUSSION);
        if (!NODE_IDS.includes(node)) throw new ValidationError('node');
        await DocumentModel.set(domainId, DocumentModel.TYPE_DISCUSSION_NODE, node, {
            audit: Number(audit) === 1 ? 1 : 0,
        } as any);
        this.response.redirect = this.request.headers.referer || this.url('dtoj_community');
    }
}

class DtojCommunityAuditActionHandler extends DtojPageHandler {
    @param('did', Types.ObjectId)
    @param('action', Types.String)
    @param('reason', Types.String, true)
    async post(domainId: string, did: ObjectId, action: string, reason = '') {
        this.checkPerm(PERM.PERM_EDIT_DISCUSSION);
        const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, did) as any;
        if (!ddoc) throw new DiscussionNotFoundError(domainId, did);
        if (action === 'approve') {
            await DiscussionModel.edit(domainId, did, { pending: false, auditReason: '' } as any);
            notify(ddoc.owner, `你的帖子「${ddoc.title}」已通过审核。${this.url('dtoj_community_detail', { did })}`);
        } else if (action === 'reject') {
            const text = String(reason || '').trim().slice(0, 200) || '内容不符合社区规范';
            await DiscussionModel.edit(domainId, did, {
                pending: false, auditReason: text, hidden: true,
            } as any);
            notify(ddoc.owner, `你的帖子「${ddoc.title}」未通过审核：${text}`);
        } else {
            throw new ValidationError('action');
        }
        this.response.redirect = this.request.headers.referer || this.url('dtoj_community_audit');
    }
}

class DtojCommunityReportHandler extends DtojPageHandler {
    @param('did', Types.ObjectId)
    @param('reason', Types.String)
    async post(domainId: string, did: ObjectId, reason: string) {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, did) as any;
        if (!ddoc) throw new DiscussionNotFoundError(domainId, did);
        if (this.user.own(ddoc)) throw new ValidationError('did');
        const text = String(reason || '').trim();
        if (text.length < 2) throw new ValidationError('reason');
        await this.limitRate('report_discussion', 3600, 10);
        const exists = await reportColl.findOne({
            domainId, did, reporter: this.user._id, status: 'open',
        });
        if (!exists) {
            await reportColl.insertOne({
                domainId, did, reporter: this.user._id,
                reason: text.slice(0, 200), status: 'open', time: new Date(),
            });
        }
        this.response.redirect = this.url('dtoj_community_detail', { did });
    }
}

class DtojCommunityReportActionHandler extends DtojPageHandler {
    @param('rid', Types.ObjectId)
    @param('action', Types.String)
    async post(domainId: string, rid: ObjectId, action: string) {
        this.checkPerm(PERM.PERM_EDIT_DISCUSSION);
        const report = await reportColl.findOne({ _id: rid, domainId, status: 'open' });
        if (!report) throw new ValidationError('rid');
        if (action === 'hide') {
            const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, report.did) as any;
            if (ddoc) {
                await DocumentModel.set(domainId, DocumentModel.TYPE_DISCUSSION, report.did, { hidden: true } as any);
                notify(ddoc.owner, `你的帖子「${ddoc.title}」因举报被隐藏，如有疑问请联系老师。`);
            }
            await reportColl.updateOne({ _id: rid }, { $set: { status: 'handled', handleAt: new Date() } });
        } else if (action === 'ignore') {
            await reportColl.updateOne({ _id: rid }, { $set: { status: 'ignored', handleAt: new Date() } });
        } else {
            throw new ValidationError('action');
        }
        this.response.redirect = this.url('dtoj_community_audit');
    }
}

class DtojCommunityDashboardHandler extends DtojPageHandler {
    async get() {
        // 这个方法没有 @param，domainId 需要从 args 里取。
        const domainId = String((this.args as any)?.domainId || 'system');
        this.checkPerm(PERM.PERM_EDIT_DISCUSSION);
        const stats = await collectCommunityStats(domainId);
        this.view('dtoj_community_dashboard', {
            stats,
            cards: [
                { label: '总帖数', value: stats.totalPosts, hint: `近 7 天 +${stats.weekPosts}` },
                { label: '回复数', value: stats.totalReplies, hint: `近 7 天 +${stats.weekReplies}` },
                {
                    label: '回答率', value: `${stats.answerRate}%`,
                    hint: `${stats.qaSolved}/${stats.qaTotal} 个提问已解决`,
                },
                { label: '平均首次响应', value: stats.avgResponse, hint: '最近 500 个帖子' },
                { label: '待审核', value: stats.pending, hint: '点击处理', href: '/community/audit' },
                { label: '未处理举报', value: stats.openReports, hint: '点击处理', href: '/community/audit' },
                { label: '已隐藏帖子', value: stats.hiddenCount, hint: '不对外展示' },
            ],
        });
    }
}

class DtojCommunityExportHandler extends DtojPageHandler {
    @param('type', Types.String, true)
    async get(domainId: string, type = 'stats') {
        this.checkPerm(PERM.PERM_EDIT_DISCUSSION);
        let csv: string;
        let filename: string;
        if (type === 'posts') {
            const ddocs = await DocumentModel.getMulti(domainId, DocumentModel.TYPE_DISCUSSION, {})
                .sort({ _id: -1 }).limit(5000).toArray() as any[];
            const nodeDict = await getNodeDict(domainId);
            const udict = await UserModel.getList(domainId, ddocs.map((ddoc: any) => ddoc.owner));
            const scopeIds = [...new Set(ddocs.map((ddoc: any) => ddoc.scopeId).filter(Boolean))];
            const courseTitles: Record<string, string> = {};
            await Promise.all(scopeIds.map(async (id: any) => {
                const tid = ObjectId.isValid(String(id)) ? new ObjectId(String(id)) : null;
                const tdoc = tid ? await TrainingModel.get(domainId, tid) : null;
                if (tdoc) courseTitles[String(id)] = tdoc.title;
            }));
            csv = csvText([
                ['帖子ID', '标题', '版块', '作者', '可见性', '班级', '状态', '回复数', '浏览数', '发布时间', '链接'],
                ...ddocs.map((ddoc: any) => [
                    ddoc.docId.toHexString(),
                    ddoc.title,
                    nodeTitle(nodeDict, ddoc.parentId),
                    udict[ddoc.owner]?.uname || '—',
                    VISIBILITY_LABELS[ddoc.visibility ?? VISIBILITY.PUBLIC] || VISIBILITY_LABELS[VISIBILITY.PUBLIC],
                    ddoc.scopeId ? (courseTitles[String(ddoc.scopeId)] || '') : '',
                    ddoc.pending ? '待审' : (ddoc.hidden ? '已隐藏' : '公开'),
                    ddoc.nReply || 0,
                    ddoc.views || 0,
                    ddoc._id.getTimestamp().toISOString(),
                    `/community/p/${ddoc.docId.toHexString()}`,
                ]),
            ]);
            filename = 'community-posts.csv';
        } else {
            const stats = await collectCommunityStats(domainId);
            csv = csvText([
                ['指标', '数值'],
                ['总帖数', stats.totalPosts],
                ['回复数', stats.totalReplies],
                ['近 7 天发帖', stats.weekPosts],
                ['近 7 天回复', stats.weekReplies],
                ['问答数', stats.qaTotal],
                ['已解决问答', stats.qaSolved],
                ['回答率', `${stats.answerRate}%`],
                ['平均首次响应', stats.avgResponse],
                ['待审核', stats.pending],
                ['未处理举报', stats.openReports],
                ['已隐藏帖子', stats.hiddenCount],
                [],
                ['版块', '帖子数', '待审数'],
                ...stats.nodes.map((item) => [item.title, item.posts, item.pending]),
                [],
                ['班级', '帖子数'],
                ...stats.courses.map((item) => [item.title, item.posts]),
            ]);
            filename = 'community-stats.csv';
        }
        this.response.template = null;
        this.response.body = csv;
        this.response.type = 'text/csv; charset=utf-8';
        this.response.disposition = `attachment; filename="${filename}"`;
    }
}

const titles = {
    dtoj_community: '社区',
    dtoj_community_detail: '帖子',
    dtoj_community_new: '发帖',
    dtoj_community_edit: '编辑帖子',
    dtoj_community_audit: '待审与举报',
    dtoj_community_dashboard: '教师看板',
    dtoj_community_export: '导出',
};

export async function apply(ctx: Context) {
    await applyContribution();
    await db.ensureIndexes(reportColl, { key: { domainId: 1, did: 1, status: 1 } });
    // 原生 /discuss 的详情、编辑与 raw 路由仍然可用，这里补上同样的校验，防止绕过列表直链读取。
    for (const name of ['DiscussionDetail', 'DiscussionEdit', 'DiscussionRaw']) {
        ctx.on(`handler/before/${name}`, async (h: any) => {
            // discussion.get 默认只取公开字段，这里按 did 重新取完整文档。
            const did = h?.ddoc?._id;
            if (!did) return;
            const domainId = h.args?.domainId || 'system';
            const ddoc = await DocumentModel.get(domainId, DocumentModel.TYPE_DISCUSSION, did) as any;
            if (!ddoc) return;
            if (ddoc.hidden && !h.user?.own?.(ddoc) && !isModerator(h.user)) {
                throw new DiscussionNotFoundError(domainId, ddoc._id);
            }
            if (ddoc.pending && !h.user?.own?.(ddoc) && !isModerator(h.user)) {
                throw new PermissionError(PERM.PERM_VIEW_DISCUSSION);
            }
            const scope = await buildViewScope(domainId, h.user);
            if (!canRead(ddoc, scope) || isSolutionLocked(ddoc, scope)) {
                throw new PermissionError(PERM.PERM_VIEW_DISCUSSION);
            }
        });
    }
    ctx.Route('dtoj_community', '/community', DtojCommunityHandler, PERM.PERM_VIEW_DISCUSSION);
    ctx.Route('dtoj_community_detail', '/community/p/:did', DtojCommunityDetailHandler, PERM.PERM_VIEW_DISCUSSION);
    ctx.Route('dtoj_community_new', '/community/new', DtojCommunityNewHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_edit', '/community/p/:did/edit', DtojCommunityEditHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_delete', '/community/p/:did/delete', DtojCommunityDeleteHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_reply', '/community/p/:did/reply', DtojCommunityReplyHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_reply_edit', '/community/r/:drid/edit', DtojCommunityReplyEditHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_reply_delete', '/community/r/:drid/delete', DtojCommunityReplyDeleteHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_accept', '/community/p/:did/accept', DtojCommunityAcceptHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_moderate', '/community/p/:did/moderate', DtojCommunityModerateHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_react', '/community/p/:did/react', DtojCommunityReactHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_audit', '/community/audit', DtojCommunityAuditHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_audit_action', '/community/p/:did/audit', DtojCommunityAuditActionHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_node_audit', '/community/node/:node/audit', DtojCommunityNodeAuditHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_report', '/community/p/:did/report', DtojCommunityReportHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_report_action', '/community/report/:rid/:action', DtojCommunityReportActionHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_dashboard', '/community/dashboard', DtojCommunityDashboardHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_community_export', '/community/export', DtojCommunityExportHandler, PRIV.PRIV_USER_PROFILE);
    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, titles);
    }
}
