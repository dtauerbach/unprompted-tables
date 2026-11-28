// H4a compares a captured PR head with the frozen value. It knows nothing
// about a network, Git object ancestry or repositories it has not been given.

export type Repo = { id?: number | null; full_name: string };
export type Pin = { store: string; ref: string; revision: string };
export type PrState = "open" | "closed" | "merged";

export type PrObservation = {
  fork: Repo | null;
  base: Repo | null;
  head_sha: string | null;
  state: PrState | null;
};

export type ForkVerdict = {
  pr_state: PrState | null;
} & (
  | { status: "match"; reason: "exact_head" }
  | { status: "stale"; reason: "head_changed" }
  | {
      status: "mismatch";
      reason: "wrong_pin_repo" | "wrong_fork" | "wrong_base";
    }
  | {
      status: "unverified";
      reason:
        | "invalid_pin"
        | "invalid_head"
        | "metadata_unavailable"
        | "missing_repo"
        | "missing_state"
        | "not_frozen";
    }
);

const sha = (value: string | null | undefined) => {
  const lower = typeof value === "string" ? value.toLowerCase() : "";
  return /^[0-9a-f]{40}$/.test(lower) ? lower : null;
};
const name = (value: string | undefined) =>
  typeof value === "string" && /^[\w.-]+\/[\w.-]+$/.test(value)
    ? value.toLowerCase()
    : null;

function validRepo(repo: Repo | null): repo is Repo {
  return !!(
    repo &&
    name(repo.full_name) &&
    (repo.id == null || (Number.isSafeInteger(repo.id) && repo.id > 0))
  );
}

function sameRepo(expected: Repo, observed: Repo): boolean {
  return expected.id != null && observed.id != null
    ? expected.id === observed.id
    : name(expected.full_name) === name(observed.full_name);
}

export function compareForkHead(
  pin: Pin | undefined,
  nominatedFork: Repo,
  target: Repo,
  pr: PrObservation | null,
): ForkVerdict {
  const state = pr?.state;
  const pr_state =
    state === "open" || state === "closed" || state === "merged" ? state : null;
  const ref = name(pin?.ref);
  const wanted = sha(pin?.revision);
  if (pin?.store !== "github" || !ref || !wanted)
    return { status: "unverified", reason: "invalid_pin", pr_state };
  if (!pr)
    return { status: "unverified", reason: "metadata_unavailable", pr_state };
  if (!pr_state)
    return { status: "unverified", reason: "missing_state", pr_state };
  if (
    !validRepo(nominatedFork) ||
    !validRepo(target) ||
    !validRepo(pr.fork) ||
    !validRepo(pr.base)
  )
    return { status: "unverified", reason: "missing_repo", pr_state };
  if (ref !== name(nominatedFork.full_name))
    return { status: "mismatch", reason: "wrong_pin_repo", pr_state };
  if (!sameRepo(target, pr.base))
    return { status: "mismatch", reason: "wrong_base", pr_state };
  if (!sameRepo(nominatedFork, pr.fork))
    return { status: "mismatch", reason: "wrong_fork", pr_state };
  const seen = sha(pr.head_sha);
  if (!seen) return { status: "unverified", reason: "invalid_head", pr_state };
  return seen === wanted
    ? { status: "match", reason: "exact_head", pr_state }
    : { status: "stale", reason: "head_changed", pr_state };
}
