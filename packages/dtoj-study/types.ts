import type { ObjectId } from 'hydrooj';

export const STUDY_MISTAKE_COLL = 'dtoj_study_mistake';
export const STUDY_META_COLL = 'dtoj_study_meta';

export const BACKFILL_WINDOW_DAYS = 90;
export const MIGRATION_TARGET_COUNT = 2;

export type MistakeKind = 'code' | 'objective' | 'artwork';

export type MistakeSource = 'auto_fail' | 'classroom' | 'contest' | 'homework' | 'manual';

export type MistakeStatus = 'unmastered' | 'consolidating' | 'pending_review' | 'mastered';

export type ErrorReasonKey =
    | 'misread'
    | 'edge_overflow'
    | 'algorithm'
    | 'complexity'
    | 'impl_bug'
    | 'concept'
    | 'careless';

export interface ErrorReasonOption {
    key: ErrorReasonKey;
    label: string;
    shortLabel: string;
    hint: string;
}

export const ERROR_REASONS: ErrorReasonOption[] = [
    { key: 'misread', label: '审题 / 题意遗漏', shortLabel: '审题遗漏', hint: '看漏条件、输出格式或题目约束' },
    { key: 'edge_overflow', label: '边界特判 / 数据溢出', shortLabel: '边界溢出', hint: '未开 long long、0/1 边界、空输入、取模负数' },
    { key: 'algorithm', label: '算法思路缺失', shortLabel: '思路缺失', hint: '模型建立偏差、贪心/DP 状态转移错误' },
    { key: 'complexity', label: '复杂度超限', shortLabel: '复杂度超限', hint: 'TLE / MLE，算法复杂度或空间开销不达标' },
    { key: 'impl_bug', label: '代码实现 / 调试 Bug', shortLabel: '实现 Bug', hint: '数组越界、变量未清空、下标错位、死循环' },
    { key: 'concept', label: '概念 / 语法模糊', shortLabel: '概念模糊', hint: '理论考点、运算符优先级、指针/容器机制不清' },
    { key: 'careless', label: '粗心失误', shortLabel: '粗心失误', hint: '手滑抄错、选项看反、调试输出未删' },
];

export const ERROR_REASON_MAP: Record<string, ErrorReasonOption> = Object.fromEntries(
    ERROR_REASONS.map((item) => [item.key, item]),
);

export const MISTAKE_STATUS_META: Record<MistakeStatus, { label: string; tone: string; step: number }> = {
    unmastered: { label: '未掌握', tone: 'unmastered', step: 1 },
    consolidating: { label: '待巩固', tone: 'consolidating', step: 2 },
    pending_review: { label: '待验收', tone: 'pending-review', step: 3 },
    mastered: { label: '已掌握', tone: 'mastered', step: 4 },
};

export const MISTAKE_KIND_LABELS: Record<MistakeKind, string> = {
    code: '编程题',
    objective: '理论题',
    artwork: '作品题',
};

export const MISTAKE_SOURCE_LABELS: Record<MistakeSource, string> = {
    auto_fail: '日常刷题',
    classroom: '课堂练习',
    contest: '比赛错题',
    homework: '作业错题',
    manual: '手动收录',
};

export const TAG_FAMILY_LABELS: Record<string, string> = {
    basic: '基础语法',
    array: '数组',
    prefix: '前缀和与差分',
    function: '函数与递推',
    sort: '排序',
    'search-binary': '二分算法',
    enumerate: '模拟与枚举',
    greedy: '贪心算法',
    technique: '双指针与位运算',
    ds: '数据结构',
    tree: '树与二叉树',
    graph: '图论',
    dp: '动态规划',
    'search-traverse': '搜索与回溯',
    string: '字符串',
    math: '数论与数学',
    misc: '综合杂项',
};

export const DIFFICULTY_LABELS = ['入门', '普及−', '普及/提高−', '普及+/提高', '提高+/省选−', '省选/NOI−', 'NOI/NOI+/CTSC'];

export interface TeacherNoteEntry {
    uid: number;
    content: string;
    createdAt: Date;
}

export interface ConsolidationState {
    pids: number[];
    /** 历史已自动推荐过的巩固题号，用于「换一批」完整轮换避免 A↔B 乒乓循环 */
    seenPids?: number[];
    assignedBy: 'auto' | 'teacher';
    passedPids: number[];
    passedRids: ObjectId[];
    retryCount: number;
    assignedAt?: Date;
    passedAt?: Date;
}

