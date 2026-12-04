import { createHash } from "node:crypto";
import { parseYaml } from "../yaml.ts";

export const PHASE_KINDS = ["work", "wait", "terminal"] as const;
export const GATES = ["ask", "auto", "none"] as const;
export const WAITING_DEFAULTS = ["agent", "user", "external", "none"] as const;
export const WRITES = ["artifacts", "project"] as const;
export const FIELD_TYPES = ["string", "int", "list", "ts", "enum"] as const;
export const RUNS = ["coordinator"] as const;
/** Keys only a phase with `runs: coordinator` may carry. */
export const COORDINATOR_KEYS = ["skill", "allow", "write_paths", "bash"] as const;
/** Tools the runtime denies to the coordinator: no phase can grant them. */
export const DENIED_TOOLS = ["Write", "Edit", "NotebookEdit"];

export type TPhaseKind = (typeof PHASE_KINDS)[number];
export type TGate = (typeof GATES)[number];
export type TWaitingDefault = (typeof WAITING_DEFAULTS)[number];
export type TWrites = (typeof WRITES)[number];
export type TFieldType = (typeof FIELD_TYPES)[number];

export interface IPhase {
  name: string;
  kind: TPhaseKind;
  gate: TGate;
  next: string[];
  waitingDefault: TWaitingDefault;
  stage: string | null;
  agent: string | null;
  writes: TWrites;
  /** Reachable from any non-terminal phase with a plain `wip phase`. */
  fromAny: boolean;
  /**
   * `runs: coordinator`: the coordinator runs `skill` itself, bounded by what the phase declares.
   * Absent when the phase does not declare it: read it as `phase.coordinator ?? null`.
   */
  coordinator?: ICoordinatorRun | null;
}

/** What a `runs: coordinator` phase lets the coordinator do; instructions, not runtime permissions. */
export interface ICoordinatorRun {
  skill: string;
  /** Tool → the names it may be used with (an empty list: any use the skill names). */
  allow: Record<string, string[]>;
  /** Paths relative to the project, or under `~/.cache/`, where it may write by a Bash redirect or heredoc. */
  writePaths: string[];
  /** Commands it may run by Bash besides `"$WIP_BIN" …`, as free text. */
  bash: string[];
}

export interface IFieldDef {
  type: TFieldType;
  values?: string[];
}

export interface ILink {
  /** Regular expression matched against the item ID or a field value; `url` uses its groups as `$1`… */
  pattern: string;
  url: string;
}

/** An item `wip init` creates once; it waits on the phase's `waiting_default`. */
export interface ISeedItem {
  id: string;
  phase: string;
  title: string | null;
  next: string | null;
  /** Files of the flow's skill folder that `wip init` copies into the item's artifact directory. */
  files: string[];
}

/** A scheduled check: which agent looks at which phases, and how often. wip never runs it; a scheduler asks `wip poll due`. */
export interface IPoll {
  name: string;
  /** Phases whose open items it checks; empty: a flow-wide pass (discovery) that always applies. */
  phases: string[];
  agent: string;
  /** As written: `30m`, `1h`, `2d`. */
  cadence: string;
  cadenceS: number;
}

/** Plain JSON: the registry stores it as the last valid version of the flow. */
export interface IFlow {
  name: string;
  hash: string;
  version: 1;
  idPattern: string | null;
  /** Tone of the stage ramp as `#RRGGBB`, `null` when absent. Absent in versions stored before colours existed: read it as `flow.color ?? STAGE_TONE`. */
  color: string | null;
  fields: Record<string, IFieldDef>;
  links: ILink[];
  phases: IPhase[];
  seed: ISeedItem[];
  /** Absent in versions stored before polling existed: read it as `flow.polling ?? []`. */
  polling: IPoll[];
  /** Text of `## Subagents`, `null` when the file has none. */
  subagents: string | null;
  /** Text of each `### <phase>` section, by phase name. */
  phaseNotes: Record<string, string>;
}

export interface IParsed {
  flow: IFlow | null;
  block: string | null;
  problems: string[];
}

