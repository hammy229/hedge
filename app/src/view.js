// Plain-data views for the UI Kit screens, kept out of the JSX so node:test can check them.

import { LABELS } from './act.js';

// One tint per call, matching the web demo's cobalt / plum / ochre palette as closely as
// Atlassian design tokens allow (so dark mode works): blue for a new report, purple for a
// duplicate, yellow for a ticket a person must decide.
export const TONE = Object.freeze({
  clear: { background: 'color.background.accent.blue.subtlest', border: 'color.border.accent.blue', text: 'color.text.accent.blue' },
  link: { background: 'color.background.accent.purple.subtlest', border: 'color.border.accent.purple', text: 'color.text.accent.purple' },
  ask: { background: 'color.background.accent.yellow.subtlest', border: 'color.border.accent.yellow', text: 'color.text.accent.yellow' },
});

const LOZENGE = {
  link: { text: 'Duplicate', appearance: 'new' },
  clear: { text: 'New report', appearance: 'inprogress' },
  ask: { text: 'Needs a person', appearance: 'moved' },
};

const trimPct = (x) => `${+(x * 100).toFixed(2)}%`;
const sentence = (s) => {
  const t = String(s ?? '').trim();
  return t === '' || /[.!?]$/.test(t) ? t : `${t}.`;
};

// Fixed words on the issue panel.
export const PANEL_TEXT = Object.freeze({
  loading: 'Comparing this ticket with earlier issues in the project.',
  timeout: 'Hedge took too long to answer',
  failedTitle: 'Hedge could not run',
  nextStepTitle: 'What to do next',
  whyTitle: 'Why',
  budgetTitle: 'Error budget',
  candidatesTitle: 'Closest earlier issues',
  candidatesNote: 'Match score is BM25 word overlap with this ticket. Higher means more words in common.',
  match: "Hedge's match",
  verdictQuestion: 'Was this call right?',
  answerQuestion: 'Which is it?',
  verdictLabel: "Review Hedge's call",
});

// The panel's message when the triage call itself failed or timed out.
export function panelFailure(message) {
  return {
    title: PANEL_TEXT.failedTitle,
    text: `${sentence(message || 'Unknown error')} A person decides this ticket.`,
  };
}

// An ask's reason covers both gates ("Link: ... Clear: ..."). Split it so each reads on
// its own line, and say it once when both gates gave the same reason.
function reasonParts(reason) {
  const text = String(reason ?? '').trim();
  const m = /^Link: (.+?) Clear: (.+)$/s.exec(text);
  if (!m) return text === '' ? [] : [{ label: null, text }];
  if (m[1].trim() === m[2].trim()) return [{ label: null, text: m[1].trim() }];
  return [
    { label: 'Duplicate check', text: m[1].trim() },
    { label: 'New report check', text: m[2].trim() },
  ];
}