export interface StudyMistakeDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    /** 编程题 `p:<docId>`；理论小题 `obj:<docId>:<answerKey>`；作品题 `art:<docId>` */
    mistakeKey: string;
    kind: MistakeKind;
    pid: number;
    /** 理论客观题小题键（如 '1'、'1-2'），编程题为空 */
    subKey?: string;
    /** 理论小题序号（1-based）及题干预览 */
    questionNumber?: number;
    questionPreview?: string;
    source: MistakeSource;
    status: MistakeStatus;
    archived?: boolean;
    wrongCount: number;
    relapseCount?: number;
    lastStatus?: number;
    firstWrongRid?: ObjectId;
    lastWrongRid?: ObjectId;
    /** 最近一次编程错题提交的实际评测语言（如 `py.py3`、`cc.cc14o2`），用于双挂共享题语言分轨 */
    lastWrongLang?: string;
    fixAcRid?: ObjectId;
    wrongAnswer?: string;
    correctAnswer?: string;
    errorReasons: ErrorReasonKey[];
    folders: string[];
    studentNote: string;
    studentNoteAt?: Date;
    teacherNotes: TeacherNoteEntry[];
    consolidation: ConsolidationState;
    verifiedBy?: number;
    verifiedAt?: Date;
    /** 冗余缓存用于高效多维统计 */
    tagFamilies: string[];
    gespLevels: string[];
    theoryTopic?: string;
    difficulty?: number;
    createdAt: Date;
    updatedAt: Date;
    fixedAt?: Date;
}

export interface StudyMetaDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    recent90BackfilledAt?: Date;
    allBackfilledAt?: Date;
    updatedAt: Date;
}

export interface ObjectiveSubMistake {
    answerKey: string;
    questionNumber: number;
    preview: string;
    studentAnswer: string;
    correctAnswer: string;
    markdown: string;
}

export interface ExtractedObjectiveResult {
    isObjective: boolean;
    wrongItems: ObjectiveSubMistake[];
    correctKeys: string[];
}

export interface ProblemStudyMeta {
    tagFamilies: string[];
    gespLevels: string[];
    theoryTopic: string;
    difficulty: number;
}

export interface DistributionBar {
    key: string;
    label: string;
    count: number;
    unmastered: number;
    percent: number;
    filterParam: string;
    filterValue: string;
}

export interface WeeklyTrendPoint {
    label: string;
    startIso: string;
    added: number;
    mastered: number;
}

export interface WeakTopicRow {
    family: string;
    label: string;
    total: number;
    unmastered: number;
    consolidating: number;
    weakRate: number;
}

export interface StudyOverviewStats {
    totalActive: number;
    unmasteredCount: number;
    consolidatingCount: number;
    pendingReviewCount: number;
    masteredCount: number;
    weekNewCount: number;
    weekNewDelta: number;
    weekMasteredCount: number;
    weekMasteredDelta: number;
    masteryRate: number;
    reviewProgressRate: number;
    byFamily: DistributionBar[];
    byReason: DistributionBar[];
    byKind: DistributionBar[];
    byGespLevel: DistributionBar[];
    weeklyTrend: WeeklyTrendPoint[];
    weakTopics: WeakTopicRow[];
}

export interface MistakeCardView {
    id: string;
    mistakeKey: string;
    kind: MistakeKind;
    kindLabel: string;
    pid: number;
    problemSlug: string | number;
    problemTitle: string;
    problemDisplayTitle?: string;
    problemUrl: string;
    detailUrl: string;
    subKey: string;
    questionNumber: number;
    questionPreview: string;
    source: MistakeSource;
    sourceLabel: string;
    status: MistakeStatus;
    statusLabel: string;
    statusTone: string;
    statusStep: number;
    wrongCount: number;
    relapseCount: number;
    lastVerdictLabel: string;
    lastVerdictTone: string;
    difficulty: number;
    difficultyText: string;
    tagFamilies: { id: string; label: string }[];
    gespLevels: string[];
    errorReasons: ErrorReasonOption[];
    folders: string[];
    studentNoteExcerpt: string;
    hasStudentNote: boolean;
    teacherNoteCount: number;
    consolidationTotal: number;
    consolidationPassed: number;
    primaryConsolidationUrl: string;
    primaryConsolidationTitle: string;
    updatedAtText: string;
    createdAtText: string;
    archived: boolean;
    theoryTopic?: string;
    roadmapChapter?: string;
    roadmapGespLevel?: string;
    languageTrack?: 'cpp' | 'python' | 'scratch' | 'neutral';
    languageLabel?: string;
}

