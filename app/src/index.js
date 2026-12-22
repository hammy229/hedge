import api, { route } from '@forge/api';
import { WhereConditions, kvs } from '@forge/kvs';
import { LABELS, applyDecision, leaveQueue, requeue } from './act.js';
import { findCopy, guardCopies } from './copies.js';
import { adminFrom } from './feedback.js';
import { onCreated } from './created.js';
import { describePolicy } from './gate.js';
import { seedStatus, seedStep, seedingNow } from './seeder.js';
import { linkDuplicate } from './link.js';
import { listAll } from './listing.js';
import { readDecision, record } from './log.js';
import { readPauses, recheck, withPauses } from './pause.js';
import { readQueue } from './queue.js';
import { withRetry } from './retry.js';
import baseline from './baseline.js';
import policies from './policy.js';
import { activePolicies, readActProjects, readAutoAct, readBudgets } from './settings.js';
import { triage } from './triage.js';
import { ASK_QUEUE_JQL, baselineView } from './view.js';
import { WINDOW } from './bm25.js';
import { DEADLINE_MS as WINDOW_DEADLINE_MS, PAGE_SIZE, collectWindow, windowJql } from './window.js';

// Forge storage, through the small interface settings.js, log.js and feedback.js take.
// list(prefix) reads every value under a key prefix, page by page, up to LIST_MAX, and
// marks a list it had to cut (listing.js).
const LIST_MAX = 5000;
const kvsPages = (prefix) => ({
  page(cursor) {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    return q.getMany();
  },
});
export const store = {
  get: (k) => kvs.get(k),
  set: (k, v, options) => kvs.set(k, v, options),
  create: (k, v) => kvs.set(k, v, { keyPolicy: 'FAIL_IF_EXISTS' }),
  delete: (k) => kvs.delete(k),
  getSecret: (k) => kvs.getSecret(k),
  createSecret: (k, v) => kvs.setSecret(k, v, { keyPolicy: 'FAIL_IF_EXISTS' }),
  list: (prefix) => listAll(kvsPages, prefix, LIST_MAX),
};

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
// REST v2 returns descriptions as wiki-markup strings, the form the training data has.
// v3 returns Atlassian Document Format, a different text distribution.
const FIELDS = ['summary', 'description', 'created', 'project'];

// Triage only says the status: its reason reaches every panel viewer, MCP agents and the
// decision log, so Jira's response body stays out of it. The panel and MCP read as the
// calling user; an issue trigger has no user, so it reads as the app.
const send = (as, path, options, retry) => {
  const actor = as === 'app' ? api.asApp() : api.asUser();
  return withRetry(() => actor.requestJira(path, options), retry);
};

// Creating an issue twice is worse than failing once, so creates retry only on 429.
const ONLY_RATE_LIMIT = { statuses: [429] };

// Waiting on rate limits, shared by all reads of one triage (retry.js).
export const TRIAGE_RETRY_MS = 8000;

// The copy search starts no page after this long from the start of the invocation, which
// leaves time to label and log inside Forge's 25 s.
const COPY_DEADLINE_MS = 15000;

async function jira(path, options, as = 'user', budget = null) {
  const res = await send(as, path, options, budget ? { budget } : undefined);
  if (!res.ok) throw Object.assign(new Error(`Jira returned ${res.status}`), { status: res.status });
  return res.json();
}

// The seeder, which only the admin page calls, needs the body: Jira names the field it
// rejected there. The message is cut short; the parsed body rides along as jiraBody.
async function jiraWithBody(path, options) {
  const res = await send('user', path, options, String(options?.method ?? '').toUpperCase() === 'POST' ? ONLY_RATE_LIMIT : undefined);
  if (!res.ok) throw await jiraError(res);
  return res.json();
}

export async function jiraError(res) {
  let text = '';
  try {
    text = await res.text();
  } catch {
    text = '';
  }
  const short = text.replace(/\s+/g, ' ').trim().slice(0, 200);
  const error = new Error(short ? `Jira returned ${res.status}: ${short}` : `Jira returned ${res.status}`);
  error.status = res.status;
  try {
    error.jiraBody = JSON.parse(text);
  } catch {
    error.jiraBody = null;
  }
  return error;
}