// What the issue panel shows for one triage result.
export function panelView(result) {
  // failed: Jira could not be read, so Hedge made no call about the ticket. Shown as an
  // error, never as an ordinary ask with Right and Wrong buttons.
  if (!result || result.error || result.failed) {
    return {
      kind: 'error',
      lozenge: LOZENGE.ask,
      headline: result?.error ?? (result?.failed ? result.reason : null) ?? 'Hedge did not return a decision.',
      carriedOut: null,
      budget: null,
      // A failed triage's reason already says a person decides.
      nextStep: result?.failed ? null : 'A person decides this ticket.',
      reasons: [],
      notes: [],
      candidates: [],
      verdictCounts: false,
      queued: false,
      canReview: false,
    };
  }
  const decision = LOZENGE[result.decision] ? result.decision : 'ask';
  const budgets = result.budgets ?? {};
  const acting = decision === 'link' ? 'link' : decision === 'clear' ? 'clear' : null;
  // The panel only reports Hedge's call. It says the call was carried out only when the
  // issue carries the label the trigger adds (act.js), never on its own say-so.
  const headline =
    decision === 'link'
      ? `Hedge's call: a duplicate of ${result.duplicateOf}.`
      : decision === 'clear'
        ? "Hedge's call: a new report, so nobody needs to check it for duplicates."
        : 'Hedge is not sure enough to act, so a person should check this ticket.';
  const labels = Array.isArray(result.labels) ? result.labels : [];
  let carriedOut = null;
  if (acting === 'clear' && labels.includes(LABELS.clear)) {
    carriedOut = `Hedge carried this out when the issue was filed (label ${LABELS.clear}).`;
  } else if (acting === 'link' && labels.includes(LABELS.link)) {
    // Only issues labeled before Dec 3 2026 carry this label: the trigger now asks about
    // likely duplicates instead (created.js). A person makes the link either way.
    carriedOut = `Hedge added the label ${LABELS.link} when the issue was filed. It did not link the issues.`;
  } else if (!acting && labels.includes(LABELS.ask)) {
    carriedOut = `This ticket is in the queue waiting for a person (label ${LABELS.ask}).`;
  }
  // The trigger's label says what Hedge did when the issue was filed. After a new budget or
  // a pause the panel's fresh call can differ, and a verdict on it would be refused
  // (feedback.js), so the panel says what happened and offers none.
  const labeled = labels.includes(LABELS.clear) ? 'clear' : labels.includes(LABELS.link) ? 'link' : null;
  const changed = labeled !== null && labeled !== decision;
  if (changed) {
    const label = LABELS[labeled];
    carriedOut = `Hedge labeled this ${label} when it was filed. The budget or a pause has changed since, so the call above is what Hedge would say now.`;
  }
  // In the queue, whatever the call is now: marked wrong, or filed while Hedge was paused.
  const queued = labels.includes(LABELS.ask);
  if (acting && !carriedOut && queued) {
    carriedOut = `This ticket is in the queue waiting for a person (label ${LABELS.ask}).`;
  }
  let budget = null;
  if (acting && Number.isFinite(budgets[acting])) {
    const pct = trimPct(budgets[acting]);
    const verb = acting === 'link' ? 'links' : 'clears';
    budget = { value: pct, text: `At most ${pct} of the tickets Hedge ${verb} this way are wrong, certified on held-out tickets.` };
  }
  const candidates = (Array.isArray(result.candidates) ? result.candidates : []).map((c) => ({
    key: c.key,
    title: typeof c.summary === 'string' ? c.summary : '',
    score: Number(c.score).toFixed(2),
    href: `/browse/${c.key}`,
    isMatch: decision === 'link' && c.key === result.duplicateOf,
  }));
  let nextStep = null;
  if (decision === 'link') {
    nextStep = `Open ${result.duplicateOf} and check that it reports the same problem. If it does, link this ticket to it as a duplicate.`;
  } else if (decision === 'ask') {
    nextStep =
      candidates.length > 0
        ? 'Compare this ticket with the closest earlier issues below. If one reports the same problem, link this ticket as its duplicate. If none does, treat it as a new report.'
        : 'Hedge found no earlier issues to compare with. Check this ticket by hand.';
  }
  const reasons = reasonParts(result.reason);
  const notes = [];
  if (Number.isFinite(result.searched)) notes.push(`Searched the ${result.searched} most recent earlier issues in this project.`);
  if (result.copyOf && !reasons.some((r) => r.text.includes(result.copyOf))) notes.push(`Repeats the text of ${result.copyOf}.`);
  // A verdict counts against the budget only when the trigger applied the call (feedback.js).
  const verdictCounts = acting !== null && carriedOut !== null && !queued && !changed;
  const canReview = !changed;
  return { kind: 'decided', decision, lozenge: LOZENGE[decision], headline, carriedOut, budget, nextStep, reasons, notes, candidates, verdictCounts, queued, canReview };
}

// Refusals that say why nothing was saved: the same click gets the same answer, so they
// are not followed by "Try again". Errors cross Forge's invoke as text only, hence the match.
const FINAL = [/ to review\.$/, /not the call shown here/, / is not in the queue\.$/];
const failure = (error) => {
  const text = sentence(error || 'Could not save that');
  return FINAL.some((r) => r.test(text)) ? text : `${text} Try again.`;
};

