---
name: wip-flow-development
description: "wip flow `development`, for the coordinator: phases, gates and subagents of an item that is a small piece of work, from the backlog and the plan approved by the user, through a build in its own worktree and branch, a QA plan prepared and run, the user's review, the commit, the release that closes the worktree and publishes the build, and the close. Read it before every phase of an item of this flow."
wip: flow
---

# development

A small piece of work with one plan, one build in a worktree of its own branch, a QA plan prepared and run, the
user's review, one commit and one release. An item starts in `backlog` when the user names the work; it ends in
`close` after the worktree is closed and the build published, or when the user drops it.

```wip-flow
version: 1
color: "#AA3300"
fields:
  title: string
  branch: string
  worktree: string
phases:
  - name: backlog
    gate: none
    next: [plan]
    waiting_default: user
    stage: plan
  - name: plan
    gate: ask
    next: [worktree]
    agent: thinker
    writes: artifacts
    stage: plan
  - name: worktree
    gate: auto
    next: [build]
    agent: efficient
    writes: project
    stage: build
  - name: build
    gate: auto
    next: [qa]
    agent: thinker
    writes: project
    stage: build
  - name: qa
    gate: auto
    next: [human-review, build]
    agent: efficient
    writes: artifacts
    stage: review
  - name: human-review
    gate: none
    next: [build, plan, commit]
    waiting_default: user
    stage: review
  - name: commit
    gate: auto
    next: [release]
    agent: efficient
    writes: project
    stage: review
  - name: release
    gate: ask
    next: [close]
    agent: efficient
    writes: project
    stage: review
  - name: close
    kind: terminal
    stage: review
```

## Subagents

- `plan` uses `thinker`: it writes the plan from the user's request and the project files, deciding what is not written anywhere. It is a phase of its own because the user approves the plan before anything is built.
- `worktree` uses `efficient`: it creates the branch and the worktree the build runs in.
- `build` uses `thinker`: it carries out the approved plan literally inside the worktree and runs the plan's checks before it returns. A decision the plan does not cover belongs to the user: the build returns `needs-input` and the coordinator opens a gate.
- `qa` uses `efficient`: one run prepares the environment, the launcher and `qa-plan.md` and runs the cases, because both halves read the same inputs and nothing waits on the user between them. It is a phase of its own because it judges a change made by another run.
- `human-review` has no subagent: the coordinator presents the test plan and waits on the user.
- `commit` uses `efficient`: it commits the reviewed work on the item's branch. It is a phase of its own so that the run that edits never commits.
- `release` uses `efficient`: it merges the branch, runs the project's build and release steps and removes the worktree, after the user approves the gate.

Every launch passes `Writes:` with the phase's `writes` value, `Inputs:` with the exact path of each artifact the phase reads, and `Done when:` with the phase's **Done when**.

### backlog

**Goal:** the user's words recorded and the item waiting for their order. **Inputs:** the user's words, literally. No subagent runs here: the coordinator logs the words, sets `title` and leaves the item waiting on the user.

**Next:** `plan`, on the user's order to start.

### plan

**Goal:** the plan the build carries out literally. **Inputs:** the user's request, literally; on a change, the latest `v<N>.plan.md` and the user's feedback.

**Done when:** `v<N>.plan.md` (`v1.plan.md` the first time, one version up on each change) gives the goal, the files to change, the ordered steps, the checks to run with their commands, the done criteria someone else could check, and the risks; no question that would stop the build is left open.

**Gate:** `ask` with the plan: «Approve» moves on; «Change» relaunches `plan` with the user's feedback.

**Next:** `worktree`.

### worktree

**Goal:** a worktree and a branch of its own for the build. **Inputs:** the approved `v<N>.plan.md`.

**Done when:** a git worktree exists at `.worktrees/<ID>` on a new branch `wip/<ID>`, `.worktrees/` is in `.gitignore`, and `SUMMARY` gives the branch name and the worktree path.

**Gate:** none. The coordinator records them with `"$WIP_BIN" set <ID> branch=<branch> worktree=<path>` and moves on without asking.

**Next:** `build`.

### build

**Goal:** the change of the approved plan, made inside the worktree. **Inputs:** the approved `v<N>.plan.md`, the worktree path from the item's `worktree` field and the branch from `branch`; on a round back from `qa` or `human-review`, the failed cases or the user's feedback, literally.

**Done when:** every step of the plan is done inside the worktree, every check the plan lists passes there, and `build.md` in `ARTIFACT_DIR` says what changed, each check with its command and result, and what was not tested.

**Gate:** none when it returns `done`. A decision the plan does not cover returns `needs-input` and opens a gate.

**Next:** `qa`.

### qa

**Goal:** the change tried as the user will try it, by an agent that did not build it. **Inputs:** `build.md` and
the approved `v<N>.plan.md`.

**Done when:**
- an environment in `ARTIFACT_DIR/tmp/` where the change runs without touching real data or the project's own
  `.wip/` (a disposable folder, or one per case, and a script that creates a fresh case);
- a launcher that runs the build from the worktree, never the globally installed one, checked with a smoke run
  (version and one real command);
- `qa-plan.md`: each case with its exact command or action, expected result and how to reset, covering the plan's
  goal, its error paths and what `build.md` left untested (the same text in the environment's README);
- `qa-report.md`: each case it can automate passed or failed with command and output, and the rest left for the
  user.

**Gate:** none when every automated case passes. A failed case returns `blocked`; the coordinator shows it in a gate
to decide between `build` and the user's review, because the fix may change what the plan promised.

**Next:** `human-review`, or `build` with the failed cases.

### human-review

**Goal:** the user's own test of the change. No subagent runs here. The coordinator presents the user the test plan: the commands to enter the environment, the path of the launcher, the path of `qa-plan.md`, the results from `qa-report.md` and what only the user can test.

**Gate:** none: it waits with `"$WIP_BIN" wait <ID> user --next "test with qa-plan.md"`.

**Next:** the user's literal word «ok» (log it with `"$WIP_BIN" log <ID> "<words>" --kind user`) moves to `commit`; feedback moves to `build` with the same plan (the environment and the worktree are reused and only updated); a change of the plan goes to `plan`, whose gate approves the new version.

### commit

**Goal:** the reviewed work committed on the item's branch. **Inputs:** `build.md` and the branch from `branch`.

**Done when:** one commit on the item's branch, made inside the worktree and following the repository's commit conventions, holds the reviewed work; nothing the plan changes is left uncommitted; `commit.md` in `ARTIFACT_DIR` gives the hash and what the commit contains. Nothing is pushed, merged or changed on another branch.

**Gate:** none.

**Next:** `release`.

### release

**Goal:** the branch merged, the build published or installed, and the worktree removed. **Inputs:** `commit.md` and the approved `v<N>.plan.md`. After the user approves, the subagent runs these steps in this order, because each one is hard to undo and needs the one before it green:

1. merges `wip/<ID>` into the base branch the plan names, from the main working tree;
2. runs the project's build and release steps as the plan says (build, package, publish or install);
3. removes the worktree with `git worktree remove`.

**Done when:** `release.md` in `ARTIFACT_DIR` gives the merge, the build output, what was published or installed and the removal of the worktree. A merge conflict, a failed build or a failed release returns `blocked` and the worktree stays.

**Gate:** `ask` before anything runs: the coordinator shows the branch, the commit and the exact commands.

**Next:** `close`.

### close

Terminal, inside the `review` stage. Archive with `"$WIP_BIN" archive <ID>` when nothing is left open.
