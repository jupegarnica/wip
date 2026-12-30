import type { On } from "claude-code";
import { expect, mock, test } from "claude-code/testing";

const PANE_ID = "wip-kanban";
const ROOT = "/projects/demo";
/** The filter row's marks: a fisheye when the flow is shown, a crossed circle when it is hidden. */
const SHOWN = "\u{25C9}";
const HIDDEN = "\u{2298}";
/** The private IPv4 a running server reports as `lan_url` in the tests. */
const LAN = "192.168.1.59";

type TJson = Record<string, unknown>;

interface IRunReply {
  exitCode: number;
  stdout: string;
  stderr: string;
}

interface IWorld {
  root: string;
  config: string | null;
  env: Record<string, string>;
  reply: () => Promise<IRunReply>;
  /** The answer of `wip web status --json`; exit 1 means no server of this project runs. */
  status: () => Promise<IRunReply>;
  calls: { argv: string[]; init?: { cwd?: string; timeoutMs?: number } }[];
  opens: TJson[];
  /** The `isPlaced` of each `ui.open`, in order; absent means placed. */
  openReplies: boolean[];
  /** When set, every `ui.open` is refused with this reason. */
  openDeny?: string;
  /** The texts of the toasts the hooks raised, in order. */
  toasts: string[];
  /** A surface that holds no toasts: every `ui.toast` throws. */
  toastsThrow?: boolean;
  /** What `$.ui.panes()` lists: this plugin's open panes. */
  panes: TJson[];
  commands: TJson[];
  closes: TJson[];
  store: Record<string, unknown>;
}

function world(overrides: Partial<IWorld> = {}): IWorld {
  return {
    root: ROOT,
    config: null,
    env: {},
    reply: async () => ({ exitCode: 0, stdout: stateJson(), stderr: "" }),
    status: async () => ({
      exitCode: 1,
      stdout: "",
      stderr: "wip web is not running for /projects/demo",
    }),
    calls: [],
    opens: [],
    openReplies: [],
    toasts: [],
    panes: [],
    commands: [],
    closes: [],
    store: {},
    ...overrides,
  };
}

function column(key: string, phases: string[], alpha: number | null): TJson {
  return {
    key,
    label: key.replace(/^stage:|^phase:/, ""),
    stage: key.startsWith("stage:") ? key.slice(6) : null,
    phases,
    alpha,
    color: alpha === null ? "" : `rgba(37, 99, 235, ${alpha})`,
    color_light: alpha === null ? "" : "#2563EB",
    color_dark: alpha === null ? "" : "#223051",
    text: alpha === null ? "" : "#FFFFFF",
    text_dark: alpha === null ? "" : "#FFFFFF",
  };
}

function flow(
  name: string,
  phases: string[],
  columns: TJson[] = [
    column("stage:doing", phases, 1),
    column("stage:closed", [phases.at(-1) as string], 0.25),
  ],
): TJson {
  return { name, source: "file", phases, columns };
}

interface IItem {
  id: string;
  flow: string;
  phase: string;
  alias?: string | null;
  attention?: boolean;
  next?: string;
  open_gates?: TJson[];
  agents?: TJson[];
}

function stateJson(
  items: IItem[] = [],
  flows: TJson[] = [flow("development", ["intake", "plan", "execute", "done"])],
): string {
  return JSON.stringify({
    ok: true,
    item: null,
    events: [],
    warnings: [],
    message: null,
    data: {
      items: items.map((i) => ({
        id: i.id,
        flow: i.flow,
        phase: i.phase,
        alias: i.alias ?? null,
        next: i.next,
        open_gates: i.open_gates,
        agents: i.agents,
        signals: { attention: i.attention === true, incoherent: [] },
      })),
      board: { flows },
    },
  });
}

/** A `wip web status --json` answer for a running server on `port`, with a LAN address unless `lan` is null. */
function running(port: number, lan: string | null = LAN): IRunReply {
  return {
    exitCode: 0,
    stdout: JSON.stringify({
      ok: true,
      data: {
        state: "running",
        url: `http://localhost:${port}/`,
        lan_url: lan === null ? null : `http://${lan}:${port}/`,
      },
    }),
    stderr: "",
  };
}

/** The hooks beneath the plugin: the engine's own answers for every call it makes. */
function bottom(on: On, w: IWorld): void {
  on("command.register", (_$, e) => {
    w.commands.push(e as unknown as TJson);
    return { value: { command: e.name } };
  });
  on("ui.open", (_$, e) => {
    w.opens.push(e as unknown as TJson);
    if (w.openDeny !== undefined) return { deny: w.openDeny };
    const placed = w.openReplies.length === 0 ? true : (w.openReplies.shift() as boolean);
    return {
      value: {
        isPlaced: placed,
        ...(!placed && { reason: "unasked below 144 columns (120 now)" }),
      },
    };
  });
  on("ui.toast", (_$, e) => {
    if (w.toastsThrow) throw new Error("this surface holds no toasts");
    w.toasts.push(e.text);
    return { value: undefined };
  });
  on("ui.panes", () => ({ value: w.panes as never }));
  on("ui.close", (_$, e) => {
    w.closes.push(e as unknown as TJson);
    return { value: undefined };
  });
  on("session.start", (_$, e) => ({ cwd: e.cwd }));
  on("prompt.submit", (_$, e) => ({ text: (e as { text?: string }).text ?? "" }));
  on("session.root", () => ({ value: w.root }));
  on("fs.exists", () => ({ value: w.config !== null }));
  on("fs.read", () => ({ value: w.config ?? "" }));
  on("process.run", async (_$, e) => {
    w.calls.push({ argv: [...e.argv], init: e.init });
    try {
      return { value: await (e.argv[1] === "web" ? w.status() : w.reply()) };
    } catch (err) {
      return { deny: err instanceof Error ? err.message : String(err) };
    }
  });
  on("store.get", (_$, e) => ({ value: w.store[e.key] }));
  on("store.set", (_$, e) => {
    w.store[e.key] = e.value;
    return { value: undefined };
  });
  on("store.delete", (_$, e) => {
    delete w.store[e.key];
    return { value: undefined };
  });
  on("store.keys", () => ({ value: Object.keys(w.store) }));
  on("env.get", (_$, e) => ({ value: w.env[e.name] }));
}

/** One drawing of the pane, as plain data, for the assertions. */
function drawnText(node: unknown): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(drawnText).join("");
  if (node !== null && typeof node === "object") {
    const children = (node as { children?: unknown[] }).children ?? [];
    return children.map(drawnText).join("");
  }
  return "";
}

interface INode {
  type: string;
  props: TJson;
  children: unknown[];
}

function nodes(node: unknown, out: INode[] = []): INode[] {
  if (node === null || node === undefined) return out;
  if (Array.isArray(node)) {
    for (const child of node) nodes(child, out);
    return out;
  }
  if (typeof node !== "object") return out;
  const element = node as INode;
  out.push(element);
  for (const child of element.children ?? []) nodes(child, out);
  return out;
}

function styleOf(node: INode | undefined): TJson {
  return (node?.props ?? {}) as TJson;
}

const PANE = {
  title: "wip Kanban",
  isFocused: false,
  placement: "dock",
  scroll: { offset: 0, bodyRows: 20 },
  view: {},
} as const;

