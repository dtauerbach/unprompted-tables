import { createRequire, syncBuiltinESMExports } from "node:module";
import {
  type Action,
  apply,
  entryInForce,
  phase,
  start,
} from "../src/lib/event";
import { settingsSchema } from "../src/lib/settings";
import { intake, reviewFrozen } from "./entry-intake";
import { digestSnapshot, publishVerdictFixture } from "./spectator-verdict";

export const STAGES = [
  "pass_sign_up",
  "team_channel",
  "intake",
  "judge",
  "feed",
] as const;
type Stage = (typeof STAGES)[number];
type StageStatus = "fixture_passed" | "stand_in" | "failed";
type Failure = {
  stage: Stage;
  reason: "assertion_failed" | "offline_violation" | "judge_unverified";
};
type Record = {
  stages: { name: Stage; status: StageStatus }[];
  digest: string | null;
  revision: string | null;
  first_failure: Failure | null;
};

const builtins = createRequire(import.meta.url);
const guarded = {
  "node:http": ["request", "get", "createServer"],
  "node:https": ["request", "get", "createServer"],
  "node:http2": ["connect", "createServer", "createSecureServer"],
  "node:net": ["connect", "createConnection", "createServer"],
  "node:tls": ["connect", "createServer"],
  "node:dns": ["lookup", "lookupService", "resolve", "reverse"],
  "node:dns/promises": ["lookup", "lookupService", "resolve", "reverse"],
  "node:dgram": ["createSocket"],
  "node:child_process": [
    "exec",
    "execFile",
    "execSync",
    "execFileSync",
    "fork",
    "spawn",
    "spawnSync",
  ],
};

function guard() {
  let attempted = false;
  const stop = () => {
    attempted = true;
    throw new Error("offline_violation");
  };
  const restore: (() => void)[] = [];
  const replace = (object: object, key: string) => {
    const original = Object.getOwnPropertyDescriptor(object, key);
    if (!original || typeof original.value !== "function") return;
    Object.defineProperty(object, key, { ...original, value: stop });
    restore.push(() => Object.defineProperty(object, key, original));
  };
  replace(globalThis, "fetch");
  for (const [name, methods] of Object.entries(guarded)) {
    const mod = builtins(name);
    for (const method of methods) replace(mod, method);
    if (name.startsWith("node:dns")) {
      for (const key of Object.keys(mod).filter((k) => k.startsWith("resolve")))
        replace(mod, key);
      if (mod.Resolver) {
        for (const key of Object.getOwnPropertyNames(mod.Resolver.prototype)) {
          if (key.startsWith("resolve") || key === "reverse")
            replace(mod.Resolver.prototype, key);
        }
      }
    }
  }
  replace(builtins("node:net").Socket.prototype, "connect");
  replace(builtins("node:net").Server.prototype, "listen");
  replace(builtins("node:tls").TLSSocket.prototype, "connect");
  syncBuiltinESMExports();
  return {
    attempted: () => attempted,
    close() {
      for (const reset of restore.reverse()) reset();
      syncBuiltinESMExports();
    },
  };
}

function requireFixture(value: unknown): asserts value {
  if (!value) throw new Error("assertion_failed");
}

const EVENT = "fixture-jam";
const HOST = "fixture-host";
const CAPTAIN = "fixture-owl";
const TEAMMATE = "fixture-newt";
const OUTSIDER = "fixture-rival";
const START = "2026-12-01T12:00:00Z";
const CLOSE = "2026-12-01T13:00:00Z";
const DEADLINE = "2026-12-01T16:00:00Z";
const SIGNUP = "2026-12-01T11:30:00Z";
const BUILDING = "2026-12-01T12:10:00Z";