export const FLOW_NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
const PHASE_NAME_RE = /^[a-z][a-z0-9_-]*$/;
const FIELD_NAME_RE = /^[a-z][a-z0-9_]*$/;
const SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const TOOL_NAME_RE = /^[A-Z][A-Za-z0-9_]*$/;
const ENUM_RE = /^enum\(([^)]*)\)$/;
const BLOCK_RE = /^```wip-flow[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const TOP_KEYS = ["version", "color", "id_pattern", "fields", "links", "phases", "seed", "polling"];
const SEED_KEYS = ["id", "phase", "title", "next", "files"];
const POLL_KEYS = ["name", "phases", "agent", "cadence"];
const CADENCE_RE = /^([1-9][0-9]*)(m|h|d)$/;
const CADENCE_UNIT_S = { m: 60, h: 3600, d: 86400 } as const;
export const DEFAULT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Item columns of the CLI; `title` is a column too but a flow may declare it as a field. */
export const RESERVED_FIELDS = [
  "id",
  "flow",
  "phase",
  "waiting_on",
  "next",
  "status",
  "artifact_dir",
  "fields",
  "created_at",
  "updated_at",
  "archived_at",
];

export function normalize(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

export function extractBlocks(text: string): string[] {
  return [...normalize(text).matchAll(BLOCK_RE)].map((m) => m[1] ?? "");
}

export function blockHash(block: string): string {
  return createHash("sha256").update(block).digest("hex").slice(0, 16);
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
  where: string,
  problems: string[],
): T {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "string" && (allowed as readonly string[]).includes(value))
    return value as T;
  problems.push(`${where}: '${String(value)}' is not one of ${allowed.join(" | ")}`);
  return fallback;
}

function optionalText(value: unknown, where: string, problems: string[]): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  problems.push(`${where}: must be a non-empty string`);
  return null;
}

export function parseFieldType(spec: unknown, where: string, problems: string[]): IFieldDef {
  const s = typeof spec === "string" ? spec.trim() : "";
  const enumMatch = s.match(ENUM_RE);
  if (enumMatch) {
    const values = (enumMatch[1] ?? "")
      .split("|")
      .map((v) => v.trim())
      .filter(Boolean);
    if (values.length === 0) problems.push(`${where}: enum() needs at least one value`);
    if (new Set(values).size !== values.length) problems.push(`${where}: enum values repeat`);
    return { type: "enum", values };
  }
  if ((FIELD_TYPES as readonly string[]).includes(s) && s !== "enum") {
    return { type: s as TFieldType };
  }
  problems.push(`${where}: unknown type '${String(spec)}' (string | int | list | ts | enum(a|b))`);
  return { type: "string" };
}

function stringList(value: unknown, where: string, problems: string[]): string[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value) && value.every((v) => typeof v === "string" && v.trim() !== "")) {
    return value.map((v: string) => v.trim());
  }
  problems.push(`${where}: must be a list of non-empty strings`);
  return [];
}

/** A path a coordinator phase may write to: relative to the project (not `.wip/` nor `.git/`), or under `~/.cache/`. */
export function writePathProblem(path: string): string | null {
  if (path.startsWith("~/")) {
    return path.startsWith("~/.cache/") && path.length > "~/.cache/".length
      ? segmentsProblem(path.slice(2))
      : "outside the project only ~/.cache/<dir> is allowed";
  }
  if (path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("~")) {
    return "must be relative to the project or under ~/.cache/";
  }
  const first = path.replace(/^\.\//, "").split("/")[0];
  if (first === ".wip" || first === ".git") return `'${first}/' is not writable`;
  return segmentsProblem(path);
}

function segmentsProblem(path: string): string | null {
  return path.split(/[\\/]/).includes("..") ? "'..' is not allowed" : null;
}

function parseCoordinator(
  raw: Record<string, unknown>,
  where: string,
  problems: string[],
): ICoordinatorRun | null {
  const runs = raw.runs === undefined || raw.runs === null ? null : raw.runs;
  const extra = COORDINATOR_KEYS.filter((k) => raw[k] !== undefined && raw[k] !== null);
  if (runs === null) {
    for (const k of extra) problems.push(`${where}: ${k} needs runs: coordinator`);
    return null;
  }
  if (!(RUNS as readonly unknown[]).includes(runs)) {
    problems.push(`${where}: runs '${String(runs)}' is not one of ${RUNS.join(" | ")}`);
    return null;
  }
  const skill = optionalText(raw.skill, `${where}: skill`, problems);
  if (raw.skill === undefined || raw.skill === null) {
    problems.push(`${where}: runs: coordinator needs a skill`);
  } else if (skill !== null && !SKILL_NAME_RE.test(skill)) {
    problems.push(`${where}: skill '${skill}' is not a skill folder name`);
  }
  const allow: Record<string, string[]> = {};
  if (raw.allow !== undefined && raw.allow !== null) {
    if (!isMap(raw.allow)) {
      problems.push(`${where}: allow must be a mapping of tool: [names]`);
    } else {
      for (const [tool, names] of Object.entries(raw.allow)) {
        if (!TOOL_NAME_RE.test(tool)) {
          problems.push(`${where}: allow: '${tool}' is not a tool name`);
          continue;
        }
        if (DENIED_TOOLS.includes(tool)) {
          problems.push(`${where}: allow: ${tool} is denied to the coordinator by the runtime`);
          continue;
        }
        allow[tool] = stringList(names, `${where}: allow.${tool}`, problems);
      }
    }
  }
  const writePaths = stringList(raw.write_paths, `${where}: write_paths`, problems);
  for (const path of writePaths) {
    const problem = writePathProblem(path);
    if (problem) problems.push(`${where}: write_paths '${path}': ${problem}`);
  }
  const bash = stringList(raw.bash, `${where}: bash`, problems);
  return skill === null ? null : { skill, allow, writePaths, bash };
}

function parsePhase(raw: unknown, index: number, problems: string[]): IPhase | null {
  if (!isMap(raw)) {
    problems.push(`phases[${index}]: must be a mapping`);
    return null;
  }
  if (typeof raw.name !== "string" || !PHASE_NAME_RE.test(raw.name)) {
    problems.push(
      `phases[${index}]: name '${String(raw.name)}' must match ${PHASE_NAME_RE.source}`,
    );
    return null;
  }
  const where = `phase ${raw.name}`;
  const kind = oneOf(raw.kind, PHASE_KINDS, "work", `${where}: kind`, problems);
  let next: string[] = [];
  if (raw.next !== undefined && raw.next !== null) {
    if (Array.isArray(raw.next) && raw.next.every((n) => typeof n === "string")) next = raw.next;
    else problems.push(`${where}: next must be a list of phase names`);
  }
  let fromAny = false;
  if (raw.from_any !== undefined && raw.from_any !== null) {
    if (typeof raw.from_any === "boolean") fromAny = raw.from_any;
    else problems.push(`${where}: from_any must be true or false`);
  }
  const coordinator = parseCoordinator(raw, where, problems);
  return {
    name: raw.name,
    kind,
    gate: oneOf(raw.gate, GATES, "none", `${where}: gate`, problems),
    next,
    waitingDefault: oneOf(
      raw.waiting_default,
      WAITING_DEFAULTS,
      kind === "terminal" ? "none" : "agent",
      `${where}: waiting_default`,
      problems,
    ),
    stage: optionalText(raw.stage, `${where}: stage`, problems),
    agent: optionalText(raw.agent, `${where}: agent`, problems),
    writes: oneOf(raw.writes, WRITES, "artifacts", `${where}: writes`, problems),
    fromAny,
    // Only when declared, so a flow without it stores the same JSON as before.
    ...(coordinator ? { coordinator } : {}),
  };
}

function parseLinks(raw: unknown, problems: string[]): ILink[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    problems.push("links: must be a list of {pattern, url}");
    return [];
  }
  const links: ILink[] = [];
  raw.forEach((link, i) => {
    const where = `links[${i}]`;
    if (!isMap(link)) {
      problems.push(`${where}: must be a mapping with pattern and url`);
      return;
    }
    for (const key of Object.keys(link)) {
      if (key !== "pattern" && key !== "url") problems.push(`${where}: unknown key '${key}'`);
    }
    const pattern = optionalText(link.pattern, `${where}.pattern`, problems);
    const url = optionalText(link.url, `${where}.url`, problems);
    if (pattern === null || url === null) {
      if (link.pattern === undefined) problems.push(`${where}: missing pattern`);
      if (link.url === undefined) problems.push(`${where}: missing url`);
      return;
    }
    links.push({ pattern, url });
  });
  return links;
}

function parseSeed(raw: unknown, problems: string[]): ISeedItem[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    problems.push("seed: must be a list of {id, phase, title, next, files}");
    return [];
  }
  const seed: ISeedItem[] = [];
  raw.forEach((entry, i) => {
    const where = `seed[${i}]`;
    if (!isMap(entry)) {
      problems.push(`${where}: must be a mapping with id and phase`);
      return;
    }
    for (const key of Object.keys(entry)) {
      if (!SEED_KEYS.includes(key)) problems.push(`${where}: unknown key '${key}'`);
    }
    if (entry.id === undefined) problems.push(`${where}: missing id`);
    if (entry.phase === undefined) problems.push(`${where}: missing phase`);
    const id = optionalText(entry.id, `${where}.id`, problems);
    const phase = optionalText(entry.phase, `${where}.phase`, problems);
    const title = optionalText(entry.title, `${where}.title`, problems);
    const next = optionalText(entry.next, `${where}.next`, problems);
    let files: string[] = [];
    if (entry.files !== undefined && entry.files !== null) {
      if (Array.isArray(entry.files) && entry.files.every((f) => typeof f === "string")) {
        files = entry.files;
      } else problems.push(`${where}.files: must be a list of file names`);
    }
    if (id !== null && phase !== null) seed.push({ id, phase, title, next, files });
  });
  return seed;
}

/** `30m`, `1h`, `2d` in seconds, or `null` when it is not a cadence. */
export function parseCadence(value: string): number | null {
  const m = CADENCE_RE.exec(value);
  if (!m) return null;
  return Number(m[1]) * CADENCE_UNIT_S[m[2] as keyof typeof CADENCE_UNIT_S];
}

function parseColor(raw: unknown, problems: string[]): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "string" && HEX_RE.test(raw)) return raw.toUpperCase();
  problems.push(
    `color: '${typeof raw === "object" ? JSON.stringify(raw) : String(raw)}' is not #RRGGBB`,
  );
  return null;
}