async function mount(
  $: Parameters<Parameters<typeof test>[1]>[0],
  surface: "terminal" | "desktop" | "vscode",
  bodyColumns: number,
  placement: "dock" | "inline" = "dock",
) {
  return $.ui.mount({
    plugin: PANE_ID,
    surface,
    component: "Pane",
    requestId: PANE_ID,
    props: { ...PANE, bodyColumns, placement },
  } as never);
}

/** Starts a session on the harness and returns its world. */
async function start($: Parameters<Parameters<typeof test>[1]>[0], w: IWorld): Promise<void> {
  await $.session.start({ cwd: w.root, surface: "terminal", isInteractive: true });
}

type TPromptSubmit = (input: { text: string; asUser: boolean }) => Promise<unknown>;

/** The kit's `prompt.submit`, which dispatches the hooks as a person's action. */
function submit($: Parameters<Parameters<typeof test>[1]>[0]): TPromptSubmit {
  return ($ as unknown as { prompt: { submit: TPromptSubmit } }).prompt.submit;
}

function textNodes(tree: unknown): INode[] {
  return nodes(tree).filter((n) => n.type === "Text");
}

/** The two Texts of one flow's filter button: the coloured mark and the dim name. */
function filterParts(
  button: { children?: unknown[] } | undefined,
  flow: string,
): { mark?: INode; name?: INode } {
  const texts = nodes(button?.children).filter((n) => n.type === "Text");
  const named = texts.find((n) => drawnText(n) === ` ${flow}`);
  return { mark: texts.find((n) => n !== named), name: named };
}

/** The outer Text of one item's row, which holds the nested name and phase Texts. */
function rowText(tree: unknown, label: string): INode | undefined {
  return textNodes(tree).find((n) => drawnText(n).includes(label));
}

/** One item's row: the outer Text and its nested name and phase Texts. */
function rowSpans(tree: unknown, label: string): { outer?: INode; name?: INode; phase?: INode } {
  const outer = textNodes(tree).find(
    (n) => drawnText(n).includes(label) && textNodes(n.children).length === 2,
  );
  const spans = nodes(outer?.children).filter((n) => n.type === "Text");
  return { outer, name: spans[0], phase: spans[1] };
}

test("the session opens the pane, registers the command and loads the first board", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "plan" }]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);

  await start($, w);

  expect(w.commands).toEqual([
    {
      name: "wip-kanban",
      description: "Show a read-only board of the project's open wip items",
      argumentHint: "on|off",
    },
  ]);
  expect(w.opens).toHaveLength(1);
  expect(w.opens[0]).toMatchObject({ id: PANE_ID, title: "wip Kanban", columns: 48, rows: 16 });
  expect(w.opens[0]).not.toHaveProperty("focus");
  expect(w.opens[0]).not.toHaveProperty("holdToasts");
  expect(w.opens[0]).not.toHaveProperty("closeOnEscape");
  expect(w.calls).toEqual([
    { argv: ["wip", "state", "--json"], init: { cwd: ROOT, timeoutMs: 4000 } },
    { argv: ["wip", "web", "status", "--json"], init: { cwd: ROOT, timeoutMs: 4000 } },
  ]);

  const ui = await mount($, "terminal", 40);
  const tree = await ui.drawn();
  expect(rowText(tree, "K1")?.type).toBe("Text");
});

test("an unplaced pane reopens once on the first prompt and stays open after", async ($, on) => {
  const w = world({ openReplies: [false, true] });
  bottom(on, w);
  mock.clock(on);

  await start($, w);
  expect(w.opens).toHaveLength(1);

  await submit($)({ text: "hi", asUser: true });
  expect(w.opens).toHaveLength(2);
  expect(w.opens[1]).toMatchObject({ id: PANE_ID, title: "wip Kanban", columns: 48, rows: 16 });

  await submit($)({ text: "again", asUser: true });
  expect(w.opens).toHaveLength(2);
});

test("a placed pane opens no extra pane on a prompt", async ($, on) => {
  const w = world({ openReplies: [true] });
  bottom(on, w);
  mock.clock(on);

  await start($, w);
  expect(w.opens).toHaveLength(1);

  await submit($)({ text: "hi", asUser: true });
  expect(w.opens).toHaveLength(1);
});

test("/wip-kanban on opens the same pane and closes it with off; a bad argument only shows usage", async ($, on) => {
  const w = world();
  bottom(on, w);
  mock.clock(on);
  await start($, w);

  const onRun = await $.command.run({ command: "wip-kanban", args: "on" });
  expect(onRun.text).toBe("wip Kanban opened.");
  // The command is an asked open: it asks for the keyboard, and the unasked start did not.
  expect(w.opens.at(-1)).toMatchObject({ id: PANE_ID, title: "wip Kanban", focus: true });
  expect(w.opens[0]).not.toHaveProperty("focus");
  expect(w.toasts).toEqual([]);

  const offRun = await $.command.run({ command: "wip-kanban", args: "off" });
  expect(offRun.text).toBe("wip Kanban closed.");
  expect(w.closes).toMatchObject([{ id: PANE_ID }]);

  for (const args of ["", "toggle", "on off"]) {
    const bad = await $.command.run({ command: "wip-kanban", args });
    expect(bad).toEqual({ text: "Usage: /wip-kanban on|off" });
  }
  // A second open is the same id: the engine retitles an open pane, never a second instance.
  expect(new Set(w.opens.map((o) => o.id))).toEqual(new Set([PANE_ID]));
});

test("session.start says why it waits when the pane is unplaced, and still reads the board", async ($, on) => {
  const w = world({ openReplies: [false] });
  bottom(on, w);
  mock.clock(on);

  await start($, w);

  expect(w.toasts).toEqual([
    "wip Kanban is waiting: unasked below 144 columns (120 now). Run /wip-kanban on.",
  ]);
  expect(w.calls.map((call) => call.argv)).toEqual([
    ["wip", "state", "--json"],
    ["wip", "web", "status", "--json"],
  ]);
});

test("a toast that throws does not break the session's start and the clock keeps reading", async ($, on) => {
  const w = world({ openReplies: [false], toastsThrow: true });
  bottom(on, w);
  const clock = mock.clock(on);

  await start($, w);
  const stateCalls = () => w.calls.filter((call) => call.argv[1] === "state");
  expect(stateCalls()).toHaveLength(1);

  await clock.advance(5000);
  expect(stateCalls()).toHaveLength(2);
});

test("a refused $.ui.open in session.start is reported and the board still loads", async ($, on) => {
  const w = world({ openDeny: "another plugin holds wip-kanban" });
  bottom(on, w);
  mock.clock(on);

  await start($, w);

  expect(w.toasts).toHaveLength(1);
  expect(w.toasts[0]).toContain("did not open:");
  expect(w.toasts[0]).toContain("another plugin holds wip-kanban");
  expect(w.calls.map((call) => call.argv)).toContainEqual(["wip", "state", "--json"]);
});

test("/wip-kanban on reports the reason and the board URL when the pane waits, and the next prompt retries", async ($, on) => {
  const w = world({ openReplies: [true] });
  bottom(on, w);
  const clock = mock.clock(on);
  await start($, w);

  w.openReplies.push(false);
  const run = await $.command.run({ command: "wip-kanban", args: "on" } as never);
  await clock.settle();
  expect(run.text).toBe(
    "wip Kanban is waiting: unasked below 144 columns (120 now). The board is at http://localhost:33333/",
  );
  expect(w.toasts).toEqual(["wip Kanban is waiting: unasked below 144 columns (120 now)"]);

  await submit($)({ text: "hi", asUser: true });
  expect(w.opens).toHaveLength(3);
});

