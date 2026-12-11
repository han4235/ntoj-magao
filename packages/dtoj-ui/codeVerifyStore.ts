import {
    ContestModel,
    db,
    DomainModel,
    Logger,
    ObjectId,
    PERM,
    PRIV,
    ProblemModel,
    RecordModel,
    STATUS,
    type Handler,
} from 'hydrooj';
import { requestHomeworkAiFeedback } from './homeworkGrading';
import {
    buildAiVerifyQuestionPrompt,
    buildHistoricalDnaBaseline,
    buildLocalFallbackQuestion,
    CODE_VERIFY_COOLDOWN_SEC,
    CODE_VERIFY_DURATION_SEC,
    CODE_VERIFY_PASS_EXEMPTION_COUNT,
    evaluateCodeOriginalityRisk,
    extractCodeDna,
    parseAiVerifyQuestionJson,
    resolveVerifyLangFamily,
    type CodeDnaProfile,
    type CodeVerifyQuestion,
} from './codeVerifyRules';

const logger = new Logger('dtoj-code-verify');

export const CODE_VERIFY_TELEMETRY_COLL = 'dtoj_code_verify_telemetry';
export const CODE_VERIFY_STATE_COLL = 'dtoj_code_verify_state';
export const CODE_VERIFY_CHALLENGE_COLL = 'dtoj_code_verify_challenge';
export const CODE_VERIFY_CONFIG_COLL = 'dtoj_code_verify_config';

/** 查询当前域是否开启「防 AI 原创代码微验证」（默认开启，管理员可随时关闭/开启） */
export async function isCodeVerifyEnabled(domainId: string): Promise<boolean> {
    if (!domainId) return true;
    const doc = await db.collection(CODE_VERIFY_CONFIG_COLL).findOne(
        { _id: domainId },
        { projection: { enabled: 1 } },
    );
    return doc ? doc.enabled !== false : true;
}

/** 管理员更新当前域「防 AI 原创代码微验证」开关（即时生效，无需重启） */
export async function setCodeVerifyEnabled(
    domainId: string,
    enabled: boolean,
    operatorUid: number,
): Promise<boolean> {
    const cleanDomainId = typeof domainId === 'string' ? domainId.trim() : '';
    if (!cleanDomainId) throw new Error('invalid domainId');
    const normalized = Boolean(enabled);
    const now = new Date();
    await db.collection(CODE_VERIFY_CONFIG_COLL).updateOne(
        { _id: cleanDomainId },
        {
            $set: {
                domainId: cleanDomainId,
                enabled: normalized,
                updatedBy: operatorUid,
                updatedAt: now,
            },
        },
        { upsert: true },
    );
    return normalized;
}

export type CodeVerifyTelemetryKind = 'view' | 'sample_copy' | 'statement_copy' | 'pretest' | 'code_paste';
export type CodeVerifyChallengeStatus = 'pending' | 'active' | 'passed' | 'failed' | 'overridden';
export type CodeVerifyFailReason = 'wrong_answer' | 'timeout' | 'tab_switch';

export interface CodeVerifyTelemetryDoc {
    _id: string;
    domainId: string;
    uid: number;
    pid: number;
    firstViewedAt?: Date;
    lastViewedAt?: Date;
    sampleCopiedAt?: Date;
    statementCopiedAt?: Date;
    codePastedAt?: Date;
    pretestCount?: number;
    updatedAt: Date;
}

export interface CodeVerifyStateDoc {
    _id: string;
    domainId: string;
    uid: number;
    pid: number;
    cooldownUntil?: Date | null;
    mustVerifyNext: boolean;
    diamondForfeited: boolean;
    failCount: number;
    lastFailedAt?: Date | null;
    overrideBy?: number | null;
    overrideAt?: Date | null;
    rateExemptionRemaining?: number;
    lastPassedAt?: Date | null;
    updatedAt: Date;
}

