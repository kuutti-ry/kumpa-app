/**
 * check-contract: a change to the API's contract leaves it readable by the app
 * builds that are already out (ADR-082, #745).
 *
 * - A build on a phone is older than the API it talks to: it runs the
 *   JavaScript of its own commit, or of the last update its channel served,
 *   and reads every answer with the contracts of that commit. Every merge to
 *   `main` reaches staging's API at once, and a tag takes it to production's.
 * - The baseline is the `main` a change merges into: apps/api/openapi.json as
 *   --base has it (default: where HEAD left origin/main; CI passes HEAD^1),
 *   compared with the working tree's. Held at every merge from its first on,
 *   each `main` stays served by every later one: nothing a build knows may go
 *   or change shape. What broke before the check began is not undone by it.
 * - Fails on what a build of the baseline cannot live with:
 *     - a route that is gone, or that needs a session it did not;
 *     - in what the app reads (a 2xx body, the one envelope of every refusal,
 *       a frame of the chat socket): a key gone or no longer in every answer,
 *       a value of another type, a null where none was, a new value of an
 *       enum, a new kind in a union, a looser limit, another format or
 *       pattern, a new 2xx or 3xx status, a body gone;
 *     - in what the app sends (a parameter, a body, a frame): a field, a
 *       parameter or a body required now, one no longer taken, a value of an
 *       enum or a kind no longer taken, a tighter limit, another format or
 *       pattern.
 * - A key added to an answer breaks nothing: a build leaves out a key it does
 *   not know (apps/mobile/src/lib/answer.ts, ADR-003). A baseline whose tree
 *   has no such reader is a build that fails on one under a strict object:
 *   there a key in every answer fails, and a key in some answers is a note,
 *   since the document cannot say that it goes only to a build that asks.
 * - The moderation panel is deployed with its API and is left out (/admin).
 * - The chat socket's frames are no route's body: `ServerFrame` and
 *   `ClientFrame` are components of the document (apps/api/src/chat/routes.ts)
 *   and are held as what the app reads and what it sends. A build drops a
 *   frame it cannot read, and the API closes the socket on one.
 * - A break that is meant passes when a commit message of the change names its
 *   route or its component on a line of its own, with why and on whose word:
 *
 *       Contract-break: PUT /queue/{day}/entries/{position}/star the star went with the Later list (the maintainer, 18/11/2026)
 *
 *   It is the `Still-true:` line's kind (scripts/check-docs.ts): the squash
 *   keeps every commit's message, so `git log --grep '^Contract-break:'` on
 *   `main` lists what was broken on purpose.
 * - What it cannot see: a field that means something else under the same name
 *   and type, a status or a code sent in a new case, a key or a kind a build
 *   reads by code of its own and not by its contract, and whatever a route
 *   does that its contract does not say.
 *
 * Usage: node scripts/check-contract.ts [--base <commit>] [--head <commit>] [--self-test]
 * `--head` reads a commit's document and messages, not the working tree's;
 * `--self-test` runs the check's own cases and stops there.
 * No dependencies. Needs Node 22.18+ (type stripping).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expectProblems } from "./lib/self-test.ts";

/** A part of the document as it is written: a schema, an operation, a parameter. */
type Part = Record<string, unknown>;
type Doc = Part;
/** Whose reading it is: the app reads an answer, the API reads a request. */
type Side = "answer" | "request";
/** One thing a build of the baseline cannot live with, where the comparison met it. */
type Found = {
  /** The component it lies in, when both documents name the same one there. */
  component?: string;
  /** The key from the component's or the body's root: `match.conversationId`, `photos[].caption`. */
  key: string;
  what: string;
  side: Side;
  /** Said, and refuses nothing. */
  note?: true;
};
/** A finding as it is told, under the route or the component a `Contract-break:` line names. */
type Finding = {
  subject: string;
  at: string;
  what: string;
  side: Side;
  note: boolean;
  routes: string[];
};
/** What a value may be: null or not, and one of these alternatives. */
type Shape = { nullable: boolean; members: Part[] };
/** One end of a number's range, and whether the end itself is left out. */
type Edge = { at: number; open: boolean };

const ROOT = join(import.meta.dirname, "..");
const DOCUMENT = "apps/api/openapi.json";
// The app's reader that leaves out a key it does not know: a tree without it is a build that fails on one.
const READER = "apps/mobile/src/lib/answer.ts";
const METHODS = ["get", "put", "post", "delete", "patch", "head", "options", "trace"];
// The moderation panel is deployed with the API it talks to, and is left as it was (ADR-003, History).
const PANEL = "/admin/";
// The chat socket's frames (packages/schema/src/chat-frames.ts): what the app reads and what it sends.
const SOCKET: ReadonlyArray<[string, Side]> = [
  ["ServerFrame", "answer"],
  ["ClientFrame", "request"],
];
const SOCKET_ROUTE = "the chat socket (GET /ws)";
// The one shape of every refusal (packages/schema/src/errors.ts).
const ENVELOPE = { $ref: "#/components/schemas/ErrorResponse" };
const SIZES: ReadonlyArray<[string, boolean]> = [
  ["minLength", true],
  ["maxLength", false],
  ["minItems", true],
  ["maxItems", false],
];
const BREAK = /^contract-break:(.*)$/gim;
const NAMED = /^\s*((?:get|put|post|delete|patch|head|options|trace)\s+\/\S*|[a-z_]\w*)(.*)$/i;