export interface StudyNavCounts {
    unmastered: number;
    consolidating: number;
    pendingReview: number;
    mastered: number;
    teacherPending: number;
    pendingHomework?: number;
}

export interface StudyShellProfile {
    uid: number;
    uname: string;
    displayName: string;
    avatar: string;
    nAccept: number;
    nSubmit: number;
    rp: number;
    rank: number | null;
    rpInfo: {
        problem: number;
        joycode: number;
        contest: number;
    };
    diamondBadge: any;
    diamondSummary: any;
    rankHonor?: any;
}

export interface StudyShellLearningUrls {
    roadmap: string;
    courses: string;
    classroom: string;
    homework: string;
}

export interface StudyShellContext {
    activeSection:
        | 'overview'
        | 'mistakes'
        | 'analytics'
        | 'plan'
        | 'reports'
        | 'teacher'
        | 'problem_audit'
        | 'roadmap'
        | 'courses'
        | 'classroom'
        | 'homework';
    targetUid: number;
    targetName: string;
    targetUname: string;
    isSelf: boolean;
    isTeacherViewer: boolean;
    canManageAnyStudent: boolean;
    canEditDomain?: boolean;
    uidQuery: string;
    counts: StudyNavCounts;
    backfillInfo: {
        hasScannedAll: boolean;
        recent90Backfilled: boolean;
    };
    profile?: StudyShellProfile | null;
    learningUrls?: StudyShellLearningUrls;
    activeLanguage?: 'cpp' | 'python' | 'scratch';
    allowedTracks?: Array<'cpp' | 'python' | 'scratch'>;
}

export interface HomeworkReviewSummary {
    tid: string;
    outcome: 'accepted' | 'revise';
    source: 'manual' | 'ai';
    feedback: string;
    reviewerName: string;
    sentAtText: string;
}

export interface ConsolidationProblemCard {
    docId: number;
    slug: string | number;
    title: string;
    url: string;
    difficulty: number;
    difficultyText: string;
    tags: string[];
    passed: boolean;
    passedRecordUrl: string;
    passRateText: string;
}

export interface MistakeDetailView {
    card: MistakeCardView;
    studentNote: string;
    studentNoteAtText: string;
    teacherNotes: Array<{ uid: number; name: string; content: string; createdAtText: string }>;
    wrongRecord: {
        rid: string;
        url: string;
        statusLabel: string;
        statusTone: string;
        score: number;
        lang: string;
        code: string;
        timeText: string;
        failedCaseSummary: string;
    } | null;
    fixRecord: {
        rid: string;
        url: string;
        lang: string;
        code: string;
        timeText: string;
    } | null;
    objectiveDetail: {
        questionNumber: number;
        answerKey: string;
        markdown: string;
        studentAnswer: string;
        correctAnswer: string;
        hasWrongAnswer: boolean;
    } | null;
    homeworkReviews: HomeworkReviewSummary[];
    consolidationProblems: ConsolidationProblemCard[];
    consolidationAssignedBy: 'auto' | 'teacher';
    consolidationRetryCount: number;
    verifiedByName: string;
    verifiedAtText: string;
    allErrorReasons: ErrorReasonOption[];
    allFolders: string[];
    paperSiblings: PaperSiblingItem[];
    prevSiblingUrl: string;
    nextSiblingUrl: string;
}

export interface PaperSiblingItem {
    id: string;
    subKey: string;
    questionNumber: number;
    questionPreview: string;
    status: MistakeStatus;
    statusLabel: string;
    statusTone: string;
    detailUrl: string;
    isCurrent: boolean;
}

export interface MistakePaperGroupView {
    pid: number;
    problemSlug: string | number;
    problemTitle: string;
    problemDisplayTitle: string;
    problemUrl: string;
    difficulty: number;
    difficultyText: string;
    source: MistakeSource;
    sourceLabel: string;
    status: MistakeStatus;
    statusLabel: string;
    statusTone: string;
    totalCount: number;
    unmasteredCount: number;
    consolidatingCount: number;
    pendingReviewCount: number;
    masteredCount: number;
    totalWrongCount: number;
    tagFamilies: { id: string; label: string }[];
    gespLevels: string[];
    errorReasons: ErrorReasonOption[];
    folders: string[];
    updatedAtText: string;
    primaryDetailUrl: string;
    activeCount: number;
    activeIdsCsv: string;
    archivedCount: number;
    archivedIdsCsv: string;
    subItems: MistakeCardView[];
}