export interface CodeVerifyChallengeDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    pid: number;
    problemTitle: string;
    lang: string;
    code: string;
    files?: Record<string, string>;
    submitTid?: ObjectId;
    contestRule?: string;
    team?: number;
    submissionOrigin: string;
    classroomId?: ObjectId;
    trid?: ObjectId;
    riskScore: number;
    riskReasons: string[];
    status: CodeVerifyChallengeStatus;
    failReason?: CodeVerifyFailReason;
    question?: CodeVerifyQuestion;
    selectedIndex?: number;
    startedAt?: Date;
    expiresAt?: Date;
    completedAt?: Date;
    rid?: ObjectId;
    teacherReviewed?: 'confirmed' | 'released';
    teacherReviewer?: number;
    teacherReviewedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_code_verify_telemetry: CodeVerifyTelemetryDoc;
        dtoj_code_verify_state: CodeVerifyStateDoc;
        dtoj_code_verify_challenge: CodeVerifyChallengeDoc;
    }
}

let indexPromise: Promise<void> | null = null;

export async function ensureCodeVerifyIndexes(): Promise<void> {
    if (!indexPromise) {
        indexPromise = Promise.all([
            db.collection(CODE_VERIFY_TELEMETRY_COLL).createIndex({ domainId: 1, uid: 1, updatedAt: -1 }),
            db.collection(CODE_VERIFY_STATE_COLL).createIndex({ domainId: 1, uid: 1, updatedAt: -1 }),
            db.collection(CODE_VERIFY_CHALLENGE_COLL).createIndex({ domainId: 1, uid: 1, pid: 1, createdAt: -1 }),
            db.collection(CODE_VERIFY_CHALLENGE_COLL).createIndex({ domainId: 1, status: 1, createdAt: -1 }),
            db.collection(CODE_VERIFY_CHALLENGE_COLL).createIndex({ domainId: 1, submitTid: 1, createdAt: -1 }),
        ]).then(() => undefined).catch((err) => {
            indexPromise = null;
            throw err;
        });
    }
    await indexPromise;
}

function pairDocId(domainId: string, uid: number, pid: number): string {
    return `${domainId}:${uid}:${pid}`;
}

function userStateDocId(domainId: string, uid: number): string {
    return `${domainId}:${uid}:_user`;
}

function isOfficialExamProblem(pdoc: any): boolean {
    const tags = Array.isArray(pdoc?.tag) ? pdoc.tag : [];
    return tags.some((t: unknown) => /官方真题|真题/i.test(String(t || '')));
}

export function isVerifyExemptUser(user: any): boolean {
    if (!user || !Number.isInteger(user._id) || user._id <= 1) return true;
    if (user.hasPriv?.(PRIV.PRIV_MANAGE_ALL_DOMAIN)) return true;
    return Boolean(
        user.hasPerm?.(PERM.PERM_EDIT_DOMAIN)
        || user.hasPerm?.(PERM.PERM_EDIT_PROBLEM)
        || user.hasPerm?.(PERM.PERM_EDIT_HOMEWORK)
        || user.hasPerm?.(PERM.PERM_EDIT_CONTEST)
        || user.hasPerm?.(PERM.PERM_MANAGE_STUDENT),
    );
}

/** 记录题目页首次开题、样例复制、题面正文复制、大段代码粘贴与自测运行信标 */
export async function recordProblemTelemetry(
    domainId: string,
    uid: number,
    pid: number,
    kind: CodeVerifyTelemetryKind,
    now: Date = new Date(),
): Promise<void> {
    if (!domainId || !Number.isInteger(uid) || uid <= 1 || !Number.isInteger(pid) || pid <= 0) return;
    await ensureCodeVerifyIndexes();
    const _id = pairDocId(domainId, uid, pid);
    const $set: Record<string, unknown> = { domainId, uid, pid, updatedAt: now };
    const $setOnInsert: Record<string, unknown> = { firstViewedAt: now };
    const $inc: Record<string, number> = {};

    if (kind === 'view') {
        $set.lastViewedAt = now;
    } else if (kind === 'sample_copy') {
        $set.sampleCopiedAt = now;
    } else if (kind === 'statement_copy') {
        $set.statementCopiedAt = now;
    } else if (kind === 'code_paste') {
        $set.codePastedAt = now;
    } else if (kind === 'pretest') {
        $inc.pretestCount = 1;
    }

    const update: Record<string, unknown> = { $set, $setOnInsert };
    if (Object.keys($inc).length) update.$inc = $inc;
    await db.collection(CODE_VERIFY_TELEMETRY_COLL).updateOne({ _id }, update as any, { upsert: true });
}