function isPart(value: unknown): value is Part {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const partOf = (value: unknown): Part => (isPart(value) ? value : {});
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const quoted = (values: unknown[]): string =>
  values.map((value) => JSON.stringify(value)).join(", ");

/** The part a `$ref` (`#/components/…`) leads to in its own document; one that leads nowhere says nothing. */
function resolved(doc: Doc, node: unknown): Part {
  if (!isPart(node) || typeof node.$ref !== "string") return partOf(node);
  const steps = node.$ref.slice(2).split("/");
  return partOf(steps.reduce<unknown>((at, step) => (isPart(at) ? at[step] : undefined), doc));
}

/** The component a node names, when it is nothing but a `$ref` to one of `components.schemas`. */
function componentOf(node: unknown): string | undefined {
  const ref = isPart(node) && typeof node.$ref === "string" ? node.$ref : "";
  return /^#\/components\/schemas\/([^/]+)$/.exec(ref)?.[1];
}

const isNull = (node: unknown): boolean =>
  ['{"nullable":true}', '{"type":"null"}'].includes(JSON.stringify(node));

/** The two ways a node names a component, `X` and "`X` or null": the name, and whether null is taken beside it. */
function namedBy(node: unknown): { name: string; nullable: boolean } | undefined {
  const direct = componentOf(node);
  if (direct !== undefined) return { name: direct, nullable: false };
  const parts = isPart(node) ? listOf(node.allOf ?? node.oneOf ?? node.anyOf) : [];
  const [name, ...more] = parts.map(componentOf).filter((each) => each !== undefined);
  const rest = parts.filter((part) => componentOf(part) === undefined);
  if (name === undefined || more.length > 0 || !rest.every(isNull)) return undefined;
  return { name, nullable: rest.length > 0 || partOf(node).nullable === true };
}

/** A schema with the pieces of its `allOf` folded into one, each `$ref` followed; what stands beside them is the last piece. */
function whole(doc: Doc, node: unknown): Part {
  const part = resolved(doc, node);
  if (!Array.isArray(part.allOf)) return part;
  const { allOf, ...own } = part;
  const all: Part = {};
  const properties: Part = {};
  const required: unknown[] = [];
  for (const piece of [...allOf.map((each) => whole(doc, each)), own]) {
    Object.assign(all, piece);
    Object.assign(properties, partOf(piece.properties));
    required.push(...listOf(piece.required));
  }
  if (Object.keys(properties).length > 0) all.properties = properties;
  if (required.length > 0) all.required = required;
  return all;
}

/** What a value may be, with every `$ref`, `allOf`, `oneOf`, `anyOf` and list of types written out. */
function shapeOf(doc: Doc, node: unknown): Shape {
  const part = whole(doc, node);
  if (isNull(part)) return { nullable: true, members: [] };
  const options = Array.isArray(part.oneOf) ? part.oneOf : part.anyOf;
  if (Array.isArray(options)) {
    const shapes = options.map((option) => shapeOf(doc, option));
    return {
      nullable: part.nullable === true || shapes.some((shape) => shape.nullable),
      members: shapes.flatMap((shape) => shape.members),
    };
  }
  const types: unknown[] = Array.isArray(part.type) ? part.type : [part.type];
  const real = types.filter((type) => type !== "null");
  return {
    nullable: part.nullable === true || real.length < types.length,
    members: real.map((type) => (type === part.type ? part : { ...part, type })),
  };
}

function valuesOf(member: Part): unknown[] | undefined {
  if (Array.isArray(member.enum)) return member.enum;
  return "const" in member ? [member.const] : undefined;
}

const typeOf = (member: Part): string | undefined =>
  typeof member.type === "string" ? member.type : undefined;

/** A value's type in a word: with no alternative left it is null alone, and without a type it is anything. */
const say = (member: Part | undefined): string =>
  member === undefined ? "null" : (typeOf(member) ?? "anything");
/** Whether a reader of `reader`'s type takes a value of `writer`'s. */
const fits = (writer: string | undefined, reader: string | undefined): boolean =>
  reader === undefined || writer === reader || (writer === "integer" && reader === "number");

/** The least (`low`) or the most a number may be, in both ways of leaving the end itself out: 3.0's flag beside the number, 3.1's own number. */
function edgeOf(member: Part, low: boolean): Edge | undefined {
  const plain = member[low ? "minimum" : "maximum"];
  const exclusive = member[low ? "exclusiveMinimum" : "exclusiveMaximum"];
  const tighter =
    typeof exclusive === "number" &&
    (typeof plain !== "number" || (low ? exclusive >= plain : exclusive <= plain));
  if (tighter) return { at: exclusive, open: true };
  return typeof plain === "number" ? { at: plain, open: exclusive === true } : undefined;
}

/** Whether every number `inner` lets through at that end, `outer` lets through as well. */
function within(inner: Edge | undefined, outer: Edge | undefined, low: boolean): boolean {
  if (outer === undefined) return true;
  if (inner === undefined) return false;
  if (inner.at === outer.at) return inner.open || !outer.open;
  return low ? inner.at > outer.at : inner.at < outer.at;
}

function edgeSaid(edge: Edge | undefined, low: boolean): string {
  if (edge === undefined) return "none";
  return edge.open ? `${low ? "above" : "below"} ${edge.at}` : String(edge.at);
}

/** Alternatives that are lists of values of one type, as one alternative with all of them: a union of enums is one enum. */
function gathered(members: Part[]): Part[] {
  const listed = new Map<string | undefined, unknown[]>();
  const others: Part[] = [];
  for (const member of members) {
    const values = valuesOf(member);
    const type = typeOf(member);
    if (values === undefined) others.push(member);
    else listed.set(type, [...(listed.get(type) ?? []), ...values]);
  }
  return [...others, ...[...listed].map(([type, values]) => ({ type, enum: values }))];
}

/** Every finding between two documents: what a build that reads and sends as `base` says cannot live with in `head`. */
function findingsOf(base: Doc, head: Doc, tolerant: boolean): Finding[] {
  const compared = new Map<string, Found[]>();
  const findings = new Map<string, Finding>();

  /** The required keys of an alternative whose value is one fixed word: what tells the kinds of a union apart. */
  function tagsOf(doc: Doc, member: Part): Map<string, string> {
    const tags = new Map<string, string>();
    for (const [key, schema] of Object.entries(partOf(member.properties))) {
      if (!listOf(member.required).includes(key)) continue;
      const shape = shapeOf(doc, schema);
      const [only, ...more] = shape.members;
      const values = only === undefined || more.length > 0 ? undefined : valuesOf(only);
      if (values?.length === 1) tags.set(key, JSON.stringify(values[0]));
    }
    return tags;
  }

  function inComponent(name: string, side: Side): Found[] {
    const id = `${side} ${name}`;
    const done = compared.get(id);
    // Also the answer to a component that holds itself: what is found so far, filled in below.
    if (done !== undefined) return done;
    const found: Found[] = [];
    compared.set(id, found);
    const schemas = (doc: Doc): Part => partOf(partOf(doc.components).schemas);
    for (const each of compare(schemas(base)[name], schemas(head)[name], side, "")) {
      found.push(each.component === undefined ? { ...each, component: name } : each);
    }
    return found;
  }

  function nulls(was: boolean, is: boolean, side: Side, key: string): Found[] {
    if (side === "answer" && is && !was) return [{ key, side, what: "may be null now" }];
    if (side === "request" && was && !is) return [{ key, side, what: "null is no longer taken" }];
    return [];
  }

  function compare(b: unknown, h: unknown, side: Side, key: string): Found[] {
    const [from, to] = [namedBy(b), namedBy(h)];
    if (from !== undefined && to !== undefined && from.name === to.name) {
      return [...nulls(from.nullable, to.nullable, side, key), ...inComponent(from.name, side)];
    }
    const [was, is] = [shapeOf(base, b), shapeOf(head, h)];
    return [
      ...nulls(was.nullable, is.nullable, side, key),
      ...alternatives(gathered(was.members), gathered(is.members), side, key),
    ];
  }

  /** Each alternative the writer may send has to be one the reader takes: the API writes an answer, the app a request. */
  function alternatives(was: Part[], is: Part[], side: Side, key: string): Found[] {
    const [writers, readers] = side === "answer" ? [is, was] : [was, is];
    const [writerDoc, readerDoc] = side === "answer" ? [head, base] : [base, head];
    const union = writers.length > 1 || readers.length > 1;
    const out: Found[] = [];
    for (const writer of writers) {
      const tags = tagsOf(writerDoc, writer);
      const [tag] = [...tags].map(([name, value]) => `${name} ${value}`);
      const fitting = readers.filter((reader) => fits(typeOf(writer), typeOf(reader)));
      if (fitting.length === 0) {
        const plain = `${say(was[0])} became ${say(is[0])}`;
        const told =
          side === "answer" ? `may be ${say(writer)} now` : `${say(writer)} is no longer taken`;
        out.push({ key, side, what: union ? told : plain });
        continue;
      }
      const at = union && tag !== undefined ? `${key}(${tag})` : key;
      const tries = fitting.map((reader) => ({
        tags: tagsOf(readerDoc, reader),
        found:
          side === "answer" ? member(reader, writer, side, at) : member(writer, reader, side, at),
      }));
      if (tries.some((each) => each.found.length === 0)) continue;
      // A kind the reader does not know: its fixed word is one that no alternative of the reader has.
      const unknown = [...tags].find(
        ([name, value]) => union && !tries.some((each) => each.tags.get(name) === value),
      );
      if (unknown !== undefined) {
        const kind = `${unknown[0]} ${unknown[1]}`;
        const what = side === "answer" ? `may be ${kind} now` : `${kind} is no longer taken`;
        out.push({ key, side, what });
        continue;
      }
      // Otherwise what stands between it and the alternative nearest to it: of its own kind first.
      const same = tries.filter((each) =>
        [...tags].some(([name, value]) => each.tags.get(name) === value),
      );
      const nearest = (same.length > 0 ? same : tries).reduce((best, each) =>
        each.found.length < best.found.length ? each : best,
      );
      out.push(...nearest.found);
    }
    return out;
  }

  /** One alternative against one whose type fits it: values, limits, and what lies inside. */
  function member(b: Part, h: Part, side: Side, key: string): Found[] {
    const [writer, reader] = side === "answer" ? [h, b] : [b, h];
    const out: Found[] = [];
    const tell = (what: string): number => out.push({ key, side, what });
    const [sent, known] = [valuesOf(writer), valuesOf(reader)];
    if (known !== undefined) {
      const extra = (sent ?? []).filter((value) => !known.includes(value));
      if (sent === undefined) {
        tell(side === "answer" ? `no longer only ${quoted(known)}` : `only ${quoted(known)} now`);
      } else if (extra.length > 0) {
        tell(
          side === "answer" ? `may say ${quoted(extra)} now` : `no longer takes ${quoted(extra)}`,
        );
      }
    }
    // A fixed list comes here without limits of its own (gathered), so beside a reader's limits
    // it is held as a free value is: its values are not measured.
    for (const [limit, low] of SIZES) {
      const [held, own] = [reader[limit], writer[limit]];
      if (typeof held !== "number") continue;
      if (typeof own === "number" && (low ? own >= held : own <= held)) continue;
      tell(`${limit} ${String(b[limit] ?? "none")} became ${String(h[limit] ?? "none")}`);
    }
    for (const low of [true, false]) {
      if (within(edgeOf(writer, low), edgeOf(reader, low), low)) continue;
      const name = low ? "the least" : "the most";
      tell(`${name} ${edgeSaid(edgeOf(b, low), low)} became ${edgeSaid(edgeOf(h, low), low)}`);
    }
    for (const word of ["format", "pattern"]) {
      if (reader[word] === undefined || reader[word] === writer[word]) continue;
      tell(`${word} ${String(b[word] ?? "none")} became ${String(h[word] ?? "none")}`);
    }
    const type = typeOf(reader);
    if (type === "array") out.push(...compare(b.items, h.items, side, `${key}[]`));
    if (type === "object") out.push(...inObject(b, h, side, key));
    return out;
  }

  function inObject(b: Part, h: Part, side: Side, key: string): Found[] {
    const [was, is] = [partOf(b.properties), partOf(h.properties)];
    const [needed, needs] = [listOf(b.required), listOf(h.required)];
    const at = (name: string): string => (key === "" ? name : `${key}.${name}`);
    const out: Found[] = [];
    if (side === "answer") {
      for (const name of Object.keys(was)) {
        const required = needed.includes(name);
        if (!Object.hasOwn(is, name)) {
          // Not required either: its name is free for another shape, which no later step could see.
          const reads = required ? "requires it" : "reads it where it comes";
          out.push({ key: at(name), side, what: `gone, and a build ${reads}` });
          continue;
        }
        if (required && !needs.includes(name)) {
          const what = "no longer in every answer, and a build requires it";
          out.push({ key: at(name), side, what });
        }
        out.push(...compare(was[name], is[name], side, at(name)));
      }
      // Only a build without the tolerant reader, and only where its contract is strict: zod drops the key otherwise.
      for (const name of tolerant || b.additionalProperties !== false ? [] : Object.keys(is)) {
        if (Object.hasOwn(was, name)) continue;
        const without = "a build without the tolerant reader fails on a key it does not know";
        if (needs.includes(name)) {
          out.push({ key: at(name), side, what: `new in every answer, and ${without}` });
        } else {
          const what = `new in some answers: ${without}, so it may go only to a build that asks for it`;
          out.push({ key: at(name), side, what, note: true });
        }
      }
    } else {
      for (const name of needs.filter((each) => typeof each === "string")) {
        if (needed.includes(name)) continue;
        const sends = Object.hasOwn(was, name) ? "may leave it out" : "does not send it";
        out.push({ key: at(name), side, what: `required now, and a build ${sends}` });
      }
      for (const name of Object.keys(was)) {
        // A record takes any key, as one of its values.
        const now = Object.hasOwn(is, name) ? is[name] : h.additionalProperties;
        if (isPart(now)) {
          out.push(...compare(was[name], now, side, at(name)));
          continue;
        }
        const refused = h.additionalProperties === false;
        const what = refused
          ? "no longer taken: a body that carries it is refused"
          : "no longer read: what a build sends there is dropped";
        out.push({ key: at(name), side, what });
      }
    }
    if (isPart(b.additionalProperties) && isPart(h.additionalProperties)) {
      out.push(...compare(b.additionalProperties, h.additionalProperties, side, `${key}{}`));
    }
    return out;
  }

  function tell(route: string, where: string, each: Found): void {
    const subject = each.component ?? route;
    const own = each.component === undefined;
    const at = own ? [where, each.key].filter((word) => word !== "").join(", ") : each.key;
    const id = [subject, at, each.what, each.side].join("\n");
    const { what, side } = each;
    const finding = findings.get(id) ?? { subject, at, what, side, note: !!each.note, routes: [] };
    if (!finding.routes.includes(route)) finding.routes.push(route);
    findings.set(id, finding);
  }

  /** A route's parameters by where they go and their name; a path's by its place, since its name is the document's own. */
  function parametersOf(path: string, operation: Part): Map<string, Part> {
    const places = [...path.matchAll(/\{([^}]*)\}/g)].map((match) => match[1]);
    const all = new Map<string, Part>();
    for (const parameter of listOf(operation.parameters).map(partOf)) {
      const [where, name] = [String(parameter.in), String(parameter.name)];
      all.set(`${where} ${where === "path" ? places.indexOf(name) : name}`, parameter);
    }
    return all;
  }

  /** What a route asks of a session: each alternative as the names of the schemes it needs together. */
  function sessionsOf(operation: Part): string[][] {
    return listOf(operation.security).map((each) => Object.keys(partOf(each)));
  }

  function inRoute(
    route: string,
    [path, was]: [string, Part],
    [headPath, is]: [string, Part],
  ): void {
    const sends = new Set(sessionsOf(was).flat());
    const asked = sessionsOf(is);
    if (asked.length > 0 && !asked.some((names) => names.every((name) => sends.has(name)))) {
      const names = asked.map((each) => each.join(" and ")).join(" or ");
      tell(route, "", { key: "", side: "request", what: `needs ${names} now` });
    }

    const [before, after] = [parametersOf(path, was), parametersOf(headPath, is)];
    const named = (parameter: Part): string =>
      `${String(parameter.in)} parameter ${String(parameter.name)}`;
    for (const [id, parameter] of after) {
      const old = before.get(id);
      if (parameter.required !== true || old?.required === true) continue;
      const sent = old === undefined ? "does not send it" : "may leave it out";
      const what = `required now, and a build ${sent}`;
      tell(route, named(parameter), { key: "", side: "request", what });
    }
    for (const [id, parameter] of before) {
      const now = after.get(id);
      if (now === undefined) {
        tell(route, named(parameter), { key: "", side: "request", what: "no longer taken" });
        continue;
      }
      for (const each of compare(parameter.schema, now.schema, "request", "")) {
        tell(route, named(parameter), each);
      }
    }

    const [sent, taken] = [partOf(was.requestBody), partOf(is.requestBody)];
    const [sentAs, takenAs] = [partOf(sent.content), partOf(taken.content)];
    if (taken.required === true && sent.required !== true) {
      const none = Object.keys(sentAs).length === 0 ? "sends none" : "may send none";
      const what = `a body is required now, and a build ${none}`;
      tell(route, "request", { key: "", side: "request", what });
    }
    for (const [type, media] of Object.entries(sentAs)) {
      const now = takenAs[type];
      if (!isPart(now)) {
        const read = Object.keys(takenAs).length === 0;
        const what = read ? "its body is no longer read" : `no longer taken as ${type}`;
        tell(route, "request", { key: "", side: "request", what });
        continue;
      }
      for (const each of compare(partOf(media).schema, now.schema, "request", "")) {
        tell(route, "request", each);
      }
    }

    const [read, answers] = [partOf(was.responses), partOf(is.responses)];
    const bodyOf = (answer: unknown): Part => partOf(partOf(answer).content);
    for (const [status, answer] of Object.entries(answers)) {
      const where = `answer ${status}`;
      const now = bodyOf(answer);
      if (read[status] === undefined) {
        if (/^[23]/.test(status)) {
          tell(route, where, { key: "", side: "answer", what: "a new status" });
        } else if (isPart(now["application/json"])) {
          // A refusal under a status the build did not know is read as every refusal is.
          const body = now["application/json"].schema;
          for (const each of compare(ENVELOPE, body, "answer", "")) tell(route, where, each);
        }
        continue;
      }
      for (const [type, media] of Object.entries(bodyOf(read[status]))) {
        const body = now[type];
        if (!isPart(body)) {
          const none = Object.keys(now).length === 0;
          const what = none ? "has no body now" : `no longer comes as ${type}`;
          tell(route, where, { key: "", side: "answer", what });
          continue;
        }
        for (const each of compare(partOf(media).schema, body.schema, "answer", "")) {
          tell(route, where, each);
        }
      }
    }
  }

  // A path's own names for its places are the document's: /photos/{id} is /photos/{photoId}.
  const placed = (path: string): string => path.replace(/\{[^}]*\}/g, "{}");
  const headPaths = new Map(
    Object.entries(partOf(head.paths)).map((each) => [placed(each[0]), each]),
  );
  for (const [path, item] of Object.entries(partOf(base.paths))) {
    if (path.startsWith(PANEL)) continue;
    const [headPath, headItem] = headPaths.get(placed(path)) ?? [path, {}];
    for (const method of METHODS) {
      const was = partOf(item)[method];
      if (!isPart(was)) continue;
      const route = `${method.toUpperCase()} ${path}`;
      const is = partOf(headItem)[method];
      if (isPart(is)) inRoute(route, [path, was], [headPath, is]);
      else tell(route, "", { key: "", side: "request", what: "the route is gone" });
    }
  }
  for (const [name, side] of SOCKET) {
    const schemas = (doc: Doc): Part => partOf(partOf(doc.components).schemas);
    if (!isPart(schemas(base)[name])) continue;
    if (!isPart(schemas(head)[name])) {
      const what = "gone from the document, so nothing holds the socket's frames";
      tell(SOCKET_ROUTE, "", { component: name, key: "", side, what });
      continue;
    }
    for (const each of inComponent(name, side)) tell(SOCKET_ROUTE, "", each);
  }
  const order = (each: Finding): string => [each.subject, each.at, each.what, each.side].join("\n");
  return [...findings.values()].sort((a, b) => (order(a) < order(b) ? -1 : 1));
}