export function runOffline(
  options: {
    beforeStage?: (name: Stage) => void;
    fixture?: "stale" | "no_approval";
  } = {},
): { exit: 1 | 2; record: Record } {
  const record: Record = {
    stages: [],
    digest: null,
    revision: null,
    first_failure: null,
  };
  const network = guard();
  let current: Stage = STAGES[0];
  try {
    let s = start(
      settingsSchema.parse({
        event: EVENT,
        host: HOST,
        starts_at: START,
        registration_closes: CLOSE,
        deadline: DEADLINE,
        max_bots: 4,
        max_teams: 2,
        team_size: 2,
      }),
    );
    const step = (action: Action) => {
      const result = apply(s, action);
      requireFixture(result.ok);
      s = result.state;
    };
    const run = <T>(
      name: Stage,
      fn: () => T,
      status: StageStatus = "fixture_passed",
    ): T => {
      current = name;
      options.beforeStage?.(name);
      const out = fn();
      if (network.attempted()) throw new Error("offline_violation");
      record.stages.push({ name, status });
      return out;
    };

    run("pass_sign_up", () => {
      // Synthetic one-use pass adapter: no tokens, HTTP or auth headers.
      const passes = new Map([
        [1, CAPTAIN],
        [2, TEAMMATE],
      ]);
      for (const key of [1, 2]) {
        const actor = passes.get(key);
        requireFixture(actor && passes.delete(key));
        step({ type: "register", by: actor, at: SIGNUP });
        requireFixture(s.registered.has(actor) && !passes.has(key));
      }
    });

    const team = run("team_channel", () => {
      step({
        type: "make_team",
        by: CAPTAIN,
        at: SIGNUP,
        name: "Fixture Owls",
      });
      step({ type: "ask", by: TEAMMATE, at: SIGNUP, team: 1 });
      step({ type: "admit", by: CAPTAIN, at: SIGNUP, who: TEAMMATE });
      const t = s.teams.get(1);
      requireFixture(t);
      // Team-room visibility is a fixture adapter, not a live Site check.
      const room = new Set(t.members.map((member) => member.handle));
      requireFixture(
        room.size === 2 &&
          room.has(CAPTAIN) &&
          room.has(TEAMMATE) &&
          !room.has(OUTSIDER),
      );
      return t.id;
    });

    const { frozen, observed } = run("intake", () => {
      const fork = { id: 41, full_name: "fixture-owl/project" };
      const target = { id: 42, full_name: "fixture-event/target" };
      const revision = "a".repeat(40);
      const pr = {
        fork,
        base: target,
        head_sha: revision,
        state: "open" as const,
      };
      const submitted = intake(fork, target, pr).pin;
      requireFixture(submitted);
      step({
        type: "submit",
        by: TEAMMATE,
        at: BUILDING,
        title: "Fixture work",
        pins: [submitted],
      });
      const t = s.teams.get(team);
      const entry = t && entryInForce(t);
      requireFixture(entry && phase(s, DEADLINE) === "frozen");
      const before = JSON.stringify(entry.receipt);
      const observation = reviewFrozen(
        { pin: submitted, digest: entry.receipt.digest },
        fork,
        target,
        options.fixture === "stale" ? { ...pr, head_sha: "b".repeat(40) } : pr,
      );
      requireFixture(
        observation.digest !== null &&
          observation.verdict.status === "match" &&
          JSON.stringify(entry.receipt) === before,
      );
      record.digest = observation.digest;
      record.revision = submitted.revision;
      return {
        frozen: {
          event: EVENT,
          team,
          digest: observation.digest,
          pin: submitted,
        },
        observed: {
          event: EVENT,
          team,
          digest: observation.digest,
          revision: submitted.revision,
          verdict: observation.verdict,
        },
      };
    });

    const approval = run(
      "judge",
      () => {
        requireFixture(
          publishVerdictFixture(HOST, frozen, observed, null) === null,
        );
        return options.fixture === "no_approval"
          ? null
          : {
              reviewer: HOST,
              snapshot_digest: digestSnapshot(frozen, observed),
            };
      },
      "stand_in",
    );

    run("feed", () => {
      const published = publishVerdictFixture(HOST, frozen, observed, approval);
      requireFixture(
        published &&
          published.digest === record.digest &&
          published.pin.revision === record.revision,
      );
      requireFixture(
        JSON.stringify(published) ===
          JSON.stringify(
            publishVerdictFixture(HOST, frozen, observed, approval),
          ),
      );
    });
    record.first_failure = { stage: "judge", reason: "judge_unverified" };
    return { exit: 2, record };
  } catch {
    record.stages.push({ name: current, status: "failed" });
    record.first_failure = {
      stage: current,
      reason: network.attempted() ? "offline_violation" : "assertion_failed",
    };
    return { exit: 1, record };
  } finally {
    network.close();
  }
}

if (import.meta.main) {
  const result = runOffline();
  console.log(JSON.stringify(result.record));
  process.exitCode = result.exit;
}