/** 查询某学生某题是否因原创验证未通过而被熔断首通/破冰紫钻资格 */
export async function isDiamondForfeitedForProblem(
    domainId: string,
    uid: number,
    pid: number,
): Promise<boolean> {
    if (!domainId || !Number.isInteger(uid) || uid <= 1 || !Number.isInteger(pid) || pid <= 0) return false;
    const doc = await db.collection(CODE_VERIFY_STATE_COLL).findOne(
        { _id: pairDocId(domainId, uid, pid), diamondForfeited: true },
        { projection: { _id: 1 } },
    );
    return Boolean(doc);
}

async function loadStudentHistoricalBaseline(
    domainId: string,
    uid: number,
    excludePid: number,
    langFamily: 'cpp' | 'python',
) {
    const recent = await RecordModel.coll.find({
        domainId,
        uid,
        pid: { $ne: excludePid },
        status: STATUS.STATUS_ACCEPTED,
        contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
    }).project<{ code?: string; lang?: string }>({ code: 1, lang: 1 }).sort({ _id: -1 }).limit(18).toArray();

    const profiles: CodeDnaProfile[] = [];
    for (const r of recent) {
        if (!r.code || resolveVerifyLangFamily(r.lang || '') !== langFamily) continue;
        profiles.push(extractCodeDna(r.code, langFamily));
        if (profiles.length >= 12) break;
    }
    return buildHistoricalDnaBaseline(profiles);
}

export interface SubmitVerifyPayload {
    handler: Handler;
    domainId: string;
    pdoc: any;
    lang: string;
    code: string;
    files?: Record<string, string>;
    submitTid?: ObjectId;
    tdoc?: any;
    team?: number;
    submissionOrigin: string;
    classroomId?: ObjectId;
    trid?: ObjectId;
}

export interface SubmitVerifyGateResult {
    redirect?: string;
    cid?: string;
    cooldownError?: string;
}

/**
 * 提交前原创门禁主入口（挂接在 ProblemSubmitHandler.post 的 record.add 之前）：
 * 1. 跳过老师/管理员、非 C++/Python 题与极短代码（<12 有效行）；
 * 2. 若处于 3 分钟失败冷却期直接返回友好倒计时提示；
 * 3. 执行 15ms 本地四维画像打分；低风险直通评测，高疑或失败后重交则暂存并跳转 60 秒验证页。
 */