test("/wip-kanban on says the pane is behind another tab when the surface shows another pane", async ($, on) => {
  const w = world({
    panes: [{ id: PANE_ID, title: "wip Kanban", isShown: false, isFocused: false, isPlaced: true }],
  });
  bottom(on, w);
  const clock = mock.clock(on);
  await start($, w);

  const run = await $.command.run({ command: "wip-kanban", args: "on" } as never);
  await clock.settle();
  expect(run.text).toBe("wip Kanban opened behind another pane; pick its tab.");
  expect(w.toasts).toEqual([]);
});

test("wip_bin: absolute as is, relative under the root, ~/ under HOME, absent or null as wip from the PATH", async ($, on) => {
  const w = world();
  bottom(on, w);
  mock.clock(on);
  const cases: { config: string | null; env: Record<string, string>; bin: string }[] = [
    { config: JSON.stringify({ wip_bin: "/opt/wip/bin/wip" }), env: {}, bin: "/opt/wip/bin/wip" },
    { config: JSON.stringify({ wip_bin: "./bin/wip" }), env: {}, bin: `${ROOT}/bin/wip` },
    {
      config: JSON.stringify({ wip_bin: "~/tools/wip" }),
      env: { HOME: "/home/me" },
      bin: "/home/me/tools/wip",
    },
    { config: JSON.stringify({ wip_bin: null }), env: {}, bin: "wip" },
    { config: null, env: {}, bin: "wip" },
  ];
  for (const c of cases) {
    w.config = c.config;
    w.env = c.env;
    w.calls = [];
    await start($, w);
    expect({ config: c.config, bin: w.calls[0]?.argv[0] }).toEqual({
      config: c.config,
      bin: c.bin,
    });
  }
});

test("an unusable config shows its error and runs no command", async ($, on) => {
  const w = world();
  bottom(on, w);
  mock.clock(on);
  const cases: [string, string][] = [
    ["{not json", ".wip/config.json is not valid JSON"],
    ["[1,2]", ".wip/config.json is not a JSON object"],
    [JSON.stringify({ wip_bin: 5 }), "wip_bin in .wip/config.json is not a string"],
    [JSON.stringify({ wip_bin: "~/wip" }), "wip_bin uses ~ but HOME is not set"],
  ];
  for (const [config, message] of cases) {
    w.config = config;
    w.env = {};
    w.calls = [];
    await start($, w);
    expect({ config, calls: w.calls }).toEqual({ config, calls: [] });
    const ui = await mount($, "terminal", 40);
    expect(drawnText(await ui.drawn())).toContain(`wip state failed: ${message}`);
    await ui.unmount();
  }
});

test("one read at a time: a tick during a held read is skipped, the next tick after it runs", async ($, on) => {
  let held = false;
  let release: ((reply: IRunReply) => void) | null = null;
  const w = world({
    reply: () =>
      held
        ? new Promise<IRunReply>((resolve) => {
            release = resolve;
          })
        : Promise.resolve({ exitCode: 0, stdout: stateJson(), stderr: "" }),
  });
  bottom(on, w);
  const clock = mock.clock(on);
  await start($, w);
  const stateCalls = () => w.calls.filter((call) => call.argv[1] === "state");
  expect(stateCalls()).toHaveLength(1);

  held = true;
  await clock.advance(5000);
  expect(stateCalls()).toHaveLength(2);
  await clock.advance(5000);
  expect(stateCalls()).toHaveLength(2);

  (release as ((reply: IRunReply) => void) | null)?.({
    exitCode: 0,
    stdout: stateJson(),
    stderr: "",
  });
  await clock.settle();
  held = false;
  await clock.advance(5000);
  expect(stateCalls()).toHaveLength(3);
});

test("a first failure shows only the reason; a later one keeps the rows; a success clears it", async ($, on) => {
  let step = 0;
  const replies: IRunReply[] = [
    { exitCode: 1, stdout: "", stderr: "wip: no .wip/ here" },
    {
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "plan" }]),
      stderr: "",
    },
    { exitCode: 0, stdout: "not json", stderr: "" },
    {
      exitCode: 0,
      stdout: stateJson([{ id: "K2", flow: "development", phase: "execute" }]),
      stderr: "",
    },
  ];
  const w = world({
    reply: async () => replies[Math.min(step++, replies.length - 1)] as IRunReply,
  });
  bottom(on, w);
  const clock = mock.clock(on);

  await start($, w);
  let ui = await mount($, "terminal", 40);
  let text = drawnText(await ui.drawn());
  expect(text).toContain("wip state failed: wip: no .wip/ here");
  expect(text).not.toContain("No open items.");
  await ui.unmount();

  await clock.advance(5000);
  ui = await mount($, "terminal", 40);
  text = drawnText(await ui.drawn());
  expect(text).toContain("K1");
  expect(text).not.toContain("wip state failed");
  await ui.unmount();

  await clock.advance(5000);
  ui = await mount($, "terminal", 40);
  text = drawnText(await ui.drawn());
  expect(text).toContain("K1");
  expect(text).toContain("wip state failed: wip state --json did not print JSON");
  await ui.unmount();

  await clock.advance(5000);
  ui = await mount($, "terminal", 40);
  text = drawnText(await ui.drawn());
  expect(text).toContain("K2");
  expect(text).not.toContain("K1");
  expect(text).not.toContain("wip state failed");
});

test("an envelope that breaks the contract is a failure, never invented rows", async ($, on) => {
  const w = world();
  bottom(on, w);
  mock.clock(on);
  const cases: [TJson, string][] = [
    [
      { ok: false, data: { items: [], board: { flows: [] } } },
      "the JSON is not a successful wip envelope",
    ],
    [{ ok: true, data: { board: { flows: [] } } }, "data.items is not an array"],
    [{ ok: true, data: { items: [] } }, "data.board.flows is not an array"],
  ];
  for (const [body, message] of cases) {
    w.reply = async () => ({ exitCode: 0, stdout: JSON.stringify(body), stderr: "" });
    await start($, w);
    const ui = await mount($, "terminal", 40);
    const tree = await ui.drawn();
    expect(drawnText(tree)).toContain(`wip state failed: ${message}`);
    expect(textNodes(tree).some((n) => drawnText(n).includes("K"))).toBe(false);
    await ui.unmount();
  }
});

test("a non-zero exit with empty stderr falls back to stdout, and a rejection to the timeout message", async ($, on) => {
  let mode: "exit" | "reject" = "exit";
  const w = world({
    reply: async () => {
      if (mode === "reject") throw new Error("process run timed out after 4000 ms");
      return { exitCode: 2, stdout: "usage: wip state", stderr: "  " };
    },
  });
  bottom(on, w);
  const clock = mock.clock(on);
  await start($, w);
  let ui = await mount($, "terminal", 40);
  expect(drawnText(await ui.drawn())).toContain("wip state failed: usage: wip state");
  await ui.unmount();

  mode = "reject";
  await clock.advance(5000);
  ui = await mount($, "terminal", 40);
  expect(drawnText(await ui.drawn())).toContain("process run timed out after 4000 ms");
});

