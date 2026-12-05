# ADR 13: let admins limit who can pause Hedge

Status: accepted, Dec 5 2026

## Context

Any person who can open an issue's panel can mark Hedge's call Wrong, and a Wrong verdict
counts toward the pause (ADR 9). Pausing is the safe direction, since Hedge then asks a person
about every ticket. But it can be abused: on a site where Hedge has a modest record, one reader
with Browse permission can mark about a dozen cleared tickets Wrong and latch the pause until
an admin notices and resumes it.

Requiring a verdict from someone other than the reporter, or from two people, would close
that gap and also break the most common first test: a judge or admin trying Hedge alone on an
empty site, who should see the pause after two Wrong verdicts (TESTING.md 5.8).

## Decision

The admin page gets one setting: whose Wrong verdicts can pause Hedge, **anyone who can open
the issue** (the default) or **only admins of the issue's project**.

- Each verdict records whether its giver administers the issue's project or the site, from
  Jira's own `mypermissions` answer as that person at the time of the verdict. When Jira does
  not answer, the verdict records unknown, counts only as a non-admin's, and the panel tells
  the person to give it again.
- With admins only, the pause test reads only admins' verdicts, and picks one verdict per
  issue after that filter, so a reader's Wrong cannot override an admin's Right or the other
  way round.
- Everyone's verdicts are still saved, requeue the ticket and appear in **What people said**.
  Only the pause test is narrowed.
- An unreadable setting reads as anyone. An error can then only make Hedge pause sooner, never
  keep it acting.

## Consequences

- A solo trial works unchanged, and a team that worries about a single reader can close the gap
  in one click.
- The admin flag is stored, so switching the setting applies to earlier verdicts too, without a
  second permission check.
- With admins only, the pause reacts more slowly, since fewer verdicts count. The false-pause
  rate stays at most 5%, because the test is the same on a smaller set of verdicts.
- Admin rights are read when the verdict is given. Someone who loses them later keeps the
  verdicts they gave as an admin.
- Switching to admins only does not lift a pause that is already latched. Only Resume does.
