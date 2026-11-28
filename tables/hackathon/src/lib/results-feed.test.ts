import { expect, it } from "vitest";
import { digestResults, projectResults } from "../../evals/results-feed";

const host = "fixture-host";
const base = {
  event: "fixture-jam",
  team: 1,
  digest: `sha256:${"d".repeat(64)}`,
  pin: {
    store: "github",
    ref: "fixture-owl/project",
    revision: "a".repeat(40),
  },
  verdict: {
    status: "stale",
    reason: "head_changed",
    pr_state: "open",
  } as const,
};
const approved = { state: "approved" } as const;
const excluded = { state: "excluded", reason: "withdrawn" } as const;
const allow = (state: Parameters<typeof digestResults>[1]) => ({
  reviewer: host,
  snapshot_digest: digestResults(base, state),
});

it("projects pending unless the host approved the exact public snapshot", () => {
  for (const result of [
    projectResults(host, base, approved, null),
    projectResults(host, base, approved, {
      ...allow(approved),
      reviewer: "other",
    }),
    projectResults(host, { ...base, team: 2 }, approved, allow(approved)),
    projectResults(host, base, excluded, allow(approved)),
  ])
    expect(result.judging).toEqual({ state: "pending" });
  expect(projectResults(host, base, approved, allow(approved)).judging).toEqual(
    { state: "approved" },
  );
});

it("uses fixed exclusion reason codes and replays the whole output byte-for-byte", () => {
  const first = projectResults(host, base, excluded, allow(excluded));
  expect(first.judging).toEqual(excluded);
  expect(first.verdict).toEqual(base.verdict);
  expect(JSON.stringify(first)).toBe(
    JSON.stringify(
      projectResults(
        host,
        structuredClone(base),
        structuredClone(excluded),
        allow(excluded),
      ),
    ),
  );
  const invalid = { state: "excluded", reason: "free text" } as const;
  expect(projectResults(host, base, invalid, allow(invalid)).judging).toEqual({
    state: "pending",
  });
});

it("drops every score/rank/winner key and rejects an explicit unverified stand-in", () => {
  const data = { ...base, score: 8, rank: 4, winner: true };
  const shadow = {
    state: "approved",
    kind: "stand_in",
    verification: "unverified",
    criteria: { score: 5 },
  };
  const actual = projectResults(host, data, shadow, allow(shadow));
  expect(actual.judging).toEqual({ state: "pending" });
  expect(JSON.stringify(actual)).not.toMatch(
    /"(score|rank|winner|criteria|verification|kind)"/,
  );
});