test("rows: first phase at 0, last at the right edge, one phase at 0, unknown and stageless fallbacks", async ($, on) => {
  const flows = [
    flow(
      "development",
      ["intake", "plan", "execute", "done"],
      [
        column("stage:todo", ["intake"], 1),
        column("stage:doing", ["plan", "execute"], 0.63),
        column("stage:closed", ["done"], 0.25),
      ],
    ),
    flow("solo", ["only"], [column("stage:only", ["only"], 1)]),
    {
      name: "plain",
      source: "file",
      phases: ["todo", "later"],
      columns: [column("phase:todo", ["todo"], null), column("phase:later", ["later"], null)],
    },
  ];
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson(
        [
          { id: "K1", flow: "development", phase: "intake" },
          { id: "K2", flow: "development", phase: "done" },
          { id: "K3", flow: "solo", phase: "only" },
          { id: "K4", flow: "plain", phase: "todo" },
          { id: "K5", flow: "development", phase: "ghost" },
        ],
        flows,
      ),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const ui = await mount($, "terminal", 20);
  const tree = await ui.drawn();

  expect(drawnText(rowText(tree, "K1") as INode)).toBe("K1 intake");
  expect(drawnText(rowText(tree, "K2") as INode)).toBe(`${" ".repeat(13)}K2 done`);
  expect(drawnText(rowText(tree, "K3") as INode)).toBe("K3 only");
  expect(drawnText(rowText(tree, "K4") as INode)).toBe("K4 todo");
  const unknown = drawnText(rowText(tree, "K5") as INode);
  expect(unknown).toBe("! K5 ghost");
  const k5 = rowSpans(tree, "K5");
  expect(styleOf(k5.outer).color).toBeUndefined();
  expect(styleOf(k5.name).color).toBeUndefined();
  expect(drawnText(k5.name)).toBe("! K5");
  expect(drawnText(k5.phase)).toBe(" ghost");
  expect(styleOf(k5.phase)).toMatchObject({ dimColor: true });
  const k4 = rowSpans(tree, "K4");
  expect(styleOf(k4.name).color).toBeUndefined();
  expect(styleOf(k4.name).backgroundColor).toBeUndefined();
  expect(styleOf(k4.phase)).toMatchObject({ dimColor: true });
});

test("labels are truncated inside bodyColumns and the offset is recomputed for another width", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "execute" }]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);

  const wide = await mount($, "terminal", 20);
  const wideRow = rowText(await wide.drawn(), "K1") as INode;
  // execute is index 2 of 4: ratio 2/3 of the room the label leaves.
  const offset = Math.round((2 / 3) * (20 - "K1 execute".length));
  expect(drawnText(wideRow)).toBe(`${" ".repeat(offset)}K1 execute`);
  await wide.unmount();

  const narrow = await mount($, "terminal", 8);
  const narrowRow = rowText(await narrow.drawn(), "K1") as INode;
  expect(drawnText(narrowRow)).toBe("K1 exec…");
  expect(drawnText(narrowRow).length).toBeLessThanOrEqual(8);
});

test("desktop with bodyColumns 0 draws at the pane width; a narrow positive width still truncates", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([
        { id: "K1", flow: "development", phase: "plan" },
        { id: "K2", flow: "development", phase: "execute" },
      ]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);

  const zero = await mount($, "desktop", 0);
  const zeroTree = await zero.drawn();
  expect(drawnText(zeroTree)).toContain("K1 plan");
  expect(drawnText(rowText(zeroTree, "K2") as INode)).toContain("K2 execute");
  expect(drawnText(zeroTree)).not.toBe("…");
  await zero.unmount();

  const narrow = await mount($, "desktop", 8);
  const narrowRow = rowText(await narrow.drawn(), "K2") as INode;
  expect(drawnText(narrowRow)).toBe("K2 exec…");
  expect(drawnText(narrowRow).length).toBeLessThanOrEqual(8);
  await narrow.unmount();
});

test("a running agent prefixes the row with ▶, or ▶ N for two or more, hidden at a gate", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([
        { id: "K1", flow: "development", phase: "intake", agents: [{ agent: "thinker" }] },
        {
          id: "K2",
          flow: "development",
          phase: "intake",
          agents: [{ agent: "thinker" }, { agent: "coder" }],
        },
        {
          id: "K3",
          flow: "development",
          phase: "intake",
          agents: [{ agent: "a" }, { agent: "b" }, { agent: "c" }],
        },
        {
          id: "K4",
          flow: "development",
          phase: "intake",
          alias: "My task",
          agents: [{ agent: "thinker" }],
        },
        {
          id: "K5",
          flow: "development",
          phase: "intake",
          alias: "Two tasks",
          agents: [{ agent: "a" }, { agent: "b" }],
        },
        {
          id: "K6",
          flow: "development",
          phase: "intake",
          agents: [{ agent: "thinker" }],
          open_gates: [{ question: "Approve?", opened_at: "2026-01-01T00:00:00Z" }],
        },
        { id: "K7", flow: "development", phase: "intake" },
      ]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const tree = await (await mount($, "terminal", 40)).drawn();
  const k1 = rowSpans(tree, "K1");
  expect(drawnText(k1.name)).toBe("▶ K1");
  expect(drawnText(k1.name)).toMatch(/^▶ [^\d]/);
  expect(drawnText(k1.outer)).toContain("▶ K1 intake");
  expect(drawnText(rowSpans(tree, "K2").name)).toBe("▶ 2 K2");
  expect(drawnText(rowSpans(tree, "K3").name)).toBe("▶ 3 K3");
  expect(drawnText(rowSpans(tree, "My task").name)).toBe("▶ My task");
  expect(drawnText(rowSpans(tree, "Two tasks").name)).toBe("▶ 2 Two tasks");
  const gate = rowSpans(tree, "K6");
  expect(drawnText(gate.name)).toBe("K6");
  expect(drawnText(gate.outer)).not.toContain("▶");
  const plain = rowSpans(tree, "K7");
  expect(drawnText(plain.name)).toBe("K7");
  expect(drawnText(plain.outer)).not.toContain("▶");
});

test("a narrow row keeps the ▶ prefix before truncating the id", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([
        { id: "K1", flow: "development", phase: "execute", agents: [{ agent: "thinker" }] },
      ]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const tree = await (await mount($, "terminal", 10)).drawn();
  const k1 = rowSpans(tree, "K1");
  expect(drawnText(k1.outer)).toBe("▶ K1 exec…");
  expect(drawnText(k1.name)).toBe("▶ K1");
});

test("attention paints the solid stage colour in the dark scheme; a normal row uses the flow tone at full opacity", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([
        { id: "K1", flow: "development", phase: "plan", attention: true },
        { id: "K2", flow: "development", phase: "execute" },
      ]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);

  const tree = await (await mount($, "terminal", 40)).drawn();
  const k1 = rowSpans(tree, "K1");
  const k2 = rowSpans(tree, "K2");
  expect(styleOf(k1.name)).toMatchObject({
    backgroundColor: "#223051",
    color: "#FFFFFF",
  });
  expect(styleOf(k1.outer).color).toBeUndefined();
  expect(styleOf(k1.outer).backgroundColor).toBeUndefined();
  expect(styleOf(k1.phase)).toMatchObject({ dimColor: true });
  expect(styleOf(k1.phase).color).toBeUndefined();
  expect(styleOf(k1.phase).backgroundColor).toBeUndefined();
  expect(styleOf(k2.name)).toMatchObject({ color: "rgb(37, 99, 235)" });
  expect(styleOf(k2.name).backgroundColor).toBeUndefined();
  expect(styleOf(k2.name).underline).toBeUndefined();
  expect(styleOf(k2.phase)).toMatchObject({ dimColor: true });
  expect(styleOf(k2.phase).color).toBeUndefined();
  expect(styleOf(k2.phase).backgroundColor).toBeUndefined();
});