/** A finding in a line: its route or component, the key, what changed, and whose reading it breaks; a note breaks none. */
function told(finding: Finding): string {
  const name = finding.at === "" ? finding.subject : `${finding.subject}, ${finding.at}`;
  const more = finding.routes.length - 3;
  const routes = finding.routes.slice(0, 3).join(", ") + (more > 0 ? ` and ${more} more` : "");
  const own = finding.routes.length === 1 && finding.routes[0] === finding.subject;
  const [whose, where] =
    finding.side === "answer"
      ? ["what the app reads", ` from ${routes}`]
      : ["what the app sends", ` to ${routes}`];
  return `${name}: ${finding.what} (${finding.note ? "in" : "breaks"} ${whose}${own ? "" : where})`;
}

/** The routes and components that the change's commit messages call broken on purpose, each with whether its line says why. */
function meantIn(messages: string): Map<string, boolean> {
  const meant = new Map<string, boolean>();
  for (const line of messages.matchAll(BREAK)) {
    const [, name, why] = NAMED.exec(line[1] ?? "") ?? [];
    if (name === undefined) continue;
    const [method, path] = name.split(/\s+/);
    const subject =
      method === undefined || path === undefined
        ? name
        : `${method.toUpperCase()} ${path.replace(/[,:;.]+$/, "")}`;
    meant.set(subject, meant.get(subject) === true || /\p{L}{2}/u.test(why ?? ""));
  }
  return meant;
}

/** The findings a change is refused for, those it is let through with, and what is only said. */
function judged(
  findings: Finding[],
  messages: string,
): { problems: string[]; meant: string[]; notes: string[]; subjects: string[] } {
  const lines = meantIn(messages);
  const problems: string[] = [];
  const meant: string[] = [];
  const notes: string[] = [];
  const subjects = new Set<string>();
  for (const finding of findings) {
    if (finding.note) notes.push(told(finding));
    else if (lines.get(finding.subject) === true) meant.push(told(finding));
    else {
      problems.push(told(finding));
      subjects.add(finding.subject);
    }
  }
  for (const [subject, why] of lines) {
    const broken = findings.some((finding) => !finding.note && finding.subject === subject);
    if (broken && !why) {
      problems.push(
        `Contract-break: ${subject} does not say why: after the name, say why and on whose word`,
      );
    }
    if (!broken)
      notes.push(`a Contract-break line names ${subject}, which this change leaves whole`);
  }
  return { problems, meant, notes, subjects: [...subjects] };
}

