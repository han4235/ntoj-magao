import {
    compareJoycodeContestStarsOnly, compareJoycodeContestSummaries, evaluateJoycodeIntegrityLevel,
    fetchJoycodeCatalog, fetchJoycodeContestIntegrity, fetchJoycodeContestProgress,
    type JoycodeContestStudentProgress, type JoycodeContestStudentSummary,
    type JoycodeIntegrityEvaluation, normalizeJoycodeGuard,
    parseJoycodeLevelIds, resolveJoycodeLevels, shouldRevealJoycodeContestMetrics,
    summarizeJoycodeContestStudent,
} from 'dtoj-ui';
import { escape } from 'lodash';
import {
    ContestModel, type ContestStatusDoc, db, PERM, type ScoreboardConfig, type ScoreboardRow,
    type Tdoc, UserModel,
} from 'hydrooj';

export function canManageContestIntegrity(viewer: any, tdoc: any): boolean {
    if (!viewer || !tdoc) return false;
    const owns = typeof viewer.own === 'function' ? viewer.own(tdoc) : viewer._id === tdoc.owner;
    const canEditPerm = typeof viewer.hasPerm === 'function' ? viewer.hasPerm(PERM.PERM_EDIT_CONTEST) : false;
    return Boolean(owns || canEditPerm);
}

type JoycodeRuleStatusDoc = ContestStatusDoc & { detail: Record<string, any>, score: number };

interface JoycodeContestRankedItem {
    doc: JoycodeRuleStatusDoc;
    summary: JoycodeContestStudentSummary;
}

