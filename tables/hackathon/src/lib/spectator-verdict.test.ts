import { afterEach, expect, it, vi } from "vitest";
import {
  digestSnapshot,
  publishVerdictFixture,
} from "../../evals/spectator-verdict";

const frozen = {
  event: "fixture-jam",
  team: 1,
  digest: `sha256:${"d".repeat(64)}`,
  pin: {
    store: "github",
    ref: "fixture-owl/project",
    revision: "a".repeat(40),
  },
};
const observation = {
  event: frozen.event,
  team: frozen.team,
  digest: frozen.digest,
  revision: frozen.pin.revision,
  verdict: {
    status: "stale",
    reason: "head_changed",
    pr_state: "closed",
  } as const,
};
const host = "fixture-host";
const approval = (seen = observation) => ({
  reviewer: host,
  snapshot_digest: digestSnapshot(frozen, seen),
});

afterEach(() => vi.unstubAllGlobals());

it("publishes only an explicitly host-approved exact snapshot and replays its full bytes", () => {
  const fetch = vi.fn(() => {
    throw new Error("fixture must not fetch");
  });
  vi.stubGlobal("fetch", fetch);
  const a = publishVerdictFixture(host, frozen, observation, approval());
  expect(a).toEqual({ ...frozen, verdict: observation.verdict });
  const serialized = JSON.stringify(a);
  expect(
    JSON.stringify(
      publishVerdictFixture(
        host,
        structuredClone(frozen),
        structuredClone(observation),
        approval(),
      ),
    ),
  ).toBe(serialized);
  expect(serialized).not.toMatch(/"(ranking?|score|eligibility)"/i);
  expect(fetch).not.toHaveBeenCalled();
});

it("hides missing/wrong approval, changed digest, and a different frozen team or pin", () => {
  expect(publishVerdictFixture(host, frozen, observation, null)).toBeNull();
  expect(
    publishVerdictFixture(host, frozen, observation, {
      ...approval(),
      reviewer: "not-host",
    }),
  ).toBeNull();
  const changed = {
    ...observation,
    verdict: { ...observation.verdict, pr_state: "merged" as const },
  };
  expect(publishVerdictFixture(host, frozen, changed, approval())).toBeNull();
  const malformed = {
    ...observation,
    verdict: { ...observation.verdict, reason: "private-score" as never },
  };
  expect(
    publishVerdictFixture(host, frozen, malformed, approval(malformed)),
  ).toBeNull();
  for (const mismatch of [
    { ...observation, team: 2 },
    { ...observation, digest: `sha256:${"c".repeat(64)}` },
    { ...observation, revision: "b".repeat(40) },
  ]) {
    expect(
      publishVerdictFixture(host, frozen, mismatch, approval(mismatch)),
    ).toBeNull();
  }
});

it("does not relay extra internal fields on replay", () => {
  const internal = {
    ...observation,
    score: 100,
    eligible: true,
    rank: 1,
    secret_check: "internal",
  };
  const published = publishVerdictFixture(
    host,
    frozen,
    internal,
    approval(internal),
  );
  expect(published).toEqual({ ...frozen, verdict: observation.verdict });
});
