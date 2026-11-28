import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { checkBudget } from "./rehearsal-budget";

const plan = {
  version: 1,
  event: "fixture-jam",
  currency: "USD",
  entrants: 2,
  retries: 1,
  rates: {
    checks: { quantity: 3, price: 2, per: 1, currency: "USD" },
    ci_minutes: { quantity: 3, price: 1, per: 2, currency: "USD" },
    input_tokens: { quantity: 9, price: 1, per: 10, currency: "USD" },
    output_tokens: { quantity: 0, price: 1, per: 10, currency: "USD" },
  },
  cap: 36,
};
const approval = (raw: string) => ({
  version: 1,
  plan_hash: createHash("sha256").update(raw).digest("hex"),
});
const run = (data: unknown) => {
  const raw = JSON.stringify(data);
  return checkBudget(raw, approval(raw));
};

afterEach(() => vi.unstubAllGlobals());

it("rounds up each line, checks retries and allows equality but not one unit over", () => {
  expect(run(plan)).toEqual({
    status: "ready",
    reason: "within_cap",
    calculation: {
      currency: "USD",
      per_attempt: 9,
      attempts: 4,
      worst_case: 36,
      cap: 36,
    },
  });
  expect(run({ ...plan, cap: 35 })).toMatchObject({
    status: "stop",
    reason: "over_cap",
  });
});

it.each([
  { ...plan, cap: null },
  { ...plan, entrants: -1 },
  { ...plan, retries: 0.5 },
  {
    ...plan,
    rates: { ...plan.rates, checks: { ...plan.rates.checks, per: 0 } },
  },
  {
    ...plan,
    rates: {
      ...plan.rates,
      checks: { ...plan.rates.checks, price: "unknown" },
    },
  },
  {
    ...plan,
    rates: { ...plan.rates, checks: { ...plan.rates.checks, currency: "EUR" } },
  },
])("stops on blank, invalid or mixed unit data", (value) => {
  expect(run(value)).toEqual({
    status: "stop",
    reason: "invalid_plan",
    calculation: null,
  });
});

it("requires a separate approval of the exact version and raw bytes", () => {
  const raw = JSON.stringify(plan);
  expect(checkBudget(raw, null).reason).toBe("approval_missing");
  expect(checkBudget(raw, { ...approval(raw), version: 2 }).reason).toBe(
    "approval_stale",
  );
  expect(checkBudget(`${raw}\n`, approval(raw)).reason).toBe("approval_stale");
});

it("reports overflow and keeps explicitly zero-priced plans offline", () => {
  const fetch = vi.fn(() => {
    throw new Error("budget checks must never fetch");
  });
  vi.stubGlobal("fetch", fetch);
  expect(run({ ...plan, entrants: Number.MAX_SAFE_INTEGER }).reason).toBe(
    "overflow",
  );
  const free = {
    ...plan,
    cap: 0,
    rates: Object.fromEntries(
      Object.entries(plan.rates).map(([k, v]) => [k, { ...v, price: 0 }]),
    ),
  };
  expect(run(free)).toMatchObject({
    status: "ready",
    calculation: { worst_case: 0, cap: 0 },
  });
  expect(fetch).not.toHaveBeenCalled();
});
