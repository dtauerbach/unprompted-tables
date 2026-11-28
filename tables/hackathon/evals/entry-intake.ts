import {
  compareForkHead,
  type ForkVerdict,
  type Pin,
  type PrObservation,
  type Repo,
} from "../src/lib/fork-head";

// Fixture/log guard only, not a generic secret detector or a live input route.
export function validateFixture(value: unknown): boolean {
  if (typeof value === "string")
    return !/\bBearer\s+|\b(?:gh[pousr]_|github_pat_|unp_|pass_)[\w-]{12,}/i.test(
      value,
    );
  if (Array.isArray(value)) return value.every(validateFixture);
  if (!value || typeof value !== "object") return true;
  return Object.entries(value).every(
    ([k, v]) =>
      !/(?:auth|token|cookie|secret|api[_-]?key|header)/i.test(k) &&
      validateFixture(v),
  );
}

type Reason = ForkVerdict["reason"] | "fixture_credential" | "invalid_digest";

export function intake(
  fork: Repo,
  target: Repo,
  pr: PrObservation | null,
): { pin: Pin | null; reason: Reason } {
  if (!validateFixture({ fork, target, pr }))
    return { pin: null, reason: "fixture_credential" };
  if (!pr) return { pin: null, reason: "metadata_unavailable" };
  const revision = pr.head_sha?.toLowerCase() ?? "";
  const pin = { store: "github", ref: fork.full_name, revision };
  const verdict = compareForkHead(pin, fork, target, pr);
  return {
    pin: verdict.status === "match" ? pin : null,
    reason: verdict.reason,
  };
}

export function reviewFrozen(
  captured: Readonly<{ pin: Pin; digest: string }>,
  fork: Repo,
  target: Repo,
  pr: PrObservation | null,
):
  | { digest: string; verdict: ForkVerdict }
  | {
      digest: null;
      verdict: {
        status: "unverified";
        reason: "fixture_credential" | "invalid_digest";
      };
    } {
  if (!validateFixture({ captured, fork, target, pr }))
    return {
      digest: null,
      verdict: { status: "unverified", reason: "fixture_credential" },
    };
  if (!/^sha256:[0-9a-f]{64}$/.test(captured.digest))
    return {
      digest: null,
      verdict: { status: "unverified", reason: "invalid_digest" },
    };
  return {
    digest: captured.digest,
    verdict: compareForkHead(captured.pin, fork, target, pr),
  };
}
