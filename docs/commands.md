# The commands

[← Back to the README](../README.md)

| Command                                         | What                                                                                                           |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `wip init`                                      | create `.wip/` and the definitions; optional Kanban and Quiet mods                                             |
| `wip upgrade [--check\|--dry-run]`              | update the npm CLI and its mods; compare the definitions and ask before writing (exit 1 on `--check` findings) |
| `wip start`                                     | run the coordinator: the start command saved in `.wip/config.json`                                             |
| `wip phase <ID> <phase> [--flow F]`             | create an item, or move it along its flow's `next` or to a `from_any` phase                                    |
| `wip set <ID> key=value …`                      | set item columns (`title`, `alias`) or flow fields (`int +N`, `list +a/-a`, `ts now/none/ISO 8601`)            |
| `wip wait <ID> user\|external\|none\|agent:<a>` | record who the item waits on                                                                                   |
| `wip agent start\|stop <ID> …`                  | record a subagent run                                                                                          |
| `wip gate open\|close <ID> …`                   | open or close a decision for the user                                                                          |
| `wip log <ID> "<text>"`                         | add a note to the item's history                                                                               |
| `wip show <ID>`                                 | one item with its runs, gates, history and totals (clock and work time)                                        |
| `wip state [--attention]`                       | every item and what it waits on                                                                                |
| `wip archive <ID> [--no-prune]`                 | archive an item with nothing running nor open; prunes its folder to the trash                                  |
| `wip unarchive <ID> --phase P --reason R`       | reopen an archived item in a phase of its flow, recording an `unarchive` event with the reason                 |
| `wip prune <ID>\|--archived [--dry-run]`        | move an archived item's dependencies, builds and `tmp/` scratch to the trash                                   |
| `wip session start`                             | a coordinator (re)starts: runs left running become `orphaned`                                                  |
| `wip check [<ID>]`                              | the invariants (exit 1 on findings) and the warnings                                                           |
| `wip flow lint [<flow>]`                        | validate the flows; lists the disabled ones as `DISABLED <flow>`                                               |
| `wip flow disable\|enable <flow>`               | hide a flow and freeze its items, or bring it back                                                             |
| `wip flow order [<flow> …\|--reset]`            | choose the order of the flows on the board (`.wip/config.json`)                                                |
| `wip poll due\|record\|seen`                    | the flows' scheduled checks: what is due, record a pass, what a pass saw                                       |
| `wip cron add\|list\|done\|cancel\|snooze`      | scheduled reminders and fixed-time poll passes, kept across sessions                                           |
| `wip web [status\|stop\|log]`                   | the kanban: serve it, check it, stop it, read its log                                                          |

`wip set` writes the item columns `title` and `alias` on every flow, or a field the flow declares. `alias` is
trimmed, refuses an empty value and clears with `alias=none`; it is not unique and never replaces the id as the key
for paths, links and the API.

`wip unarchive` reopens an archived item in a phase of its flow: `--phase` and `--reason` are required, `--reason`
is trimmed and must not be empty, and only archived items reopen (an open item exits 3: use `wip phase`). The target
may be any phase of the flow, terminal included, with no `next`/`from_any` transition check and no `--force`.
Waiting resolves like `wip phase`: with `--wait`/`--next`, or the phase's `waiting_default` and its `no_agent`
warning. It records an `unarchive` event carrying the reason and the previous phase, and keeps the item's identity,
fields, history, runs, gates and crons intact. It is database-only: it creates no folder and pruned files stay
pruned.

Every command accepts `--json` (envelope `{ok, item, events, warnings, message, data}`) and `--help`. Exit codes:
0 ok · 1 findings · 2 usage · 3 rejected · 4 not found (or no `.wip/`) · 10 database. `WIP_HOME` points the CLI at
another project, only if that directory contains a `.wip/`. `wip upgrade --json` adds `data.changelog`, the release
notes of the installed version or `null` (see [`wip upgrade`](upgrade.md#whats-new)), and `data.defs`, the definitions
comparison or `null` with `--no-defs` (see [The definitions](upgrade.md#the-definitions)). Only a terminal run without
`--json` asks `Apply the definitions?` (before an upgrade against the running build, after one against the installed
build); scripts use `--no-defs` (change nothing) or `--apply-defs` (apply, no question).

Each group has its own page: [`wip init`](init.md), [`wip upgrade`](upgrade.md), [`wip start`](start.md),
[Flows](flows.md), [`wip prune`](prune.md), [`wip web`](web.md), [Polling](polling.md) and [Cron](cron.md).
