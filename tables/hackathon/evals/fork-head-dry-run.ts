import {
  compareForkHead,
  type ForkVerdict,
  type Pin,
  type PrObservation,
  type Repo,
} from "../src/lib/fork-head";

type FrozenCapture = {
  hackathon: {
    phase: string;
    teams: readonly { id: number; entry?: { pins: readonly Pin[] } | null }[];
  };
};

// No fetch, tokens, checked-out contributor tree, or write to the Table.
// A host-side caller can supply captured synthetic response/receipt data.
export function dryRun(
  table: FrozenCapture,
  teamId: number,
  pinIndex: number,
  nominatedFork: Repo,
  target: Repo,
  pr: PrObservation | null,
  receipt: Uint8Array,
): { verdict: ForkVerdict; receipt_bytes_unchanged: boolean } {
  const original = Buffer.from(receipt);
  const entry = table.hackathon.teams.find((team) => team.id === teamId)?.entry;
  const verdict: ForkVerdict =
    table.hackathon.phase === "frozen"
      ? compareForkHead(entry?.pins[pinIndex], nominatedFork, target, pr)
      : { status: "unverified", reason: "not_frozen", pr_state: null };
  return { verdict, receipt_bytes_unchanged: original.equals(receipt) };
}

if (import.meta.main) {
  const fork = { id: 21, full_name: "sample-fork/owls" };
  const base = { id: 34, full_name: "sample-event/hack" };
  const revision = "a".repeat(40);
  const synthetic = {
    hackathon: {
      phase: "frozen",
      teams: [
        {
          id: 1,
          entry: { pins: [{ store: "github", ref: fork.full_name, revision }] },
        },
      ],
    },
  };
  const observed = {
    fork,
    base,
    head_sha: "b".repeat(40),
    state: "open",
  } as const;
  const receipt = Buffer.from(JSON.stringify({ team: 1, digest: "fixture" }));
  console.log(
    JSON.stringify(dryRun(synthetic, 1, 0, fork, base, observed, receipt)),
  );
}
