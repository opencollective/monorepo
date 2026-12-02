#!/usr/bin/env node
// Purpose: list the packages that moved between two package-lock.json files (base vs PR head).
// Usage:   node lockdiff.js <base-package-lock.json> <head-package-lock.json>
//          node lockdiff.js --pr <repo> <pr>   (repo: api, frontend, ... or owner/name; fetches the
//          lockfiles of the PR head and its merge base with `gh`, no checkout needed)
// Output:  one line per moved package: `D|T name: old -> new [MAJOR]` (D = direct dependency of the
//          root package.json, T = transitive). Several installed versions are comma-joined. A MAJOR flag
//          can be a nested-path dedupe reshuffle rather than a new version: check before reporting it.
//          Fetch the lockfiles with `git show <sha>:package-lock.json` (or `gh api .../contents`).
const fs = require('fs');
const { execFileSync } = require('child_process');
const usage = 'usage: lockdiff.js <base-package-lock.json> <head-package-lock.json> | --pr <repo> <pr>';
const gh = args =>
  execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
const slugOf = repo =>
  repo.includes('/') ? repo : repo === 'contributors-svg' ? 'opencollective/contributors-svg' : `opencollective/opencollective-${repo}`;
const lockAt = (slug, sha) =>
  JSON.parse(gh(['api', '-H', 'Accept: application/vnd.github.raw', `repos/${slug}/contents/package-lock.json?ref=${sha}`]));
let baseLock, headLock;
const [, , a, b, c] = process.argv;
if (a === '--pr' && b && c) {
  const slug = slugOf(b);
  const pr = JSON.parse(gh(['pr', 'view', c, '-R', slug, '--json', 'baseRefOid,headRefOid']));
  const mergeBase = gh(['api', `repos/${slug}/compare/${pr.baseRefOid}...${pr.headRefOid}`, '--jq', '.merge_base_commit.sha']).trim();
  console.error(`${slug}#${c}: merge base ${mergeBase.slice(0, 9)} -> head ${pr.headRefOid.slice(0, 9)}`);
  baseLock = lockAt(slug, mergeBase);
  headLock = lockAt(slug, pr.headRefOid);
} else if (a && b && a !== '--pr') {
  baseLock = JSON.parse(fs.readFileSync(a, 'utf8'));
  headLock = JSON.parse(fs.readFileSync(b, 'utf8'));
} else {
  console.error(usage);
  process.exit(2);
}
const A = baseLock.packages;
const B = headLock.packages;
const versions = P => {
  const out = {};
  for (const [k, v] of Object.entries(P)) {
    if (!k) continue;
    const name = k.replace(/^.*node_modules\//, '');
    (out[name] ??= new Set()).add(v.version);
  }
  return out;
};
const x = versions(A);
const y = versions(B);
const root = B[''] || {};
const direct = new Set([...Object.keys(root.dependencies || {}), ...Object.keys(root.devDependencies || {})]);
for (const name of new Set([...Object.keys(x), ...Object.keys(y)])) {
  const p = [...(x[name] || [])].sort().join(',');
  const q = [...(y[name] || [])].sort().join(',');
  if (p === q) continue;
  const major = p.split(',')[0].split('.')[0] !== q.split(',')[0].split('.')[0] ? ' MAJOR' : '';
  console.log(`${direct.has(name) ? 'D' : 'T'} ${name}: ${p || '-'} -> ${q || '-'}${major}`);
}