export async function evaluateAndGateSubmission(
    payload: SubmitVerifyPayload,
    gate: SubmitVerifyGateResult,
): Promise<void> {
    const { handler, domainId, pdoc, lang, code } = payload;
    const uid = Number(handler.user?._id) || 0;
    const pid = Number(pdoc?.docId) || 0;
    if (!domainId || uid <= 1 || pid <= 0 || !code) return;
    if (isVerifyExemptUser(handler.user)) return;
    if (pdoc.owner === uid) return;
    if (!(await isCodeVerifyEnabled(domainId))) return;

    const langFamily = resolveVerifyLangFamily(lang);
    if (!langFamily) return;

    await ensureCodeVerifyIndexes();
    const now = new Date();
    const stateId = pairDocId(domainId, uid, pid);
    const userStateId = userStateDocId(domainId, uid);
    const [stateDoc, userStateDoc, telemetryDoc, domainUserDoc, priorSubDoc] = await Promise.all([
        db.collection(CODE_VERIFY_STATE_COLL).findOne({ _id: stateId }),
        db.collection(CODE_VERIFY_STATE_COLL).findOne({ _id: userStateId }),
        db.collection(CODE_VERIFY_TELEMETRY_COLL).findOne({ _id: stateId }),
        db.collection('domain.user').findOne(
            { domainId, uid },
            { projection: { rp: 1 } },
        ),
        RecordModel.coll.findOne(
            {
                domainId,
                uid,
                pid,
                contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
            },
            { projection: { _id: 1 } },
        ),
    ]);

    // 1. 3 分钟失败冷却期检查
    if (stateDoc?.cooldownUntil && stateDoc.cooldownUntil.getTime() > now.getTime()) {
        const remainSec = Math.ceil((stateDoc.cooldownUntil.getTime() - now.getTime()) / 1000);
        const mins = Math.floor(remainSec / 60);
        const secs = remainSec % 60;
        const timeText = mins > 0 ? `${mins} 分 ${secs} 秒` : `${secs} 秒`;
        gate.cooldownError = `本题上次原创验证未通过，请先利用冷却时间把代码每一行逻辑梳理清楚，${timeText} 后可重新提交验证。`;
        return;
    }

    // 2. 近 15 分钟跨题连刷检测
    const fifteenMinAgoOid = ObjectId.createFromTime(Math.max(0, Math.floor((now.getTime() - 15 * 60 * 1000) / 1000)));
    const recentPids = await RecordModel.coll.distinct('pid', {
        domainId,
        uid,
        _id: { $gte: fifteenMinAgoOid },
        pid: { $ne: pid },
        contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
    });

    const baseline = await loadStudentHistoricalBaseline(domainId, uid, pid, langFamily);
    const statementText = typeof pdoc.content === 'string' ? pdoc.content : JSON.stringify(pdoc.content || '');
    const solveDurationSec = telemetryDoc?.firstViewedAt
        ? Math.max(0, (now.getTime() - telemetryDoc.firstViewedAt.getTime()) / 1000)
        : null;
    const isOfficialExam = isOfficialExamProblem(pdoc);

    const risk = evaluateCodeOriginalityRisk({
        code,
        lang,
        difficulty: Number(pdoc.difficulty) || 2,
        studentRp: Number(domainUserDoc?.rp) || 0,
        statementLength: statementText.length,
        solveDurationSec,
        recentCrossProblemCount: Array.isArray(recentPids) ? recentPids.length : 0,
        sampleCopied: Boolean(telemetryDoc?.sampleCopiedAt),
        usedPretest: (telemetryDoc?.pretestCount || 0) > 0,
        statementCopied: Boolean(telemetryDoc?.statementCopiedAt),
        isOfficialExam,
        hasPriorSubmission: Boolean(priorSubDoc),
        codePasted: Boolean(telemetryDoc?.codePastedAt),
        baseline,
        forceVerify: Boolean(stateDoc?.mustVerifyNext),
    });

    if (!risk.triggered) return;

    // 规则 4：通过一次微验证后授予 2 次纯速率/粘贴类免检额度（仅限普通练习题且无 AI 指纹；官方真题与 AI 指纹绝不豁免）
    if (risk.canUseRateExemption && (userStateDoc?.rateExemptionRemaining || 0) > 0) {
        const consumed = await db.collection(CODE_VERIFY_STATE_COLL).findOneAndUpdate(
            { _id: userStateId, rateExemptionRemaining: { $gt: 0 } },
            { $inc: { rateExemptionRemaining: -1 }, $set: { updatedAt: now } },
            { returnDocument: 'after' },
        );
        if (consumed) return;
    }

    // 3. 命中高疑或冷却重考：暂存提交载荷，不进入 record.add
    const cid = new ObjectId();
    const challengeDoc: CodeVerifyChallengeDoc = {
        _id: cid,
        domainId,
        uid,
        pid,
        problemTitle: String(pdoc.title || `P${pid}`).slice(0, 120),
        lang,
        code,
        ...(payload.files && Object.keys(payload.files).length ? { files: payload.files } : {}),
        ...(payload.submitTid ? { submitTid: payload.submitTid } : {}),
        ...(payload.tdoc?.rule ? { contestRule: String(payload.tdoc.rule) } : {}),
        ...(payload.team ? { team: payload.team } : {}),
        submissionOrigin: payload.submissionOrigin || 'problem',
        ...(payload.classroomId ? { classroomId: payload.classroomId } : {}),
        ...(payload.trid ? { trid: payload.trid } : {}),
        riskScore: risk.riskScore,
        riskReasons: risk.reasons,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
    };
    await db.collection(CODE_VERIFY_CHALLENGE_COLL).insertOne(challengeDoc);

    // 后台异步预热 AI 出题：利用学生阅读规则说明的 5~12 秒完成出题，不阻塞跳转
    void prefetchVerifyQuestion(challengeDoc);

    gate.cid = cid.toHexString();
    gate.redirect = handler.url('dtoj_code_verify', { pid: pdoc.pid || pdoc.docId, cid });
}