export interface MistakeDisplayEntry {
    entryType: 'single' | 'paper';
    single?: MistakeCardView;
    paper?: MistakePaperGroupView;
}

export interface TeacherPendingItem {
    id: string;
    detailUrl: string;
    studentUid: number;
    studentName: string;
    studentUname: string;
    studentStudyUrl: string;
    groupNames: string[];
    kind: MistakeKind;
    kindLabel: string;
    pid: number;
    problemSlug: string | number;
    problemTitle: string;
    problemDisplayTitle?: string;
    problemUrl: string;
    subKey: string;
    questionNumber: number;
    questionPreview: string;
    wrongCount: number;
    errorReasons: ErrorReasonOption[];
    studentNote: string;
    passedConsolidations: Array<{
        docId: number;
        slug: string | number;
        title: string;
        url: string;
        recordUrl: string;
    }>;
    updatedAtText: string;
}

export interface TeacherPendingPaperGroupView {
    studentUid: number;
    studentName: string;
    studentUname: string;
    studentStudyUrl: string;
    groupNames: string[];
    pid: number;
    problemSlug: string | number;
    problemTitle: string;
    problemDisplayTitle: string;
    problemUrl: string;
    totalCount: number;
    totalWrongCount: number;
    itemIds: string[];
    itemIdsCsv: string;
    errorReasons: ErrorReasonOption[];
    updatedAtText: string;
    primaryDetailUrl: string;
    subItems: TeacherPendingItem[];
}

export interface TeacherPendingDisplayEntry {
    entryType: 'single' | 'paper';
    single?: TeacherPendingItem;
    paper?: TeacherPendingPaperGroupView;
}

export interface TeacherStudentSummaryRow {
    uid: number;
    uname: string;
    name: string;
    note: string;
    groupNames: string[];
    studyUrl: string;
    mistakesUrl: string;
    unmastered: number;
    consolidating: number;
    pendingReview: number;
    mastered: number;
    totalActive: number;
    masteryRate: number;
    topWeakTopic: string;
    lastUpdatedText: string;
    /** P2: 学生生效学习规划摘要 */
    planBadge?: string;
    planDaysRemaining?: number | null;
    weeklyProgressPct?: number | null;
    syllabusCoveragePct?: number | null;
}

export const STUDY_PLAN_COLL = 'dtoj_study_plan';
export const STUDY_PLAN_TEMPLATE_COLL = 'dtoj_study_plan_template';
export const MAX_ACTIVE_PLANS = 4;

export type StudyLanguage = 'cpp' | 'python' | 'scratch';
export type ExamTrack = 'GESP' | 'CSP-J' | 'CSP-S' | 'NOIP' | 'CIE' | 'CUSTOM';
export type ExamScope = 'both' | 'code' | 'theory';
export type ChapterMasteryStatus = 'unstarted' | 'weak' | 'progressing' | 'solid';
export type ChapterSizeTier = 'L1' | 'L2' | 'L3' | 'L4';

export const STUDY_LANGUAGE_LABELS: Record<StudyLanguage, string> = {
    cpp: 'C++',
    python: 'Python',
    scratch: 'Scratch',
};

export const EXAM_TRACK_LABELS: Record<ExamTrack, string> = {
    GESP: 'CCF GESP 等级认证',
    'CSP-J': 'CSP-J 入门级（普及组）',
    'CSP-S': 'CSP-S 提高级（提高组）',
    NOIP: 'NOIP 全国联赛',
    CIE: '电子学会 CIE 等考',
    CUSTOM: '自定义阶段目标',
};

export const EXAM_SCOPE_LABELS: Record<ExamScope, string> = {
    both: '编程 + 理论综合',
    code: '仅编程实操',
    theory: '仅理论客观题',
};

