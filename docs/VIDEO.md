# Demo video script

Codegeist asks for a public YouTube video under 5 minutes, with no copyrighted music. This
script runs about 4:30. Every number in it comes from this repo, with the source named
next to it, so the video says nothing the README cannot back up.

Record on the development install (DEMO project seeded, budget 3%, acting on) at 1440 x 900,
with browser zoom at 110% so UI Kit text reads on a phone.

## Shots

| Time | On screen | Say |
|---|---|---|
| 0:00 to 0:20 | Jira board of DEMO, then a new ticket being filed | "Every team has someone who reads new tickets and asks: have we seen this before? An AI agent can do that job. The question is how often it's allowed to be wrong, and who decides." |
| 0:20 to 0:45 | Demo page hero: the 150-square grid filling in | "Hedge is a triage agent for Jira that only acts when it can prove it stays inside an error rate you set. Here are 150 real public Jira issues run through it at a 3% budget. Blue it cleared as new, yellow it sent to a person, red it got wrong." (source: `app/test/seed.test.js`, 118 cleared, 32 asked, 3 wrong) |
| 0:45 to 1:30 | Issue panel on DEMO-50, then DEMO-15 | "This is the panel. It gives the call, the budget it was certified under, why, and the closest earlier issues. DEMO-50 was cleared, but it's really a duplicate of DEMO-44. That's a miss, and I'm showing it on purpose. Three misses in 118 clears is 2.5%, inside 3%. The guarantee bounds how often Hedge is wrong. It doesn't promise never. DEMO-15 it wasn't sure about, so it asks." |
| 1:30 to 2:15 | Admin page: the dial, then moving 3% to 2% | "An admin picks the budget. Every row on this dial was certified on held-out tickets from a real public Jira dataset, 2.7 million issues. At 3% it clears about 80% of test tickets. At 2% it clears fewer, and now DEMO-37 goes to a person instead of being cleared by mistake. Moving the dial doesn't break the guarantee: every row is certified at once." (source: README Results, ADR 7; 79.5% test coverage at 3%) |
| 2:15 to 2:50 | Admin page: baseline line next to the dial | "Why not just ask an LLM how sure it is? I measured that. A local model, given the same tickets and the same earlier issues, clears 27.5% when it says it's at least 97% sure. Hedge clears 82% at 3%. And when that model was sure a ticket was a duplicate, it was wrong 96% of the time. Its confidence ranks tickets about as well as Hedge's score does. What it doesn't come with is a guarantee." (source: ADR 12, docs/results.md) |
| 2:50 to 3:20 | File a new ticket in DEMO; the label appears; search `labels = hedge-ask` | "Turn acting on, and every new issue gets a label within seconds: cleared, or asked. It never writes a duplicate link on its own, since it reads Jira as the app and could see issues the reporter can't." |
| 3:20 to 3:50 | Hedge queue tab: Compare, then Duplicate of | "The tickets it asks about land in a queue on the project. Compare shows the closest earlier issues. One click links the duplicate, as you, and the ticket leaves the queue." |
| 3:50 to 4:15 | Mark two cleared tickets Wrong; the pause banner | "And it stops itself. Each right or wrong verdict is a bet against the budget. Two wrong out of two is too many for 3%, so Hedge pauses and asks about everything until an admin resumes it. On simulated sites running exactly at budget, that check falsely paused 2.1% of them." (source: `app/test/evidence.test.js`, ADR 9) |
| 4:15 to 4:30 | Rovo chat: "Is DEMO-50 a duplicate?"; dashboard gadget | "The same call is in Rovo, over MCP, and on a dashboard gadget. Hedge doesn't make the agent smarter. It tells you exactly when you can trust it." |

## Before recording

- Reset the pause and clear old verdicts on the site, so the dial and "What people said" start clean.
- Leave **Whose Wrong verdicts can pause Hedge** on anyone, so two Wrong clicks pause it on camera.
- Check the demo page shows the current build (the Dec 3 hand-to-person wording).
- No music, or a track with a license that allows YouTube use.