const AI_VERIFY_QUESTION_TIMEOUT_MS = 25000;
const pendingQuestionPrefetch = new Map<string, Promise<CodeVerifyQuestion>>();

async function generateVerifyQuestionWithTimeout(
    code: string,
    langFamily: 'cpp' | 'python',
    excludeSignatures: string[],
    excludeQuestions: string[],
): Promise<CodeVerifyQuestion> {
    const prompt = buildAiVerifyQuestionPrompt(code, langFamily, excludeQuestions);
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
        const aiText = await Promise.race<string>([
            requestHomeworkAiFeedback(prompt),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(`AI verify question timeout (${AI_VERIFY_QUESTION_TIMEOUT_MS}ms)`)), AI_VERIFY_QUESTION_TIMEOUT_MS);
            }),
        ]);
        const parsed = parseAiVerifyQuestionJson(aiText, code);
        if (parsed && !excludeSignatures.includes(parsed.signature)) {
            return parsed;
        }
        logger.warn('AI verify question invalid or duplicated, fallback to local');
    } catch (err) {
        logger.warn('AI verify question fallback to local: %s', err instanceof Error ? err.message : String(err));
    } finally {
        if (timer) clearTimeout(timer);
    }
    return buildLocalFallbackQuestion(code, langFamily, excludeSignatures);
}

function prefetchVerifyQuestion(doc: CodeVerifyChallengeDoc): Promise<CodeVerifyQuestion> {
    const key = doc._id.toHexString();
    const existing = pendingQuestionPrefetch.get(key);
    if (existing) return existing;

    const promise = (async () => {
        const prevChallenges = await db.collection(CODE_VERIFY_CHALLENGE_COLL).find({
            domainId: doc.domainId,
            uid: doc.uid,
            pid: doc.pid,
            _id: { $ne: doc._id },
            question: { $exists: true },
        }).project<{ question?: CodeVerifyQuestion }>({ question: 1 }).sort({ createdAt: -1 }).limit(5).toArray();
        const excludeSigs = prevChallenges.map((c) => c.question?.signature).filter(Boolean) as string[];
        const excludeQs = prevChallenges.map((c) => c.question?.question).filter(Boolean) as string[];
        const langFamily = resolveVerifyLangFamily(doc.lang) || 'cpp';
        const question = await generateVerifyQuestionWithTimeout(doc.code, langFamily, excludeSigs, excludeQs);

        // 预热完成时若仍为 pending，提前落盘以便点击「开始」0ms 秒出（不启动倒计时）
        await db.collection(CODE_VERIFY_CHALLENGE_COLL).updateOne(
            { _id: doc._id, status: 'pending', question: { $exists: false } },
            { $set: { question, updatedAt: new Date() } },
        ).catch(() => {});
        return question;
    })().finally(() => {
        pendingQuestionPrefetch.delete(key);
    });

    pendingQuestionPrefetch.set(key, promise);
    return promise;
}

