import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EXIT } from "../../src/errors.ts";
import { minimalFlow, putFlow } from "../helpers/defs.ts";
import {
  at,
  itemInPlan,
  itemsProject,
  ok,
  rows,
  T0,
  useProject,
  wipJson,
} from "../helpers/items.ts";
import type { IProject } from "../helpers/project.ts";
import { fakeTrash, files, fixture, withTrash } from "../helpers/prune-fixture.ts";

const ctx = useProject();

function events(p: IProject, id: string): unknown[] {
  const db = p.db();
  const out = db.query("SELECT * FROM events WHERE item_id = ? ORDER BY id").all(id);
  db.close();
  return out;
}

function itemRow(p: IProject, id: string): Record<string, unknown> {
  const db = p.db();
  const row = db.query("SELECT * FROM items WHERE id = ?").get(id) as Record<string, unknown>;
  db.close();
  return row;
}

/** T1 in plan with a title, alias, fields, a finished run, a closed gate and a cron, archived (--no-prune). */
function archivedRich(p: IProject, id = "T1"): void {
  itemInPlan(p, id);
  ok(p, ["set", id, "title=Write docs", "alias=docs", "attempts=2", "tags=a,b"]);
  ok(p, ["agent", "start", id, "thinker", "--handle", "h1"]);
  at("2026-10-30T10:05:00Z");
  ok(p, ["agent", "stop", id, "h1", "--status", "done"]);
  ok(p, ["gate", "open", id, "--question", "Approve?"]);
  at("2026-10-30T10:06:00Z");
  ok(p, ["gate", "close", id, "--answer", "yes", "--next", "go"]);
  ok(p, ["log", id, "a note before archiving"]);
  ok(p, ["cron", "add", "follow up", "--at", "+1d", "--item", id]);
  at("2026-10-30T10:10:00Z");
  ok(p, ["archive", id, "--no-prune"]);
}

