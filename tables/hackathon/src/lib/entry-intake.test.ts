import { expect, it, vi } from "vitest";
import {
  intake,
  reviewFrozen,
  validateFixture,
} from "../../evals/entry-intake";

const fork = { id: 91, full_name: "fixture-owl/project" };
const base = { id: 92, full_name: "fixture-event/target" };
const a = "a".repeat(40);
const b = "b".repeat(40);
const pr = { fork, base, head_sha: a, state: "open" as const };

it("intakes only the current full SHA from the nominated fork and target", () => {
  const result = intake(fork, base, pr);
  expect(result).toEqual({
    pin: { store: "github", ref: fork.full_name, revision: a },
    reason: "exact_head",
  });
  expect(intake(fork, base, { ...pr, head_sha: "branch-main" })).toMatchObject({
    pin: null,
    reason: "invalid_pin",
  });
  expect(
    intake(fork, base, { ...pr, base: { ...base, id: 100 } }),
  ).toMatchObject({ pin: null, reason: "wrong_base" });
  expect(
    intake(fork, base, { ...pr, fork: { ...fork, id: 100 } }),
  ).toMatchObject({ pin: null, reason: "wrong_fork" });
});

it("can intake a changed head before freeze but never rewrites the frozen pin", () => {
  const pin = intake(fork, base, pr).pin;
  if (!pin) throw new Error("fixture did not intake");
  const captured = Object.freeze({
    pin: Object.freeze(pin),
    digest: `sha256:${"a".repeat(64)}`,
  });
  const before = JSON.stringify(captured);
  expect(intake(fork, base, { ...pr, head_sha: b }).pin?.revision).toBe(b);
  const fetch = vi.fn(() => {
    throw new Error("offline only");
  });
  vi.stubGlobal("fetch", fetch);
  try {
    expect(
      reviewFrozen(captured, fork, base, { ...pr, head_sha: b }),
    ).toMatchObject({
      digest: captured.digest,
      verdict: { status: "stale", reason: "head_changed" },
    });
    expect(JSON.stringify(captured)).toBe(before);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("rejects token/header fields and secret-shaped fixture text without echoing it", () => {
  expect(validateFixture({ fork, base, pr })).toBe(true);
  expect(
    validateFixture({
      fork,
      base,
      pr: { ...pr, Authorization: "fixture-only-value" },
    }),
  ).toBe(false);
  expect(
    validateFixture({ ...pr, nested: { access_token: "fixture-only-value" } }),
  ).toBe(false);
  expect(validateFixture({ text: `Bearer ${"x".repeat(22)}` })).toBe(false);
});
