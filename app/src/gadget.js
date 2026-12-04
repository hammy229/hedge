// The Hedge queue gadget for Jira dashboards: one project's waiting tickets, oldest first,
// and whether Hedge is clearing new reports right now or asking about every ticket. Plain
// data, kept out of the JSX so node:test can check it.

import { atBudget } from './budget.js';
import { actsIn } from './settings.js';
import { queueJql } from './queue.js';
import { queueView } from './view.js';

export const GADGET_ROWS = 5;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]+$/;

export const GADGET_TEXT = Object.freeze({
  unconfigured: 'Choose Edit on this gadget and type the key of the project whose queue it shows.',
  keyLabel: 'Project key',
  keyHint: 'For example DEMO. You only see the tickets you can open.',
  save: 'Save',
  badKey: 'A project key looks like DEMO: capital letters, digits and underscores.',
  unchecked: 'Hedge could not check that project with Jira. Try saving again.',
  all: 'Open the whole queue',
  failed: 'Hedge could not read the queue',
});

// The project key saved with the gadget, or null if there is none or it is malformed.
export function gadgetConfig(config) {
  const key = String(config?.projectKey ?? '').trim().toUpperCase();
  return PROJECT_KEY.test(key) ? key : null;
}

// Before the edit screen saves a key: can the person configuring the gadget open that
// project? read(key) answers Jira's project lookup as that person ({ ok, status, name }).
// Jira answers 404 both for a project that does not exist and for one they cannot see, and
// the message does not tell the two apart. Any other failure saves nothing.
export async function checkGadgetProject(read, config) {
  const projectKey = gadgetConfig(config);
  if (!projectKey) return { ok: false, error: GADGET_TEXT.badKey };
  let res;
  try {
    res = await read(projectKey);
  } catch {
    return { ok: false, error: GADGET_TEXT.unchecked };
  }
  if (res?.status === 404) return { ok: false, error: `There is no project ${projectKey} that you can open.` };
  if (res?.ok !== true) return { ok: false, error: GADGET_TEXT.unchecked };
  return { ok: true, projectKey, name: typeof res.name === 'string' ? res.name : projectKey };
}

const pct = (x) => `${+(x * 100).toFixed(2)}%`;

// Whether Hedge clears new reports in the gadget's project right now: acting must be on
// for that project, the action unpaused and a threshold certified at the admin's budget.
// Only a coarse reason leaves the resolver: the verdict counts behind a pause are for the
// admin page, and a dashboard can be shared with anyone.
export function gadgetState({ policies, budgets, pauses, autoAct, projects, projectKey } = {}, at = atBudget) {
  const pause = pauses?.clear;
  if (pause?.paused !== false) return { open: false, why: pause?.paused === true && !pause.unreadable ? 'paused' : 'unreadable' };
  const policy = at(policies?.clear, budgets?.clear);
  if (policy?.calibrated !== true || !Number.isFinite(budgets?.clear)) return { open: false, why: 'uncalibrated' };
  if (autoAct !== true) return { open: false, why: 'off' };
  // An unreadable list means Hedge acts nowhere (settings.js), which is not "only in others".
  if (!Array.isArray(projects)) return { open: false, why: 'unlisted' };
  if (!actsIn(projects, projectKey)) return { open: false, why: 'elsewhere' };
  return { open: true, alpha: budgets.clear };
}

const CLOSED = Object.freeze({
  paused: ': it paused itself after people marked too many of its calls wrong. A site admin can resume it.',
  unreadable: ': it could not read whether it is paused.',
  uncalibrated: ': no threshold is certified at the chosen budget.',
});

// Acting switched off is not asking: nothing is labeled, and each issue's panel still
// gives Hedge's call.
const NOT_ACTING = Object.freeze({
  off: 'Hedge does not label new reports: acting on new issues is off. Each issue still shows its call in the Hedge panel.',
  elsewhere: 'Hedge does not label new reports in this project: a site admin turned acting on only in others. Each issue still shows its call in the Hedge panel.',
  unlisted: 'Hedge does not label new reports: it could not read which projects it acts in, so it acts in none. Each issue still shows its call in the Hedge panel.',
});

function stateView(state) {
  if (NOT_ACTING[state?.why]) return { tone: 'ask', text: NOT_ACTING[state.why] };
  if (state?.open === true && Number.isFinite(state.alpha)) {
    return { tone: 'clear', text: `Hedge clears new reports at a ${pct(state.alpha)} error budget and asks a person about the rest.` };
  }
  return { tone: 'ask', text: `Hedge asks a person about every ticket${CLOSED[state?.why] ?? '.'}` };
}

// queue: readQueue's answer (oldest first, up to one page). state: gadgetState's answer.
export function gadgetView({ queue, state }, now = Date.now()) {
  const project = queue?.projectKey ?? '';
  const all = queueView(queue, [], now).rows;
  const more = queue?.more === true;
  const n = all.length;
  let headline = `${n} ticket${n === 1 ? ' waits' : 's wait'} for a person in ${project}`;
  if (more) headline = `At least ${n} tickets wait for a person in ${project}`;
  if (n === 0 && !more) headline = `Nothing waits for a person in ${project}`;
  const hidden = n - Math.min(n, GADGET_ROWS);
  let moreNote = '';
  if (hidden > 0) moreNote = more ? `${hidden} more wait here, and more after them.` : `${hidden} more wait.`;
  else if (more) moreNote = 'More wait.';
  return {
    headline,
    rows: all.slice(0, GADGET_ROWS).map(({ key, href, title, waited }) => ({ key, href, title, waited })),
    empty: n === 0 && !more,
    moreNote,
    allHref: PROJECT_KEY.test(project) ? `/issues/?jql=${encodeURIComponent(queueJql(project))}` : null,
    state: stateView(state),
  };
}
