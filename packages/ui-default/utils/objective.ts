import * as yaml from 'js-yaml';

export type ObjectiveAnswerMap = Record<string, string | string[]>;

export interface SubmissionSummary {
  _id?: string | { toString(): string };
  kind?: string;
  contest?: string | { toString(): string } | null;
}

const SPECIAL_CONTEST_PREFIX = /^0{23}/;

export function parseObjectiveAnswers(code: unknown): ObjectiveAnswerMap | null {
  if (typeof code !== 'string' || !code.trim()) return null;
  let parsed: unknown;
  try {
    parsed = yaml.load(code);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const result: ObjectiveAnswerMap = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (Array.isArray(value)) {
      const normalized = value
        .filter((item) => item !== null && item !== undefined && String(item) !== '')
        .map((item) => String(item));
      if (normalized.length) result[key] = normalized;
    } else if (value !== null && value !== undefined && String(value) !== '') {
      result[key] = String(value);
    }
  }
  return Object.keys(result).length ? result : null;
}

export function pickLatestObjectiveRecordId(rdocs: unknown): string {
  if (!Array.isArray(rdocs)) return '';
  for (const item of rdocs as SubmissionSummary[]) {
    if (!item || item.kind || !item._id) continue;
    const contestId = item.contest ? String(item.contest) : '';
    if (contestId && SPECIAL_CONTEST_PREFIX.test(contestId)) continue;
    const rid = String(item._id).trim();
    if (rid) return rid;
  }
  return '';
}

export function buildRecordDetailUrl(template: unknown, rid: string): string {
  if (typeof template !== 'string' || !template || !rid) return '';
  return template.replace(/\{rid\}|%7Brid%7D/gi, encodeURIComponent(rid));
}

export async function fetchLatestObjectiveAnswers(options: {
  uid: number;
  problemDocId: number | string;
  tdoc?: { _id?: string, rule?: string } | null;
  tsdoc?: { detail?: Record<string, { rid?: string | { toString(): string } }> } | null;
  canViewRecord?: boolean;
  getSubmissionsUrl?: string;
  getRecordDetailUrl?: string;
  getJson: (url: string, qs?: Record<string, any>) => Promise<any>;
}): Promise<ObjectiveAnswerMap | null> {
  if (!options.uid || !options.getRecordDetailUrl) return null;
  if (options.canViewRecord === false) return null;

  let rid = '';
  const isContest = Boolean(options.tdoc?._id && options.tdoc.rule !== 'homework');
  if (isContest) {
    const contestRid = options.tsdoc?.detail?.[String(options.problemDocId)]?.rid;
    rid = contestRid ? String(contestRid).trim() : '';
  } else if (options.getSubmissionsUrl) {
    const listRes = await options.getJson(options.getSubmissionsUrl, {
      uidOrName: String(options.uid),
    });
    rid = pickLatestObjectiveRecordId(listRes?.rdocs);
  }
  if (!rid) return null;

  const detailUrl = buildRecordDetailUrl(options.getRecordDetailUrl, rid);
  if (!detailUrl) return null;
  const detailRes = await options.getJson(detailUrl);
  return parseObjectiveAnswers(detailRes?.rdoc?.code);
}