function parsePolling(raw: unknown, problems: string[]): IPoll[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    problems.push("polling: must be a list of {name, phases, agent, cadence}");
    return [];
  }
  const polling: IPoll[] = [];
  raw.forEach((entry, i) => {
    const where = `polling[${i}]`;
    if (!isMap(entry)) {
      problems.push(`${where}: must be a mapping with name, agent and cadence`);
      return;
    }
    for (const key of Object.keys(entry)) {
      if (!POLL_KEYS.includes(key)) problems.push(`${where}: unknown key '${key}'`);
    }
    let ok = true;
    const name = entry.name;
    if (typeof name !== "string" || !PHASE_NAME_RE.test(name)) {
      problems.push(`${where}: name '${String(name)}' must match ${PHASE_NAME_RE.source}`);
      ok = false;
    }
    const label = typeof name === "string" ? `polling ${name}` : where;
    let phases: string[] = [];
    if (entry.phases !== undefined && entry.phases !== null) {
      if (Array.isArray(entry.phases) && entry.phases.every((p) => typeof p === "string")) {
        phases = entry.phases;
      } else {
        problems.push(`${label}: phases must be a list of phase names`);
        ok = false;
      }
    }
    if (entry.agent === undefined) problems.push(`${label}: missing agent`);
    const agent = optionalText(entry.agent, `${label}: agent`, problems);
    if (entry.cadence === undefined) problems.push(`${label}: missing cadence`);
    const cadence = optionalText(entry.cadence, `${label}: cadence`, problems);
    const cadenceS = cadence === null ? null : parseCadence(cadence);
    if (cadence !== null && cadenceS === null) {
      problems.push(`${label}: cadence '${cadence}' must be a number and m, h or d (30m, 1h, 2d)`);
    }
    if (ok && typeof name === "string" && agent !== null && cadence !== null && cadenceS !== null) {
      polling.push({ name, phases, agent, cadence, cadenceS });
    }
  });
  return polling;
}

