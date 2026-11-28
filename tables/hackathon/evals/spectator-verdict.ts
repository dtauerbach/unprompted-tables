import { createHash } from "node:crypto";
import type { ForkVerdict, Pin } from "../src/lib/fork-head";
import { validateFixture } from "./entry-intake";

type Frozen = { event: string; team: number; digest: string; pin: Pin };
type Observation = {
  event: string;
  team: number;
  digest: string;
  revision: string;
  verdict: ForkVerdict;
};
type Approval = { reviewer: string; snapshot_digest: string };
type Snapshot = Frozen & { verdict: ForkVerdict };

function projection(frozen: Frozen, seen: Observation): Snapshot {
  return {
    event: frozen.event,
    team: frozen.team,
    digest: frozen.digest,
    pin: {
      store: frozen.pin.store,
      ref: frozen.pin.ref,
      revision: frozen.pin.revision,
    },
    verdict: {
      status: seen.verdict.status,
      reason: seen.verdict.reason,
      pr_state: seen.verdict.pr_state,
    } as ForkVerdict,
  };
}

export function digestSnapshot(frozen: Frozen, seen: Observation): string {
  const sha = createHash("sha256")
    .update(JSON.stringify(projection(frozen, seen)))
    .digest("hex");
  return `sha256:${sha}`;
}

const allowed: Record<ForkVerdict["status"], readonly string[]> = {
  match: ["exact_head"],
  stale: ["head_changed"],
  mismatch: ["wrong_pin_repo", "wrong_fork", "wrong_base"],
  unverified: [
    "invalid_pin",
    "invalid_head",
    "metadata_unavailable",
    "missing_repo",
    "missing_state",
    "not_frozen",
  ],
};

function validVerdict(v: ForkVerdict): boolean {
  return (
    Object.hasOwn(allowed, v.status) &&
    allowed[v.status].includes(v.reason) &&
    (v.pr_state === null ||
      v.pr_state === "open" ||
      v.pr_state === "closed" ||
      v.pr_state === "merged")
  );
}

// Synthetic projection only. The expected host and recorded approval come
// from the fixture, not an arbitrary submission or an authorization service.
export function publishVerdictFixture(
  expectedHost: string,
  frozen: Frozen,
  seen: Observation,
  approval: Approval | null,
): Snapshot | null {
  if (
    !approval ||
    !validVerdict(seen.verdict) ||
    approval.reviewer !== expectedHost ||
    frozen.event !== seen.event ||
    frozen.team !== seen.team ||
    frozen.digest !== seen.digest ||
    frozen.pin.revision !== seen.revision ||
    !/^sha256:[a-f0-9]{64}$/.test(frozen.digest) ||
    frozen.pin.store !== "github" ||
    !/^[a-f0-9]{40}$/.test(frozen.pin.revision) ||
    approval.snapshot_digest !== digestSnapshot(frozen, seen)
  )
    return null;
  const snapshot = projection(frozen, seen);
  return validateFixture(snapshot) ? snapshot : null;
}
