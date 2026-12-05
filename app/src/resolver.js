// Backend for the issue panel and the admin page (UI Kit, src/frontend/).
import ResolverModule from '@forge/resolver';
import { answerSummary, readAnswer, saveAnswer } from './answers.js';
import { budgetOptions } from './budget.js';
import { feedbackSummary, readFeedback, saveFeedback } from './feedback.js';
import { forgetAccounts } from './forget.js';
import { checkGadgetProject, gadgetConfig, gadgetState } from './gadget.js';
import { describePolicy } from './gate.js';
import { administersAsUser, leaveQueueAsUser, linkAsUser, openPolicies, projectQueue, queueCount, readProjectAsUser, requeueAsUser, runTriage, seedProgress, seedProject, store } from './index.js';
import { readLog } from './log.js';
import { checkAfterVerdict, pausesForAdmin, readPauses, resume } from './pause.js';
import { inProject } from './queue.js';
import policies from './policy.js';
import { ACTIONS, readActProjects, readAutoAct, readBudgets, readPauseFrom, saveActProjects, saveAutoAct, saveBudget, savePauseFrom } from './settings.js';
import { whatIf } from './whatif.js';

export const ADMIN_MODULE = 'hedge-admin';
export const QUEUE_MODULE = 'hedge-queue';
export const GADGET_MODULE = 'hedge-gadget';

// @forge/resolver is CommonJS: Node's ESM loader wraps it, the Forge bundler does not.
const Resolver = ResolverModule.default ?? ResolverModule;
const resolver = new Resolver();