function parseFields(raw: unknown, problems: string[]): Record<string, IFieldDef> {
  const fields: Record<string, IFieldDef> = {};
  if (raw === undefined || raw === null) return fields;
  if (!isMap(raw)) {
    problems.push("fields: must be a mapping of name: type");
    return fields;
  }
  for (const [key, spec] of Object.entries(raw)) {
    const where = `fields.${key}`;
    if (!FIELD_NAME_RE.test(key))
      problems.push(`${where}: name must match ${FIELD_NAME_RE.source}`);
    else if (RESERVED_FIELDS.includes(key)) problems.push(`${where}: '${key}' is an item column`);
    fields[key] = parseFieldType(spec, where, problems);
  }
  return fields;
}

const HEADING_RE = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;

interface IHeading {
  level: number;
  title: string;
  line: number;
}

function headings(lines: readonly string[]): IHeading[] {
  const found: IHeading[] = [];
  let fenced = false;
  lines.forEach((line, i) => {
    if (/^(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) return;
    const m = line.match(HEADING_RE);
    if (m) found.push({ level: (m[1] ?? "").length, title: (m[2] ?? "").trim(), line: i });
  });
  return found;
}

function sectionText(
  lines: readonly string[],
  all: IHeading[],
  at: number,
  stopsAt: (h: IHeading) => boolean = () => false,
): string {
  const head = all[at] as IHeading;
  const end = all.slice(at + 1).find((h) => h.level <= head.level || stopsAt(h));
  return lines
    .slice(head.line + 1, end ? end.line : lines.length)
    .join("\n")
    .trim();
}

/** `## Subagents` and the `### <phase>` sections, as plain text the coordinator hands on. */
export function extractSections(
  text: string,
  phaseNames: readonly string[],
): { subagents: string | null; phaseNotes: Record<string, string> } {
  const lines = normalize(text).split("\n");
  const all = headings(lines);
  let subagents: string | null = null;
  const phaseNotes: Record<string, string> = {};
  const titleOf = (h: IHeading): string => h.title.replace(/`/g, "").trim();
  const isPhase = (h: IHeading): boolean => h.level === 3 && phaseNames.includes(titleOf(h));
  all.forEach((h, i) => {
    const title = titleOf(h);
    // The `### <phase>` sections may sit under `## Subagents`; they are not part of its own text.
    if (h.level === 2 && title === "Subagents") subagents = sectionText(lines, all, i, isPhase);
    if (isPhase(h) && !(title in phaseNotes)) {
      phaseNotes[title] = sectionText(lines, all, i);
    }
  });
  return { subagents, phaseNotes };
}

