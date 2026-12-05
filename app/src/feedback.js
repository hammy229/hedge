// People's verdicts on Hedge's calls, from the issue panel: right or wrong.
//
// The certified budget says at most alpha of Hedge's actions are wrong on tickets like the
// calibration ones. This is the check on the tickets it actually sees: the share of
// applied actions that people marked wrong, which the admin page shows next to the
// budget. The decision a verdict refers to is Hedge's logged one, never taken from the
// caller, so a panel cannot file a verdict on a call Hedge did not make.
//
// Each person's verdict on an issue has its own key, under a mark that is not their account
// id (person.js). A person can change their own, but
// nobody can erase someone else's, and a call counts as wrong if anyone says so. Otherwise
// one click on Right could hide the verdict that would have paused Hedge (pause.js).

import { readDecision } from './log.js';
import { personMark } from './person.js';

export const FEEDBACK_PREFIX = 'feedback:';
const VERDICTS = ['right', 'wrong'];

const feedbackKey = (f) => `${FEEDBACK_PREFIX}${f.issueKey}:${f.person ?? 'unknown'}`;

// One entry per issue: any wrong verdict on it wins.
export function perIssue(feedback) {
  const byIssue = new Map();
  for (const f of Array.isArray(feedback) ? feedback : []) {
    if (!f || typeof f !== 'object') continue;
    const seen = byIssue.get(f.issueKey);
    if (!seen || (seen.verdict !== 'wrong' && f.verdict === 'wrong')) byIssue.set(f.issueKey, f);
  }
  return [...byIssue.values()];
}

// Every stored verdict, with `saved` put in by hand because the list may lag the write.
// Unlike readFeedback, storage errors are thrown, and so is a list cut at the storage cap:
// the pause check counts wrong calls, and a part of the verdicts could leave some out. The
// trigger then leaves issues alone, as it does on any failed check.
export async function feedbackWith(store, saved = null) {
  const list = await store.list(FEEDBACK_PREFIX);
  if (list?.truncated) throw new Error('Too many verdicts are stored to check them all.');
  if (!saved) return list;
  return [...list.filter((f) => f && feedbackKey(f) !== feedbackKey(saved)), saved];
}

export async function readFeedback(store) {
  try {
    const list = await store.list(FEEDBACK_PREFIX);
    return Array.isArray(list) ? list.filter((f) => f && typeof f === 'object') : [];
  } catch {
    return [];
  }
}

// Jira's /mypermissions answer for ADMINISTER_PROJECTS and ADMINISTER. Anything but an
// explicit true is not an admin.
export function adminFrom(body) {
  const p = body?.permissions;
  return p?.ADMINISTER_PROJECTS?.havePermission === true || p?.ADMINISTER?.havePermission === true;
}

const DID = { clear: 'cleared it', link: 'marked it a likely duplicate', ask: 'asked a person about it' };

// shown is the call the panel showed. The panel triages afresh, so after a pause or a new
// budget it can differ from what the trigger did when the issue was filed. A verdict is
// then refused rather than counted against a call the person did not see.
// admin is whether the person administers the issue's project (or the site), from Jira's
// own answer at the time of the verdict, or null when Jira did not answer. It decides nothing
// here; pause.js counts only true when the admin page says only admins' verdicts may pause.
export async function saveFeedback(store, { issueKey, verdict, shown = null, accountId = null, admin = false, at = new Date().toISOString() }) {
  if (!VERDICTS.includes(verdict)) throw new Error('A verdict must be right or wrong.');
  const decided = await readDecision(store, issueKey);
  if (!decided) throw new Error(`Hedge has no decision on ${issueKey} to review.`);
  if (shown !== null && shown !== decided.decision) {
    const did = DID[decided.decision] ?? 'made another call';
    throw new Error(`Hedge ${did} when it was filed, which is not the call shown here, so this verdict was not saved.`);
  }
  const entry = {
    issueKey,
    decision: decided.decision,
    via: decided.via ?? null,
    applied: decided.applied === true,
    budget: Number.isFinite(decided.budget) ? decided.budget : null,
    decidedAt: typeof decided.at === 'string' ? decided.at : null,
    verdict,
    person: await personMark(store, issueKey, accountId),
    admin: admin === null ? null : admin === true,
    at,
  };
  await store.set(feedbackKey(entry), entry);
  return entry;
}

// Only link and clear calls the trigger carried out count against the budget: a call
// that was only shown in the panel changed nothing, and an ask hands the ticket to a
// person. Both are counted apart.
export function feedbackSummary(feedback) {
  const list = perIssue(feedback);
  const isAction = (f) => f.decision === 'link' || f.decision === 'clear';
  const acted = list.filter((f) => isAction(f) && f.applied === true);
  const wrong = acted.filter((f) => f.verdict === 'wrong').length;
  return {
    reviewed: acted.length,
    wrong,
    rate: acted.length > 0 ? wrong / acted.length : null,
    asks: list.filter((f) => f.decision === 'ask').length,
    shownOnly: list.filter((f) => isAction(f) && f.applied !== true).length,
  };
}
