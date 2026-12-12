---
name: wip-flow-review
description: "wip flow `review`, for the coordinator: phases, gates and subagents of an item that is a review of someone else's change (a pull request, a document, a design), from reading it to the published answer. Read it before every phase of an item of this flow."
wip: example
---

# review

A review of a change someone else made. An item starts when the user names the change to review; it ends when the
approved answer is published, or the user drops it.

This file is the reference of `wip-new-flow`, not an active flow. To use it, copy it to
`<defs>/skills/wip-flow-<name>/SKILL.md`, set `name: wip-flow-<name>`, drop the `wip:` line and change what the proposal says.

```wip-flow
version: 1
id_pattern: "[A-Za-z0-9-]{1,40}"
fields:
  title: string
  source: string
phases:
  - name: intake
    gate: none
    next: [review]
    waiting_default: user
    stage: todo
  - name: review
    gate: ask
    next: [waiting, done]
    agent: thinker
    writes: artifacts
    stage: review
  - name: waiting
    kind: wait
    gate: none
    next: [review, done]
    waiting_default: external
    stage: waiting
  - name: done
    kind: terminal
    stage: closed
polling:
  - name: waiting
    phases: [waiting]
    agent: fast
    cadence: 1h
```

## Subagents

- `review` uses `thinker`: reviewing needs judgement. One run reads the change and writes the answer, because the
  findings and the text that reports them come from the same reading; a change of a few lines with written
  criteria can use `efficient`.
- Publishing is a relaunch of `review` with `APPROVED`, never part of the first run: the answer is visible to
  others, so the user approves the exact text first.

Every launch passes `Writes:` with the phase's `writes` value, `Inputs:` with the exact path of each artifact the
phase reads, and `Done when:` with the phase's **Done when**.

### intake

**Goal:** the item exists with what to review. The coordinator does this phase itself: create the item with
`"$WIP_BIN" phase <ID> intake --flow review`, then `"$WIP_BIN" set <ID> title=<short title> source=<link or path of the change>`.
**Next:** `review` when the change is reachable.

### review

**Goal:** an answer the author can act on. **Inputs:** `source`, and on a new round the previous
`v<N>.answer.md` and what changed.

**Done when:** `review-notes.md` lists each finding with its place, its severity and why it matters, and
`v1.answer.md` (`v<N+1>.answer.md` on each change) is the text to publish, covering every finding marked blocking.

**Gate** `ask` with the answer: «Approve» relaunches the phase with `APPROVED` to publish that exact version;
«Change» relaunches it with the user's feedback.

**Next:** `waiting` once published; `done` if the user drops it.

### waiting

**Goal:** the author's response. The coordinator waits with
`"$WIP_BIN" wait <ID> external --next "<what we wait for>"`; the flow's `polling` has `fast` look at the change once
an hour while an item is here (`"$WIP_BIN" poll due`), and what it finds is recorded with the usual commands.
**Next:** new commits go back to `review`; an accepted answer goes to `done`.

### done

Terminal. Archive with `"$WIP_BIN" archive <ID>` when nothing is left open.
