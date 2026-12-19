# Submission text (draft)

The Devpost fields for Codegeist 2026, kept with the code so every number can be checked
against the README before it goes in. Category: Apps for Software Teams. Bonus: Best app
with Atlassian MCP (`rovo:mcp`).

## Inspiration

Across 16 public Jiras, 259,682 of 2.7 million issues were filed again after the original
already existed. Leave out Mojang's public game tracker and it's still 72,403, or 3.2%.
Across all 16 the original was a median 68 days old by then, and in Atlassian's own Jira it
was 167. Nobody remembers a ticket from five months ago, so someone has to go search for it.
([docs/problem.md](problem.md) has the command that counts this.)

AI agents can already triage tickets. What they can't tell you is how often they'll be
wrong. Ask a model how sure it is and it says 97%, and that number isn't tied to anything.
I wanted a triage agent where the team sets the error rate and the agent proves it stays
under it, or hands the ticket to a person.

## What it does

Hedge reads each new Jira issue, compares it with the most recent 1,000 earlier issues in
its project, and makes one of two calls: clear it as a new report, or ask a person. It only
clears when a threshold, certified on held-out tickets from a public dataset of 2.7 million
Jira issues, says the error stays inside the budget the admin picked on a dial (2% to 5%).

- **Issue panel:** the call, the budget it was certified under, why, and the closest earlier issues.
- **Error-budget dial:** an admin page where every budget is certified at once, with a preview of how each would treat the site's own recent tickets.
- **Acting on new issues (opt-in):** labels each new issue `hedge-cleared` or `hedge-ask`. It never writes duplicate links on its own, because it reads Jira as the app and could see issues the reporter can't.
- **Hedge queue:** a project page and a dashboard gadget for the tickets waiting on a person, with one-click Compare and Duplicate of, written as the person.
- **It stops itself:** right or wrong verdicts feed a test that stays valid after every check. When they show Hedge is over budget, it pauses until an admin resumes it. An admin can count only project admins' verdicts, so one reader can't pause it alone.
- **Rovo agent and MCP tools:** `triage-issue`, `list-queue` and `explain-policy` return the same calls as the panel.
- **Sample data:** an empty site can seed 150 real public Jira issues in two minutes, with the misses visible.

## How I built it

Forge (UI Kit, `jira:issuePanel`, `jira:adminPage`, `jira:projectPage`, `jira:dashboardGadget`,
`avi:jira:created:issue`, `rovo:agent`, `rovo:mcp`, Forge storage) for the app, and Python
for the data and calibration. The retriever is BM25 over the project's latest 1,000 earlier
issues, ported to Forge so the app scores exactly what calibration scored (11 of 11 shared
cases agree to 1e-9). A small gate model reads the top score plus window size, summary
overlap and match age. Learn then Test, with a bound that respects clusters of related
tickets, certifies a threshold per budget. 300+ app tests and 300+ Python tests run in CI.

## Challenges

- **The naive guarantee was wrong.** Duplicate tickets come in clusters, and the textbook test falsely certified 24.8% of draws with clusters of 10, against 10% allowed. Hedge uses a per-cluster bound (ADR 2, ADR 5).
- **Tiny projects fooled the gate.** Replaying my own judge guide, a ten-issue project had a restated ticket cleared as new. Both gates now ask below 30 earlier issues, certified with that rule on a fresh draw (ADR 8).
- **Clearing everything is a hard baseline.** Only 2.1% of test tickets are duplicates, so a low error rate alone proves little. The README says so, and reports how much better than random Hedge's asks are (1.62x at 3%).

## Accomplishments

- At a 3% budget Hedge clears 79.5% of held-out test tickets with 1.8% error.
- Against a local LLM's own stated confidence on the same tickets: the model clears 27.5% at its word; Hedge clears 82.2%. When the model was sure a ticket was a duplicate, it was wrong 95.9% of the time.
- Every number in the README comes from a command in the repo.

## What I learned

The guarantee matters more than the model. The LLM's confidence ranked tickets about as
well as my gate (AURC 0.0126 against 0.0116). What it lacked was a threshold you can trust.

## What's next

Duplicate linking certified nothing at any budget, so the next step is a better retriever
(a fine-tuned encoder) to make linking safe, and online threshold updates from people's verdicts.

## Bonus: Best app with Atlassian MCP

Hedge exposes three tools through `rovo:mcp`: `triage-issue` (may an agent act on this
ticket, or must it ask?), `list-queue` and `explain-policy`. Any MCP agent, like Claude
Desktop, gets the same certified call as the panel, read as the calling user so it never
sees more than they can, and every call shows up in the admin log with source `mcp`. The
idea is that Hedge is the permission check other agents call before they act.

## Before submitting

Steps only the account owner can do, in order:

1. `forge login`, then from `app/`: `forge deploy -e development` and `forge deploy -e production`
   (production has new scopes since 2.0.0, so existing installs need `forge install --upgrade`).
2. Walk TESTING.md on the development site, including 5.7 to 5.9 and the gadget in step 6.
3. Install from the shared link on a second, empty site and run sample data there. This is
   the judges' path.
4. Rebuild and redeploy the demo page: `cd app && npm run preview:build && cd preview/dist && npx vercel deploy --prod --yes --project hedge`.
5. Record the video from VIDEO.md, upload it to YouTube as public, and paste the link here.
6. Read this text once in your own words, then paste it into Devpost with the install link,
   TESTING.md as the judge instructions, the category and the MCP bonus.
7. After judging, revoke the Forge API token used for the CLI.