/** What the check says of a change, as it prints it: the notes, what is meant, then what it refuses. */
function said(base: Doc, head: Doc, tolerant = true, messages = ""): string[] {
  const { problems, meant, notes } = judged(findingsOf(base, head, tolerant), messages);
  return [
    ...notes.map((each) => `note: ${each}`),
    ...meant.map((each) => `meant: ${each}`),
    ...problems,
  ];
}

// The self-test's made-up contracts.
const TEXT: Part = { type: "string" };
const COUNT: Part = { type: "integer" };
const STRICT: Part = { additionalProperties: false };
const ref = (name: string): Part => ({ $ref: `#/components/schemas/${name}` });
const media = (type: string, schema: unknown): Part => ({ [type]: { schema } });
const json = (schema: unknown): Part => ({ content: media("application/json", schema) });
const contract = (paths: Part, schemas: Part = {}, more: Part = {}): Doc => ({
  ...more,
  paths,
  components: { schemas },
});
/** An object with these keys, each of them required unless `more` says which are. */
const object = (properties: Part, more: Part = {}): Part => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  ...more,
});
const listed = (...values: unknown[]): Part => ({ type: "string", enum: values });
const route = (more: Part = {}): Part => ({ responses: { 204: {} }, ...more });
/** GET /things, which answers 200 with `schema`. */
const answering = (schema: unknown, schemas?: Part): Doc =>
  contract({ "/things": { get: { responses: { 200: json(schema) } } } }, schemas);
/** POST /things, which takes `schema` as its body. */
const taking = (schema: unknown, schemas?: Part): Doc =>
  contract(
    { "/things": { post: route({ requestBody: { required: true, ...json(schema) } }) } },
    schemas,
  );