test(
  "the light scheme paints the attention background and every row uses the flow tone",
  { options: { colorScheme: "light" } },
  async ($, on) => {
    const w = world({
      reply: async () => ({
        exitCode: 0,
        stdout: stateJson([
          { id: "L1", flow: "development", phase: "plan", attention: true },
          { id: "L2", flow: "development", phase: "execute" },
        ]),
        stderr: "",
      }),
    });
    bottom(on, w);
    mock.clock(on);
    await start($, w);

    const tree = await (await mount($, "terminal", 40)).drawn();
    const l1 = rowSpans(tree, "L1");
    const l2 = rowSpans(tree, "L2");
    expect(styleOf(l1.name)).toMatchObject({
      backgroundColor: "#2563EB",
      color: "#FFFFFF",
    });
    expect(styleOf(l1.phase)).toMatchObject({ dimColor: true });
    expect(styleOf(l1.phase).color).toBeUndefined();
    expect(styleOf(l1.phase).backgroundColor).toBeUndefined();
    expect(styleOf(l2.name)).toMatchObject({ color: "rgb(37, 99, 235)" });
    expect(styleOf(l2.phase)).toMatchObject({ dimColor: true });
    expect(styleOf(l2.phase).color).toBeUndefined();
    expect(styleOf(l2.phase).backgroundColor).toBeUndefined();
  },
);

test("a late phase is not dimmed: the row paints the flow tone at full opacity", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "done" }]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);

  const tree = await (await mount($, "terminal", 40)).drawn();
  const k1 = rowSpans(tree, "K1");
  expect(styleOf(k1.name)).toMatchObject({ color: "rgb(37, 99, 235)" });
  expect(styleOf(k1.name).backgroundColor).toBeUndefined();
  expect(styleOf(k1.phase)).toMatchObject({ dimColor: true });
  expect(styleOf(k1.phase).color).toBeUndefined();
});

test("a flow with its own colour paints that tone at full opacity", async ($, on) => {
  const custom = column("stage:doing", ["intake", "plan", "execute", "done"], 0.25);
  custom.color = "rgba(168, 85, 247, 0.25)";
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson(
        [{ id: "K1", flow: "development", phase: "execute" }],
        [flow("development", ["intake", "plan", "execute", "done"], [custom])],
      ),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);

  const tree = await (await mount($, "terminal", 40)).drawn();
  const k1 = rowSpans(tree, "K1");
  expect(styleOf(k1.name).color).toBe("rgb(168, 85, 247)");
  expect(styleOf(k1.phase)).toMatchObject({ dimColor: true });
  expect(styleOf(k1.phase).color).toBeUndefined();
});

test("a stageless phase with attention uses the dark amber fallback", async ($, on) => {
  const flows = [
    {
      name: "plain",
      source: "file",
      phases: ["todo"],
      columns: [column("phase:todo", ["todo"], null)],
    },
  ];
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "A1", flow: "plain", phase: "todo", attention: true }], flows),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const tree = await (await mount($, "terminal", 20)).drawn();
  const row = rowSpans(tree, "A1");
  expect(styleOf(row.name).backgroundColor).toBe("#352612");
  expect(styleOf(row.name).color).toBe("#FFFFFF");
  expect(styleOf(row.phase)).toMatchObject({ dimColor: true });
  expect(styleOf(row.phase).color).toBeUndefined();
  expect(styleOf(row.phase).backgroundColor).toBeUndefined();
});

test(
  "a stageless phase with attention uses the light amber fallback",
  { options: { colorScheme: "light" } },
  async ($, on) => {
    const flows = [
      {
        name: "plain",
        source: "file",
        phases: ["todo"],
        columns: [column("phase:todo", ["todo"], null)],
      },
    ];
    const w = world({
      reply: async () => ({
        exitCode: 0,
        stdout: stateJson([{ id: "A1", flow: "plain", phase: "todo", attention: true }], flows),
        stderr: "",
      }),
    });
    bottom(on, w);
    mock.clock(on);
    await start($, w);
    const tree = await (await mount($, "terminal", 20)).drawn();
    const row = rowSpans(tree, "A1");
    expect(styleOf(row.name).backgroundColor).toBe("#FFF1D6");
    expect(styleOf(row.name).color).toBe("#111111");
    expect(styleOf(row.phase)).toMatchObject({ dimColor: true });
    expect(styleOf(row.phase).color).toBeUndefined();
    expect(styleOf(row.phase).backgroundColor).toBeUndefined();
  },
);

test("an item alias is shown instead of the id, trimmed; an empty or absent alias falls back to the id", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([
        { id: "K1", flow: "development", phase: "intake", alias: "  My task  " },
        { id: "K2", flow: "development", phase: "intake", alias: "" },
        { id: "K3", flow: "development", phase: "intake", alias: "   " },
        { id: "K4", flow: "development", phase: "intake" },
      ]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const tree = await (await mount($, "terminal", 40)).drawn();
  expect(drawnText(rowText(tree, "My task") as INode)).toBe("My task intake");
  const k1 = rowSpans(tree, "My task");
  expect(drawnText(k1.name)).toBe("My task");
  expect(drawnText(k1.phase)).toBe(" intake");
  expect(drawnText(tree)).not.toContain("K1");
  expect(drawnText(rowText(tree, "K2") as INode)).toBe("K2 intake");
  expect(drawnText(rowText(tree, "K3") as INode)).toBe("K3 intake");
  expect(drawnText(rowText(tree, "K4") as INode)).toBe("K4 intake");
});

test("an alias row keeps the real id in its link and splits the visible label into name and phase", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "execute", alias: "Long title" }]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);

  const wide = await mount($, "terminal", 40);
  const tree = await wide.drawn();
  const link = await wide.find({ type: "Link" });
  expect(link?.props.href).toBe("http://localhost:33333/?item=development%2FK1");
  expect(link?.text).toContain("Long title execute");
  const spans = rowSpans(tree, "Long title");
  const full = "Long title execute";
  const offset = Math.round((2 / 3) * (40 - full.length));
  expect(drawnText(spans.name)).toBe(`${" ".repeat(offset)}Long title`);
  expect(drawnText(spans.phase)).toBe(" execute");
  await wide.unmount();

  const narrow = await mount($, "terminal", 8);
  const narrowTree = await narrow.drawn();
  expect(drawnText(rowText(narrowTree, "Long") as INode)).toBe("Long ti…");
  const narrowSpans = rowSpans(narrowTree, "Long");
  expect(drawnText(narrowSpans.name)).toBe("Long ti…");
  expect(drawnText(narrowSpans.phase)).toBe("");
  expect(drawnText(narrowSpans.outer)).toHaveLength(8);
  await narrow.unmount();
});

