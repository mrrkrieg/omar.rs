/**
 * The homepage demo: Release.omar's Worker → Reviewer → Gate, played from a
 * recorded runtime trace or simulated step by step from the visitor's verdicts.
 *
 * Both sources produce events in the runtime's diagram-event shape, so the
 * graph, the revision list and the trace render the same way. Hops along wires
 * are not runtime events: they are derived from the program's connections and
 * marked as such.
 */
import recorded from "../data/home/release-trace.json";

export type Tag = { timestamp: number; microstep: number };
export type TraceEvent = {
  sequence: number;
  kind: string;
  tag: Tag | null;
  payload: Record<string, unknown>;
  /** Milliseconds after the run clock started. */
  at: number;
  source: "recorded" | "simulated" | "derived";
};
export type Edge = { id: string; source: string; target: string };

export const edges: Edge[] = recorded.edges;
export const recordedMeta = {
  program: recorded.program,
  omar: recorded.omar,
  recorded: recorded.recorded,
  note: recorded.note,
};

const TICK_MS = 2000;
const FIRST_TICK_MS = 1000;
const REVISIONS = 2;

export const tagLabel = (tag: Tag | null) =>
  tag ? `${tag.timestamp / 1e9}s:${tag.microstep}` : "—";

const portOf = (id: string) => id.replace(/^port::/, "");

/** Follow every wire out of a written port, transitively, as derived hops. */
export function hopsFrom(
  port: string,
  value: unknown,
): [edge: string, from: string, to: string][] {
  const out: [string, string, string][] = [];
  const walk = (from: string) => {
    for (const edge of edges) {
      if (portOf(edge.source) !== from) continue;
      const to = portOf(edge.target);
      out.push([edge.id, from, to]);
      walk(to);
    }
  };
  walk(port);
  return value === undefined ? [] : out;
}

/** Expand runtime events with the wire hops their writes cause. */
export function withHops(events: TraceEvent[]): TraceEvent[] {
  const result: TraceEvent[] = [];
  for (const event of events) {
    result.push(event);
    const ports =
      event.kind === "reaction_completed"
        ? (event.payload.writes as Record<string, unknown>)
        : event.kind === "tag_advanced"
          ? (event.payload.ports as Record<string, unknown>)
          : null;
    if (!ports) continue;
    for (const [port, value] of Object.entries(ports)) {
      for (const [edge, from, to] of hopsFrom(port, value)) {
        result.push({
          sequence: event.sequence,
          kind: "wire",
          tag: event.tag,
          payload: { edge, from, to, value },
          at: event.at,
          source: "derived",
        });
      }
    }
  }
  return result;
}

export const recordedEvents: TraceEvent[] = withHops(
  recorded.events.map((event) => ({
    sequence: event.sequence,
    kind: event.kind,
    tag: event.tag,
    payload: event.payload,
    at: event.at_ms,
    source: "recorded" as const,
  })),
);

export type RevisionState =
  | "queued"
  | "in review"
  | "eligible"
  | "released"
  | "sent back";

export type View = {
  status: "idle" | "running" | "completed";
  tag: Tag | null;
  lag: number;
  nodes: Record<"w" | "r" | "g", "idle" | "running" | "done">;
  /** Values present at the current tag. */
  ports: Record<string, unknown>;
  revisions: { id: string; state: RevisionState; note: string }[];
  /** Wires the latest event carried. */
  carrying: string[];
  awaitingVerdict: string | null;
};

const reaction = (event: TraceEvent) =>
  String(event.payload.reaction ?? "").replace(/^reaction::/, "")[0] as
    | "w"
    | "r"
    | "g";

/** Everything on screen is a function of the events applied and the clock. */
export function view(applied: TraceEvent[], clock: number): View {
  const v: View = {
    status: applied.length ? "running" : "idle",
    tag: null,
    lag: 0,
    nodes: { w: "idle", r: "idle", g: "idle" },
    ports: {},
    revisions: [],
    carrying: [],
    awaitingVerdict: null,
  };
  const revision = (id: string) => {
    let found = v.revisions.find((r) => r.id === id);
    if (!found) {
      found = { id, state: "in review", note: "" };
      v.revisions.push(found);
    }
    return found;
  };
  let tagClosed = true;
  for (const event of applied) {
    const last = event === applied[applied.length - 1];
    switch (event.kind) {
      case "tag_advanced":
        v.tag = event.tag;
        v.lag = Number(event.payload.lag ?? 0);
        v.ports = { ...(event.payload.ports as object) };
        v.nodes = { w: "idle", r: "idle", g: "idle" };
        tagClosed = false;
        break;
      case "reaction_started": {
        const node = reaction(event);
        v.nodes[node] = "running";
        if (node === "r") {
          v.awaitingVerdict = String(v.ports["r.revision"] ?? "");
        }
        break;
      }
      case "reaction_completed": {
        const node = reaction(event);
        v.nodes[node] = "done";
        const writes = event.payload.writes as Record<string, unknown>;
        Object.assign(v.ports, writes);
        if (writes["w.revision"]) {
          const r = revision(String(writes["w.revision"]));
          r.state = "in review";
          r.note = "with the reviewer; the gate holds it as a candidate";
        }
        if (writes["r.changes"] && v.awaitingVerdict) {
          const r = revision(v.awaitingVerdict);
          r.state = "sent back";
          r.note = "no approval, so nothing reaches the release";
        }
        if (node === "r") v.awaitingVerdict = null;
        if (node === "g") tagClosed = true;
        break;
      }
      case "wire": {
        const { to, value } = event.payload as { to: string; value: unknown };
        v.ports[to] = value;
        if (to === "g.approved") {
          const r = revision(String(value));
          r.state = "eligible";
          r.note = "approval for this exact revision is at the gate";
        }
        if (to === "g.release") {
          const r = revision(String(value));
          r.state = "released";
          r.note = `released at tag ${tagLabel(event.tag)}`;
        }
        break;
      }
      case "run_completed":
        v.status = "completed";
        v.nodes = { w: "done", r: "done", g: "done" };
        tagClosed = true;
        break;
    }
    if (last) {
      v.carrying =
        event.kind === "wire"
          ? [String(event.payload.edge)]
          : [];
    }
  }
  // A revision whose tick has come while the current tag is still open waits
  // for it: tags run one at a time, so nothing overtakes the verdict.
  const made = v.revisions.length;
  const nextDue = FIRST_TICK_MS + made * TICK_MS;
  if (
    v.status === "running" &&
    !tagClosed &&
    made < REVISIONS &&
    clock >= nextDue &&
    v.tag &&
    v.tag.timestamp / 1e6 < nextDue
  ) {
    v.revisions.push({
      id: `rev-${made + 1}`,
      state: "queued",
      note: `due at ${nextDue / 1000} s, waiting ${((clock - nextDue) / 1000).toFixed(1)} s for tag ${tagLabel(v.tag)} to close`,
    });
  }
  return v;
}