function selfTest(): void {
  const READ = " (breaks what the app reads)";
  const SENT = " (breaks what the app sends)";
  let cases = 0;
  const expect = (name: string, got: string[], wanted: string[]): void => {
    expectProblems(name, got, wanted);
    cases++;
  };
  /**
   * One change of a value, once in what the app reads and once in what it sends: what breaks
   * the one is harmless to the other, so each pair is an attack and its control.
   */
  const value = (name: string, was: unknown, is: unknown, read: string[], sent: string[]): void => {
    const got = said(answering(was), answering(is));
    expect(
      `${name}, read`,
      got,
      read.map((what) => `GET /things, answer 200${what}${READ}`),
    );
    expect(
      `${name}, sent`,
      said(taking(was), taking(is)),
      sent.map((what) => `POST /things, request${what}${SENT}`),
    );
  };

  // Types.
  value("a type changed", TEXT, COUNT, [": string became integer"], [": string became integer"]);
  value(
    "an integer where a number was",
    { type: "number" },
    COUNT,
    [],
    [": number became integer"],
  );
  value(
    "a number where an integer was",
    COUNT,
    { type: "number" },
    [": integer became number"],
    [],
  );
  value("anything held to text", {}, TEXT, [], [": anything became string"]);
  value("text set free", TEXT, {}, [": string became anything"], []);
  value(
    "one more type in a union",
    { anyOf: [TEXT, COUNT] },
    { anyOf: [TEXT, COUNT, { type: "boolean" }] },
    [": may be boolean now"],
    [],
  );
  value(
    "one type fewer in a union",
    { anyOf: [TEXT, COUNT] },
    TEXT,
    [],
    [": integer is no longer taken"],
  );

  value(
    "a list of two types with one more",
    { type: ["string", "integer"] },
    { type: ["string", "integer", "boolean"] },
    [": may be boolean now"],
    [],
  );

  value(
    "another type for a union",
    { anyOf: [TEXT, COUNT] },
    { type: "boolean" },
    [": may be boolean now"],
    [": integer is no longer taken", ": string is no longer taken"],
  );
  value(
    "a union for another type",
    { type: "boolean" },
    { anyOf: [TEXT, COUNT] },
    [": may be integer now", ": may be string now"],
    [": boolean is no longer taken"],
  );

  // Null, in each way a document writes it.
  for (const [how, orNull] of Object.entries({
    "3.0's flag": { type: "string", nullable: true },
    "a list of types": { type: ["string", "null"] },
    anyOf: { anyOf: [TEXT, { type: "null" }] },
    oneOf: { oneOf: [{ type: "null" }, TEXT] },
    "allOf with the flag beside it": { allOf: [TEXT], nullable: true },
    "oneOf with the flag beside it": { oneOf: [TEXT], nullable: true },
    "oneOf with 3.0's flag alone": { oneOf: [TEXT, { nullable: true }] },
  })) {
    value(`null where none was, by ${how}`, TEXT, orNull, [": may be null now"], []);
    value(`null no longer, by ${how}`, orNull, TEXT, [], [": null is no longer taken"]);
  }
  value(
    "null alone where text was",
    TEXT,
    { type: "null" },
    [": may be null now"],
    [": string became null"],
  );
  expect(
    "null beside a component, as allOf writes it",
    said(
      answering(ref("Name"), { Name: TEXT }),
      answering({ allOf: [ref("Name"), { nullable: true }] }, { Name: TEXT }),
    ),
    [`GET /things, answer 200: may be null now${READ}`],
  );
  expect(
    "null beside a component as before",
    said(
      answering({ allOf: [ref("Name"), { nullable: true }] }, { Name: TEXT }),
      answering({ oneOf: [ref("Name"), { type: "null" }] }, { Name: TEXT }),
    ),
    [],
  );

  for (const [word, none] of [
    ["allOf", { nullable: true }],
    ["oneOf", { type: "null" }],
    ["anyOf", { type: "null" }],
  ] as const) {
    const orNull = (name: Part): Doc => answering({ [word]: [ref("Name"), none] }, { Name: name });
    expect(
      `a component or null by ${word}, changed inside`,
      said(orNull(listed("a")), orNull(listed("a", "b"))),
      ['Name: may say "b" now (breaks what the app reads from GET /things)'],
    );
  }
  expect(
    "null beside a component, as a flag beside allOf",
    said(
      answering(ref("Name"), { Name: TEXT }),
      answering({ allOf: [ref("Name")], nullable: true }, { Name: TEXT }),
    ),
    [`GET /things, answer 200: may be null now${READ}`],
  );

  value("null as before", { type: "string", nullable: true }, { type: ["string", "null"] }, [], []);
  const orNone = (thing: Part): Doc =>
    answering({ oneOf: [ref("Thing"), { type: "null" }] }, { Thing: thing });
  expect(
    "a component or null, changed inside",
    said(orNone(object({ name: TEXT })), orNone(object({}))),
    ["Thing, name: gone, and a build requires it (breaks what the app reads from GET /things)"],
  );
  const orText = (other: Part): Doc =>
    answering({ oneOf: [ref("Thing"), other] }, { Thing: object({ name: TEXT }) });
  expect("a component or a value, the value changed", said(orText(TEXT), orText(COUNT)), [
    `GET /things, answer 200: may be integer now${READ}`,
  ]);

  // Fixed lists of values.
  value(
    "a new value of an enum",
    listed("a", "b"),
    listed("a", "b", "c"),
    [': may say "c" now'],
    [],
  );
  value("a value of an enum gone", listed("a", "b"), listed("a"), [], [': no longer takes "b"']);
  value("an enum set free", listed("a", "b"), TEXT, [': no longer only "a", "b"'], []);
  value("free text held to an enum", TEXT, listed("a"), [], [': only "a" now']);
  value("a const for an enum of one", { type: "string", const: "a" }, listed("a"), [], []);
  value(
    "another const",
    { type: "string", const: "a" },
    { type: "string", const: "b" },
    [': may say "b" now'],
    [': no longer takes "a"'],
  );
  value("an enum without a type", { enum: ["a"] }, { enum: ["a", "b"] }, [': may say "b" now'], []);
  value(
    "an enum written as a union of enums",
    { oneOf: [listed("a"), listed("b")] },
    listed("a", "b"),
    [],
    [],
  );
  value(
    "a union of enums with one more",
    listed("a", "b"),
    { oneOf: [listed("a"), listed("b"), listed("c")] },
    [': may say "c" now'],
    [],
  );

  value(
    "an enum of two types",
    { enum: ["a", 1] },
    { enum: ["a", 1, true] },
    [": may say true now"],
    [],
  );

  // Limits: the reader's hold, and the writer has to stay inside them.
  const upTo = (maxLength: number): Part => ({ type: "string", maxLength });
  const list = (more: Part = {}): Part => ({ type: "array", items: TEXT, ...more });
  const sized = { type: "string", minLength: 1, maxLength: 3 };
  value("limits as they were", sized, sized, [], []);
  value("a longer text", upTo(10), upTo(20), [": maxLength 10 became 20"], []);
  value("a shorter text", upTo(20), upTo(10), [], [": maxLength 20 became 10"]);
  value("a limit lifted", upTo(10), TEXT, [": maxLength 10 became none"], []);
  value("a limit set", TEXT, upTo(10), [], [": maxLength none became 10"]);
  value(
    "an empty text let in",
    { type: "string", minLength: 1 },
    { type: "string", minLength: 0 },
    [": minLength 1 became 0"],
    [],
  );
  value(
    "an empty text refused",
    TEXT,
    { type: "string", minLength: 1 },
    [],
    [": minLength none became 1"],
  );
  value(
    "a longer list",
    list({ maxItems: 4 }),
    list({ maxItems: 5 }),
    [": maxItems 4 became 5"],
    [],
  );
  value(
    "a shorter list",
    list({ maxItems: 5 }),
    list({ maxItems: 4 }),
    [],
    [": maxItems 5 became 4"],
  );
  value("an empty list let in", list({ minItems: 1 }), list(), [": minItems 1 became none"], []);
  value(
    "a fixed list beside a limit of its own",
    { ...listed("a"), maxLength: 1 },
    listed("a"),
    [],
    [],
  );
  value(
    "a fixed list for a text with a limit",
    upTo(3),
    listed("abcdef"),
    [": maxLength 3 became none"],
    [': only "abcdef" now'],
  );

  // Numbers, in both ways of leaving an end out.
  const between = (more: Part): Part => ({ type: "integer", ...more });
  value(
    "a higher most",
    between({ maximum: 50 }),
    between({ maximum: 100 }),
    [": the most 50 became 100"],
    [],
  );
  value(
    "a lower most",
    between({ maximum: 100 }),
    between({ maximum: 50 }),
    [],
    [": the most 100 became 50"],
  );
  value(
    "a lower least",
    between({ minimum: 1 }),
    between({ minimum: 0 }),
    [": the least 1 became 0"],
    [],
  );
  value("a least set", COUNT, between({ minimum: 0 }), [], [": the least none became 0"]);
  value(
    "the end itself left out",
    between({ minimum: 0 }),
    between({ exclusiveMinimum: 0 }),
    [],
    [": the least 0 became above 0"],
  );
  value(
    "the end itself let in",
    between({ exclusiveMaximum: 10 }),
    between({ maximum: 10 }),
    [": the most below 10 became 10"],
    [],
  );
  value(
    "3.0's flag for 3.1's number",
    between({ minimum: 0, exclusiveMinimum: true }),
    between({ exclusiveMinimum: 0 }),
    [],
    [],
  );
  value(
    "3.0's flag dropped",
    between({ maximum: 10, exclusiveMaximum: true }),
    between({ maximum: 10 }),
    [": the most below 10 became 10"],
    [],
  );
  value(
    "two ends at once, the plain one tighter",
    between({ minimum: 5, exclusiveMinimum: 0 }),
    between({ minimum: 5 }),
    [],
    [],
  );
  value(
    "two ends at once, the open one tighter",
    between({ minimum: 0, exclusiveMinimum: 5 }),
    between({ exclusiveMinimum: 5 }),
    [],
    [],
  );

  // Formats and patterns.
  const uuid: Part = { type: "string", format: "uuid" };
  value("a format lifted", uuid, TEXT, [": format uuid became none"], []);
  value("a format set", TEXT, uuid, [], [": format none became uuid"]);
  value(
    "another pattern",
    { type: "string", pattern: "^a$" },
    { type: "string", pattern: "^b$" },
    [": pattern ^a$ became ^b$"],
    [": pattern ^a$ became ^b$"],
  );

  // What lies inside.
  value(
    "what a list holds",
    list(),
    { type: "array", items: COUNT },
    [", []: string became integer"],
    [", []: string became integer"],
  );
  value(
    "what a record holds",
    { type: "object", additionalProperties: TEXT },
    { type: "object", additionalProperties: COUNT },
    [", {}: string became integer"],
    [", {}: string became integer"],
  );
  value(
    "a key two objects down",
    object({ a: object({ b: TEXT }) }),
    object({ a: object({ b: COUNT }) }),
    [", a.b: string became integer"],
    [", a.b: string became integer"],
  );
  value(
    "a schema in pieces",
    { allOf: [object({ name: TEXT }), object({ age: COUNT })] },
    { allOf: [object({ name: COUNT }), object({ age: TEXT })] },
    [", age: integer became string", ", name: string became integer"],
    [", age: integer became string", ", name: string became integer"],
  );
  value(
    "a piece in pieces",
    { allOf: [{ allOf: [object({ name: TEXT })] }, object({ age: COUNT })] },
    object({ name: TEXT, age: COUNT }),
    [],
    [],
  );
  value(
    "a piece's required key no longer in every answer",
    { allOf: [object({ name: TEXT }), object({ age: COUNT })] },
    object({ name: TEXT, age: COUNT }, { required: ["age"] }),
    [", name: no longer in every answer, and a build requires it"],
    [],
  );

  value(
    "a piece that is a fixed list",
    { allOf: [listed("a", "b")] },
    { allOf: [listed("a", "b", "c")] },
    [': may say "c" now'],
    [],
  );
  value("an object set free", object({ a: TEXT }), {}, [": object became anything"], []);
  value("a list of anything", { type: "array" }, list(), [], [", []: anything became string"]);

  // Kinds of a union, told apart by a key with one fixed word.
  const kind = (name: string, more: Part): Part => object({ kind: listed(name), ...more });
  const [photo, note, voice] = [
    kind("photo", { url: TEXT }),
    kind("text", { body: TEXT }),
    kind("voice", { url: TEXT }),
  ];
  value(
    "a new kind in a union",
    { oneOf: [photo, note] },
    { oneOf: [photo, note, voice] },
    [': may be kind "voice" now'],
    [],
  );
  value(
    "a kind gone from a union",
    { oneOf: [photo, note, voice] },
    { oneOf: [photo, note] },
    [],
    [': kind "voice" is no longer taken'],
  );
  // The alternative of its own kind is the one a changed kind is held to, however far from it.
  const keys = ["body", "lang", "size"].map((key) => `, (kind "text").${key}: `);
  value(
    "a kind changed",
    { oneOf: [photo, kind("text", { body: TEXT, lang: TEXT, size: COUNT })] },
    { oneOf: [photo, kind("text", {})] },
    keys.map((key) => `${key}gone, and a build requires it`),
    keys.map((key) => `${key}no longer read: what a build sends there is dropped`),
  );
  const loose = object({ url: TEXT }, { required: [] });
  value(
    "a new kind that an alternative without a fixed word takes",
    { oneOf: [photo, loose] },
    { oneOf: [photo, loose, voice] },
    [],
    [],
  );
  const worded = (word: string): Part => object({ kind: ref(`Word${word}`), x: TEXT });
  const words3 = { WordA: listed("a"), WordB: listed("b"), WordC: listed("c") };
  expect(
    "a new kind whose fixed word is a component",
    said(
      answering({ oneOf: [worded("A"), worded("B")] }, { WordA: listed("a"), WordB: listed("b") }),
      answering({ oneOf: [worded("A"), worded("B"), worded("C")] }, words3),
    ),
    [`GET /things, answer 200: may be kind "c" now${READ}`],
  );
  value(
    "a union with nothing to tell its kinds apart",
    { anyOf: [object({ a: TEXT }), object({ b: TEXT, c: TEXT })] },
    { anyOf: [object({ a: COUNT }), object({ b: TEXT, c: TEXT })] },
    [", a: string became integer"],
    [", a: string became integer"],
  );

  const optional = (name: string, more: Part): Part =>
    object({ kind: listed(name), ...more }, { required: Object.keys(more) });
  const [a, b] = [optional("a", { x: TEXT }), optional("b", { y: TEXT, z: TEXT })];
  value(
    "a fixed word that is not in every answer tells no kinds apart",
    { anyOf: [a, b] },
    { anyOf: [a, b, optional("c", { x: TEXT })] },
    [', kind: may say "c" now'],
    [],
  );
  const words = { mode: listed("x", "y"), state: { oneOf: [listed("open"), listed("closed")] } };
  const stated = (x: Part): Part => ({
    oneOf: [
      object({ ...words, kind: listed("a"), x }),
      object({ ...words, kind: listed("b"), y: TEXT }),
    ],
  });
  value(
    "a key with two fixed words, in either way of writing them, tells no kinds apart",
    stated(TEXT),
    stated(COUNT),
    [', (kind "a").x: string became integer'],
    [', (kind "a").x: string became integer'],
  );

  value(
    "a fixed word in an object that is no union",
    object({ kind: listed("a"), x: TEXT }),
    object({ kind: listed("a"), x: COUNT }),
    [", x: string became integer"],
    [", x: string became integer"],
  );
  value(
    "another fixed word in an object that is no union",
    object({ kind: listed("a") }),
    object({ kind: listed("b") }),
    [', kind: may say "b" now'],
    [', kind: no longer takes "a"'],
  );

  // Keys of an answer.
  const person = object({ name: TEXT, age: COUNT });
  const maybeAged = object({ name: TEXT, age: COUNT }, { required: ["name"] });
  const named = object({ name: TEXT });
  expect("nothing changed", said(answering(person), answering(person)), []);
  expect("a key gone that a build requires", said(answering(person), answering(named)), [
    `GET /things, answer 200, age: gone, and a build requires it${READ}`,
  ]);
  expect("a key gone that came in some answers", said(answering(maybeAged), answering(named)), [
    `GET /things, answer 200, age: gone, and a build reads it where it comes${READ}`,
  ]);
  expect("a key no longer in every answer", said(answering(person), answering(maybeAged)), [
    `GET /things, answer 200, age: no longer in every answer, and a build requires it${READ}`,
  ]);
  expect("a key in every answer now", said(answering(maybeAged), answering(person)), []);

  // A new key: only a build without the tolerant reader fails, and only under a strict contract.
  const one = answering(object({ name: TEXT }, STRICT));
  const two = answering(object({ name: TEXT, extra: TEXT }, STRICT));
  const without = "a build without the tolerant reader fails on a key it does not know";
  expect("a new key, for a build that leaves it out", said(one, two), []);
  expect("a new key in every answer, for a build that fails on one", said(one, two, false), [
    `GET /things, answer 200, extra: new in every answer, and ${without}${READ}`,
  ]);
  expect(
    "a new key in some answers, for a build that fails on one",
    said(
      one,
      answering(object({ name: TEXT, extra: TEXT }, { ...STRICT, required: ["name"] })),
      false,
    ),
    [
      `note: GET /things, answer 200, extra: new in some answers: ${without}, so it may go only to a build that asks for it (in what the app reads)`,
    ],
  );
  expect(
    "a new key under a contract that is not strict",
    said(answering(named), answering(object({ name: TEXT, extra: TEXT })), false),
    [],
  );
  expect(
    "a new key where the contract is no longer strict",
    said(one, answering(object({ name: TEXT, extra: TEXT })), false),
    [`GET /things, answer 200, extra: new in every answer, and ${without}${READ}`],
  );
  expect("a new key where the contract is strict now", said(answering(named), two, false), []);

  // Fields of a request.
  expect("a new field a build must send", said(taking(named), taking(person)), [
    `POST /things, request, age: required now, and a build does not send it${SENT}`,
  ]);
  expect("a field required now", said(taking(maybeAged), taking(person)), [
    `POST /things, request, age: required now, and a build may leave it out${SENT}`,
  ]);
  expect("a new field a build may leave out", said(taking(named), taking(maybeAged)), []);
  expect("a field no longer required", said(taking(person), taking(maybeAged)), []);
  expect(
    "a field a strict body no longer takes",
    said(taking(person), taking(object({ name: TEXT }, STRICT))),
    [`POST /things, request, age: no longer taken: a body that carries it is refused${SENT}`],
  );
  expect("a field no longer read", said(taking(person), taking(named)), [
    `POST /things, request, age: no longer read: what a build sends there is dropped${SENT}`,
  ]);
  expect(
    "a field that a record takes",
    said(taking(person), taking(object({ name: TEXT }, { additionalProperties: COUNT }))),
    [],
  );
  expect(
    "a field that a record takes as another type",
    said(taking(person), taking(object({ name: TEXT }, { additionalProperties: TEXT }))),
    [`POST /things, request, age: integer became string${SENT}`],
  );

  // Routes.
  const kept = { "/kept": { get: route() } };
  const before = contract({ ...kept, "/gone": { get: route() } });
  expect("a route gone", said(before, contract(kept)), [`GET /gone: the route is gone${SENT}`]);
  expect("a route added", said(contract(kept), before), []);
  expect(
    "a method gone",
    said(
      contract({ "/things": { get: route(), put: route() } }),
      contract({ "/things": { get: route() } }),
    ),
    [`PUT /things: the route is gone${SENT}`],
  );
  const byId = (name: string, schema: Part): Doc =>
    contract({
      [`/things/{${name}}`]: {
        get: route({ parameters: [{ name, in: "path", required: true, schema }] }),
      },
    });
  expect("a place in a path under another name", said(byId("id", TEXT), byId("thingId", TEXT)), []);
  expect("a place in a path that takes less", said(byId("id", TEXT), byId("thingId", uuid)), [
    `GET /things/{id}, path parameter id: format none became uuid${SENT}`,
  ]);
  expect(
    "the panel's routes are not the app's",
    said(
      contract({
        "/admin/people": { get: route() },
        "/administrators": { get: route() },
      }),
      contract({}),
    ),
    [`GET /administrators: the route is gone${SENT}`],
  );

  // A session.
  const things = (more: Part = {}): Part => ({ "/things": { get: route(more) } });
  const session = { security: [{ session: [] }] };
  const [open, locked] = [contract(things()), contract(things(session))];
  expect("a session needed where none was", said(open, locked), [
    `GET /things: needs session now${SENT}`,
  ]);
  expect("a session no longer needed", said(locked, open), []);
  expect("a session needed as before", said(locked, locked), []);
  expect(
    "a session taken and not needed",
    said(open, contract(things({ security: [{ session: [] }, {}] }))),
    [],
  );
  expect(
    "two proofs needed together",
    said(locked, contract(things({ security: [{ session: [], device: [] }] }))),
    [`GET /things: needs session and device now${SENT}`],
  );
  expect(
    "one of two proofs, and a build has one",
    said(locked, contract(things({ security: [{ device: [] }, { session: [] }] }))),
    [],
  );
  expect(
    "one of two proofs, and a build has neither",
    said(open, contract(things({ security: [{ device: [] }, { session: [] }] }))),
    [`GET /things: needs device or session now${SENT}`],
  );

  // Parameters.
  const asking = (...parameters: Part[]): Doc => contract(things({ parameters }));
  const page = (more: Part = {}): Part => ({ name: "page", in: "query", schema: COUNT, ...more });
  const must = { required: true };
  expect("a new parameter a build must send", said(asking(), asking(page(must))), [
    `GET /things, query parameter page: required now, and a build does not send it${SENT}`,
  ]);
  expect("a new parameter a build may leave out", said(asking(), asking(page())), []);
  expect("a parameter required now", said(asking(page()), asking(page(must))), [
    `GET /things, query parameter page: required now, and a build may leave it out${SENT}`,
  ]);
  expect("a parameter no longer required", said(asking(page(must)), asking(page())), []);
  expect("a parameter gone", said(asking(page()), asking()), [
    `GET /things, query parameter page: no longer taken${SENT}`,
  ]);
  const sorted = (...values: string[]): Doc => asking(page({ schema: listed(...values) }));
  expect("a parameter that takes less", said(sorted("a", "b"), sorted("a")), [
    `GET /things, query parameter page: no longer takes "b"${SENT}`,
  ]);
  expect("a parameter that takes more", said(sorted("a"), sorted("a", "b")), []);
  expect(
    "a query parameter under another case",
    said(asking(page({ name: "Page" })), asking(page())),
    [`GET /things, query parameter Page: no longer taken${SENT}`],
  );
  expect("a parameter in another place", said(asking(page()), asking(page({ in: "header" }))), [
    `GET /things, query parameter page: no longer taken${SENT}`,
  ]);

  // A request's body.
  const posting = (requestBody?: Part): Doc =>
    contract({ "/things": { post: route(requestBody ? { requestBody } : {}) } });
  const needed = { required: true, ...json(TEXT) };
  expect("a body required where none was sent", said(posting(), posting(needed)), [
    `POST /things, request: a body is required now, and a build sends none${SENT}`,
  ]);
  expect("a body required that a build may leave out", said(posting(json(TEXT)), posting(needed)), [
    `POST /things, request: a body is required now, and a build may send none${SENT}`,
  ]);
  expect("a body a build may send", said(posting(), posting(json(TEXT))), []);
  expect("a body no longer read", said(posting(json(TEXT)), posting()), [
    `POST /things, request: its body is no longer read${SENT}`,
  ]);
  const forms = {
    content: { ...media("application/json", TEXT), ...media("multipart/form-data", TEXT) },
  };
  expect("a body no longer taken in one of its forms", said(posting(forms), posting(json(TEXT))), [
    `POST /things, request: no longer taken as multipart/form-data${SENT}`,
  ]);

  // An answer's statuses and bodies.
  const answers = (responses: Part, schemas?: Part): Doc =>
    contract({ "/things": { get: { responses } } }, schemas);
  const envelope = { ErrorResponse: object({ error: object({ code: TEXT, message: TEXT }) }) };
  const refusal = json(ref("ErrorResponse"));
  const own = json(object({ reason: TEXT }));
  const ok = { 200: json(TEXT) };
  expect("a new status of success", said(answers(ok), answers({ ...ok, 201: json(TEXT) })), [
    `GET /things, answer 201: a new status${READ}`,
  ]);
  expect("a redirect where none was", said(answers(ok), answers({ ...ok, 302: {} })), [
    `GET /things, answer 302: a new status${READ}`,
  ]);
  expect("a status gone", said(answers({ ...ok, 201: json(TEXT) }), answers(ok)), []);
  expect(
    "a new refusal in the envelope",
    said(
      answers({ ...ok, 404: refusal }, envelope),
      answers({ ...ok, 404: refusal, 409: refusal }, envelope),
    ),
    [],
  );
  expect(
    "a new refusal in a shape of its own",
    said(
      answers({ ...ok, 404: refusal }, envelope),
      answers({ ...ok, 404: refusal, 409: own }, envelope),
    ),
    [`GET /things, answer 409, error: gone, and a build requires it${READ}`],
  );
  expect(
    "a new refusal, in a document that names no envelope",
    said(answers(ok), answers({ ...ok, 401: own })),
    [],
  );
  expect(
    "a new refusal without a body",
    said(answers(ok, envelope), answers({ ...ok, 404: {} }, envelope)),
    [],
  );
  expect(
    "the envelope itself changed, under two statuses of one route",
    said(
      answers({ ...ok, 404: refusal, 409: refusal }, envelope),
      answers(
        { ...ok, 404: refusal, 409: refusal },
        { ErrorResponse: object({ error: object({ code: TEXT }) }) },
      ),
    ),
    [
      "ErrorResponse, error.message: gone, and a build requires it (breaks what the app reads from GET /things)",
    ],
  );
  expect("a body gone", said(answers(ok), answers({ 200: {} })), [
    `GET /things, answer 200: has no body now${READ}`,
  ]);
  expect(
    "a body in another form",
    said(answers(ok), answers({ 200: { content: media("text/plain", TEXT) } })),
    [`GET /things, answer 200: no longer comes as application/json${READ}`],
  );

  // Components: a finding is told once, under the innermost name both documents have there.
  const reached = (count: number, thing: Part): Doc =>
    contract(
      Object.fromEntries(
        ["/a", "/b", "/c", "/d"]
          .slice(0, count)
          .map((path) => [path, { get: { responses: { 200: json(ref("Thing")) } } }]),
      ),
      { Thing: thing },
    );
  const nameGone = "Thing, name: gone, and a build requires it (breaks what the app reads from";
  for (const [count, routes] of [
    [1, "GET /a"],
    [3, "GET /a, GET /b, GET /c"],
    [4, "GET /a, GET /b, GET /c and 1 more"],
  ] as const) {
    expect(
      `a component's finding, with ${count} of its routes`,
      said(reached(count, named), reached(count, object({}))),
      [`${nameGone} ${routes})`],
    );
  }
  const both = (schema: Part): Doc =>
    contract(
      {
        "/things": {
          get: { responses: { 200: json(ref("Kind")) } },
          post: route({ requestBody: json(ref("Kind")) }),
        },
      },
      { Kind: schema },
    );
  expect(
    "a component read and sent, with a value more",
    said(both(listed("a")), both(listed("a", "b"))),
    ['Kind: may say "b" now (breaks what the app reads from GET /things)'],
  );
  expect(
    "a component read and sent, with a value fewer",
    said(both(listed("a", "b")), both(listed("a"))),
    ['Kind: no longer takes "b" (breaks what the app sends to POST /things)'],
  );
  expect("a component read and sent, in another type", said(both(TEXT), both(COUNT)), [
    "Kind: string became integer (breaks what the app reads from GET /things)",
    "Kind: string became integer (breaks what the app sends to POST /things)",
  ]);
  expect(
    "a component under another name",
    said(answering(ref("Old"), { Old: named }), answering(ref("New"), { New: named })),
    [],
  );
  expect(
    "a component under another name and in another shape",
    said(answering(ref("Old"), { Old: named }), answering(ref("New"), { New: object({}) })),
    [`GET /things, answer 200, name: gone, and a build requires it${READ}`],
  );
  expect(
    "a component written out in place",
    said(answering(ref("Thing"), { Thing: named }), answering(named)),
    [],
  );
  const tree = (name: Part): Part => ({
    Tree: object({ name, children: { type: "array", items: ref("Tree") } }),
  });
  expect(
    "a component that holds itself",
    said(answering(ref("Tree"), tree(TEXT)), answering(ref("Tree"), tree(COUNT))),
    ["Tree, name: string became integer (breaks what the app reads from GET /things)"],
  );
  const nested = (inner: Part): Part => ({ Outer: object({ inner: ref("Inner") }), Inner: inner });
  expect(
    "a component inside a component",
    said(answering(ref("Outer"), nested(named)), answering(ref("Outer"), nested(object({})))),
    ["Inner, name: gone, and a build requires it (breaks what the app reads from GET /things)"],
  );
  expect("a reference that leads nowhere", said(answering(TEXT), answering(ref("Missing"))), [
    `GET /things, answer 200: string became anything${READ}`,
  ]);

  // The chat socket's frames, which no route carries.
  const frame = (type: string, more: Part = {}): Part =>
    object({ type: listed(type), ...more }, STRICT);
  const fromSocket = " (breaks what the app reads from the chat socket (GET /ws))";
  const toSocket = " (breaks what the app sends to the chat socket (GET /ws))";
  const server = [frame("ready"), frame("message", { text: TEXT })];
  const client = { oneOf: [ref("AuthFrame"), ref("PongFrame")] };
  const frames = { AuthFrame: frame("auth", { token: TEXT }), PongFrame: frame("pong") };
  const socket = (schemas: Part): Doc =>
    contract({}, { ServerFrame: { oneOf: server }, ClientFrame: client, ...frames, ...schemas });
  expect(
    "a new kind of frame from the API",
    said(socket({}), socket({ ServerFrame: { oneOf: [...server, frame("typing")] } })),
    [`ServerFrame: may be type "typing" now${fromSocket}`],
  );
  expect(
    "a kind of frame the API no longer sends",
    said(socket({ ServerFrame: { oneOf: [...server, frame("typing")] } }), socket({})),
    [],
  );
  expect(
    "a frame of the app's that has to say more",
    said(socket({}), socket({ AuthFrame: frame("auth", { token: TEXT, device: TEXT }) })),
    [`ClientFrame, (type "auth").device: required now, and a build does not send it${toSocket}`],
  );
  expect(
    "a frame of the app's no longer taken",
    said(socket({}), socket({ ClientFrame: { oneOf: [ref("AuthFrame")] } })),
    [`ClientFrame: type "pong" is no longer taken${toSocket}`],
  );
  expect(
    "the frames gone from the document",
    said(socket({}), contract({}, { ClientFrame: client, ...frames })),
    [`ServerFrame: gone from the document, so nothing holds the socket's frames${fromSocket}`],
  );
  expect("the frames new to the document", said(contract({}), socket({})), []);
  const carried = (body: Part): Doc =>
    contract(
      { "/messages": { get: { responses: { 200: json(ref("Message")) } } } },
      {
        ServerFrame: { oneOf: [frame("message", { message: ref("Message") })] },
        Message: object({ body }),
      },
    );
  expect("a component that a route and a frame both carry", said(carried(TEXT), carried(COUNT)), [
    "Message, body: string became integer (breaks what the app reads from GET /messages, the chat socket (GET /ws))",
  ]);

  // The line that lets a meant break through.
  const routeGone = `GET /gone: the route is gone${SENT}`;
  const noWhy =
    "Contract-break: GET /gone does not say why: after the name, say why and on whose word";
  const line = (...messages: string[]): string[] =>
    said(before, contract(kept), true, messages.join("\n"));
  expect(
    "a break that is meant",
    line(
      "Drop the old screen's route",
      "",
      "Contract-break: GET /gone its screen went with #1 (the maintainer, 01/01/2027)",
    ),
    [`meant: ${routeGone}`],
  );
  expect("a line in other letters", line("contract-break: get /gone, with its screen"), [
    `meant: ${routeGone}`,
  ]);
  expect("a line that does not say why", line("Contract-break: GET /gone"), [routeGone, noWhy]);
  expect("a line whose why is a number", line("Contract-break: GET /gone #1"), [routeGone, noWhy]);
  expect("a line that does not start its line", line("see Contract-break: GET /gone, as agreed"), [
    routeGone,
  ]);
  expect("a line that names nothing", line("Contract-break: 2027, as agreed"), [routeGone]);
  expect(
    "two lines for one break, the second with its why",
    line("Contract-break: GET /gone", "Contract-break: GET /gone its screen went"),
    [`meant: ${routeGone}`],
  );
  expect(
    "two lines for one break, the first with its why",
    line("Contract-break: GET /gone its screen went", "Contract-break: GET /gone"),
    [`meant: ${routeGone}`],
  );
  expect(
    "a line for what the change leaves whole",
    line("Contract-break: GET /kept", "Contract-break: GET /gone its screen went"),
    [
      "note: a Contract-break line names GET /kept, which this change leaves whole",
      `meant: ${routeGone}`,
    ],
  );
  expect(
    "a line covers its own route only",
    said(
      contract({ "/a": { get: route() }, "/b": { get: route() } }),
      contract({}),
      true,
      "Contract-break: GET /a went with its screen",
    ),
    [`meant: GET /a: the route is gone${SENT}`, `GET /b: the route is gone${SENT}`],
  );
  expect(
    "a component's line covers all of it",
    said(
      answering(ref("Thing"), { Thing: person }),
      answering(ref("Thing"), { Thing: object({}) }),
      true,
      "Contract-break: Thing: the screen reads neither since #2 (the maintainer, 02/01/2027)",
    ),
    [
      "meant: Thing, age: gone, and a build requires it (breaks what the app reads from GET /things)",
      "meant: Thing, name: gone, and a build requires it (breaks what the app reads from GET /things)",
    ],
  );
  expect(
    "a note needs no line, and a line for it names nothing broken",
    said(
      one,
      answering(object({ name: TEXT, extra: TEXT }, { ...STRICT, required: ["name"] })),
      false,
      "Contract-break: GET /things it goes only to a build that asks",
    ),
    [
      "note: GET /things, answer 200, extra: new in some answers",
      "note: a Contract-break line names GET /things, which this change leaves whole",
    ],
  );
  const twoGone = findingsOf(
    contract({ "/things": { get: route() }, "/others": { get: route() } }),
    contract({}),
    true,
  );
  expect(
    "the lines to write are for what is refused, not for what is meant",
    judged(twoGone, "Contract-break: GET /things its screen went (the maintainer)").subjects,
    ["GET /others"],
  );

  selfTestClone(expect);
  console.log(`✔ check-contract self-test: ${cases} cases`);
}