test("an alias with attention gets the solid background on the name while the phase stays dim", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([
        { id: "K1", flow: "development", phase: "plan", alias: "My task", attention: true },
      ]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const tree = await (await mount($, "terminal", 40)).drawn();
  const spans = rowSpans(tree, "My task");
  expect(drawnText(spans.outer)).toContain("My task plan");
  expect(styleOf(spans.name)).toMatchObject({
    backgroundColor: "#223051",
    color: "#FFFFFF",
  });
  expect(styleOf(spans.phase)).toMatchObject({ dimColor: true });
  expect(styleOf(spans.phase).color).toBeUndefined();
  expect(styleOf(spans.phase).backgroundColor).toBeUndefined();
});

test("the flow filters sit last, right-aligned, dim and one column apart", async ($, on) => {
  const flows = [flow("development", ["intake", "done"]), flow("tasks", ["intake", "done"])];
  const items = [
    { id: "K1", flow: "development", phase: "intake" },
    { id: "T1", flow: "tasks", phase: "intake" },
  ];
  const w = world({
    reply: async () => ({ exitCode: 0, stdout: stateJson(items, flows), stderr: "" }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const ui = await mount($, "terminal", 40);

  const filters = await ui.find({ type: "Box", key: "filters" });
  expect(filters?.props).toMatchObject({
    flexDirection: "row",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    columnGap: 1,
    width: 40,
  });

  const buttons = await ui.findAll({ type: "Button" });
  expect(buttons).toHaveLength(2);
  expect(buttons.map((button) => button.key)).toEqual(["filter:development", "filter:tasks"]);
  expect(buttons.map((button) => button.text)).toEqual([`${SHOWN} development`, `${SHOWN} tasks`]);
  // The accessible name says what a press does; the mark alone is decoration.
  expect(buttons.map((button) => button.props.label)).toEqual(["Hide development", "Hide tasks"]);
  for (const button of buttons) {
    expect(button.props.plain).toBe(true);
  }
  // A shown flow: a green fisheye and a separate dim name.
  for (const [index, flowName] of ["development", "tasks"].entries()) {
    const { mark, name } = filterParts(buttons[index], flowName);
    expect(mark?.children).toEqual([SHOWN]);
    expect(mark?.props.color).toBe("green");
    expect(name?.props.dimColor).toBe(true);
  }

  // The row's only children are the two Buttons: the one-column gap is layout, not a Text between them.
  const rows =
    filters?.children.filter((child) => typeof child === "object" && child !== null) ?? [];
  expect(rows.map((child) => (child as INode).type)).toEqual(["Button", "Button"]);

  // The row is the last thing in the tree: the buttons come after every item row.
  const text = drawnText(await ui.drawn());
  expect(text.indexOf(`${SHOWN} development`)).toBeGreaterThan(text.lastIndexOf("K1"));
  expect(text.indexOf(`${SHOWN} tasks`)).toBeGreaterThan(text.lastIndexOf("T1"));
});

test("the board prints no flow titles and a flow with no items is only its button", async ($, on) => {
  const flows = [flow("development", ["intake", "done"]), flow("tasks", ["intake", "done"])];
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "intake" }], flows),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const ui = await mount($, "terminal", 40);

  const tree = await ui.drawn();
  expect(drawnText(tree)).toContain("K1");
  expect(drawnText(tree)).toContain(`${SHOWN} tasks`);
  expect(drawnText(tree)).not.toContain("No open items.");
  const titles = textNodes(tree).map((node) => drawnText(node));
  expect(titles).not.toContain("development");
  expect(titles).not.toContain("tasks");

  // Hiding the empty flow keeps the board's one item and draws no extra row for it.
  await ui.press({ key: "filter:tasks" });
  expect((await ui.find({ type: "Button", key: "filter:tasks" }))?.text).toBe(`${HIDDEN} tasks`);
  expect(drawnText(await ui.drawn())).toContain("K1");
  await ui.unmount();

  // No items at all: `No open items.` appears once, above the button row.
  w.reply = async () => ({ exitCode: 0, stdout: stateJson(), stderr: "" });
  w.root = "/projects/empty";
  await start($, w);
  const empty = await mount($, "terminal", 40);
  const text = drawnText(await empty.drawn());
  expect(text.split("No open items.")).toHaveLength(2);
  expect(text.indexOf("No open items.")).toBeLessThan(text.indexOf(`${SHOWN} development`));
});

test("every flow is visible by default; a toggle hides its items and persists per project root", async ($, on) => {
  const flows = [flow("development", ["intake", "done"]), flow("tasks", ["intake", "done"])];
  const items = [
    { id: "K1", flow: "development", phase: "intake" },
    { id: "T1", flow: "tasks", phase: "intake" },
  ];
  const w = world({
    reply: async () => ({ exitCode: 0, stdout: stateJson(items, flows), stderr: "" }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const ui = await mount($, "terminal", 40);
  let tree = await ui.drawn();
  expect(drawnText(tree)).toContain("K1");
  expect(drawnText(tree)).toContain("T1");
  expect((await ui.find({ type: "Button", key: "filter:development" }))?.text).toBe(
    `${SHOWN} development`,
  );

  await ui.press({ key: "filter:development" });
  tree = await ui.drawn();
  expect(drawnText(tree)).not.toContain("K1");
  expect(drawnText(tree)).toContain("T1");
  const hiddenButton = await ui.find({ type: "Button", key: "filter:development" });
  expect(hiddenButton?.text).toBe(`${HIDDEN} development`);
  // A hidden flow: a red crossed circle, the dim name unchanged, and the name of the action.
  const hiddenParts = filterParts(hiddenButton, "development");
  expect(hiddenParts.mark?.children).toEqual([HIDDEN]);
  expect(hiddenParts.mark?.props.color).toBe("red");
  expect(hiddenParts.name?.props.dimColor).toBe(true);
  expect(hiddenButton?.props.label).toBe("Show development");
  expect(w.store["hidden-flows-v1"]).toEqual({ [ROOT]: ["development"] });
  await ui.unmount();

  // Another project root reads its own list: the first root's hidden flow does not follow it.
  w.root = "/projects/other";
  await start($, w);
  const other = await mount($, "terminal", 40);
  expect((await other.find({ type: "Button", key: "filter:development" }))?.text).toBe(
    `${SHOWN} development`,
  );
  expect(drawnText(await other.drawn())).toContain("K1");

  await other.press({ key: "filter:tasks" });
  expect(w.store["hidden-flows-v1"]).toEqual({
    [ROOT]: ["development"],
    "/projects/other": ["tasks"],
  });
  await other.unmount();
});

test("an invalid stored filter list reads as none; hiding every flow shows how to bring them back", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "intake" }]),
      stderr: "",
    }),
    store: { "hidden-flows-v1": { [ROOT]: "nope" } },
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const ui = await mount($, "terminal", 40);
  expect(drawnText(await ui.drawn())).toContain("K1");

  await ui.press({ key: "filter:development" });
  const tree = await ui.drawn();
  expect(drawnText(tree)).toContain("All flows are hidden; press one below to show it.");
  expect(w.store["hidden-flows-v1"]).toEqual({ [ROOT]: ["development"] });
});