// The line under the verdict buttons, for the state of the verdict control.
// outcome is what the feedback resolver returned: whether the ticket moved to the queue, and
// whether this verdict paused Hedge.
export function verdictStatus(state, counts, error, outcome = null) {
  if (state === 'right' || state === 'wrong') {
    const extra = counts === true ? ' The admin page compares these verdicts with the error budget.' : '';
    let moved = '';
    if (outcome?.requeued?.ok === true) moved = ` The ticket is now in the queue for a person (label ${LABELS.ask}).`;
    else if (outcome?.requeued?.ok === false) moved = ` The ticket kept its label: ${sentence(outcome.requeued.error)}`;
    const paused = outcome?.paused === true ? ' Hedge is now paused: it asks about every ticket until an admin resumes it.' : '';
    const unsure = outcome?.admin === null ? ' Jira did not say whether you administer this project, so if only admins can pause Hedge, this verdict does not count toward a pause. Reload and give it again to retry.' : '';
    return { done: true, text: `Thanks. You marked this call ${state}.${moved}${paused}${unsure}${extra}` };
  }
  if (state === 'failed') return { done: false, error: failure(error) };
  return { done: false, error: null };
}

// The answers a person can give a queued ticket: one per shown candidate, so a duplicate is
// linked in one click, and one for a duplicate of something Hedge did not list.
export function answerChoices(candidates) {
  const list = Array.isArray(candidates) ? candidates : [];
  return [
    { id: 'new', label: 'New report', payload: { answer: 'new' } },
    ...list.map((c) => ({ id: c.key, label: `Duplicate of ${c.key}`, payload: { answer: 'duplicate', duplicateOf: c.key } })),
    { id: 'duplicate', label: list.length > 0 ? 'Duplicate of another issue' : 'Duplicate', payload: { answer: 'duplicate' } },
  ];
}

// The line under the answer buttons of a queued ticket. saved is what the answer resolver
// returned: Jira can take an answer that Hedge's storage then fails to keep.
export function answerStatus(state, error, duplicateOf = null, saved = null) {
  const lost = saved?.unrecorded === true
    ? ' Hedge could not save its own record of this answer, so the admin page will not count it. The ticket did leave the queue, so there is no need to answer again.'
    : '';
  if (state === 'duplicate' && duplicateOf) return { done: true, text: `Thanks. It left the queue and is linked as a duplicate of ${duplicateOf}.${lost}` };
  if (state === 'new') return { done: true, text: `Thanks. This is a new report, and it left the queue.${lost}` };
  if (state === 'duplicate') return { done: true, text: `Thanks. It left the queue. Add the duplicate link yourself.${lost}` };
  if (state === 'failed') return { done: false, error: failure(error) };
  return { done: false, error: null };
}

// Fixed words on the project's queue page.
export const QUEUE_TEXT = Object.freeze({
  loading: 'Reading the queue.',
  failedTitle: 'The queue could not be read',
  intro: 'Hedge was not sure enough to act on these tickets, or someone marked its call wrong. Compare each with the closest earlier issues, then say what it is. Naming the earlier issue links the two as you.',
  emptyTitle: 'Nothing is waiting',
  empty: 'Every open ticket Hedge asked about in this project has an answer.',
  compare: 'Compare',
  comparing: 'Looking for the closest earlier issues.',
  noCandidates: 'Hedge found no earlier issues to compare with.',
  refresh: 'Refresh',
});

const DAY = 86400000;
function waitedText(created, now) {
  const days = Math.floor((now - Date.parse(created ?? '')) / DAY);
  if (!Number.isFinite(days) || days < 0) return '';
  if (days === 0) return 'Filed today';
  return `Filed ${days} day${days === 1 ? '' : 's'} ago`;
}

