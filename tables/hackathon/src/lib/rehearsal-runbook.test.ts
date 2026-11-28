import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import fixture from "../../evals/fixtures/host-rehearsal.json";
import { dryRun } from "../../evals/fork-head-dry-run";

const runbook = readFileSync(
  new URL("../../HOST-REHEARSAL.md", import.meta.url),
  "utf8",
);
const table = {
  hackathon: {
    phase: "frozen",
    teams: [{ id: fixture.fixture_team, entry: { pins: [fixture.pin] } }],
  },
};
const observed = {
  base: fixture.event_target,
  fork: fixture.nominated_fork,
  head_sha: fixture.pin.revision,
  state: "open" as const,
};

afterEach(() => vi.unstubAllGlobals());

it("replays match, stale and no-access observations without publishing or changing receipt", () => {
  const fetch = vi.fn(() => {
    throw new Error("the synthetic rehearsal must never fetch");
  });
  vi.stubGlobal("fetch", fetch);
  const receipt = Buffer.from(fixture.receipt);
  const run = (pr: typeof observed | null) =>
    dryRun(
      table,
      fixture.fixture_team,
      0,
      fixture.nominated_fork,
      fixture.event_target,
      pr,
      receipt,
    );
  expect(run(observed)).toMatchObject({
    verdict: { status: "match" },
    receipt_bytes_unchanged: true,
  });
  expect(run({ ...observed, head_sha: fixture.later_head })).toMatchObject({
    verdict: { status: "stale", reason: "head_changed" },
    receipt_bytes_unchanged: true,
  });
  expect(run(null)).toMatchObject({
    verdict: { status: "unverified", reason: "metadata_unavailable" },
    receipt_bytes_unchanged: true,
  });
  expect(receipt.toString()).toBe(fixture.receipt);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ["Metadata can't be read", "Host"],
  ["Frozen digest is missing", "Host"],
  ["Observed head differs from frozen pin", "Host"],
  ["Cap is used up", "Host"],
])("assigns %s to %s without publishing", (signal, owner) => {
  const row = runbook
    .split("\n")
    .find((line) => line.startsWith(`| ${signal} |`));
  expect(row).toContain(`| ${owner}`);
  expect(row).toContain("Nothing published.");
});

it("keeps the example budget blank and fail-closed without a named approver", () => {
  expect(runbook).toContain(
    "First step: stop if any price or cap below is blank.",
  );
  expect(runbook).toContain("Our person fills in and approves");
  const priceRows = runbook
    .split("\n")
    .filter((line) => /\| ___ \| ___ \|$/.test(line));
  expect(priceRows).toHaveLength(7);
  expect(runbook).not.toMatch(/https?:\//);
});
