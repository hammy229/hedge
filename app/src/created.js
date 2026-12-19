// The issue trigger: when someone files an issue, triage it and carry out the decision
// (act.js), if an admin turned acting on. The trigger has no calling user, so it reads and
// writes as the app. Kept apart from index.js, which imports Forge, so node:test can run
// it with fakes.
//
// Skipped without a triage:
//   - sample issues (label hedge-sample) and anything filed while seeding runs in that
//     project: 150 creates in two minutes would mean 150 full window reads at once, and the
//     first ones always ask, which would fill the hedge-ask queue with sample tickets;
//   - projects outside the admin's list, when there is one (an empty list means all);
//   - subtasks, which are pieces of an issue, not new reports;
//   - an issue the trigger already handled, since Forge may deliver an event twice, or one
//     where storage cannot say whether it did;
//   - a triage that could not read Jira: its "ask" says nothing about the ticket, and a
//     label would stick, because the trigger only fires on create.
//
// A likely duplicate becomes an ask. The trigger reads as the app, so the earlier issue
// may be one the reporter cannot see, and a duplicate label would tell them it exists.

import { SAMPLE_LABEL } from './act.js';
import { actsIn } from './settings.js';

// Forge gives the whole invocation 25 s, so the clock starts here, before any storage read:
// the copy search's deadline is counted from startedAt, not from when the triage begins.
export async function onCreated(event, { readAutoAct, readActProjects = async () => [], triage, apply, alreadyHandled, seeding, readLabels = async () => null, now = Date.now }) {
  const startedAt = now();
  const issue = event?.issue;
  const key = issue?.key;
  if (typeof key !== 'string' || key === '') return { skipped: 'The event names no issue.' };
  if (!(await readAutoAct())) return { skipped: 'Acting on new issues is off.' };
  const labels = Array.isArray(issue.fields?.labels) ? issue.fields.labels : [];
  if (labels.includes(SAMPLE_LABEL)) return { skipped: 'Sample issues are not acted on.' };
  if (issue.fields?.issuetype?.subtask === true) return { skipped: 'Subtasks are not acted on.' };
  const projectKey = issue.fields?.project?.key ?? key.replace(/-\d+$/, '');
  if (!actsIn(await readActProjects(), projectKey)) return { skipped: 'Hedge does not act in this project.' };
  if (await seeding(projectKey)) return { skipped: 'Sample data is being added to this project.' };
  // Unknown is not "no": acting again could put an answered ticket back in the queue.
  const handled = await alreadyHandled(key).catch(() => null);
  if (handled === null) return { skipped: 'Hedge could not read whether this issue was already handled.' };
  if (handled) return { skipped: 'This issue was already handled.' };
  // Jira's create event carries no labels, so a sample issue created after the seeding
  // lease ran out would get a full window read and a Failed row in the log. One small read
  // skips it first; if that read fails, the triage's own label check still stops it.
  const current = await readLabels(key).catch(() => null);
  if (Array.isArray(current) && current.includes(SAMPLE_LABEL)) return { skipped: 'Sample issues are not acted on.' };
  return triage(key, 'trigger', 'app', (result) => {
    if (result.failed) return { applied: false, error: 'Jira could not be read, so nothing was changed.' };
    // Jira's create event does not carry labels, so the check above rarely fires; the
    // triage read the issue's labels, so check them again before changing anything.
    if (Array.isArray(result.labels) && result.labels.includes(SAMPLE_LABEL)) {
      return { applied: false, error: 'Sample issues are not acted on.' };
    }
    if (result.decision === 'link') handToPerson(result);
    return apply(result);
  }, { startedAt });
}

// In place, since the triage logs this same result once it is applied.
function handToPerson(result) {
  result.decision = 'ask';
  delete result.duplicateOf;
  result.reason = 'Hedge found a likely duplicate. The issue it matched may be hidden from the reporter, so a person decides.';
}