// The queue page for a projectQueue result. doneKeys are tickets answered since it was read:
// Jira's search can list one for a while after its label is gone.
export function queueView(queue, doneKeys = [], now = Date.now()) {
  const done = new Set(doneKeys);
  const tickets = Array.isArray(queue?.tickets) ? queue.tickets : [];
  const rows = tickets.map((t) => ({
    key: t.key,
    href: `/browse/${t.key}`,
    title: t.summary === '' ? t.key : t.summary,
    waited: waitedText(t.created, now),
    done: done.has(t.key),
  }));
  const left = rows.filter((r) => !r.done).length;
  const more = queue?.more === true;
  let headline = `${left} ticket${left === 1 ? ' waits' : 's wait'} for a person in ${queue?.projectKey ?? 'this project'}`;
  if (more) headline = `The ${left} oldest tickets waiting for a person in ${queue?.projectKey ?? 'this project'}`;
  // Not empty while more pages exist, however many of this page are answered.
  return { rows, headline, empty: rows.length === 0 && !more, moreNote: more ? 'More tickets wait. Answer these, then refresh.' : '' };
}

export function answersText(summary) {
  if (!summary) return 'The answers people gave could not be read.';
  const { fresh, duplicate } = summary;
  const total = fresh + duplicate;
  if (total === 0) return 'No one has answered a ticket from the queue yet. Answer one from its Hedge panel.';
  return `People answered ${total} queued ticket${total === 1 ? '' : 's'}: ${fresh} new, ${duplicate} duplicate${duplicate === 1 ? '' : 's'}.`;
}

// What each action is called on the admin page.
export const ACTION_TEXT = Object.freeze({
  clear: {
    title: 'Clear new reports',
    noun: 'new report',
    blurb: 'Hedge marks a ticket as a new report, so nobody has to check it for duplicates.',
  },
  link: {
    title: 'Link duplicates',
    noun: 'duplicate',
    blurb: 'Hedge links a ticket to the earlier issue it repeats.',
  },
});

export const CHART_NOTE =
  'Each bar is a budget you can pick. Its height is the share of held-out calibration tickets Hedge would act on at that budget. Taller means Hedge acts on more tickets and asks about fewer.';

const selectedOption = (setting) => (setting?.options ?? []).find((o) => o.alpha === setting?.budget) ?? null;

// Bars and choices for one action on the admin page.
export function dialView(setting) {
  const options = setting?.options ?? [];
  const chosen = selectedOption(setting);
  let current = '';
  if (chosen?.certified) {
    current = `Current budget: ${trimPct(chosen.alpha)}. Hedge acts on ${+(chosen.coverage * 100).toFixed(1)}% of held-out tickets.`;
  } else if (Number.isFinite(setting?.budget)) {
    current = `Current budget: ${trimPct(setting.budget)}. Nothing is certified here, so Hedge asks about every ticket.`;
  }
  return {
    choices: options.map((o) => ({ name: 'budget', value: String(o.alpha), label: o.label })),
    selected: String(setting?.budget ?? ''),
    bars: options.map((o) => ({ budget: trimPct(o.alpha), coverage: +(o.coverage * 100).toFixed(1) })),
    anyCertified: options.some((o) => o.certified),
    current,
  };
}

// What each budget would have done with the tickets in the log (whatif.js). null when no
// logged ticket has a score.
export function whatIfView(result, budget) {
  const n = result?.tickets;
  if (!Number.isInteger(n) || n < 1 || !Array.isArray(result.rows) || result.rows.length === 0) return null;
  return {
    title: 'On your tickets',
    text: `How each budget would treat the ${n === 1 ? 'one ticket' : `${n} tickets`} Hedge checked in the last 30 days. Acting on more does not mean more of the calls are right.`,
    rows: result.rows.map((r) => ({ key: String(r.alpha), label: trimPct(r.alpha), value: `acts on ${r.acts} of ${n}`, current: r.alpha === budget })),
  };
}

// The value a summary tile shows for one action's budget.
function budgetValue(setting) {
  const chosen = selectedOption(setting);
  if (chosen?.certified) return trimPct(chosen.alpha);
  return 'Always asks';
}