/** 学生点击「开始 60 秒作答」：复用后台预热题目（若尚未完成则等待同一请求）并锁定服务端 60 秒截止时间 */
export async function startVerifyChallenge(
    domainId: string,
    cid: ObjectId,
    uid: number,
): Promise<{ challenge: CodeVerifyChallengeDoc; remainingSec: number }> {
    await ensureCodeVerifyIndexes();
    const doc = await db.collection(CODE_VERIFY_CHALLENGE_COLL).findOne({ domainId, _id: cid, uid });
    if (!doc) throw new Error('验证任务不存在');

    const now = new Date();
    if (doc.status === 'active' && doc.question && doc.expiresAt) {
        const rem = Math.max(0, Math.ceil((doc.expiresAt.getTime() - now.getTime()) / 1000));
        if (rem <= 0) {
            await markChallengeFailed(doc, 'timeout', undefined, now);
            const updated = await db.collection(CODE_VERIFY_CHALLENGE_COLL).findOne({ _id: cid });
            return { challenge: updated || { ...doc, status: 'failed', failReason: 'timeout' }, remainingSec: 0 };
        }
        return { challenge: doc, remainingSec: rem };
    }
    if (doc.status !== 'pending') {
        return { challenge: doc, remainingSec: 0 };
    }

    const question = doc.question || await prefetchVerifyQuestion(doc);

    const startedAt = new Date();
    const expiresAt = new Date(startedAt.getTime() + CODE_VERIFY_DURATION_SEC * 1000);
    await db.collection(CODE_VERIFY_CHALLENGE_COLL).updateOne(
        { _id: cid, status: 'pending' },
        {
            $set: {
                status: 'active',
                question,
                startedAt,
                expiresAt,
                updatedAt: startedAt,
            },
        },
    );
    const updated = await db.collection(CODE_VERIFY_CHALLENGE_COLL).findOne({ _id: cid });
    return {
        challenge: updated || { ...doc, status: 'active', question, startedAt, expiresAt },
        remainingSec: CODE_VERIFY_DURATION_SEC,
    };
}

async function markChallengeFailed(
    doc: CodeVerifyChallengeDoc,
    reason: CodeVerifyFailReason,
    selectedIndex?: number,
    now: Date = new Date(),
): Promise<void> {
    const cooldownUntil = new Date(now.getTime() + CODE_VERIFY_COOLDOWN_SEC * 1000);
    await Promise.all([
        db.collection(CODE_VERIFY_CHALLENGE_COLL).updateOne(
            { _id: doc._id, status: { $in: ['pending', 'active'] } },
            {
                $set: {
                    status: 'failed',
                    failReason: reason,
                    ...(typeof selectedIndex === 'number' ? { selectedIndex } : {}),
                    completedAt: now,
                    updatedAt: now,
                },
            },
        ),
        db.collection(CODE_VERIFY_STATE_COLL).updateOne(
            { _id: pairDocId(doc.domainId, doc.uid, doc.pid) },
            {
                $set: {
                    domainId: doc.domainId,
                    uid: doc.uid,
                    pid: doc.pid,
                    cooldownUntil,
                    mustVerifyNext: true,
                    diamondForfeited: true,
                    lastFailedAt: now,
                    updatedAt: now,
                },
                $inc: { failCount: 1 },
            },
            { upsert: true },
        ),
    ]);
}

async function releaseChallengeToJudge(
    handler: Handler,
    doc: CodeVerifyChallengeDoc,
): Promise<{ rid: ObjectId; redirectUrl: string }> {
    const rid = await RecordModel.add(
        doc.domainId,
        doc.pid,
        doc.uid,
        doc.lang,
        doc.code,
        true,
        {
            contest: doc.submitTid,
            files: doc.files || {},
            type: 'judge',
            submissionOrigin: doc.submissionOrigin as any,
            submissionClassroomId: doc.classroomId,
            submissionTrainingId: doc.trid,
        },
    );
    await Promise.all([
        ProblemModel.inc(doc.domainId, doc.pid, 'nSubmit', 1),
        DomainModel.incUserInDomain(doc.domainId, doc.uid, 'nSubmit'),
        doc.submitTid && ContestModel.updateStatus(doc.domainId, doc.submitTid, doc.team ?? doc.uid, rid, doc.pid),
    ]);

    let redirectUrl = handler.url('record_detail', { rid });
    if (doc.submitTid) {
        const tdoc = await ContestModel.get(doc.domainId, doc.submitTid);
        if (tdoc && !ContestModel.canShowSelfRecord.call(handler, tdoc)) {
            redirectUrl = handler.url(
                tdoc.rule === 'homework' ? 'homework_detail' : 'contest_problemlist',
                { tid: doc.submitTid },
            );
        }
    }
    return { rid, redirectUrl };
}