describe("wip unarchive", () => {
  test("reopens an archived item in the target phase and keeps its identity, history, runs, gates and crons", () => {
    const p = ctx.set(itemsProject("unarchive-ok"));
    archivedRich(p);
    const before = ok(p, ["show", "T1"]);
    const beforeEvents = before.events;
    expect(before.item).toMatchObject({ status: "archived", phase: "plan" });
    at("2026-10-30T10:20:00Z");

    const body = ok(p, ["unarchive", "T1", "--phase", "plan", "--reason", "user reopened"]);
    expect(body.item).toMatchObject({
      id: "T1",
      flow: "valid",
      title: "Write docs",
      alias: "docs",
      fields: { attempts: 2, tags: ["a", "b"] },
      status: "open",
      archived_at: null,
      phase: "plan",
      waiting_on: "user",
      next: "launch plan",
      created_at: T0,
      updated_at: "2026-10-30T10:20:00Z",
    });
    expect(body.warnings).toContainEqual({
      code: "no_agent",
      message: "no --wait and no running agent: waiting_on user (next: launch plan)",
    });
    expect(body.events).toHaveLength(1);
    expect(body.events[0]).toMatchObject({
      kind: "unarchive",
      phase: "plan",
      ts: "2026-10-30T10:20:00Z",
      text: "unarchived in plan: user reopened",
      data: {
        from: "plan",
        to: "plan",
        reason: "user reopened",
        waiting_on: "user",
        next: "launch plan",
      },
    });

    const after = ok(p, ["show", "T1"]);
    expect(after.events.slice(0, beforeEvents.length)).toEqual(beforeEvents);
    expect(after.events.at(-1)).toMatchObject({ kind: "unarchive" });
    expect(after.data?.agent_runs).toEqual(before.data?.agent_runs);
    expect(after.data?.gates).toEqual(before.data?.gates);
    expect(after.data?.crons).toEqual(before.data?.crons);
    expect(rows(after, "agent_runs")).toHaveLength(1);
    expect(rows(after, "gates")).toHaveLength(1);

    expect(rows(ok(p, ["state"]), "items").map((i) => i.id)).toEqual(["T1"]);
    expect(rows(ok(p, ["state", "--archived"]), "items")).toEqual([]);
    expect(ok(p, ["check"]).data).toEqual({ findings: [] });
    expect(p.wip(["check"]).code).toBe(0);
  });

  test("the text line names the phase, waiting and next", () => {
    const p = ctx.set(itemsProject("unarchive-text"));
    archivedRich(p);
    const out = p.wip(["unarchive", "T1", "--phase", "plan", "--reason", "user reopened"]);
    expect(out.code).toBe(EXIT.OK);
    expect(out.stdout).toBe("T1 · unarchived in plan · waiting_on user · next: launch plan\n");
    expect(out.stderr).toContain("warning: no --wait and no running agent");

    itemInPlan(p, "T2");
    ok(p, ["archive", "T2", "--no-prune"]);
    const noNext = p.wip([
      "unarchive",
      "T2",
      "--phase",
      "plan",
      "--reason",
      "x",
      "--wait",
      "external",
    ]);
    expect(noNext.code).toBe(EXIT.OK);
    expect(noNext.stdout).toBe("T2 · unarchived in plan · waiting_on external\n");
  });

  test("--wait and --next store what they say, and --next overrides the phase default", () => {
    const p = ctx.set(itemsProject("unarchive-wait"));
    itemInPlan(p, "T1");
    ok(p, ["archive", "T1", "--no-prune"]);
    itemInPlan(p, "T2");
    ok(p, ["archive", "T2", "--no-prune"]);

    const explicit = ok(p, [
      "unarchive",
      "T1",
      "--phase",
      "verify",
      "--reason",
      "back",
      "--wait",
      "external",
      "--next",
      "wait for answer",
    ]);
    expect(explicit.item).toMatchObject({
      phase: "verify",
      waiting_on: "external",
      next: "wait for answer",
    });
    expect(explicit.warnings).toEqual([]);
    expect(explicit.events[0]).toMatchObject({
      kind: "unarchive",
      data: {
        from: "plan",
        to: "verify",
        reason: "back",
        waiting_on: "external",
        next: "wait for answer",
      },
    });

    const override = ok(p, [
      "unarchive",
      "T2",
      "--phase",
      "plan",
      "--reason",
      "back",
      "--next",
      "do it",
    ]);
    expect(override.item).toMatchObject({ phase: "plan", waiting_on: "user", next: "do it" });
    expect(override.warnings.map((w) => w.code)).toContain("no_agent");
  });

  test("an invalid --wait exits 2 and --wait user without --next exits 3 leaving the item archived", () => {
    const p = ctx.set(itemsProject("unarchive-badwait"));
    itemInPlan(p);
    ok(p, ["archive", "T1", "--no-prune"]);
    const before = events(p, "T1");

    const bad = wipJson(p, [
      "unarchive",
      "T1",
      "--phase",
      "plan",
      "--reason",
      "r",
      "--wait",
      "bogus",
    ]);
    expect(bad.code).toBe(EXIT.USAGE);
    expect(bad.body.message).toContain("invalid wait 'bogus'");

    const noNext = wipJson(p, [
      "unarchive",
      "T1",
      "--phase",
      "plan",
      "--reason",
      "r",
      "--wait",
      "user",
    ]);
    expect(noNext.code).toBe(EXIT.REJECTED);
    expect(noNext.body.message).toContain("I3");
    expect(itemRow(p, "T1")).toMatchObject({
      status: "archived",
      phase: "plan",
      waiting_on: "none",
      next: null,
      archived_at: "2026-10-30T10:00:00Z",
    });
    expect(events(p, "T1")).toEqual(before);
  });

  test("the target may be any phase of the flow, including non-next and terminal ones", () => {
    const p = ctx.set(itemsProject("unarchive-phase"));
    putFlow(p.dir, "other", minimalFlow());
    itemInPlan(p, "T1");
    ok(p, ["archive", "T1", "--no-prune"]);
    itemInPlan(p, "T2");
    ok(p, ["archive", "T2", "--no-prune"]);
    itemInPlan(p, "T3");
    ok(p, ["archive", "T3", "--no-prune"]);
    const before = events(p, "T1");

    const unknown = wipJson(p, ["unarchive", "T1", "--phase", "nope", "--reason", "r"]);
    expect(unknown.code).toBe(EXIT.REJECTED);
    expect(unknown.body.message).toContain("I1 · phase nope is not in flow valid");
    const otherFlow = wipJson(p, ["unarchive", "T1", "--phase", "todo", "--reason", "r"]);
    expect(otherFlow.code).toBe(EXIT.REJECTED);
    expect(otherFlow.body.message).toContain("I1 · phase todo is not in flow valid");
    expect(itemRow(p, "T1")).toMatchObject({ status: "archived", phase: "plan" });
    expect(events(p, "T1")).toEqual(before);

    const nonNext = ok(p, ["unarchive", "T2", "--phase", "verify", "--reason", "reopen at verify"]);
    expect(nonNext.item).toMatchObject({ status: "open", phase: "verify" });

    const terminal = ok(p, ["unarchive", "T3", "--phase", "done", "--reason", "finished"]);
    expect(terminal.item).toMatchObject({
      status: "open",
      phase: "done",
      waiting_on: "none",
      next: null,
    });
    expect(terminal.warnings.map((w) => w.code)).not.toContain("no_agent");
    expect(ok(p, ["check"]).data).toEqual({ findings: [] });
    expect(p.wip(["check"]).code).toBe(0);
  });

  test("--wait none in a non-terminal phase fails I4 and rolls back", () => {
    const p = ctx.set(itemsProject("unarchive-i4"));
    itemInPlan(p);
    ok(p, ["archive", "T1", "--no-prune"]);
    const before = events(p, "T1");
    const out = wipJson(p, [
      "unarchive",
      "T1",
      "--phase",
      "plan",
      "--reason",
      "r",
      "--wait",
      "none",
    ]);
    expect(out.code).toBe(EXIT.REJECTED);
    expect(out.body.message).toContain("I4");
    expect(itemRow(p, "T1")).toMatchObject({
      status: "archived",
      phase: "plan",
      waiting_on: "none",
      next: null,
      archived_at: "2026-10-30T10:00:00Z",
    });
    expect(events(p, "T1")).toEqual(before);
  });

  test("an unknown ID exits 4 and an open item exits 3 without touching it", () => {
    const p = ctx.set(itemsProject("unarchive-errors"));
    itemInPlan(p);
    const before = events(p, "T1");
    const shown = itemRow(p, "T1");

    const unknown = wipJson(p, ["unarchive", "T9", "--phase", "plan", "--reason", "r"]);
    expect(unknown.code).toBe(EXIT.NOT_FOUND);
    expect(unknown.body.message).toContain("item not found: T9");

    const open = wipJson(p, ["unarchive", "T1", "--phase", "verify", "--reason", "r"]);
    expect(open.code).toBe(EXIT.REJECTED);
    expect(open.body.message).toBe("T1 is not archived");
    expect(itemRow(p, "T1")).toEqual(shown);
    expect(events(p, "T1")).toEqual(before);
  });

  test("missing or blank required flags, extra arguments and unknown options exit 2 and change nothing", () => {
    const fresh = ctx.set(itemsProject("unarchive-usage-fresh"));
    const beforeFresh = files(fresh.dir);
    const noDbCases = [
      ["unarchive", "--phase", "plan", "--reason", "r"],
      ["unarchive", "T1", "--reason", "r"],
      ["unarchive", "T1", "--phase", "plan"],
      ["unarchive", "T1", "--phase", "plan", "--reason", "   "],
    ];
    for (const argv of noDbCases) {
      const out = fresh.wip(argv);
      expect({ argv, code: out.code }).toEqual({ argv, code: EXIT.USAGE });
    }
    expect(existsSync(fresh.dbPath)).toBe(false);
    expect(files(fresh.dir)).toEqual(beforeFresh);

    const p = ctx.set(itemsProject("unarchive-usage"));
    itemInPlan(p);
    ok(p, ["archive", "T1", "--no-prune"]);
    const beforeEvents = events(p, "T1");
    const beforeRow = itemRow(p, "T1");
    const beforeFiles = files(p.dir);
    const cases = [
      ["unarchive", "T1", "extra", "--phase", "plan", "--reason", "r"],
      ["unarchive", "T1", "--phase", "plan", "--reason", "r", "--bogus", "x"],
      ["unarchive", "T1", "--phase", "plan", "--reason", "   "],
      ["unarchive", "T1", "--phase", "plan", "--reason", ""],
    ];
    for (const argv of cases) {
      const out = p.wip(argv);
      expect({ argv, code: out.code }).toEqual({ argv, code: EXIT.USAGE });
    }
    expect(events(p, "T1")).toEqual(beforeEvents);
    expect(itemRow(p, "T1")).toEqual(beforeRow);
    expect(files(p.dir)).toEqual(beforeFiles);
  });

  test("unarchive writes no files and does not restore pruned files", () => {
    const p = ctx.set(itemsProject("unarchive-files"));
    const t = fakeTrash(p.dir);
    itemInPlan(p);
    const dir = join(p.dir, ".wip", "items", "valid", "T1");
    fixture(dir);
    expect(withTrash(p, t.ok, ["archive", "T1"]).code).toBe(EXIT.OK);
    const afterArchive = files(dir);
    expect(afterArchive).not.toContain("tmp/probe.ts");
    expect(readFileSync(join(dir, "plan.md"), "utf8")).toBe("# plan\n");

    const body = ok(p, ["unarchive", "T1", "--phase", "plan", "--reason", "reopen"]);
    expect(body.item).toMatchObject({ status: "open", phase: "plan" });
    expect(files(dir)).toEqual(afterArchive);
    expect(existsSync(join(dir, "tmp", "probe.ts"))).toBe(false);
    expect(readFileSync(join(dir, "plan.md"), "utf8")).toBe("# plan\n");
  });

  test("an archived item in a disabled flow exits 3 with the disabled-flow message", () => {
    const p = ctx.set(itemsProject("unarchive-disabled"));
    itemInPlan(p);
    ok(p, ["archive", "T1", "--no-prune"]);
    ok(p, ["flow", "disable", "valid"]);
    const before = events(p, "T1");
    const out = wipJson(p, ["unarchive", "T1", "--phase", "plan", "--reason", "r"]);
    expect(out.code).toBe(EXIT.REJECTED);
    expect(out.body.message).toBe("flow valid is disabled; enable it with wip flow enable valid");
    expect(itemRow(p, "T1")).toMatchObject({ status: "archived", phase: "plan" });
    expect(events(p, "T1")).toEqual(before);
  });
});