export const EXAM_LEVEL_OPTIONS: Record<ExamTrack, Array<{ value: string; label: string }>> = {
    GESP: [
        { value: '1', label: '一级' },
        { value: '2', label: '二级' },
        { value: '3', label: '三级' },
        { value: '4', label: '四级' },
        { value: '5', label: '五级' },
        { value: '6', label: '六级' },
        { value: '7', label: '七级' },
        { value: '8', label: '八级' },
    ],
    'CSP-J': [
        { value: 'first', label: '初赛（理论笔试）' },
        { value: 'second', label: '复赛（上机编程）' },
        { value: 'all', label: '初赛 + 复赛全周期' },
    ],
    'CSP-S': [
        { value: 'first', label: '初赛（理论笔试）' },
        { value: 'second', label: '复赛（上机编程）' },
        { value: 'all', label: '初赛 + 复赛全周期' },
    ],
    NOIP: [
        { value: 'standard', label: '联赛提高组备赛' },
    ],
    CIE: [
        { value: '1', label: '一级' },
        { value: '2', label: '二级' },
        { value: '3', label: '三级' },
        { value: '4', label: '四级' },
        { value: '5', label: '五级' },
        { value: '6', label: '六级' },
    ],
    CUSTOM: [
        { value: 'custom', label: '按关联课程与重点章节推进' },
    ],
};

export const CHAPTER_STATUS_META: Record<ChapterMasteryStatus, { label: string; tone: string }> = {
    unstarted: { label: '未涉猎', tone: 'unstarted' },
    weak: { label: '薄弱', tone: 'weak' },
    progressing: { label: '巩固中', tone: 'progressing' },
    solid: { label: '已达标', tone: 'solid' },
};

export interface WeeklyQuotaConfig {
    code: number;
    theory: number;
    review: number;
}

export interface StudyPlanDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    active: boolean;
    /** 是否为主目标（多目标并行时默认展示的目标） */
    isPrimary?: boolean;
    language: StudyLanguage;
    examTrack: ExamTrack;
    examLevel: string;
    examScope: ExamScope;
    examDate?: Date | null;
    weeklyQuota: WeeklyQuotaConfig;
    linkedTrainingIds: ObjectId[];
    /** GESP 备考路线图章节级关联（格式：`<trainingHexId>:<1-based chapterIndex>`） */
    linkedRoadmapChapters?: string[];
    focusChapters: string[];
    notes: string;
    templateId?: ObjectId;
    templateName?: string;
    configuredBy: number;
    configuredByRole: 'student' | 'teacher';
    createdAt: Date;
    updatedAt: Date;
}

