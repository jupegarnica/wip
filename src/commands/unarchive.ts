import { type IArgs, need } from "../args.ts";
import type { ICtx, IHandler } from "../context.ts";
import { rejected, usage } from "../errors.ts";
import { assertItem } from "../invariants.ts";
import { addEvent, getItem, phaseOf, publicItem, updateItem, writeFlow } from "../items.ts";
import { checkWaiting, defaultWaiting, noExtra } from "./phase.ts";

function run(ctx: ICtx, args: IArgs): void {
  const id = need(args.pos[0], "the item ID");
  noExtra(args, 1);
  const target = need(args.opts.phase, "the --phase option");
  const reason = need(args.opts.reason, "the --reason option").trim();
  if (reason === "") throw usage("--reason must not be empty");
  const explicitWait = args.opts.wait !== undefined ? checkWaiting(args.opts.wait) : null;
  const db = ctx.db;
  const item = getItem(db, id);
  if (item.status !== "archived") throw rejected(`${id} is not archived`);
  const flow = writeFlow(ctx, item.flow);
  const phase = phaseOf(flow, target);
  if (!phase) throw rejected(`I1 · phase ${target} is not in flow ${flow.name}`);
  let waiting: string;
  let next: string | null;
  if (explicitWait !== null) {
    waiting = explicitWait;
    next = args.opts.next ?? null;
  } else {
    const d = defaultWaiting(ctx, item, phase);
    waiting = d.waiting;
    next = args.opts.next ?? d.next;
  }
  updateItem(db, id, {
    status: "open",
    archived_at: null,
    phase: target,
    waiting_on: waiting,
    next,
  });
  ctx.result.events.push(
    addEvent(db, {
      itemId: id,
      phase: target,
      kind: "unarchive",
      text: `unarchived in ${target}: ${reason}`,
      data: { from: item.phase, to: target, reason, waiting_on: waiting, next },
    }),
  );
  assertItem(db, id, flow);
  ctx.result.item = publicItem(getItem(db, id));
  ctx.result.lines.push(
    `${id} · unarchived in ${target} · waiting_on ${waiting}${next ? ` · next: ${next}` : ""}`,
  );
}

export const unarchiveCmd: IHandler = { db: "write", run };