// The tiles at the top of the admin page: what is set right now, at a glance.
export function summaryView(settings, autoAct, log, projects = [], waiting = null, cleared = null) {
  const count = Array.isArray(log) ? log.length : 0;
  return {
    tiles: [
      { key: 'clear', label: 'New report budget', value: budgetValue(settings?.clear) },
      { key: 'link', label: 'Duplicate budget', value: budgetValue(settings?.link) },
      { key: 'auto', label: 'Acting on new issues', value: autoAct !== true ? 'Off' : Array.isArray(projects) && projects.length > 0 ? `On in ${projects.join(', ')}` : 'On' },
      { key: 'queue', label: 'Waiting for a person', value: Number.isInteger(waiting) ? String(waiting) : 'Unknown', href: ASK_QUEUE_HREF },
      { key: 'saved', label: 'Cleared from duplicate review, 30 days', value: Number.isInteger(cleared) ? String(cleared) : 'Unknown' },
      { key: 'log', label: 'Recent decisions', value: String(count) },
    ],
  };
}

// The first-run checklist on the admin page, for a site that has never seen Hedge act:
// each step is ticked from what the log and the settings already show, and the whole list
// goes away once every step is done. Nothing here is stored.
export function setupView({ autoAct, log } = {}) {
  const entries = Array.isArray(log) ? log : [];
  const steps = [
    {
      key: 'call',
      text: 'Open an issue and read Hedge\'s call in its panel. On an empty site, add the sample data at the bottom of this page first.',
      done: entries.some((e) => e?.via === 'panel' || e?.via === 'queue'),
    },
    { key: 'auto', text: 'Turn on acting on new issues below.', done: autoAct === true },
    {
      key: 'acted',
      text: `File a new issue in that project. Within a few seconds Hedge labels it ${LABELS.clear} or ${LABELS.ask}, and the call shows in the log.`,
      done: entries.some((e) => e?.via === 'trigger' && e?.applied === true),
    },
  ];
  const n = steps.filter((s) => s.done).length;
  return { show: n < steps.length, title: `Getting started: ${n} of ${steps.length} done`, steps };
}

// The confirmation after a budget is saved, from the budgets setBudget returns.
export function budgetSaved(action, budgets, setting) {
  const alpha = budgets?.[action];
  const name = ACTION_TEXT[action]?.noun ?? action;
  if (!Number.isFinite(alpha)) return 'Saved.';
  const option = (setting?.options ?? []).find((o) => o.alpha === alpha);
  const tail = option && !option.certified ? ' Nothing is certified at this budget, so Hedge asks about every ticket.' : '';
  return `Saved. The ${name} budget is now ${trimPct(alpha)}.${tail}`;
}

// The confirmation after acting on new issues is switched.
// Whose verdicts can pause Hedge, on the admin page (settings.js).
export const PAUSE_FROM_CHOICES = Object.freeze([
  { value: 'anyone', label: 'Anyone who can open the issue (good for trying Hedge alone)' },
  { value: 'admins', label: 'Only admins of the issue\'s project' },
]);

export function pauseFromSaved(from) {
  return from === 'admins'
    ? "Saved. Only project admins' Wrong verdicts can pause Hedge now. Everyone's verdicts are still kept and counted above."
    : 'Saved. Anyone who can open an issue can help pause Hedge with a Wrong verdict.';
}

export function autoActSaved(on) {
  return on === true
    ? 'Saved. Hedge now acts on each new issue as it is filed.'
    : 'Saved. Hedge no longer acts on new issues. The panel and agents still get its call.';
}

export function actProjectsSaved(projects) {
  return Array.isArray(projects) && projects.length > 0
    ? `Saved. Hedge acts on new issues only in ${projects.join(', ')}.`
    : 'Saved. Hedge acts on new issues in every project.';
}

export const ACT_PROJECTS_HINT = 'Leave empty to act in every project.';

export const AUTO_ACT_TEXT =
  `When this is on, Hedge triages each new issue as it is filed and carries the call out. It labels cleared issues ${LABELS.clear} and the rest ${LABELS.ask}, likely duplicates included: their panel shows the closest earlier issues the person can open, and the person makes the link.`;