test("an item links to the wip web with the exact href", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "kanban-mod", flow: "development", phase: "plan" }]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const ui = await mount($, "terminal", 40);
  const link = await ui.find({ type: "Link" });
  expect(link?.props.href).toBe("http://localhost:33333/?item=development%2Fkanban-mod");
  expect(link?.text).toContain("kanban-mod plan");
});

test("a linked row keeps the row's colours: the Link wraps the outer Text and paints none itself", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([
        { id: "K1", flow: "development", phase: "execute" },
        { id: "K2", flow: "development", phase: "plan", attention: true },
      ]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const tree = await (await mount($, "terminal", 40)).drawn();
  const links = nodes(tree).filter((n) => n.type === "Link");
  expect(links).toHaveLength(3);

  const normal = links.find((n) => drawnText(n).includes("K1")) as INode;
  expect(normal.children).toHaveLength(1);
  const normalOuter = nodes(normal.children)[0] as INode;
  expect(normalOuter.type).toBe("Text");
  expect(drawnText(normalOuter)).toContain("K1 execute");
  // The colours live on the nested name Text; the Link and the outer Text carry none of their own.
  expect(styleOf(normal).color).toBeUndefined();
  expect(styleOf(normal).backgroundColor).toBeUndefined();
  expect(styleOf(normalOuter).color).toBeUndefined();
  expect(styleOf(normalOuter).backgroundColor).toBeUndefined();
  const normalSpans = nodes(normalOuter.children).filter((n) => n.type === "Text");
  expect(normalSpans).toHaveLength(2);
  expect(drawnText(normalSpans[0]).endsWith("K1")).toBe(true);
  expect(drawnText(normalSpans[1])).toBe(" execute");
  expect(styleOf(normalSpans[0])).toMatchObject({ color: "rgb(37, 99, 235)" });
  expect(styleOf(normalSpans[1])).toMatchObject({ dimColor: true });
  expect(styleOf(normalSpans[1]).color).toBeUndefined();
  expect(styleOf(normalSpans[1]).backgroundColor).toBeUndefined();

  const attention = links.find((n) => drawnText(n).includes("K2 plan")) as INode;
  const attentionOuter = nodes(attention.children)[0] as INode;
  expect(attentionOuter.type).toBe("Text");
  expect(drawnText(attentionOuter)).toContain("K2 plan");
  const attentionSpans = nodes(attentionOuter.children).filter((n) => n.type === "Text");
  expect(attentionSpans).toHaveLength(2);
  expect(styleOf(attentionSpans[0])).toMatchObject({
    backgroundColor: "#223051",
    color: "#FFFFFF",
  });
  expect(styleOf(attentionSpans[1])).toMatchObject({ dimColor: true });
  expect(styleOf(attentionSpans[1]).color).toBeUndefined();
  expect(styleOf(attentionSpans[1]).backgroundColor).toBeUndefined();
});

test(
  "another webUrl keeps its host and replaces path, query and hash",
  { options: { webUrl: "https://wip.example.com/base?x=1#frag" } },
  async ($, on) => {
    const w = world({
      reply: async () => ({
        exitCode: 0,
        stdout: stateJson([{ id: "a b", flow: "development", phase: "plan" }]),
        stderr: "",
      }),
    });
    bottom(on, w);
    mock.clock(on);
    await start($, w);
    const link = await (await mount($, "terminal", 40)).find({ type: "Link" });
    expect(link?.props.href).toBe("https://wip.example.com/?item=development%2Fa+b");
  },
);

test(
  "an invalid webUrl leaves the IDs as text and says why",
  { options: { webUrl: "ftp://nope" } },
  async ($, on) => {
    const w = world({
      reply: async () => ({
        exitCode: 0,
        stdout: stateJson([{ id: "K1", flow: "development", phase: "plan" }]),
        stderr: "",
      }),
    });
    bottom(on, w);
    mock.clock(on);
    await start($, w);
    const ui = await mount($, "terminal", 40);
    expect(await ui.find({ type: "Link" })).toBeUndefined();
    expect(drawnText(await ui.drawn())).toContain(
      "webUrl is not a valid http(s) URL; items are not links.",
    );
    expect(drawnText(await ui.drawn())).toContain("K1 plan");
  },
);

test("a running wip web wins over webUrl: rows link to its LAN URL", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "kanban-mod", flow: "development", phase: "plan" }]),
      stderr: "",
    }),
    status: async () => running(34002),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const ui = await mount($, "terminal", 40);
  const link = await ui.find({ type: "Link" });
  expect(link?.props.href).toBe("http://192.168.1.59:34002/?item=development%2Fkanban-mod");
});

test("a server without a LAN address links to its Local URL", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "plan" }]),
      stderr: "",
    }),
    status: async () => running(34002, null),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  const link = await (await mount($, "terminal", 40)).find({ type: "Link" });
  expect(link?.props.href).toBe("http://localhost:34002/?item=development%2FK1");
});

test("the desktop app and the VS Code extension link with the Local URL; the terminal takes the LAN one", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "plan" }]),
      stderr: "",
    }),
    // Both URLs: the LAN one is the terminal's pick and the Local one the desktop app's.
    status: async () => running(34002),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);

  for (const surface of ["desktop", "vscode"] as const) {
    const ui = await mount($, surface, 40);
    expect((await ui.find({ type: "Link" }))?.props.href).toBe(
      "http://localhost:34002/?item=development%2FK1",
    );
    await ui.unmount();
  }

  const terminal = await mount($, "terminal", 40);
  expect((await terminal.find({ type: "Link" }))?.props.href).toBe(
    "http://192.168.1.59:34002/?item=development%2FK1",
  );
});

test(
  "with no live server every surface falls back to the configured webUrl",
  { options: { webUrl: "https://wip.example.com/" } },
  async ($, on) => {
    const w = world({
      reply: async () => ({
        exitCode: 0,
        stdout: stateJson([{ id: "K1", flow: "development", phase: "plan" }]),
        stderr: "",
      }),
    });
    bottom(on, w);
    mock.clock(on);
    await start($, w);

    for (const surface of ["terminal", "desktop", "vscode"] as const) {
      const ui = await mount($, surface, 40);
      expect((await ui.find({ type: "Link" }))?.props.href).toBe(
        "https://wip.example.com/?item=development%2FK1",
      );
      await ui.unmount();
    }
  },
);

test(
  "a custom webUrl is only the fallback: a running server's LAN URL wins, no server leaves its host",
  { options: { webUrl: "https://wip.example.com/" } },
  async ($, on) => {
    const w = world({
      reply: async () => ({
        exitCode: 0,
        stdout: stateJson([{ id: "kanban-mod", flow: "development", phase: "plan" }]),
        stderr: "",
      }),
      status: async () => running(34002),
    });
    bottom(on, w);
    mock.clock(on);
    await start($, w);
    const live = await mount($, "terminal", 40);
    expect((await live.find({ type: "Link" }))?.props.href).toBe(
      "http://192.168.1.59:34002/?item=development%2Fkanban-mod",
    );
    await live.unmount();

    w.status = async () => ({
      exitCode: 1,
      stdout: "",
      stderr: "wip web is not running for /projects/demo",
    });
    await start($, w);
    const fallback = await mount($, "terminal", 40);
    expect((await fallback.find({ type: "Link" }))?.props.href).toBe(
      "https://wip.example.com/?item=development%2Fkanban-mod",
    );
  },
);