function formatDurationClock(totalSec: number): string {
    const safe = Math.max(0, Math.floor(totalSec));
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const seconds = safe % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${hours >= 100 ? String(hours) : pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function starsLabel(stars: number): string {
    const clamped = Math.min(3, Math.max(0, Math.floor(stars)));
    return `${'★'.repeat(clamped)}${'☆'.repeat(3 - clamped)}`;
}

function starColor(stars: number): string {
    if (stars >= 3) return '#15803d';
    if (stars === 2) return '#0369a1';
    if (stars === 1) return '#b45309';
    return '#64748b';
}

function letterOf(index: number): string {
    return index < 26 ? String.fromCharCode(65 + index) : `T${index + 1}`;
}

function integrityBadgeHtmlOf(
    tdoc: Tdoc,
    uid: number,
    evaluation: JoycodeIntegrityEvaluation | undefined,
    reviewStatus?: string,
): string {
    if (!evaluation || evaluation.badgeLevel === 'none') return '';
    const prefix = tdoc.domainId === 'system' ? '' : `/d/${encodeURIComponent(tdoc.domainId)}`;
    const href = `${prefix}/contest/${tdoc.docId.toHexString()}/integrity#uid-${uid}`;
    const isRed = evaluation.badgeLevel === 'red';
    const text = reviewStatus === 'confirmed' ? '已核实' : (isRed ? '红标' : '黄标');
    const bg = isRed ? '#fee2e2' : '#fef3c7';
    const fg = isRed ? '#991b1b' : '#92400e';
    const border = isRed ? '#fca5a5' : '#fcd34d';
    const tip = escape(evaluation.reasons.join('；') || (isRed ? '高风险作弊信号' : '风控预警'));
    return `<a href="${href}" target="_blank" rel="noopener" data-tooltip="${tip}" `
        + 'style="display:inline-flex;align-items:center;margin-left:6px;padding:1px 7px;border-radius:999px;'
        + `border:1px solid ${border};background:${bg};color:${fg};font-size:11px;font-weight:700;text-decoration:none;vertical-align:middle;">`
        + `${text}</a>`;
}

async function loadJoycodeSummaries(tdoc: Tdoc, tsdocs: JoycodeRuleStatusDoc[], revealMetrics: boolean) {
    const levelIds = parseJoycodeLevelIds(tdoc.joycodeLevels);
    const uids = tsdocs.map((item) => item.uid);
    const contestKey = `${tdoc.domainId}:${tdoc.docId.toHexString()}`;
    const [catalog, jcProgress] = await Promise.all([
        fetchJoycodeCatalog(),
        fetchJoycodeContestProgress(contestKey, uids, levelIds),
    ]);
    const resolved = resolveJoycodeLevels(levelIds, catalog);
    const students = jcProgress?.students || {};
    const summaries: Record<number, JoycodeContestStudentSummary> = {};
    const rows: JoycodeContestRankedItem[] = tsdocs.map((doc) => {
        const summary = summarizeJoycodeContestStudent(doc.uid, levelIds, students[String(doc.uid)]);
        summaries[doc.uid] = summary;
        return { doc, summary };
    });
    rows.sort((a, b) => (
        revealMetrics
            ? compareJoycodeContestSummaries(a.summary, b.summary)
            : compareJoycodeContestStarsOnly(a.summary, b.summary)
    ) || a.doc.uid - b.doc.uid);
    return {
        levelIds,
        resolved,
        students,
        summaries,
        levelStats: jcProgress?.levelStats || {},
        rows,
    };
}

export function registerJoycodeContestRule() {
    const joycodeRule = ContestModel.buildContestRule({
        TEXT: '乐叮岛闯关',
        check: () => { },
        submitAfterAccept: true,
        statusSort: { attend: -1, uid: 1 },
        showScoreboard: (tdoc, now) => now > tdoc.beginAt,
        showSelfRecord: () => false,
        showRecord: () => false,
        stat: () => ({ detail: {}, score: 0 }),
        async scoreboardHeader(config: ScoreboardConfig, _: (s: string) => string, tdoc: Tdoc) {
            const levelIds = parseJoycodeLevelIds(tdoc.joycodeLevels);
            const guard = normalizeJoycodeGuard((tdoc as any).joycodeGuard);
            const isStaff = canManageContestIntegrity((config as any).viewer, tdoc);
            const revealMetrics = shouldRevealJoycodeContestMetrics({
                mode: guard.mode,
                metricsRevealed: guard.metricsRevealed,
                isStaff,
                endAt: tdoc.endAt,
                allowPause: Boolean(tdoc.allowPause),
                durationHours: Number(tdoc.duration) || 0,
            });
            const columns: ScoreboardRow = [
                { type: 'rank', value: '#' },
                { type: 'user', value: _('User') },
            ];
            if (config.isExport && config.showDisplayName) {
                columns.push({ type: 'email', value: _('Email') });
                columns.push({ type: 'string', value: _('School') });
                columns.push({ type: 'string', value: _('Name') });
                columns.push({ type: 'string', value: _('Student ID') });
            }
            columns.push({ type: 'total_score', value: '总星数' });
            if (revealMetrics) {
                columns.push({ type: 'time', value: '步数 / 指令 / 耗时' });
            }
            for (let i = 0; i < levelIds.length; i++) {
                columns.push({
                    type: 'problem',
                    value: config.isExport ? `#${i + 1} ${levelIds[i]}` : letterOf(i),
                });
            }
            return columns;
        },
        async scoreboardRow(
            config: ScoreboardConfig,
            _: (s: string) => string,
            tdoc: Tdoc,
            _pdict: any,
            udoc: any,
            rank: number,
            tsdoc: JoycodeRuleStatusDoc,
            meta?: {
                levelIds?: string[];
                students?: Record<string, JoycodeContestStudentProgress>;
                summaries?: Record<number, JoycodeContestStudentSummary>;
                revealMetrics?: boolean;
                integrityBadges?: Record<number, string>;
            },
        ) {
            const levelIds = meta?.levelIds || parseJoycodeLevelIds(tdoc.joycodeLevels);
            const studentProgress = meta?.students?.[String(tsdoc.uid)];
            const summary = meta?.summaries?.[tsdoc.uid]
                || summarizeJoycodeContestStudent(tsdoc.uid, levelIds, studentProgress);
            const revealMetrics = meta?.revealMetrics !== false;
            const userCell: any = {
                type: 'user',
                value: udoc?.uname || String(tsdoc.uid),
                raw: tsdoc.uid,
            };
            const badgeHtml = meta?.integrityBadges?.[tsdoc.uid];
            if (badgeHtml) userCell.badgeHtml = badgeHtml;
            const row: ScoreboardRow = [
                { type: 'rank', value: rank.toString() },
                userCell,
            ];
            if (config.isExport && config.showDisplayName) {
                row.push({ type: 'email', value: udoc?.mail || '' });
                row.push({ type: 'string', value: udoc?.school || '' });
                row.push({ type: 'string', value: udoc?.displayName || '' });
                row.push({ type: 'string', value: udoc?.studentId || '' });
            }
            const maxStars = levelIds.length * 3;
            row.push({
                type: 'total_score',
                value: `${summary.totalStars} ★`,
                hover: revealMetrics
                    ? `已得 ${summary.totalStars} / ${maxStars} ★（共通关 ${summary.solvedCount} / ${levelIds.length} 关）`
                    : `已得 ${summary.totalStars} / ${maxStars} ★（赛中仅展示星数）`,
            });
            if (revealMetrics) {
                row.push({
                    type: 'time',
                    value: config.isExport
                        ? `${summary.totalSteps}步 ${summary.totalInstructions}条 ${formatDurationClock(summary.totalTimeSec)}`
                        : `${summary.totalSteps} 步 · ${summary.totalInstructions} 条\n${formatDurationClock(summary.totalTimeSec)}`,
                    hover: `有效总步数 ${summary.totalSteps} 步，总指令数 ${summary.totalInstructions} 条，有效总耗时 ${formatDurationClock(summary.totalTimeSec)}`,
                });
            }

            for (const lid of levelIds) {
                const lv = studentProgress?.levels?.[lid];
                if (lv && lv.bestStars > 0) {
                    const starHtml = `<b style="color:${starColor(lv.bestStars)}">${starsLabel(lv.bestStars)}</b>`;
                    if (!revealMetrics) {
                        if (config.isExport) {
                            row.push({
                                type: 'record',
                                value: `${lv.bestStars}★`,
                            });
                        } else {
                            row.push({
                                type: 'record',
                                score: lv.bestStars >= 3 ? 100 : (lv.bestStars === 2 ? 70 : 40),
                                value: starHtml,
                                hover: `${lv.bestStars}★（赛中隐藏步数明细）`,
                            });
                        }
                        continue;
                    }
                    const steps = lv.bestSteps ?? 0;
                    const instr = lv.bestInstructions ?? 0;
                    const sec = lv.bestElapsedSec ?? 0;
                    const clock = formatDurationClock(sec);
                    if (config.isExport) {
                        row.push({
                            type: 'record',
                            value: `${lv.bestStars}★ (${steps}步 ${instr}条 ${clock})`,
                        });
                    } else {
                        row.push({
                            type: 'record',
                            score: lv.bestStars >= 3 ? 100 : (lv.bestStars === 2 ? 70 : 40),
                            value: `${starHtml}\n<small>${steps}步 · ${clock}</small>`,
                            hover: `${lv.bestStars}★ · ${steps} 步 · ${instr} 条指令 · 耗时 ${clock}（尝试 ${lv.attempts} 次）`,
                        });
                    }
                } else if (lv?.attempted) {
                    if (!revealMetrics) {
                        row.push({
                            type: 'record',
                            score: 0,
                            value: '0★',
                            hover: '已尝试，暂未通关',
                        });
                    } else {
                        row.push({
                            type: 'record',
                            score: 0,
                            value: config.isExport ? `0★ (尝试${lv.attempts}次)` : `0★\n<small>已试 ${lv.attempts} 次</small>`,
                            hover: `已尝试 ${lv.attempts} 次，暂未通关`,
                        });
                    }
                } else {
                    row.push({
                        type: 'record',
                        value: '-',
                    });
                }
            }
            return row;
        },
        async scoreboard(config: ScoreboardConfig, _: (s: string) => string, tdoc: Tdoc, pdict: any, cursor: any) {
            const rawStatuses = await cursor.toArray();
            const guard = normalizeJoycodeGuard((tdoc as any).joycodeGuard);
            const isStaff = canManageContestIntegrity((config as any).viewer, tdoc);
            const revealMetrics = shouldRevealJoycodeContestMetrics({
                mode: guard.mode,
                metricsRevealed: guard.metricsRevealed,
                isStaff,
                endAt: tdoc.endAt,
                allowPause: Boolean(tdoc.allowPause),
                durationHours: Number(tdoc.duration) || 0,
                statuses: rawStatuses,
            });

            const contestKey = `${tdoc.domainId}:${tdoc.docId.toHexString()}`;
            const allUids = rawStatuses.map((doc: any) => doc.uid);
            const [summaryResult, integrityResult] = await Promise.all([
                loadJoycodeSummaries(tdoc, rawStatuses, revealMetrics),
                isStaff && !config.isExport && guard.mode !== 'off'
                    ? fetchJoycodeContestIntegrity(contestKey, allUids)
                    : Promise.resolve(null),
            ]);

            const {
                levelIds, resolved, students, summaries, levelStats, rows: sortedRows,
            } = summaryResult;
            const rankedItems = await db.ranked(
                sortedRows,
                (a, b) => (
                    revealMetrics
                        ? compareJoycodeContestSummaries(a.summary, b.summary) === 0
                        : compareJoycodeContestStarsOnly(a.summary, b.summary) === 0
                ),
            );
            const uids = rankedItems.map(([, item]) => item.doc.uid);
            const udict = await UserModel.getListForRender(
                tdoc.domainId,
                uids,
                config.showDisplayName ? ['displayName'] : [],
            );

            const integrityBadges: Record<number, string> = {};
            if (isStaff && !config.isExport && guard.mode !== 'off' && integrityResult?.students) {
                for (const uid of uids) {
                    const rec = integrityResult.students[String(uid)];
                    const ev = evaluateJoycodeIntegrityLevel(rec, guard);
                    const html = integrityBadgeHtmlOf(tdoc, uid, ev, rec?.reviewStatus);
                    if (html) integrityBadges[uid] = html;
                }
            }

            const columns: ScoreboardRow = [
                { type: 'rank', value: '#' },
                { type: 'user', value: _('User') },
            ];
            if (config.isExport && config.showDisplayName) {
                columns.push({ type: 'email', value: _('Email') });
                columns.push({ type: 'string', value: _('School') });
                columns.push({ type: 'string', value: _('Name') });
                columns.push({ type: 'string', value: _('Student ID') });
            }
            columns.push({ type: 'total_score', value: '总星数' });
            if (revealMetrics) {
                columns.push({ type: 'time', value: '步数 / 指令 / 耗时' });
            }

            const prefix = tdoc.domainId === 'system' ? '' : `/d/${encodeURIComponent(tdoc.domainId)}`;
            const tidHex = tdoc.docId.toHexString();
            for (let i = 0; i < resolved.length; i++) {
                const lv = resolved[i];
                const stat = levelStats[lv.levelId] || { nSubmit: 0, nAccept: 0 };
                if (config.isExport) {
                    columns.push({
                        type: 'string',
                        value: `#${i + 1} ${lv.title}`,
                    });
                } else {
                    const href = `${prefix}/contest/${tidHex}/joycode/${encodeURIComponent(lv.levelId)}`;
                    const tip = escape(`${lv.chapterTitle ? `${lv.chapterTitle} · ` : ''}${lv.title}`);
                    const label = `${letterOf(i)}\n${stat.nAccept}/${stat.nSubmit}`;
                    columns.push({
                        type: 'problem',
                        value: `<a href="${href}" target="_blank" rel="noopener" data-tooltip="${tip}">${label}</a>`,
                    });
                }
            }

            const rows: ScoreboardRow[] = [
                columns,
                ...await Promise.all(rankedItems.map(
                    ([rank, item]) => this.scoreboardRow(
                        config, _, tdoc, pdict, udict[item.doc.uid], rank, item.doc,
                        { levelIds, students, summaries, revealMetrics, integrityBadges },
                    ),
                )),
            ];
            return [rows, udict];
        },
        async ranked(tdoc: Tdoc, cursor: any) {
            const rawStatuses = await cursor.toArray();
            const guard = normalizeJoycodeGuard((tdoc as any).joycodeGuard);
            const revealMetrics = shouldRevealJoycodeContestMetrics({
                mode: guard.mode,
                metricsRevealed: guard.metricsRevealed,
                isStaff: false,
                endAt: tdoc.endAt,
                allowPause: Boolean(tdoc.allowPause),
                durationHours: Number(tdoc.duration) || 0,
                statuses: rawStatuses,
            });
            const { rows: sortedRows } = await loadJoycodeSummaries(tdoc, rawStatuses, revealMetrics);
            const rankedItems = await db.ranked(
                sortedRows,
                (a, b) => (
                    revealMetrics
                        ? compareJoycodeContestSummaries(a.summary, b.summary) === 0
                        : compareJoycodeContestStarsOnly(a.summary, b.summary) === 0
                ),
            );
            return rankedItems.map(([rank, item]) => [rank, item.doc]);
        },
        applyProjection: (_tdoc, rdoc) => rdoc,
    });

    ContestModel.RULES.joycode = joycodeRule;
}