export interface StudyPlanTemplateDoc {
    _id: ObjectId;
    domainId: string;
    ownerUid: number;
    name: string;
    groupNames: string[];
    language: StudyLanguage;
    examTrack: ExamTrack;
    examLevel: string;
    examScope: ExamScope;
    examDate?: Date | null;
    weeklyQuota: WeeklyQuotaConfig;
    linkedTrainingIds: ObjectId[];
    /** GESP 备考路线图章节级关联（格式：`<trainingHexId>:<1-based chapterIndex>`） */
    linkedRoadmapChapters?: string[];
    focusChapters: string[];
    notes: string;
    appliedCount: number;
    lastAppliedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

export interface LinkedTrainingOption {
    id: string;
    title: string;
    chapterCount: number;
    problemCount: number;
    gespBadge: string;
    gespLevels?: string[];
    language?: StudyLanguage;
    tracks?: string[];
    selected?: boolean;
}

export interface RoadmapChapterOption {
    key: string;
    trainingId: string;
    courseTitle: string;
    chapterIndex: number;
    chapterTitle: string;
    level: string;
    problemCount: number;
    isHotspot: boolean;
    url: string;
}

export interface RoadmapTheoryOption {
    id: string;
    title: string;
    level: string;
    chapterCount: number;
    problemCount: number;
    url: string;
}

export interface GespRoadmapLevelBundle {
    level: string;
    label: string;
    subtitle?: string;
    badges?: string[];
    chapters: RoadmapChapterOption[];
    theoryCourses: RoadmapTheoryOption[];
    totalCodeProblems: number;
    totalTheoryProblems: number;
}

export type RoadmapCatalogByLanguage = Record<StudyLanguage, Record<string, GespRoadmapLevelBundle>>;

export interface StudyPlanView {
    id: string;
    active: boolean;
    isPrimary?: boolean;
    language: StudyLanguage;
    languageLabel: string;
    examTrack: ExamTrack;
    examTrackLabel: string;
    examLevel: string;
    examLevelLabel: string;
    examScope: ExamScope;
    examScopeLabel: string;
    badgeText: string;
    examDateInput: string;
    examDateText: string;
    daysRemaining: number | null;
    weeklyQuota: WeeklyQuotaConfig;
    linkedTrainingIds: string[];
    linkedTrainings: LinkedTrainingOption[];
    linkedRoadmapChapters?: string[];
    linkedRoadmapChapterViews?: RoadmapChapterOption[];
    focusChapters: string[];
    notes: string;
    templateName: string;
    configuredByName: string;
    configuredByRole: 'student' | 'teacher';
    configuredByRoleLabel: string;
    updatedAtText: string;
    createdAtText: string;
}

export interface StudyPlanTemplateView {
    id: string;
    name: string;
    groupNames: string[];
    language: StudyLanguage;
    languageLabel: string;
    examTrack: ExamTrack;
    examLevel: string;
    examScope: ExamScope;
    examScopeLabel: string;
    badgeText: string;
    examDateInput: string;
    examDateText: string;
    weeklyQuota: WeeklyQuotaConfig;
    linkedTrainingIds: string[];
    linkedRoadmapChapters?: string[];
    focusChapters: string[];
    notes: string;
    appliedCount: number;
    lastAppliedText: string;
    ownerName: string;
}

export interface WeeklyQuotaProgress {
    codeDone: number;
    codeTarget: number;
    codePct: number;
    theoryDone: number;
    theoryTarget: number;
    theoryPct: number;
    reviewDone: number;
    reviewTarget: number;
    reviewPct: number;
    overallPct: number;
}

export interface SyllabusChapterSpec {
    key: string;
    name: string;
    kind: 'code' | 'theory';
    isHotspot: boolean;
    tagFamilies: string[];
    keywords: string[];
    /** 来自关联训练课程的该章节题号池 */
    trainingPids: number[];
    /** 目标达标刷题基线（用于算掌握度百分比） */
    targetCount: number;
    /** 路线图来源课程名称（如「语法入门」） */
    courseTitle?: string;
    /** 路线图章节直达链接（如 `/training/<tid>?part=练习&gesp=2#chapter-7`） */
    roadmapUrl?: string;
    /** 教研手动覆写的章节体量档位（设置后跳过真题分布自动定档） */
    tierOverride?: ChapterSizeTier;
}

export interface SyllabusChapterRow {
    key: string;
    name: string;
    kind: 'code' | 'theory';
    kindLabel: string;
    courseTitle?: string;
    roadmapUrl?: string;
    isHotspot: boolean;
    isFocused: boolean;
    tagFamilies: string[];
    solvedCount: number;
    mistakeCount: number;
    unmasteredCount: number;
    consolidatingCount: number;
    targetCount: number;
    /** 章节原题库总题数（含超纲拔高题，用于展示“达标 X / 题库 Y”） */
    poolCount?: number;
    /** 被自动归为超纲拔高选做（不计入必做分母，但做对可 1:1 折抵）的题数 */
    stretchCount?: number;
    /** 本章需包含的本级压轴难度（>= band.max）保底数（最多 3 题） */
    coreTargetCount?: number;
    /** 学生已做对的本级压轴难度/拔高题数量 */
    coreSolvedCount?: number;
    /** 距离本级压轴难度保底还差的题数 */
    coreDeficit?: number;
    /** 本级压轴难度名称（如 普及− / 普及/提高− / 普及+/提高） */
    coreDifficultyLabel?: string;
    /** 本章需包含的本级压轴官方真题保底数 */
    officialCoreTargetCount?: number;
    /** 学生已做对的本级压轴官方真题数量 */
    officialCoreSolvedCount?: number;
    /** 距离本级压轴官方真题保底还差的题数 */
    officialCoreDeficit?: number;
    /** 章节体量档位（按官方真题分布自动分档或教研手动覆写）：L1 常规小章 / L2 重点中章 / L3 高频大章 / L4 压轴巨章 */
    sizeTier?: ChapterSizeTier;
    /** 章节体量档位中文标签 */
    sizeTierLabel?: string;
    /** 本章题池中含有的官方真题数量（用于卡片透明展示定档依据） */
    officialPoolCount?: number;
    /** 是否命中已通关/快达标防倒退保护锁 */
    ratchetLocked?: boolean;
    /** 是否为作品轨章节（Scratch 编程章或 Python 1 级海龟绘图章，计量单位为「个作品」） */
    isArtwork?: boolean;
    masteryPct: number;
    status: ChapterMasteryStatus;
    statusLabel: string;
    statusTone: string;
    mistakeFilterUrl: string;
    practiceUrl: string;
    practiceTitle: string;
}

export interface TrainingDirectionProblem {
    docId: number;
    slug: string | number;
    title: string;
    url: string;
    kind: MistakeKind;
    kindLabel: string;
    difficulty: number;
    difficultyText: string;
    badgeLabel: string;
    badgeTone: 'consolidating' | 'unmastered' | 'fresh';
    mistakeDetailUrl?: string;
}

export interface TrainingDirectionCard {
    rank: number;
    chapterKey?: string;
    slotRole?: 'finish' | 'exam' | 'balance';
    goalTag?: string;
    title: string;
    focusChapter: string;
    isHotspot: boolean;
    isFocused: boolean;
    priorityTone: 'high' | 'medium' | 'normal';
    priorityLabel: string;
    reasonSummary: string;
    errorPitfallHint: string;
    mistakeFilterUrl: string;
    problems: TrainingDirectionProblem[];
}

export interface DifficultyLadderRow {
    level: number;
    label: string;
    solvedCount: number;
    mistakeCount: number;
    unmasteredCount: number;
}

export interface GrowthTrendPoint {
    label: string;
    solvedCount: number;
    mistakeAdded: number;
    mistakeMastered: number;
}

export interface StudyAnalyticsView {
    plan: StudyPlanView | null;
    quotaProgress: WeeklyQuotaProgress | null;
    syllabusSummary: {
        totalChapters: number;
        solidCount: number;
        progressingCount: number;
        weakCount: number;
        unstartedCount: number;
        coveragePct: number;
        beforeWeekCoveragePct?: number;
        weeklyGrowthPct?: number;
        hotspotGapCount: number;
    };
    chapters: SyllabusChapterRow[];
    directions: TrainingDirectionCard[];
    difficultyLadder: DifficultyLadderRow[];
    growthTrend: GrowthTrendPoint[];
    kindComparison: {
        codeSolved: number;
        codeMistakes: number;
        codeUnmastered: number;
        theorySolved: number;
        theoryMistakes: number;
        theoryUnmastered: number;
    };
    topErrorReasons: Array<{ key: ErrorReasonKey; label: string; count: number; hint: string }>;
}

export interface ActivePlanOverviewSummary {
    plan: StudyPlanView;
    quotaProgress: WeeklyQuotaProgress;
    syllabusCoveragePct: number;
    syllabusCoverageBeforeWeekPct: number;
    syllabusGrowthPct: number;
    hotspotGapCount: number;
    topDirections: TrainingDirectionCard[];
}

export const STUDY_AI_CACHE_COLL = 'dtoj_study_ai_cache';
export const STUDY_AI_USAGE_COLL = 'dtoj_study_ai_usage';
export const STUDY_REPORT_COLL = 'dtoj_study_report';

export const STUDENT_AI_DAILY_LIMIT = 5;
export const AI_DIAGNOSIS_PROMPT_VERSION = 'v1';

export type ReportPeriodPreset = '7d' | '30d' | 'month' | 'custom';

export interface StudyAiCacheDoc {
    _id: ObjectId;
    domainId: string;
    cacheKey: string;
    mistakeKey: string;
    pid: number;
    wrongRid?: ObjectId;
    promptVersion: string;
    content: string;
    createdBy: number;
    createdAt: Date;
    updatedAt: Date;
}

export interface StudyAiUsageDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    /** UTC+8 自然日 YYYY-MM-DD */
    dayKey: string;
    count: number;
    updatedAt: Date;
}

