# The problem, measured

Every number on this page comes from one run of `python -m hedge.problem` over the slim issue
records in [data.md](data.md) (2,685,933 dated issues from 16 public Jiras). The run takes
about 20 seconds.

```bash
cd ml
../.venv/bin/python -m hedge.problem ../data/issues.jsonl.gz --out ../data/problem.json
```

## What counts

A **late report** is an issue with a Duplicate link to an issue created before it: someone
filed it while the answer was already in the tracker, and someone else had to find that answer
by hand. Its **gap** is how old the earliest linked issue was by then. Only direct links count,
never chains through catch-all hubs ([ADR 3](adr/0003-direct-links-in-huge-clusters.md)).

This undercounts. A duplicate nobody linked is not in the data, and neither is the time spent
deciding that a ticket is new.

## Results

| | All 16 Jiras | Without Mojang |
|---|---:|---:|
| Issues | 2,685,933 | 2,265,119 |
| Filed again after the original existed | 259,682 (9.7%) | 72,403 (3.2%) |
| Original's median age by then | 68 days | 78 days |
| Original over a month old | 61.1% | 63.7% |
| Original over a year old | 23.8% | 23.8% |
| Original in another project | 5.2% | 4.4% |
| Originals filed again two or more times | 21,314 | 7,642 |

Mojang's bug tracker is a public game tracker where players file the same bug many times, so the second column leaves it out, as [results.md](results.md) does.

## By Jira

| Jira | Issues | Filed again | Share | Original's median age (days) | Over a year old |
|---|---:|---:|---:|---:|---:|
| Apache | 1,014,620 | 26,023 | 2.6% | 68 | 19.8% |
| Hyperledger | 28,146 | 625 | 2.2% | 25 | 6.6% |
| IntelDAOS | 9,474 | 258 | 2.7% | 19 | 5.4% |
| JFrog | 15,535 | 637 | 4.1% | 96 | 24.3% |
| Jira (Atlassian's own) | 274,534 | 21,016 | 7.7% | 167 | 35.4% |
| JiraEcosystem | 41,866 | 1,723 | 4.1% | 23 | 9.2% |
| MariaDB | 31,228 | 1,358 | 4.3% | 97 | 22.5% |
| Mindville | 2,134 | 17 | 0.8% | 93 | 5.9% |
| Mojang | 420,814 | 187,279 | 44.5% | 64 | 23.8% |
| MongoDB | 137,150 | 8,410 | 6.1% | 59 | 21.3% |
| Qt | 148,578 | 4,108 | 2.8% | 94 | 26.8% |
| RedHat | 352,997 | 6,169 | 1.7% | 32 | 10.4% |
| Sonatype | 87,284 | 347 | 0.4% | 59 | 20.2% |
| Spring | 69,156 | 1,712 | 2.5% | 61 | 20.3% |

Sakai and SecondLife have no Duplicate links in the dump.

## What it means for Hedge

The original is usually months old, older than anyone's memory of the queue, so the person
triaging has to search. That search is the work Hedge takes off their plate for the tickets
it can prove are new. Atlassian's own tracker has the oldest originals of all
(median 167 days, 35% over a year), which is the case a tired triager is least likely to catch.
