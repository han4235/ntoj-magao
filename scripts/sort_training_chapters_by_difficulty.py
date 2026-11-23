#!/usr/bin/env python3
"""Sort all training course chapters' `dag[].pids` stably by problem difficulty ascending (easy -> hard, unset last).

Idempotent: safe to re-run. Chapters whose problems are already ordered (or all unset) are untouched.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys

MONGO_JS = r"""
const cfg = __CFG__;
const query = { docType: 40, dag: { $exists: true, $ne: [] } };
if (cfg.domain) query.domainId = cfg.domain;

const diffKey = (d) => (typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : 9999);

const courses = db.document.find(query).toArray();
let coursesChanged = 0;
let chaptersChanged = 0;
const details = [];

for (const c of courses) {
  const dag = Array.isArray(c.dag) ? c.dag : [];
  const allPids = [];
  for (const node of dag) {
    if (Array.isArray(node.pids)) {
      for (const pid of node.pids) allPids.push(Number(pid));
    }
  }
  if (!allPids.length) continue;

  const uniquePids = Array.from(new Set(allPids));
  const diffMap = new Map();
  db.document.find(
    { domainId: c.domainId, docType: 10, docId: { $in: uniquePids } },
    { docId: 1, difficulty: 1 },
  ).forEach((p) => {
    diffMap.set(Number(p.docId), diffKey(p.difficulty));
  });

  let dirty = false;
  const changedNodes = [];
  for (const node of dag) {
    if (!Array.isArray(node.pids) || node.pids.length < 2) continue;
    const indexed = node.pids.map((pid, idx) => ({
      pid,
      idx,
      key: diffMap.has(Number(pid)) ? diffMap.get(Number(pid)) : 9999,
    }));
    indexed.sort((a, b) => (a.key !== b.key ? a.key - b.key : a.idx - b.idx));
    const sorted = indexed.map((item) => item.pid);
    const same = sorted.every((pid, idx) => Number(pid) === Number(node.pids[idx]));
    if (!same) {
      node.pids = sorted;
      dirty = true;
      chaptersChanged += 1;
      changedNodes.push(node.title || String(node._id));
    }
  }

  if (dirty) {
    coursesChanged += 1;
    details.push({
      id: c._id.toString(),
      domainId: c.domainId,
      title: c.title || '',
      chapters: changedNodes,
    });
    if (!cfg.dryRun) {
      db.document.updateOne({ _id: c._id }, { $set: { dag } });
    }
  }
}

print(JSON.stringify({
  dryRun: cfg.dryRun,
  scanned: courses.length,
  coursesChanged,
  chaptersChanged,
  details,
}, null, 2));
"""


def main() -> int:
    parser = argparse.ArgumentParser(description='Sort training course chapters by difficulty ascending.')
    parser.add_argument('--container', default='oj-mongo', help='MongoDB Docker container name (default: oj-mongo)')
    parser.add_argument('--db', default='hydro', help='MongoDB database name (default: hydro)')
    parser.add_argument('--domain', default='', help='Optional domainId filter')
    parser.add_argument('--dry-run', action='store_true', help='Preview changes without writing to MongoDB')
    args = parser.parse_args()

    cfg = {'domain': args.domain, 'dryRun': args.dry_run}
    js = MONGO_JS.replace('__CFG__', json.dumps(cfg))

    env = os.environ.copy()
    env['PATH'] = '/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:' + env.get('PATH', '')

    proc = subprocess.run(
        ['docker', 'exec', args.container, 'mongosh', '--quiet', args.db, '--eval', js],
        text=True,
        capture_output=True,
        env=env,
    )
    if proc.returncode != 0:
        sys.stderr.write(proc.stderr or proc.stdout)
        return proc.returncode
    sys.stdout.write(proc.stdout)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