/** 提交四选一答案：通过则立即入库评测，未通过则开启 3 分钟冷却并熔断本题首通紫钻 */
export async function submitVerifyAnswer(
    handler: Handler,
    domainId: string,
    cid: ObjectId,
    uid: number,
    selectedIndex: number,
): Promise<{ ok: boolean; status: string; failReason?: CodeVerifyFailReason; redirectUrl?: string; cooldownSec?: number; message: string }> {
    await ensureCodeVerifyIndexes();
    const doc = await db.collection(CODE_VERIFY_CHALLENGE_COLL).findOne({ domainId, _id: cid, uid });
    if (!doc) return { ok: false, status: 'not_found', message: '验证任务不存在' };
    if (doc.status === 'passed' && doc.rid) {
        return { ok: true, status: 'passed', redirectUrl: handler.url('record_detail', { rid: doc.rid }), message: '已验证通过' };
    }
    if (doc.status !== 'active' || !doc.question) {
        return { ok: false, status: doc.status, failReason: doc.failReason, message: '本次验证已结束' };
    }

    const now = new Date();
    if (doc.expiresAt && now.getTime() > doc.expiresAt.getTime() + 2000) {
        await markChallengeFailed(doc, 'timeout', selectedIndex, now);
        return {
            ok: false,
            status: 'failed',
            failReason: 'timeout',
            cooldownSec: CODE_VERIFY_COOLDOWN_SEC,
            message: '已超过 60 秒作答时限，本次提交未入库。请花 3 分钟梳理代码后再重新提交验证。',
        };
    }

    if (selectedIndex !== doc.question.correctIndex) {
        await markChallengeFailed(doc, 'wrong_answer', selectedIndex, now);
        return {
            ok: false,
            status: 'failed',
            failReason: 'wrong_answer',
            cooldownSec: CODE_VERIFY_COOLDOWN_SEC,
            message: '回答与代码逻辑不符，本次提交未入库（本题首通紫钻已取消）。请花 3 分钟理清每一行代码逻辑后重新提交。',
        };
    }

    // 回答正确：原子标记 passed 并释放代码进入正式评测
    const claimed = await db.collection(CODE_VERIFY_CHALLENGE_COLL).findOneAndUpdate(
        { _id: cid, status: 'active' },
        { $set: { status: 'passed', selectedIndex, completedAt: now, updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!claimed) {
        return { ok: false, status: 'conflict', message: '验证状态已变更，请刷新页面查看' };
    }

    const { rid, redirectUrl } = await releaseChallengeToJudge(handler, doc);
    const doneAt = new Date();
    await Promise.all([
        db.collection(CODE_VERIFY_CHALLENGE_COLL).updateOne({ _id: cid }, { $set: { rid, updatedAt: doneAt } }),
        db.collection(CODE_VERIFY_STATE_COLL).updateOne(
            { _id: pairDocId(domainId, uid, doc.pid) },
            { $set: { cooldownUntil: null, mustVerifyNext: false, updatedAt: doneAt } },
        ),
        // 规则 4：通过微验证后授予 2 次普通练习题纯速率/粘贴类免检额度（官方真题与 AI 指纹绝不豁免）
        db.collection(CODE_VERIFY_STATE_COLL).updateOne(
            { _id: userStateDocId(domainId, uid) },
            {
                $set: {
                    domainId,
                    uid,
                    pid: 0,
                    rateExemptionRemaining: CODE_VERIFY_PASS_EXEMPTION_COUNT,
                    lastPassedAt: doneAt,
                    updatedAt: doneAt,
                },
                $setOnInsert: {
                    mustVerifyNext: false,
                    diamondForfeited: false,
                    failCount: 0,
                },
            },
            { upsert: true },
        ),
    ]);
    return { ok: true, status: 'passed', redirectUrl, message: '原创验证通过！正在提交评测…' };
}

/** 作答期切屏超过 1.2 秒触发中止作废 */
export async function abortVerifyChallengeByBlur(
    domainId: string,
    cid: ObjectId,
    uid: number,
): Promise<{ aborted: boolean }> {
    await ensureCodeVerifyIndexes();
    const doc = await db.collection(CODE_VERIFY_CHALLENGE_COLL).findOne({ domainId, _id: cid, uid, status: 'active' });
    if (!doc) return { aborted: false };
    await markChallengeFailed(doc, 'tab_switch', undefined, new Date());
    return { aborted: true };
}

/** 教师人工核实放行（解除冷却与紫钻熔断，并把暂存代码入库评测）或确认作弊 */
export async function teacherOverrideChallenge(
    handler: Handler,
    domainId: string,
    cid: ObjectId,
    reviewerUid: number,
    action: 'release' | 'confirm_cheat',
): Promise<{ ok: boolean; rid?: ObjectId; message: string }> {
    await ensureCodeVerifyIndexes();
    const doc = await db.collection(CODE_VERIFY_CHALLENGE_COLL).findOne({ domainId, _id: cid });
    if (!doc) return { ok: false, message: '风控记录不存在' };

    const now = new Date();
    if (action === 'confirm_cheat') {
        await db.collection(CODE_VERIFY_CHALLENGE_COLL).updateOne(
            { _id: cid },
            { $set: { teacherReviewed: 'confirmed', teacherReviewer: reviewerUid, teacherReviewedAt: now, updatedAt: now } },
        );
        return { ok: true, message: '已标记为确认疑似 AI 代写' };
    }

    // 核实放行：先解除冷却和紫钻熔断，再释放未入库的代码
    await db.collection(CODE_VERIFY_STATE_COLL).updateOne(
        { _id: pairDocId(domainId, doc.uid, doc.pid) },
        {
            $set: {
                cooldownUntil: null,
                mustVerifyNext: false,
                diamondForfeited: false,
                overrideBy: reviewerUid,
                overrideAt: now,
                updatedAt: now,
            },
        },
        { upsert: true },
    );

    let rid = doc.rid;
    if (!rid) {
        const released = await releaseChallengeToJudge(handler, doc);
        rid = released.rid;
    }
    await db.collection(CODE_VERIFY_CHALLENGE_COLL).updateOne(
        { _id: cid },
        {
            $set: {
                status: 'overridden',
                rid,
                teacherReviewed: 'released',
                teacherReviewer: reviewerUid,
                teacherReviewedAt: now,
                updatedAt: now,
            },
        },
    );
    return { ok: true, rid, message: '已人工核实放行：代码已入库评测，且已恢复本题紫钻资格。' };
}

/** 查询教师风控视图所需的原创验证失败/待核实记录 */
export async function listVerifyChallengesForScope(
    domainId: string,
    filter: { uids?: number[]; pids?: number[]; submitTid?: ObjectId; statuses?: CodeVerifyChallengeStatus[]; sinceDate?: Date; limit?: number },
): Promise<CodeVerifyChallengeDoc[]> {
    await ensureCodeVerifyIndexes();
    const query: Record<string, unknown> = { domainId };
    if (filter.uids?.length) query.uid = { $in: filter.uids };
    if (filter.pids?.length) query.pid = { $in: filter.pids };
    if (filter.submitTid) query.submitTid = filter.submitTid;
    if (filter.statuses?.length) query.status = { $in: filter.statuses };
    if (filter.sinceDate) query.createdAt = { $gte: filter.sinceDate };
    return db.collection(CODE_VERIFY_CHALLENGE_COLL)
        .find(query as any)
        .sort({ createdAt: -1 })
        .limit(filter.limit || 50)
        .toArray();
}