/** Shape of the file and its `wip-flow` block; the graph, agent and item rules are in lint.ts. */
export function parseFlow(name: string, text: string): IParsed {
  const problems: string[] = [];
  if (!FLOW_NAME_RE.test(name)) {
    problems.push(`flow name '${name}' must match ${FLOW_NAME_RE.source} (it names the file)`);
  }
  const blocks = extractBlocks(text);
  if (blocks.length === 0)
    return { flow: null, block: null, problems: [...problems, "no ```wip-flow block"] };
  if (blocks.length > 1) {
    return {
      flow: null,
      block: null,
      problems: [...problems, `${blocks.length} wip-flow blocks: a flow has exactly one`],
    };
  }
  const block = blocks[0] as string;
  let raw: unknown;
  try {
    raw = parseYaml(block);
  } catch (err) {
    return {
      flow: null,
      block,
      problems: [...problems, `the wip-flow block is not valid YAML: ${(err as Error).message}`],
    };
  }
  if (!isMap(raw)) {
    return { flow: null, block, problems: [...problems, "the wip-flow block must be a mapping"] };
  }
  for (const key of Object.keys(raw)) {
    if (!TOP_KEYS.includes(key)) problems.push(`unknown key '${key}' (${TOP_KEYS.join(", ")})`);
  }
  if (raw.version !== undefined && raw.version !== 1) {
    problems.push(`version ${String(raw.version)}: only 1 is supported`);
  }
  const idPattern = optionalText(raw.id_pattern, "id_pattern", problems);
  const phases: IPhase[] = [];
  if (!Array.isArray(raw.phases) || raw.phases.length === 0) {
    problems.push("phases: must be a non-empty list");
  } else {
    raw.phases.forEach((p, i) => {
      const phase = parsePhase(p, i, problems);
      if (phase) phases.push(phase);
    });
  }
  const sections = extractSections(
    text,
    phases.map((p) => p.name),
  );
  return {
    block,
    problems,
    flow: {
      name,
      hash: blockHash(block),
      version: 1,
      idPattern,
      color: parseColor(raw.color, problems),
      fields: parseFields(raw.fields, problems),
      links: parseLinks(raw.links, problems),
      phases,
      seed: parseSeed(raw.seed, problems),
      polling: parsePolling(raw.polling, problems),
      ...sections,
    },
  };
}