export interface StudyAiQuotaStatus {
    unlimited: boolean;
    limit: number;
    used: number;
    remaining: number;
    dayKey: string;
}

export interface StudyAiDiagnosisView {
    cacheKey: string;
    content: string;
    html: string;
    createdAtText: string;
    fromCache: boolean;
}

export interface StudyReportHighlightMistake {
    mistakeId: string;
    pid: number;
    slug: string | number;
    title: string;
    kindLabel: string;
    statusLabel: string;
    statusTone: string;
    wrongCount: number;
    errorReasonLabels: string[];
    subQuestionText?: string;
}

export interface StudyReportDirectionSnapshot {
    rank: number;
    title: string;
    focusChapter: string;
    priorityLabel: string;
    reasonSummary: string;
    errorPitfallHint: string;
    problems: Array<{
        docId: number;
        slug: string | number;
        title: string;
        difficultyText: string;
        badgeLabel: string;
    }>;
}

export interface StudyReportMetricsSnapshot {
    periodPreset: ReportPeriodPreset;
    periodLabel: string;
    periodStartText: string;
    periodEndText: string;
    studentName: string;
    studentUname: string;
    planBadge: string;
    examDateText: string;
    daysRemaining: number | null;
    syllabusCoveragePct: number | null;
    hotspotGapCount: number;
    periodSolvedCount: number;
    periodCodeSolved: number;
    periodTheorySolved: number;
    periodMistakeAdded: number;
    periodMistakeMastered: number;
    currentUnmastered: number;
    currentConsolidating: number;
    currentPendingReview: number;
    currentMastered: number;
    totalActiveMistakes: number;
    overallMasteryRate: number;
    topWeakTopics: Array<{ label: string; unmastered: number; consolidating: number; weakRate: number }>;
    topErrorReasons: Array<{ label: string; count: number; hint: string }>;
    highlightMistakes: StudyReportHighlightMistake[];
    recommendedDirections: StudyReportDirectionSnapshot[];
}