export const ASK_QUEUE_JQL = `labels = ${LABELS.ask} AND statusCategory != Done`;
export const ASK_QUEUE_HREF = `/issues/?jql=${encodeURIComponent(ASK_QUEUE_JQL)}`;

// The banner for each paused action, shown above everything else on the admin page.
// Resuming throws away the evidence, so the text says what to do first.
export function pauseViews(pauses) {
  return ['clear', 'link']
    .filter((a) => pauses?.[a]?.paused === true)
    .map((action) => {
      const p = pauses[action];
      const title = `Hedge paused: ${ACTION_TEXT[action].title.toLowerCase()}`;
      const text = p.unreadable
        ? 'Hedge could not read whether it is paused, so it asks a person about every ticket. Resume to save a fresh state.'
        : `People marked ${p.wrong} of ${p.reviewed} reviewed calls wrong. If Hedge were inside its budget, evidence this strong would come up at most 5% of the time, so it now asks a person about every ticket. Look at the wrong calls, pick a tighter budget if they look alike, then resume. Only calls made after that will count.`;
      return { action, title, text };
    })
    .concat(
      pauses?.checkFailed
        ? [{ action: null, title: 'Hedge cannot check its verdicts', text: `${pauses.checkFailed} Until the check runs again, new issues are left alone. Verdicts are still saved.` }]
        : [],
    );
}

export function resumed(action) {
  return `Resumed. Hedge can act on ${ACTION_TEXT[action]?.noun ?? action} calls again, and the count of reviewed calls starts over.`;
}

const VIA = { panel: 'Issue panel', queue: 'Queue page', mcp: 'Agent (MCP)', trigger: 'New issue' };

export const LOG_HEAD = ['Time (UTC)', 'Issue', 'Decision', 'Score', 'Budget', 'Source', 'Carried out'];

// Rows of the recent-decisions table, as plain data the JSX turns into cells.
export function logRows(log) {
  return (Array.isArray(log) ? log : []).map((e, i) => ({
    key: `${e.at}-${e.issueKey}-${i}`,
    at: String(e.at ?? '').replace('T', ' ').slice(0, 16),
    issueKey: String(e.issueKey ?? ''),
    href: e.issueKey ? `/browse/${e.issueKey}` : '',
    decision: LOZENGE[e.decision] ?? { text: String(e.decision ?? ''), appearance: 'default' },
    score: Number.isFinite(e.score) ? e.score.toFixed(3) : '',
    budget: Number.isFinite(e.budget) ? trimPct(e.budget) : '',
    via: VIA[e.via] ?? String(e.via ?? ''),
    // Only the issue trigger carries decisions out; the panel and MCP only report them.
    applied:
      e.applied === true
        ? { text: 'Done', appearance: 'inprogress' }
        : e.applied === false
          ? { text: 'Failed', appearance: 'removed', why: String(e.appliedError ?? '') }
          : { text: 'Report only', appearance: null },
  }));
}

// The sample-data section of the admin page, for a seedStatus or seedStep result.
export function seedView(status, running = false) {
  const total = Number.isInteger(status?.total) && status.total > 0 ? status.total : 0;
  const created = Number.isInteger(status?.created) ? Math.min(Math.max(status.created, 0), total) : 0;
  const done = total > 0 && created >= total;
  let text;
  if (done) text = `All ${total} sample issues are in ${status.projectKey}.`;
  else if (running) text = `Creating sample issues in ${status?.projectKey ?? 'the project'}: ${created} of ${total}.`;
  else if (created > 0) text = `${created} of ${total} sample issues are in ${status.projectKey}. Continue to add the rest.`;
  else text = '';
  return { progress: total > 0 ? created / total : 0, text, done, button: created > 0 && !done ? 'Continue adding sample issues' : `Add ${total || 150} sample issues` };
}