// Writes (labels) answer 204 with no body. On failure the body rides along as jiraBody, so
// act.js can name a cause it knows; its message never shows Jira's text.
async function jiraWrite(path, options, as, retry) {
  const res = await send(as, path, options, retry);
  if (!res.ok) throw await jiraError(res);
  return null;
}

async function projectKeys(as, budget) {
  const projects = await jira(route`/rest/api/2/project`, undefined, as, budget);
  return Array.isArray(projects) ? projects.map((p) => p.key).filter(Boolean) : [];
}

// The policies the gates read: at the admin's budgets, closed for any paused action.
export async function openPolicies(budgets) {
  return withPauses(activePolicies(policies, budgets), await readPauses(store));
}

// One triage, shared by the MCP tool, the issue panel and the issue trigger: read the
// ticket and its window (as the calling user, or as the app for the trigger), gate it at
// the admin's budgets, and log the decision. `after`, when given, carries the decision out
// before it is logged, so the log says whether it was applied.
export async function runTriage(rawKey, via, as = 'user', after = null, { startedAt = Date.now() } = {}) {
  const issueKey = String(rawKey ?? '').trim().toUpperCase();
  if (!ISSUE_KEY.test(issueKey)) return { error: 'issueKey must look like PROJ-123.' };
  const budgets = await readBudgets(store, policies);
  const result = await triageAt(issueKey, await openPolicies(budgets), as, startedAt);
  if (after) {
    try {
      result.applied = await after(result);
    } catch (e) {
      result.applied = { applied: false, error: String(e?.message ?? e) };
    }
  }
  await record(store, result, { budgets, via });
  return { ...result, budgets };
}

// Both reads stop at deadlines counted from startedAt, so time spent before the triage
// (the trigger's pause recheck) is not given out twice.
async function triageAt(issueKey, active, as, startedAt) {
  const budget = { ms: TRIAGE_RETRY_MS };
  const deadline = startedAt + COPY_DEADLINE_MS;
  try {
    const issue = await jira(route`/rest/api/2/issue/${issueKey}?fields=${[...FIELDS, 'labels'].join(',')}`, undefined, as, budget);
    const jql = windowJql(issue.fields?.project?.id, issue);
    const search = (query, nextPageToken) =>
      jira(route`/rest/api/2/search/jql`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ jql: query, fields: FIELDS, maxResults: PAGE_SIZE, nextPageToken }),
      }, as, budget);
    const [{ window, complete }, keys] = await Promise.all([collectWindow((token) => search(jql, token), issue, WINDOW, startedAt + WINDOW_DEADLINE_MS), projectKeys(as, budget)]);
    if (!complete) {
      return { issueKey, decision: 'ask', failed: true, reason: 'Could not read the full search window, so a person decides.' };
    }
    const labels = Array.isArray(issue.fields?.labels) ? issue.fields.labels : [];
    const call = triage({ issue, window, projectKeys: keys, policies: active });
    const checked = await guardCopies(call, () => findCopy(search, issue, keys, { deadline, projectId: as === 'app' ? issue.fields?.project?.id ?? NaN : null }));
    return { issueKey, summary: issue.fields?.summary ?? '', labels, ...checked };
  } catch (e) {
    // failed: the ask is about Jira, not the ticket, so the trigger leaves the issue alone.
    return { issueKey, decision: 'ask', failed: true, reason: `Hedge could not triage this ticket (${e.message}), so a person decides.` };
  }
}

// Admin page: create the next sample issues as the admin, who must be able to create
// issues in the project. Jira's own permissions decide, not Hedge.
export function seedProject(projectKey) {
  return seedStep({ jira: jiraWithBody, store, projectKey, route });
}

export function seedProgress(projectKey) {
  return seedStatus(store, projectKey, undefined, async (key) => (await jira(route`/rest/api/2/project/${key}`))?.id);
}