export type StudyReportAiStatus = 'ai' | 'rule' | 'fallback' | 'generating';

export interface StudyReportDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    periodPreset: ReportPeriodPreset;
    periodLabel: string;
    periodStart: Date;
    periodEnd: Date;
    generatedBy: number;
    generatedByRole: 'student' | 'teacher';
    aiStatus: StudyReportAiStatus;
    aiError?: string;
    metricsSnapshot: StudyReportMetricsSnapshot;
    aiSummaryMarkdown: string;
    teacherRemark: string;
    teacherRemarkBy?: number;
    teacherRemarkAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

export interface StudyReportListItem {
    id: string;
    periodLabel: string;
    periodRangeText: string;
    planBadge: string;
    aiStatus: StudyReportAiStatus;
    aiStatusLabel: string;
    aiError: string;
    periodSolvedCount: number;
    periodMistakeAdded: number;
    periodMistakeMastered: number;
    totalActiveMistakes: number;
    overallMasteryRate: number;
    hasTeacherRemark: boolean;
    generatedByName: string;
    createdAtText: string;
    detailUrl: string;
    printUrl: string;
}

export interface StudyReportDetailView {
    id: string;
    uid: number;
    periodLabel: string;
    periodRangeText: string;
    aiStatus: StudyReportAiStatus;
    aiStatusLabel: string;
    aiError: string;
    metrics: StudyReportMetricsSnapshot;
    summaryMarkdown: string;
    summaryHtml: string;
    teacherRemark: string;
    teacherRemarkByName: string;
    teacherRemarkAtText: string;
    generatedByName: string;
    generatedByRoleLabel: string;
    createdAtText: string;
    detailUrl: string;
    printUrl: string;
    statusUrl: string;
    retryAiUrl: string;
    backListUrl: string;
    problemUrlMap: Record<number, string>;
    mistakeUrlMap: Record<string, string>;
}

export interface StudyProblemWidgetData {
    classificationLinks?: Array<{ label: string; url: string }>;
    inBook: boolean;
    mistakeId: string;
    status: MistakeStatus | '';
    statusLabel: string;
    statusTone: string;
    detailUrl: string;
    toggleUrl: string;
    studyUrl: string;
    pid: number;
    rid?: string;
}

export function tagFamilyLabel(familyId: string): string {
    if (!familyId) return '其他';
    if (TAG_FAMILY_LABELS[familyId]) return TAG_FAMILY_LABELS[familyId];
    if (familyId.startsWith('raw:')) return familyId.slice(4);
    return familyId;
}

export function difficultyLabel(difficulty?: number): string {
    const num = Number(difficulty);
    if (!Number.isInteger(num) || num < 1 || num > DIFFICULTY_LABELS.length) return '未定级';
    return DIFFICULTY_LABELS[num - 1];
}

export function buildMistakeKey(kind: MistakeKind, pid: number, subKey?: string): string {
    if (kind === 'objective' && subKey) return `obj:${pid}:${subKey}`;
    if (kind === 'artwork') return `art:${pid}`;
    return `p:${pid}`;
}