test("the link follows a server restart: the next poll after 15 s takes the new port", async ($, on) => {
  let port = 34002;
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "plan" }]),
      stderr: "",
    }),
    status: async () => running(port),
  });
  bottom(on, w);
  const clock = mock.clock(on);
  await start($, w);
  const first = await mount($, "terminal", 40);
  expect((await first.find({ type: "Link" }))?.props.href).toBe(
    "http://192.168.1.59:34002/?item=development%2FK1",
  );
  await first.unmount();

  port = 34003;
  await clock.advance(15000);
  const second = await mount($, "terminal", 40);
  expect((await second.find({ type: "Link" }))?.props.href).toBe(
    "http://192.168.1.59:34003/?item=development%2FK1",
  );
});

test("a failed web status keeps the rows, links to the fallback and shows no error", async ($, on) => {
  const w = world({
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "plan" }]),
      stderr: "",
    }),
  });
  bottom(on, w);
  mock.clock(on);
  const cases: (() => Promise<IRunReply>)[] = [
    async () => ({ exitCode: 2, stdout: "usage: wip web status", stderr: "" }),
    async () => {
      throw new Error("process run timed out after 4000 ms");
    },
    async () => ({ exitCode: 0, stdout: "not json", stderr: "" }),
  ];
  for (const status of cases) {
    w.status = status;
    await start($, w);
    const ui = await mount($, "terminal", 40);
    const tree = await ui.drawn();
    expect((await ui.find({ type: "Link" }))?.props.href).toBe(
      "http://localhost:33333/?item=development%2FK1",
    );
    expect(drawnText(tree)).toContain("K1 plan");
    expect(drawnText(tree)).not.toContain("wip state failed");
    expect(drawnText(tree)).not.toContain("webUrl is not a valid");
    await ui.unmount();
  }
});

test("wip web status uses the same resolved wip_bin as wip state", async ($, on) => {
  const w = world({
    config: JSON.stringify({ wip_bin: "/opt/wip/bin/wip" }),
    reply: async () => ({
      exitCode: 0,
      stdout: stateJson([{ id: "K1", flow: "development", phase: "plan" }]),
      stderr: "",
    }),
    status: async () => running(34002),
  });
  bottom(on, w);
  mock.clock(on);
  await start($, w);
  expect(w.calls.map((call) => call.argv)).toEqual([
    ["/opt/wip/bin/wip", "state", "--json"],
    ["/opt/wip/bin/wip", "web", "status", "--json"],
  ]);
});

test("no items says so, and the tree validates in dock and inline on terminal and desktop", async ($, on) => {
  const w = world();
  bottom(on, w);
  mock.clock(on);
  await start($, w);

  for (const surface of ["terminal", "desktop"] as const) {
    for (const placement of ["dock", "inline"] as const) {
      const ui = await mount($, surface, 40, placement);
      const tree = await ui.drawn();
      const text = drawnText(tree);
      expect(text).toContain("No open items.");
      expect(text).toContain(`${SHOWN} development`);
      expect(text.indexOf("No open items.")).toBeLessThan(text.indexOf(`${SHOWN} development`));
      expect(textNodes(tree).map((node) => drawnText(node))).not.toContain("development");
      expect(tree).toBeDefined();
      await ui.unmount();
    }
  }
});

test("Your turn groups by item, decisions first, and links overflow", async ($, on) => {
  const item = { flow: "development", phase: "plan", attention: true, next: "Check PR" };
  const items = [
    { ...item, id: "Z", open_gates: [{ question: "Approve?", opened_at: "2026-01-02" }] },
    { ...item, id: "Y", open_gates: [{ question: "", opened_at: "2026-01-01" }] },
    ...["D", "C", "B", "A"].map((id) => ({ ...item, id })),
    { ...item, id: "X", attention: false },
  ];
  const w = world({ reply: async () => ({ exitCode: 0, stdout: stateJson(items), stderr: "" }) });
  bottom(on, w);
  const clock = mock.clock(on);
  await start($, w);
  const ui = await mount($, "terminal", 40);
  const tree = await ui.drawn();
  const links = nodes(tree).filter((n) => n.type === "Link");
  expect(links.slice(0, 6).map((n) => drawnText(n).split(" ").slice(0, 2).join(" "))).toEqual([
    "? Y",
    "? Z",
    "> A",
    "> B",
    "> C",
    "+1 more",
  ]);
  const heading = rowText(tree, "Your turn");
  expect(styleOf(heading).dimColor).toBe(true);
  expect(styleOf(heading).bold).toBeUndefined();
  const [, question, id, detail] = textNodes(links[1]);
  expect(drawnText(question)).toBe("?");
  expect(styleOf(question).color).toBe("yellow");
  expect(drawnText(id)).toBe(" Z");
  expect(styleOf(id).color).toBeUndefined();
  expect(drawnText(detail)).toMatch(/Approve\? \d+[hm]$/);
  expect(styleOf(detail).color).toBe("#BFC5CE");
  const [, action, alias, next] = textNodes(links[2]);
  expect(drawnText(action)).toBe(">");
  expect(styleOf(action).color).toBe("blue");
  expect(styleOf(alias).color).toBeUndefined();
  expect(styleOf(next).color).toBe("#BFC5CE");
  expect(drawnText(links[0])).toContain("Review open gate");
  expect(drawnText(links[1])).toContain("Approve?");
  expect(drawnText(links[2])).toContain("Check PR");
  expect(links[5]?.props.href).toContain("/#env");
  expect(drawnText(tree)).toContain(`+1 more${"─".repeat(40)}${drawnText(links[6])}`);
  await ui.press({ key: "turn:Decision" });
  await clock.advance(5000);
  const actionsOnly = await ui.drawn();
  expect(drawnText(actionsOnly)).toContain("Your turn · 4");
  expect(drawnText(actionsOnly)).not.toContain("Approve?");
  expect(drawnText(actionsOnly)).toContain("> D Check PR");
  expect(styleOf(rowText(actionsOnly, "? Decision")).strikethrough).toBe(true);
  await ui.press({ key: "turn:Action" });
  const neither = await ui.drawn();
  expect(drawnText(neither)).toContain("Your turn · 0");
  expect(drawnText(neither)).not.toContain("Check PR");
  expect(drawnText(neither)).not.toContain("+1 more");
  expect(drawnText(neither)).toContain("Z plan");
  expect(styleOf(rowText(neither, "> Action")).strikethrough).toBe(true);
  await ui.press({ key: "turn:Decision" });
  expect(drawnText(await ui.drawn())).toContain("Your turn · 2");
  await ui.press({ key: "turn:Action" });
  expect(drawnText(await ui.drawn())).toContain("+1 more");
  await ui.press({ key: "filter:development" });
  expect(drawnText(await ui.drawn())).not.toContain("Your turn");
  expect(drawnText(await ui.drawn())).not.toContain("─");
  await ui.press({ key: "filter:development" });
  await ui.unmount();
  const narrow = await mount($, "terminal", 12);
  const narrowTree = await narrow.drawn();
  expect(drawnText(narrowTree).match(/─+/g)).toEqual(["─".repeat(12)]);
  const clipped = nodes(narrowTree).filter((n) => n.type === "Link");
  expect(clipped.every((n) => drawnText(n).length <= 12)).toBe(true);
  await narrow.unmount();
});