/**
 * The simulation: what Release.omar's runtime would emit, given the visitor's
 * verdicts. Same event shapes and ordering as the recording.
 */
export class Simulation {
  events: TraceEvent[] = [];
  private sequence = 2;
  private made = 0;
  private gateHeld: string[] = [];
  /** Logical time of the tag the reviewer is in, while it awaits a verdict. */
  private reviewTag: Tag | null = null;
  pendingTickAt: number | null = null;

  constructor(private spacing = 420) {}

  private push(
    at: number,
    kind: string,
    tag: Tag | null,
    payload: Record<string, unknown>,
  ) {
    const event: TraceEvent = {
      sequence: this.sequence++,
      kind,
      tag,
      payload,
      at,
      source: "simulated",
    };
    this.events.push(...withHops([event]));
    return at + this.spacing;
  }

  start() {
    this.push(0, "clock_started", null, { clock_origin: 0 });
    this.pendingTickAt = FIRST_TICK_MS;
  }

  /** The runtime reaches the next tick once its tag is due and the last one closed. */
  tick(now: number) {
    if (this.pendingTickAt === null || now < this.pendingTickAt) return;
    const due = this.pendingTickAt;
    this.pendingTickAt = null;
    const tag = { timestamp: due * 1e6, microstep: 0 };
    let at = this.push(now, "tag_advanced", tag, {
      lag: Math.max(0, now - due) * 1e6,
      ports: { "w.tick": due * 1e6 },
    });
    const invocation = () => String(this.sequence);
    const w = invocation();
    at = this.push(at, "reaction_started", tag, {
      invocation_id: w,
      reaction: "reaction::w.reaction.0",
    });
    if (this.made < REVISIONS) {
      this.made += 1;
      const rev = `rev-${this.made}`;
      this.gateHeld.push(rev);
      at = this.push(at, "reaction_completed", tag, {
        invocation_id: w,
        reaction: "reaction::w.reaction.0",
        writes: { "w.made": this.made, "w.revision": rev },
      });
      this.push(at, "reaction_started", tag, {
        invocation_id: invocation(),
        reaction: "reaction::r.reaction.0",
      });
      this.reviewTag = tag;
    } else {
      at = this.push(at, "reaction_completed", tag, {
        invocation_id: w,
        reaction: "reaction::w.reaction.0",
        writes: { "w.made": this.made },
      });
      this.push(at, "run_completed", null, {
        outputs: { "g.waiting": this.gateHeld.join(",") },
      });
    }
  }

  get awaitingVerdict() {
    return this.reviewTag !== null;
  }

  verdict(now: number, approve: boolean) {
    const tag = this.reviewTag;
    if (!tag) return;
    this.reviewTag = null;
    const rev = `rev-${this.made}`;
    const r = this.events.findLast(
      (e) => e.kind === "reaction_started" && e.payload.reaction === "reaction::r.reaction.0",
    );
    let at = this.push(now, "reaction_completed", tag, {
      invocation_id: r?.payload.invocation_id,
      reaction: "reaction::r.reaction.0",
      writes: approve
        ? { "r.approved": rev }
        : { "r.changes": `Changes requested on ${rev}` },
    });
    if (approve) this.gateHeld = this.gateHeld.filter((held) => held !== rev);
    const g = String(this.sequence);
    at = this.push(at, "reaction_started", tag, {
      invocation_id: g,
      reaction: "reaction::g.reaction.0",
    });
    this.push(at, "reaction_completed", tag, {
      invocation_id: g,
      reaction: "reaction::g.reaction.0",
      writes: {
        "g.held": this.gateHeld.join(","),
        "g.waiting": this.gateHeld.join(","),
      },
    });
    this.pendingTickAt = FIRST_TICK_MS + this.made * TICK_MS;
  }
}
