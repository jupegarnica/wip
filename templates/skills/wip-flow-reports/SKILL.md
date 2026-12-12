---
name: wip-flow-reports
description: "wip flow `reports`, for the coordinator: phases, gates and subagents of a search or a report request — the questions, the sources checked against the plan and the final report, one-off or recurring. Read it before every phase of an item of this flow."
wip: flow
---

# reports

Reports and searches with an outcome: the user asks for something to find out or to read, and an item delivers a
written report with its sources. An item starts when the user asks; it ends in `done` when the user accepts the
report and stops the recurrence (or when it is a one-off). A recurring item goes back to `waiting` after each
approved report and runs again when its `next_run` is due.

```wip-flow
version: 1
color: "#0D9488"
fields:
  title: string
  cadence: string
  next_run: ts
phases:
  - name: request
    stage: research
    gate: none
    next: [plan]
    waiting_default: user
  - name: plan
    stage: research
    gate: ask
    from_any: true
    next: [search]
    agent: thinker
    writes: artifacts
  - name: search
    stage: research
    gate: auto
    next: [report]
    agent: thinker
    writes: artifacts
  - name: report
    stage: report
    gate: auto
    next: [review]
    agent: thinker
    writes: artifacts
  - name: review
    stage: report
    gate: ask
    next: [search, report, waiting, done]
    waiting_default: user
  - name: waiting
    stage: close
    kind: wait
    gate: none
    next: [search]
    waiting_default: external
  - name: done
    kind: terminal
    stage: close
    from_any: true
polling:
  - name: due
    phases: [waiting]
    agent: fast
    cadence: 1h
```

## Subagents

Each phase names its default agent (`agent:`) and what its subagent may write (`writes:`). `request`, `waiting` and
`done` have no subagent: the coordinator runs them.

- `plan` uses `thinker`: it decides the questions, the sources and what counts as answered. It is a phase of its own
  because the user approves the plan before the search.
- `search` uses `thinker`: it judges sources and relevance, and checks each source against the plan's criteria in the
  same run, because the run that read a source knows best what it says. Collecting from known paths or running
  literal queries can use `efficient`.
- `report` uses `thinker`: it writes the report with judgement, citing the evidence.

Every launch passes `Writes:` with the phase's `writes` value, `Inputs:` with the exact artifact paths and `Done when:`
with the phase's **Done when**; the user's words go literally when they are the input.

### request

**Goal:** the item exists with the user's words. The coordinator does this phase itself, with no subagent and no
file. Create the item with `"$WIP_BIN" phase <ID> request --flow reports`, save the user's words with
`"$WIP_BIN" log <ID> "<their words>" --kind user` and set the title with
`"$WIP_BIN" set <ID> title=<short title>`. When the request is recurring, set `cadence` (for example `1d` or `1w`).
Leave it waiting on the user.

**Next:** `plan` on the user's order to start. A request that needs no work, or that the user drops, goes straight to
`done` after the log.

### plan

**Goal:** the questions, the sources and what counts as answered. **Inputs:** the user's words, literally.

**Done when:** `request.md` holds the user's words literally, and `v<N>.plan.md` gives the questions to answer, the
sources to use (the web, the docs, the project files, a repository, another flow's items), the shape of the report and,
for each question, the criterion that counts it as answered. For a report about another flow, the plan names the flow
and the phases to watch. For a disputed topic, the plan asks for two independent sources per claim, and `search`
applies it.

**Gate:** `ask`: the user approves the questions, the sources and the criteria; «Change» relaunches `plan` with their
feedback.

**Next:** `search`.

### search

**Goal:** the evidence for each question of the plan. **Inputs:** the approved `v<N>.plan.md`. For the project's own
state, the subagent reads `"$WIP_BIN" state --flow <flow>` and the items' artifacts.

**Done when:** `sources.md` gives each question of the plan its evidence and source (link, quote or command, with when
it was fetched); every link answered when it was fetched and every quote matches its source; a question the plan's
criterion does not count as answered is listed as open.

**Gate:** none. A criterion the plan got wrong returns `blocked`, and the coordinator offers `plan` (`from_any`) in a
gate.

**Next:** `report`.

### report

**Goal:** the written answer. **Inputs:** the approved `v<N>.plan.md` and `sources.md`.

**Done when:** `v<N>.report.md`, one version above the last report in `ARTIFACT_DIR` (`v1.report.md` the first time),
answers each question with its citations from `sources.md` and gives what was not found (the open questions of
`sources.md`), the disagreements between sources and the limits of the search. The name starts with the version
because the runtime refuses, for subagents, `.md` names that start with `report`, `summary`, `findings` or `analysis`.

**Gate:** none.

**Next:** `review`.

### review

**Goal:** the user's decision on the report. The coordinator does this phase itself, with no subagent.

**Gate:** `ask` with the latest `v<N>.report.md`: what the report answers, what it leaves open and where to read it.

**Next:** «Approve» ends a one-off item in `done`; for a recurring item (`cadence` set) it moves to `waiting` after the
coordinator sets `next_run` to the next occurrence. «Change» goes back to `search` (more sources), `report` (rewrite as
`v<N+1>.report.md`) or `plan` (change the questions), with the user's feedback.

### waiting

**Goal:** the next run of a recurring item. The coordinator sets `next_run` (a `ts` field) to the next occurrence of
`cadence` when the item enters this phase, and leaves it waiting on `external` with a `next` that names the date. The
flow's poll `due` (agent `fast`, cadence `1h`) looks at the items in `waiting`.

**Next:** when a `next_run` is due, the coordinator moves the item to `search`, reusing the approved plan, and logs the
run. `plan` stays reachable from any phase to change the standing plan.

### done

Terminal, reachable from any phase (`from_any`) so an item can be dropped once the user says so. The coordinator
moves the item here when the user approves a one-off report or stops a recurring one, then archives it with
`"$WIP_BIN" archive <ID>` when nothing is left open. The report stays in the item's artifact directory.