// Issue trigger: triage each new issue and carry the decision out, if the admin turned
// acting on.
export function issueCreated(event) {
  return onCreated(event, {
    readAutoAct: () => readAutoAct(store),
    readActProjects: () => readActProjects(store),
    triage: async (...args) => {
      await recheck(store); // an error here leaves the issue alone
      return runTriage(...args);
    },
    apply: (result) => applyDecision(result, (path, options) => jiraWrite(path, options, 'app'), route),
    alreadyHandled: async (key) => (await readDecision(store, key))?.via === 'trigger',
    seeding: (projectKey) => seedingNow(store, projectKey),
    readLabels: async (key) => (await jira(route`/rest/api/2/issue/${key}?fields=labels`, undefined, 'app'))?.fields?.labels,
  });
}

// The panel's label edits, as the person using it.
const writeAsUser = (path, options) => jiraWrite(path, options, 'user');
export const requeueAsUser = (saved) => requeue(saved, writeAsUser, route);

async function ifQueued(issueKey, write) {
  const issue = await jira(route`/rest/api/2/issue/${issueKey}?fields=labels`);
  if (!issue.fields?.labels?.includes(LABELS.ask)) return { ok: false, error: `${issueKey} is not in the queue.` };
  return write();
}

export const leaveQueueAsUser = (issueKey) => ifQueued(issueKey, () => leaveQueue(issueKey, writeAsUser, route));

// A second person answering the same ticket must not add a second link, so the queue is
// checked before the link too.
const readLinks = async (issueKey) => (await jira(route`/rest/api/2/issue/${issueKey}?fields=issuelinks`)).fields?.issuelinks;
export const linkAsUser = (issueKey, original) =>
  ifQueued(issueKey, () => linkDuplicate(issueKey, original, (path, options) => jiraWrite(path, options, 'user', ONLY_RATE_LIMIT), route, readLinks));

// The tickets of one project that wait for a person, as the caller sees them.
export function projectQueue(projectKey) {
  return readQueue(
    (body) =>
      jira(route`/rest/api/2/search/jql`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }, 'user', { ms: TRIAGE_RETRY_MS }),
    projectKey,
  );
}

// Whether the caller can open a project, for the gadget's edit screen. Jira's status is
// passed on (404: no such project, or not one they can see); the body only for its name.
export async function readProjectAsUser(projectKey) {
  const res = await send('user', route`/rest/api/2/project/${projectKey}`, undefined, { budget: { ms: TRIAGE_RETRY_MS } });
  if (!res.ok) return { ok: false, status: res.status };
  const body = await res.json();
  return { ok: true, status: res.status, name: body?.name };
}

// Whether the calling user administers the project of issueKey, or the site, as Jira says.
// null when Jira did not answer: the verdict is saved either way and the panel says the
// check failed, since with admins only it would not count toward a pause.
export async function administersAsUser(issueKey) {
  const projectKey = typeof issueKey === 'string' ? issueKey.slice(0, issueKey.lastIndexOf('-')) : '';
  if (projectKey === '') return null;
  try {
    return adminFrom(await jira(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS,ADMINISTER`, undefined, 'user', { ms: TRIAGE_RETRY_MS }));
  } catch {
    return null;
  }
}

// How many tickets wait for a person, as the admin sees them. null when Jira did not say.
export async function queueCount() {
  try {
    const out = await jira(route`/rest/api/3/search/approximate-count`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql: ASK_QUEUE_JQL }),
    });
    return Number.isInteger(out?.count) ? out.count : null;
  } catch {
    return null;
  }
}

// MCP tool: may an agent act on this ticket (link it as a duplicate, or clear it as new),
// or must it ask a person? Reads Jira as the calling user, so the tool never sees more
// than they can.
export async function triageIssue(payload) {
  return runTriage(payload?.issueKey, 'mcp');
}

// MCP tool: what guarantee does each installed policy give?
export async function explainPolicy() {
  const active = await openPolicies(await readBudgets(store, policies));
  const clear = describePolicy(active.clear);
  const against = baselineView(baseline, active.clear?.alpha);
  return { link: describePolicy(active.link), clear: against ? { ...clear, againstStatedConfidence: against.text } : clear };
}

// MCP tool: which tickets in a project wait for a person? A failure is said as one, so an
// agent never reports an unreadable queue as an empty one.
export async function listQueue(payload) {
  try {
    return await projectQueue(payload?.projectKey);
  } catch (e) {
    return { error: `The queue could not be read: ${e.message}` };
  }
}
