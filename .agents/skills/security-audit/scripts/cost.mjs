#!/usr/bin/env node
/**
 * The API-equivalent cost of an audit run, per role, from Claude Code's transcripts: what the
 * run would cost at API list prices. On a subscription nothing is billed per token; this sizes
 * the run against its estimate and cap.
 *
 * Counts every session that mentions the run folder (security-audit/<run-id>), in any project
 * folder of Claude Code, and spent tokens from --since on: the lead's own messages, and its
 * sub-agents and workflow agents. So it gives the same figures from any working directory. Each
 * session counted is listed with its project folder: one that is not the audit's comes from
 * another task that read the run folder; leave it out with --project. A lead session resumed or
 * continued in a new transcript shows as two. A sub-agent's role comes from its label or
 * description: hunter..., screen..., prover..., verifier... (anything else is "other"). The
 * lead's figure includes whatever else that session did during the run.
 *
 * Usage: node cost.mjs <run-id> --since <ISO time> [--project <dir>] [--json]
 *   --project  one transcripts folder to read (default: every folder of ~/.claude/projects)
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

// USD per million tokens: input, cache write 5 min, cache write 1 h, cache read, output.
const PRICES = {
  mythos: [8, 10, 16, 0.2, 40],
  fable: [8, 10, 16, 0.2, 40],
  opus: [4, 5, 8, 0.2, 20],
  sonnet: [2, 2.5, 4, 0.1, 10],
  haiku: [0.1, 0.125, 0.2, 0.01, 0.5],
};
// Haiku above 100k prompt tokens.
const HAIKU_LONG = [0.5, 0.625, 1, 0.05, 2.5];
const ROLES = [
  ['hunter', /^hunt/i],
  ['screen', /^screen/i],
  ['prover', /^prov/i],
  ['verifier', /^verif/i],
];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    since: { type: 'string' },
    project: { type: 'string' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
});
const [runId] = positionals;
if (values.help || !runId || !values.since || Number.isNaN(Date.parse(values.since))) {
  console.error('Usage: node cost.mjs <run-id> --since <ISO time> [--project <dir>] [--json]');
  process.exit(values.help ? 0 : 1);
}
const since = Date.parse(values.since);
const projectsRoot = join(homedir(), '.claude', 'projects');
const projects = values.project
  ? [values.project]
  : existsSync(projectsRoot)
    ? readdirSync(projectsRoot, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => join(projectsRoot, entry.name))
    : [];

const warnings = new Set();
const price = (model, usage) => {
  const key = Object.keys(PRICES).find(name => (model ?? '').includes(name));
  if (!key) {
    if (model && model !== '<synthetic>') warnings.add(`no price for model ${model}: counted as $0`);
    return 0;
  }
  const cache = usage.cache_creation ?? {};
  const write1h = cache.ephemeral_1h_input_tokens ?? 0;
  const write5m = usage.cache_creation
    ? (cache.ephemeral_5m_input_tokens ?? 0)
    : (usage.cache_creation_input_tokens ?? 0);
  const input = usage.input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const p = key === 'haiku' && input + read + write1h + write5m > 100_000 ? HAIKU_LONG : PRICES[key];
  return (input * p[0] + write5m * p[1] + write1h * p[2] + read * p[3] + (usage.output_tokens ?? 0) * p[4]) / 1e6;
};

/** The cost of one transcript's requests from --since on (the last line of a request holds its usage). */
const transcriptCost = file => {
  const requests = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"usage"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const message = entry.message;
    if (!message?.usage || Date.parse(entry.timestamp) < since) continue;
    requests.set(entry.requestId ?? message.id ?? entry.uuid, [message.model, message.usage]);
  }
  let total = 0;
  for (const [model, usage] of requests.values()) total += price(model, usage);
  return total;
};

const walk = dir =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );

const runFolder = `security-audit/${runId}`;
const candidates = projects.flatMap(project =>
  readdirSync(project)
    .filter(name => name.endsWith('.jsonl'))
    .map(name => join(project, name))
    .filter(file => statSync(file).mtimeMs >= since && readFileSync(file, 'utf8').includes(runFolder)),
);

const byRole = { lead: { agents: 0, usd: 0, each: [] } };
const sessions = [];
for (const file of candidates) {
  const own = transcriptCost(file);
  const agents = [];
  const subagents = join(dirname(file), basename(file, '.jsonl'), 'subagents');
  if (existsSync(subagents)) {
    for (const transcript of walk(subagents).filter(f => /agent-[^/]*\.jsonl$/.test(f))) {
      if (statSync(transcript).mtimeMs < since) continue;
      const usd = transcriptCost(transcript);
      if (usd === 0) continue;
      let label = '';
      try {
        label = JSON.parse(readFileSync(transcript.replace(/\.jsonl$/, '.meta.json'), 'utf8')).description ?? '';
      } catch {
        // No meta file: "other".
      }
      agents.push([ROLES.find(([, pattern]) => pattern.test(label))?.[0] ?? 'other', usd]);
    }
  }
  // A session that spent nothing since --since (the planning session, say) is not counted.
  if (own === 0 && !agents.length) continue;
  sessions.push({
    session: basename(file, '.jsonl'),
    project: basename(dirname(file)),
    usd: own + agents.reduce((sum, [, usd]) => sum + usd, 0),
  });
  byRole.lead.agents += 1;
  byRole.lead.usd += own;
  for (const [role, usd] of agents) {
    byRole[role] ??= { agents: 0, usd: 0, each: [] };
    byRole[role].agents += 1;
    byRole[role].usd += usd;
    byRole[role].each.push(usd);
  }
}

const round = usd => Math.round(usd * 100) / 100;
const median = list => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};
const spent = round(Object.values(byRole).reduce((sum, role) => sum + role.usd, 0));
const summary = {
  run: runId,
  since: values.since,
  sessions: sessions.map(entry => ({ ...entry, usd: round(entry.usd) })),
  spent,
  by_role: Object.fromEntries(Object.entries(byRole).map(([role, r]) => [role, round(r.usd)])),
  agents: Object.fromEntries(Object.entries(byRole).map(([role, r]) => [role, r.agents])),
  median_per_agent: Object.fromEntries(
    Object.entries(byRole)
      .filter(([role]) => role !== 'lead')
      .map(([role, r]) => [role, round(median(r.each))]),
  ),
};
if (values.json) {
  console.log(JSON.stringify(summary, null, 1));
} else {
  if (!sessions.length) {
    console.log(`No session in ${values.project ?? projectsRoot} mentions ${runFolder} since ${values.since}.`);
  }
  for (const entry of sessions) {
    console.log(`session  ${entry.session.slice(0, 8)} in ${entry.project}: $${round(entry.usd).toFixed(2)}`);
  }
  for (const [role, r] of Object.entries(byRole)) {
    const each = role === 'lead' ? '' : `, median $${round(median(r.each)).toFixed(2)} per agent`;
    console.log(
      `${role.padEnd(9)} ${String(r.agents).padStart(3)} ${role === 'lead' ? 'session(s)' : 'agents   '} $${round(r.usd).toFixed(2)}${each}`,
    );
  }
  console.log(`total     API-equivalent $${spent.toFixed(2)}`);
}
for (const warning of warnings) console.error(`warning: ${warning}`);
