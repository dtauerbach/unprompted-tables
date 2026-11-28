import { afterEach, expect, it, vi } from "vitest";
import { dryRun } from "../../evals/fork-head-dry-run";
import { compareForkHead } from "./fork-head";

const fork = { id: 21, full_name: "sample-fork/owls" };
const base = { id: 34, full_name: "sample-event/hack" };
const a = "a".repeat(40);
const b = "b".repeat(40);
const pin = { store: "github", ref: fork.full_name, revision: a };
const pr = { fork, base, head_sha: a, state: "open" as const };

afterEach(() => vi.unstubAllGlobals());

it("compares the exact expanded SHA without resolving a ref and reports PR state", () => {
  expect(
    compareForkHead(pin, fork, base, { ...pr, head_sha: a.toUpperCase() }),
  ).toEqual({ status: "match", reason: "exact_head", pr_state: "open" });
  for (const state of ["closed", "merged"] as const)
    expect(compareForkHead(pin, fork, base, { ...pr, state })).toEqual({
      status: "match",
      reason: "exact_head",
      pr_state: state,
    });
  expect(
    compareForkHead({ ...pin, revision: a.slice(0, 7) }, fork, base, pr),
  ).toMatchObject({ status: "unverified", reason: "invalid_pin" });
  expect(
    compareForkHead(pin, fork, base, { ...pr, head_sha: "source" }),
  ).toMatchObject({ status: "unverified", reason: "invalid_head" });
  expect(
    compareForkHead(pin, fork, base, { ...pr, head_sha: null }),
  ).toMatchObject({ status: "unverified", reason: "invalid_head" });
});

it("treats a different current head as stale whether advanced or force-pushed back", () => {
  expect(
    compareForkHead(pin, fork, base, { ...pr, head_sha: b }),
  ).toMatchObject({ status: "stale", reason: "head_changed" });
  expect(
    compareForkHead({ ...pin, revision: b }, fork, base, pr),
  ).toMatchObject({ status: "stale", reason: "head_changed" });
});

it("prefers stable repository ids and uses full names when no id is shared", () => {
  expect(
    compareForkHead(pin, fork, base, {
      ...pr,
      fork: { id: 21, full_name: "sample-renamed/owls" },
      base: { id: 34, full_name: "sample-event/new-name" },
    }),
  ).toMatchObject({ status: "match" });
  expect(
    compareForkHead(pin, fork, base, {
      ...pr,
      fork: { id: 65, full_name: fork.full_name },
    }),
  ).toMatchObject({ status: "mismatch", reason: "wrong_fork" });
  expect(
    compareForkHead(pin, fork, base, {
      ...pr,
      base: { id: 87, full_name: base.full_name },
    }),
  ).toMatchObject({ status: "mismatch", reason: "wrong_base" });
  expect(
    compareForkHead(
      pin,
      { full_name: fork.full_name },
      { full_name: base.full_name },
      pr,
    ),
  ).toMatchObject({ status: "match" });
  expect(
    compareForkHead({ ...pin, ref: "sample-extra/owls" }, fork, base, pr),
  ).toMatchObject({ status: "mismatch", reason: "wrong_pin_repo" });
});

it("never treats unavailable or incomplete metadata as proof", () => {
  expect(compareForkHead(pin, fork, base, null)).toEqual({
    status: "unverified",
    reason: "metadata_unavailable",
    pr_state: null,
  });
  expect(compareForkHead(pin, fork, base, { ...pr, fork: null })).toMatchObject(
    { status: "unverified", reason: "missing_repo" },
  );
  expect(
    compareForkHead(pin, fork, base, { ...pr, state: null }),
  ).toMatchObject({ status: "unverified", reason: "missing_state" });
});

it("dry-runs frozen Table bytes locally and never fetches or mutates receipt bytes", () => {
  const fetch = vi.fn(() => {
    throw new Error("no network in H4a dry-run");
  });
  vi.stubGlobal("fetch", fetch);
  const receipt = Buffer.from(
    JSON.stringify({ team: 1, digest: "synthetic-receipt" }),
  );
  const capture = receipt.toString("hex");
  const table = Object.freeze({
    hackathon: Object.freeze({
      phase: "frozen",
      teams: Object.freeze([
        { id: 1, entry: { pins: Object.freeze([Object.freeze(pin)]) } },
      ]),
    }),
  });
  const out = dryRun(table, 1, 0, fork, base, { ...pr, head_sha: b }, receipt);
  expect(out).toEqual({
    verdict: { status: "stale", reason: "head_changed", pr_state: "open" },
    receipt_bytes_unchanged: true,
  });
  expect(receipt.toString("hex")).toBe(capture);
  expect(fetch).not.toHaveBeenCalled();
  expect(
    dryRun(
      { hackathon: { ...table.hackathon, phase: "building" } },
      1,
      0,
      fork,
      base,
      pr,
      receipt,
    ).verdict.status,
  ).toBe("unverified");
});