// What people's verdicts say next to the budget, for the admin page. Fewer than 30
// reviews is too few to compare with a budget of a few percent, so it says so.
export const FEW_REVIEWS = 30;

export function verdictView(summary, budget) {
  const reviewed = Number.isInteger(summary?.reviewed) && summary.reviewed > 0 ? summary.reviewed : 0;
  const wrong = Number.isInteger(summary?.wrong) ? Math.min(Math.max(summary.wrong, 0), reviewed) : 0;
  const shown = Number.isInteger(summary?.shownOnly) && summary.shownOnly > 0 ? summary.shownOnly : 0;
  const shownText = shown === 0 ? '' : ` ${shown} more ${shown === 1 ? 'verdict was' : 'verdicts were'} on calls Hedge only showed, so they don't count against the budget.`;
  if (reviewed === 0) {
    return { text: `No one has reviewed an action Hedge carried out yet. Mark calls right or wrong from the Hedge panel on an issue.${shownText}`, warn: false };
  }
  const rate = wrong / reviewed;
  const plural = reviewed === 1 ? 'action' : 'actions';
  let text = `People reviewed ${reviewed} ${plural} Hedge carried out and marked ${wrong} wrong (${trimPct(rate)}).`;
  const over = Number.isFinite(budget) && rate > budget;
  if (Number.isFinite(budget)) text += ` The budget is ${trimPct(budget)}.`;
  if (reviewed < FEW_REVIEWS) text += ` ${reviewed} reviews are too few to tell a ${trimPct(budget ?? 0.03)} budget apart from chance.`;
  text += shownText;
  return { text, warn: over && reviewed >= FEW_REVIEWS };
}

const pct1 = (x) => `${+(x * 100).toFixed(1)}%`;
const point = (v) => (Array.isArray(v) && Number.isFinite(v[0]) ? v[0] : null);

// One side of a baseline row as "clears X% of tickets and Y% of those are duplicates",
// or null when the row is malformed.
function clears(side) {
  const coverage = point(side?.coverage);
  if (coverage === null) return null;
  if (coverage === 0) return 'clears no tickets';
  const error = point(side?.error);
  return error === null ? null : `clears ${pct1(coverage)} of tickets and ${pct1(error)} of those are duplicates`;
}

// How an LLM agent that clears on its own stated confidence does at the chosen budget,
// measured offline (ml/hedge/llm.py writes baseline.js). null until it is measured, when
// the budget has no measured row, or when the data is malformed: a bad generated file
// must never break the admin page or the agent tool.
export function baselineView(baseline, budget) {
  if (!baseline?.measured || !Array.isArray(baseline.rows) || !Number.isFinite(budget)) return null;
  if (!Number.isInteger(baseline.tickets) || typeof baseline.model !== 'string') return null;
  const row = baseline.rows.find((r) => Number.isFinite(r?.alpha) && Math.abs(r.alpha - budget) < 1e-9);
  const agent = row ? clears(row.agent) : null;
  if (!agent) return null;
  let hedge = ' Hedge certified nothing at this budget and asks about every ticket.';
  if (row.hedge) {
    const h = clears(row.hedge);
    if (!h) return null;
    hedge = ` On the same tickets Hedge ${h}.`;
  }
  const n = baseline.unreadable;
  const unreadable = Number.isInteger(n) && n > 0
    ? ` ${n === 1 ? 'One reply' : `${n} replies`} could not be read and ${n === 1 ? 'counts' : 'count'} as asking.`
    : '';
  const linkError = point(row.agentLinks?.error);
  const links = linkError !== null && point(row.agentLinks?.coverage) > 0
    ? ` When it was that sure a ticket was a duplicate and named the earlier issue, it was wrong ${pct1(linkError)} of the time; Hedge never links on its own.`
    : '';
  return {
    title: "Against the agent's own confidence",
    text: `An agent that clears a ticket when it says it is at least ${trimPct(1 - budget)} sure ${agent}; nothing bounds that.${hedge}${links} Measured offline on ${baseline.tickets} held-out tickets with ${baseline.model}.${unreadable}`,
  };
}