/**
 * The command as it is wired, in a throwaway repository: which commit is the baseline, how its
 * build reads, whose messages count, and how it ends. Git runs without the user's or the
 * system's settings.
 */
function selfTestClone(expect: (name: string, got: string[], wanted: string[]) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "check-contract-"));
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"));
  const env = {
    ...Object.fromEntries(inherited),
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "self-test",
    GIT_AUTHOR_EMAIL: "self-test@example.invalid",
    GIT_COMMITTER_NAME: "self-test",
    GIT_COMMITTER_EMAIL: "self-test@example.invalid",
  };
  const sh = (...args: string[]): string => {
    const done = spawnSync("git", args, { cwd: dir, env, encoding: "utf8" });
    if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
    return done.stdout.trim();
  };
  /** How the command ended, then what it printed, line by line. */
  const run = (...args: string[]): string[] => {
    const script = join(dir, "scripts", "check-contract.ts");
    const done = spawnSync(process.execPath, [script, ...args], {
      cwd: dir,
      env,
      encoding: "utf8",
    });
    const printed = `${done.stdout}\n${done.stderr}`.split("\n").filter((each) => each !== "");
    return [`exit ${done.status}`, ...printed];
  };
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  /** A commit of everything in the folder, by its first eight characters, as the command names one. */
  const commit = (message: string): string => {
    sh("add", "-A");
    sh("commit", "-q", "--allow-empty", "-m", message);
    return sh("rev-parse", "HEAD").slice(0, 8);
  };
  /** GET /things, which answers a strict object of these keys, beside a route of the panel's. */
  const thing = (properties: Part, more: Part = {}): string => {
    const answer = json(object(properties, { ...STRICT, ...more }));
    const paths = {
      "/things": { get: { responses: { 200: answer } } },
      "/admin/people": { get: route() },
    };
    return `${JSON.stringify(contract(paths))}\n`;
  };
  const passes = (from: string, reads = "", but = ""): string =>
    `✔ check-contract: a build of ${from}${reads} can live with this change${but}`;
  const meantToo = ", but for what is meant";
  try {
    // No branch of the name: the baseline is origin's main, as in a worktree.
    sh("init", "-q", "-b", "trunk");
    write("package.json", '{ "type": "module" }\n');
    write("scripts/check-contract.ts", readFileSync(import.meta.filename, "utf8"));
    write(
      "scripts/lib/self-test.ts",
      readFileSync(join(import.meta.dirname, "lib", "self-test.ts"), "utf8"),
    );
    const bare = commit("the check alone");
    write(DOCUMENT, thing({ name: TEXT }));
    const first = commit("a contract, and no reader that leaves a key out");
    sh("update-ref", "refs/remotes/origin/main", "HEAD");
    const unread = ", which fails on a key it does not know,";
    expect("the clone: nothing changed", run(), ["exit 0", `${passes(first, unread)} (routes: 1)`]);

    write(DOCUMENT, thing({ name: TEXT, extra: TEXT }, { required: ["name"] }));
    expect("the clone: a note refuses nothing", run(), [
      "exit 0",
      "note: GET /things, answer 200, extra: new in some answers",
      `${passes(first, unread)} (routes: 1)`,
    ]);
    write(DOCUMENT, thing({ name: TEXT, extra: TEXT }));
    const keyRefused = [
      "exit 1",
      "✖ GET /things, answer 200, extra: new in every answer, and a build without the tolerant reader fails on a key it does not know (breaks what the app reads)",
      `A build of ${first} cannot live with the above.`,
      "A break that is meant passes with its line in a commit message of the change:",
      "    Contract-break: GET /things <why, and on whose word>",
    ];
    expect("the clone: the working tree's document, uncommitted", run(), keyRefused);

    // How the baseline's build reads is in the baseline's tree, not in the change's.
    write(READER, "\n");
    sh("checkout", "-q", "-b", "early");
    commit("a key, and the reader with it");
    expect("the clone: the reader arrives with the change", run(), keyRefused);

    sh("checkout", "-q", "trunk");
    write(READER, "\n");
    write(DOCUMENT, thing({ name: TEXT, more: TEXT }));
    // A line that main already has excuses nothing that comes after it.
    const second = commit(
      "the reader\n\nContract-break: GET /things an older break, which main already has",
    );
    sh("update-ref", "refs/remotes/origin/main", "HEAD");
    sh("checkout", "-q", "early");
    expect("the clone: a branch is held to the main it left", run(), keyRefused);

    sh("checkout", "-q", "-b", "late", "trunk");
    write(DOCUMENT, thing({ name: TEXT, more: TEXT, extra: TEXT }));
    commit("a key");
    expect("the clone: a key more, for a main with the reader", run(), [
      "exit 0",
      `${passes(second)} (routes: 1)`,
    ]);
    expect(
      "the clone: --base names the baseline, and the messages count from it",
      run("--base", first),
      [
        "exit 0",
        "meant: GET /things, answer 200, extra: new in every answer",
        "meant: GET /things, answer 200, more: new in every answer",
        `${passes(first, unread, meantToo)} (routes: 1, meant: 2)`,
      ],
    );

    write(DOCUMENT, `${JSON.stringify(contract({}))}\n`);
    const broken = commit("no routes");
    const routeGone = "GET /things: the route is gone (breaks what the app sends)";
    const refused = [
      "exit 1",
      `✖ ${routeGone}`,
      `A build of ${second} cannot live with the above.`,
      "A break that is meant passes with its line in a commit message of the change:",
      "    Contract-break: GET /things <why, and on whose word>",
    ];
    const let_through = [
      "exit 0",
      `meant: ${routeGone}`,
      `${passes(second, "", meantToo)} (routes: 1, meant: 1)`,
    ];
    expect("the clone: a break", run(), refused);
    const meant = commit(
      "Say why\n\nContract-break: GET /things its screen went with #1 (the maintainer, 01/01/2027)",
    );
    expect("the clone: the break with its line in a later commit", run(), let_through);

    sh("rm", "-q", DOCUMENT);
    const emptied = commit("no document");

    // --head reads a commit's document and messages, whatever is checked out.
    sh("checkout", "-q", "trunk");
    expect("the clone: --head, before the line was written", run("--head", broken), refused);
    expect("the clone: --head, with the line", run("--head", meant), let_through);
    expect("the clone: the working tree, with the baseline checked out", run(), [
      "exit 0",
      `${passes(second)} (routes: 1)`,
    ]);

    expect("the clone: --head, a commit without the document", run("--head", emptied), [
      "exit 2",
      `✖ no ${DOCUMENT} to read at ${emptied}`,
    ]);
    expect("the clone: a flag without its commit", run("--base"), [
      "exit 2",
      "✖ --base needs a commit",
    ]);
    expect("the clone: a flag where a commit should be", run("--head", "--base", first), [
      "exit 2",
      "✖ --head needs a commit",
    ]);
    expect("the clone: a baseline nobody has", run("--base", "nowhere"), [
      "exit 2",
      "✖ nowhere and HEAD share no commit here",
    ]);
    expect("the clone: a baseline without the document", run("--base", bare), [
      "exit 2",
      `✖ no ${DOCUMENT} to read at ${bare}`,
    ]);
    for (const [what, text] of [
      ["does not parse", "{"],
      ["is no object", "[]"],
    ] as const) {
      write(DOCUMENT, text);
      expect(`the clone: a document that ${what}`, run(), [
        "exit 2",
        `✖ no ${DOCUMENT} to read in the working tree`,
      ]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function git(args: string[]): string {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** The document from where `read` finds it; without one there is nothing to hold. */
function documentFrom(read: () => string, where: string): Doc {
  try {
    const document: unknown = JSON.parse(read());
    if (isPart(document)) return document;
  } catch {
    // Said below, as a document that is no object is.
  }
  console.error(`✖ no ${DOCUMENT} to read ${where}`);
  process.exit(2);
}

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  if (at === -1) return undefined;
  const value = process.argv[at + 1];
  if (value === undefined || value.startsWith("--")) {
    console.error(`✖ ${name} needs a commit`);
    process.exit(2);
  }
  return value;
}

if (process.argv.includes("--self-test")) {
  selfTest();
  process.exit(0);
}

const [baseFlag, headFlag] = [flag("--base"), flag("--head")];

const base = baseFlag ?? "origin/main";
const tip = headFlag ?? "HEAD";
let from: string;
try {
  from = git(["merge-base", base, tip]).trim();
} catch {
  console.error(
    `✖ ${base} and ${tip} share no commit here: fetch ${base}, and the whole history with it (fetch-depth: 0 in CI)`,
  );
  process.exit(2);
}
const short = from.slice(0, 8);
const before = documentFrom(() => git(["show", `${from}:${DOCUMENT}`]), `at ${short}`);
const after =
  headFlag === undefined
    ? documentFrom(() => readFileSync(join(ROOT, DOCUMENT), "utf8"), "in the working tree")
    : documentFrom(() => git(["show", `${headFlag}:${DOCUMENT}`]), `at ${headFlag}`);
// The baseline's own tree says how its app reads: with the reader that leaves a key out, or without it.
const tolerant = git(["ls-tree", "--name-only", from, "--", READER]).trim() !== "";
const { problems, meant, notes, subjects } = judged(
  findingsOf(before, after, tolerant),
  git(["log", "--format=%B", `${from}..${tip}`]),
);
for (const note of notes) console.log(`note: ${note}`);
for (const each of meant) console.log(`meant: ${each}`);
for (const problem of problems) console.error(`✖ ${problem}`);
if (problems.length > 0) {
  const lines = subjects.map(
    (subject) => `    Contract-break: ${subject} <why, and on whose word>`,
  );
  console.error(
    `\nA build of ${short} cannot live with the above. Keep the old shape beside the new one, or answer the new one only to a build that asks for it (ADR-003).\nA break that is meant passes with its line in a commit message of the change:\n${lines.join("\n")}`,
  );
  process.exit(1);
}
const routes = Object.entries(partOf(before.paths))
  .filter(([path]) => !path.startsWith(PANEL))
  .flatMap(([, item]) => METHODS.filter((method) => isPart(partOf(item)[method]))).length;
const reads = tolerant ? "" : ", which fails on a key it does not know,";
const but = meant.length > 0 ? ", but for what is meant" : "";
const counted = meant.length > 0 ? `, meant: ${meant.length}` : "";
console.log(
  `✔ check-contract: a build of ${short}${reads} can live with this change${but} (routes: ${routes}${counted})`,
);
