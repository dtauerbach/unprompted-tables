import { createHash } from "node:crypto";
import type { publishVerdictFixture } from "./spectator-verdict";

type H4eSnapshot = NonNullable<ReturnType<typeof publishVerdictFixture>>;
const PUBLIC_REASONS = ["withdrawn", "out_of_scope", "not_eligible"] as const;
type Reason = (typeof PUBLIC_REASONS)[number];
type Judging =
  | { state: "pending" | "approved" }
  | { state: "excluded"; reason: Reason };
type Approval = { reviewer: string; snapshot_digest: string };
type Result = H4eSnapshot & { judging: Judging };

function publicState(proposal: unknown): Judging {
  if (typeof proposal !== "object" || !proposal) return { state: "pending" };
  const keys = Object.keys(proposal);
  if (keys.some((k) => k !== "state" && k !== "reason"))
    return { state: "pending" };
  if ("state" in proposal && proposal.state === "approved" && keys.length === 1)
    return { state: "approved" };
  if (
    "state" in proposal &&
    proposal.state === "excluded" &&
    "reason" in proposal
  ) {
    const reason = PUBLIC_REASONS.find((value) => value === proposal.reason);
    if (reason) return { state: "excluded", reason };
  }
  return { state: "pending" };
}

function snapshot(base: H4eSnapshot, judging: Judging): Result {
  return {
    event: base.event,
    team: base.team,
    digest: base.digest,
    pin: {
      store: base.pin.store,
      ref: base.pin.ref,
      revision: base.pin.revision,
    },
    verdict: {
      status: base.verdict.status,
      reason: base.verdict.reason,
      pr_state: base.verdict.pr_state,
    } as H4eSnapshot["verdict"],
    judging,
  };
}
function hash(value: Result): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

// The base is the separately approved H4e fixture output, not an observation.
export function digestResults(base: H4eSnapshot, proposal: unknown): string {
  return hash(snapshot(base, publicState(proposal)));
}

export function projectResults(
  expectedHost: string,
  approvedH4e: H4eSnapshot,
  proposal: unknown,
  approval: Approval | null,
): Result {
  const proposed = snapshot(approvedH4e, publicState(proposal));
  if (
    approval?.reviewer === expectedHost &&
    approval.snapshot_digest === hash(proposed)
  )
    return proposed;
  return snapshot(approvedH4e, { state: "pending" });
}