export const handlers = {
  // The panel triages the issue it is shown on, as the viewing user.
  triage: ({ context }) => runTriage(context?.extension?.issue?.key, 'panel'),
  // A verdict on the call shown in the panel. The issue comes from Jira's context, not the
  // payload, so a viewer can only review the ticket they are looking at.
  feedback: async ({ payload, context } = {}) => {
    const issueKey = context?.extension?.issue?.key;
    if (typeof issueKey !== 'string' || issueKey === '') throw new Error('Verdicts can only be given from an issue.');
    const admin = await administersAsUser(issueKey);
    const saved = await saveFeedback(store, { issueKey, verdict: payload?.verdict, shown: typeof payload?.shown === 'string' ? payload.shown : null, accountId: context?.accountId, admin });
    // An answered ticket stays out of the queue, whatever anyone thinks of the old call.
    const requeued = (await readAnswer(store, issueKey)) ? null : await requeueAsUser(saved);
    const pause = await checkAfterVerdict(store, saved);
    const out = { ...saved, paused: pause.paused && !pause.already, requeued };
    if (pause.unchecked) out.unchecked = pause.unchecked;
    return out;
  },
  answer: async ({ payload, context } = {}) => {
    const issueKey = context?.extension?.issue?.key;
    if (typeof issueKey !== 'string' || issueKey === '') throw new Error('Answers can only be given from an issue.');
    return saveAnswer(
      store,
      leaveQueueAsUser,
      { issueKey, answer: payload?.answer, duplicateOf: payload?.duplicateOf },
      linkAsUser,
    );
  },
  // The queue page of a project. The project comes from Jira's context, never the payload,
  // and every read and write is the viewer's own, so Jira's permissions decide the rest.
  waiting: async ({ context } = {}) => projectQueue(queueProject(context)),
  compare: async ({ payload, context } = {}) => runTriage(queuedKey(payload, context), 'queue'),
  answerQueued: async ({ payload, context } = {}) =>
    saveAnswer(
      store,
      leaveQueueAsUser,
      { issueKey: queuedKey(payload, context), answer: payload?.answer, duplicateOf: payload?.duplicateOf },
      linkAsUser,
    ),
  // The dashboard gadget: one project's queue, read as the person viewing the dashboard so
  // Jira's permissions decide what they see, and whether Hedge clears or asks right now.
  // The key is the one saved with the gadget; the payload's is read only when Jira's
  // context carries no configuration at all.
  gadget: async ({ payload, context } = {}) => {
    if (context?.moduleKey !== GADGET_MODULE) throw new Error('This queue can only be read from the Hedge dashboard gadget.');
    const saved = context?.extension?.gadgetConfiguration;
    const projectKey = gadgetConfig(saved === undefined || saved === null ? payload : saved);
    if (!projectKey) return { configured: false };
    // No read throws: an unreadable budget falls back to the default, an unreadable pause
    // reads as paused.
    // An unreadable acting switch reads as off, an unreadable project list as acting nowhere.
    const [budgets, pauses, autoAct, projects] = await Promise.all([
      readBudgets(store, policies), readPauses(store), readAutoAct(store), readActProjects(store),
    ]);
    const state = gadgetState({ policies, budgets, pauses, autoAct, projects, projectKey });
    return { configured: true, queue: await projectQueue(projectKey), state };
  },
  // The gadget's edit screen checks the typed key as the person configuring it, so a
  // dashboard is never saved pointing at a project they cannot open.
  gadgetProject: async ({ payload, context } = {}) => {
    if (context?.moduleKey !== GADGET_MODULE) throw new Error('Projects can only be checked from the Hedge dashboard gadget.');
    return checkGadgetProject(readProjectAsUser, payload);
  },
  answerSummary: ({ context } = {}) => {
    adminOnly(context, 'Answers can only be read from the admin page.');
    return answerSummary(store);
  },
  // Verdicts span every project, like the log, so only the admin page may read them.
  feedbackSummary: async ({ context } = {}) => {
    adminOnly(context, 'Verdicts can only be read from the admin page.');
    return feedbackSummary(await readFeedback(store));
  },
  pauses: async ({ context } = {}) => {
    adminOnly(context, 'Pauses can only be read from the admin page.');
    // A failed check must not hide the banner, and is itself shown: the trigger stops acting.
    return pausesForAdmin(store);
  },
  // Rewrites entries saved before account ids were dropped.
  forget: async ({ context } = {}) => {
    adminOnly(context, 'Stored entries can only be rewritten from the admin page.');
    return forgetAccounts(store);
  },
  // Lifting a pause lets Hedge act again, so only the admin page may.
  resume: async ({ payload, context } = {}) => {
    adminOnly(context, 'Hedge can only be resumed from the admin page.');
    return resume(store, payload?.action);
  },
  pauseFrom: async ({ context } = {}) => {
    adminOnly(context, 'Who can pause Hedge can only be read from the admin page.');
    return readPauseFrom(store);
  },
  // Narrowing who can pause Hedge keeps it acting longer, so only the admin page may.
  setPauseFrom: async ({ payload, context } = {}) => {
    adminOnly(context, 'Who can pause Hedge can only be changed from the admin page.');
    return savePauseFrom(store, payload?.from);
  },
  queue: ({ context } = {}) => {
    adminOnly(context, 'The queue can only be counted from the admin page.');
    return queueCount();
  },
  // Read only by the admin page, like everything else it shows.
  settings: async ({ context } = {}) => {
    adminOnly(context, 'The budgets can only be read from the admin page.');
    return settings();
  },
  setBudget,
  autoAct: async ({ context } = {}) => {
    adminOnly(context, 'Acting on new issues can only be read from the admin page.');
    return readAutoAct(store);
  },
  // Turning acting on lets Hedge edit every new issue, so only the admin page may.
  setAutoAct: async ({ payload, context } = {}) => {
    adminOnly(context, 'Acting on new issues can only be switched from the admin page.');
    return saveAutoAct(store, payload?.on);
  },
  actProjects: async ({ context } = {}) => {
    adminOnly(context, 'The projects Hedge acts in can only be read from the admin page.');
    return readActProjects(store);
  },
  // The list decides where Hedge edits issues, so only the admin page may change it.
  setActProjects: async ({ payload, context } = {}) => {
    adminOnly(context, 'The projects Hedge acts in can only be changed from the admin page.');
    return saveActProjects(store, payload?.text);
  },
  // The log names tickets from every project, so only the admin page may read it.
  log: ({ context } = {}) => {
    adminOnly(context, 'The decision log can only be read from the admin page.');
    return readLog(store);
  },
  // Computed from the log, so the same rule applies. Every logged ticket of the last 30
  // days counts, not only the 50 the admin page lists.
  whatIf: async ({ context } = {}) => {
    adminOnly(context, 'The budget preview can only be read from the admin page.');
    return whatIf(await readLog(store, Date.now(), Infinity), policies.clear);
  },
  // Sample data writes issues, so only the admin page may start it.
  seed: ({ payload, context } = {}) => {
    adminOnly(context, 'Sample data can only be added from the admin page.');
    return seedProject(payload?.projectKey);
  },
  seedStatus: ({ payload, context } = {}) => {
    adminOnly(context, 'Sample data can only be added from the admin page.');
    return seedProgress(payload?.projectKey);
  },
};

function adminOnly(context, message) {
  if (context?.moduleKey !== ADMIN_MODULE) throw new Error(message);
}

function queueProject(context) {
  const key = context?.extension?.project?.key;
  if (context?.moduleKey !== QUEUE_MODULE || typeof key !== 'string' || key === '') {
    throw new Error('The queue can only be opened from its project page.');
  }
  return key;
}

function queuedKey(payload, context) {
  const projectKey = queueProject(context);
  if (!inProject(payload?.issueKey, projectKey)) throw new Error('That ticket is not in this project.');
  return payload.issueKey;
}

for (const [name, fn] of Object.entries(handlers)) resolver.define(name, fn);

async function settings() {
  const budgets = await readBudgets(store, policies);
  const active = await openPolicies(budgets);
  return Object.fromEntries(
    ACTIONS.map((a) => [
      a,
      { budget: budgets[a], options: budgetOptions(policies[a]), guarantee: describePolicy(active[a]).guarantee, minWindow: policies[a]?.minWindow },
    ]),
  );
}

// Only the admin page, which Jira shows to site admins alone, may move the dial.
async function setBudget({ payload, context }) {
  adminOnly(context, 'The budget can only be changed from the admin page.');
  await saveBudget(store, policies, payload?.action, payload?.alpha);
  return readBudgets(store, policies);
}

export const handler = resolver.getDefinitions();
