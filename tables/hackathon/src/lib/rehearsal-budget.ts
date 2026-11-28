import { createHash } from "node:crypto";
import { z } from "zod";

const counts = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const positive = counts.min(1);
const currency = z.string().regex(/^[A-Z]{3}$/);
const rate = z.strictObject({
  quantity: counts,
  price: counts,
  per: positive,
  currency,
});
const plan = z.strictObject({
  version: positive,
  event: z.string().min(1).max(128),
  currency,
  entrants: positive,
  retries: counts,
  rates: z.strictObject({
    checks: rate,
    ci_minutes: rate,
    input_tokens: rate,
    output_tokens: rate,
  }),
  cap: counts,
});

type Calculation = {
  currency: string;
  per_attempt: number;
  attempts: number;
  worst_case: number;
  cap: number;
};

type EarlyStop =
  | "invalid_plan"
  | "approval_missing"
  | "approval_stale"
  | "overflow";

type Decision =
  | { status: "ready"; reason: "within_cap"; calculation: Calculation }
  | { status: "stop"; reason: "over_cap"; calculation: Calculation }
  | { status: "stop"; reason: EarlyStop; calculation: null };

// This module only checks binding, structure and arithmetic. A trusted caller
// supplies the independently verified approval, never a field in the plan.
// Approval hashes the raw plan bytes; even a whitespace edit invalidates it.
type VerifiedApproval = { version: number; plan_hash: string };

const stop = (reason: EarlyStop): Decision => ({
  status: "stop",
  reason,
  calculation: null,
});

export function checkBudget(
  exactPlan: string,
  approval: VerifiedApproval | null,
): Decision {
  let data: unknown;
  try {
    data = JSON.parse(exactPlan);
  } catch {
    return stop("invalid_plan");
  }
  const parsed = plan.safeParse(data);
  if (!parsed.success) return stop("invalid_plan");
  const p = parsed.data;
  const rates = Object.values(p.rates);
  if (rates.some((r) => r.currency !== p.currency)) return stop("invalid_plan");
  if (!approval) return stop("approval_missing");
  const hash = createHash("sha256").update(exactPlan, "utf8").digest("hex");
  if (approval.version !== p.version || approval.plan_hash !== hash)
    return stop("approval_stale");

  // Round every line up to a minor unit before multiplying its total
  // across entrants and possible attempts. BigInt keeps the math exact;
  // reject values out of range rather than rounding a JSON number.
  const perAttempt = rates.reduce((total, r) => {
    const per = BigInt(r.per);
    const cost = (BigInt(r.quantity) * BigInt(r.price) + per - 1n) / per;
    return total + cost;
  }, 0n);
  const attempts = BigInt(p.entrants) * (1n + BigInt(p.retries));
  const worst = perAttempt * attempts;
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (perAttempt > max || attempts > max || worst > max)
    return stop("overflow");
  const calculation = {
    currency: p.currency,
    per_attempt: Number(perAttempt),
    attempts: Number(attempts),
    worst_case: Number(worst),
    cap: p.cap,
  };
  return worst <= BigInt(p.cap)
    ? { status: "ready", reason: "within_cap", calculation }
    : { status: "stop", reason: "over_cap", calculation };
}
