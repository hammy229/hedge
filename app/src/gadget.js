// The Hedge queue gadget for Jira dashboards: one project's waiting tickets, oldest first,
// and whether Hedge is clearing new reports right now or asking about every ticket. Plain
// data, kept out of the JSX so node:test can check it.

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
  all: 'Open the whole queue',
  failed: 'Hedge could not read the queue',
});

// The project key saved with the gadget, or null if there is none or it is malformed.
export function gadgetConfig(config) {
  const key = String(config?.projectKey ?? '').trim().toUpperCase();
  return PROJECT_KEY.test(key) ? key : null;
}

const pct = (x) => `${+(x * 100).toFixed(2)}%`;

// What the clear gate does now. A closed gate (paused, unreadable, or never calibrated)
// asks about every ticket, and says why when it knows.
function stateView(clear) {
  if (clear?.calibrated === true && Number.isFinite(clear?.alpha)) {
    return { tone: 'clear', text: `Hedge clears new reports at a ${pct(clear.alpha)} error budget and asks a person about the rest.` };
  }
  const why = typeof clear?.closedBecause === 'string' && clear.closedBecause !== '' ? ` ${clear.closedBecause}` : '';
  return { tone: 'ask', text: `Hedge asks a person about every ticket.${why}` };
}

// queue: readQueue's answer (oldest first, up to one page). state: the open policies.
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
  if (more) moreNote = 'More wait.';
  else if (hidden > 0) moreNote = `${hidden} more wait.`;
  return {
    headline,
    rows: all.slice(0, GADGET_ROWS).map(({ key, href, title, waited }) => ({ key, href, title, waited })),
    empty: n === 0 && !more,
    moreNote,
    allHref: PROJECT_KEY.test(project) ? `/issues/?jql=${encodeURIComponent(queueJql(project))}` : null,
    state: stateView(state?.clear),
  };
}
