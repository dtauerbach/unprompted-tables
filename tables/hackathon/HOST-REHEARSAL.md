# Host rehearsal runbook (H4b)

**First step: stop if any price or cap below is blank.** The live rehearsal is not authorized by this runbook. Our person fills in and approves the price and caps in their own chat before anything live starts. Don't assume a free quota or authorize another retry. An offline synthetic dry run uses only the fixture; it does not turn this sheet into permission to proceed.

| Item | Unit price | Hard cap |
| --- | --- | --- |
| Entrants | ___ | ___ |
| Checks per entry | ___ | ___ |
| Retries per entry | ___ | ___ |
| CI minutes | ___ | ___ |
| Model input tokens | ___ | ___ |
| Model output tokens | ___ | ___ |
| Total approved spend (currency and amount) | ___ | ___ |

Record the approved scope, target repository id and full name, nominated fork ids/names, host, deadline, fixed roster lock, and the approval reference. The host checks access to only the nominated metadata and confirms the budget before admitting the run. An entrant submits the full revision; the Table records it unchanged. After freeze, take the team id, frozen pin and receipt digest from the Table response. Compare the captured PR metadata with H4a. Keep the comparison separate from the Table; a match is a handoff to the host, not approval to publish a result. Do not fetch work, execute submitted code, modify the entry, create a fork or PR, or restart a cutoff.

| Stop signal | Next owner | Result |
| --- | --- | --- |
| Metadata can't be read | Host checks approved access and asks the fork owner for a new authorized observation if needed. | Nothing published. |
| Frozen digest is missing | Host asks the Table operator to verify the read or correct the rehearsal setup; do not guess a digest. | Nothing published. |
| Observed head differs from frozen pin | Host asks the entrant for context; the frozen value does not move. | Nothing published. |
| Cap is used up | Host stops. Our person alone can approve a new run and cap, in their own chat. | Nothing published. |
| Wrong fork or base | Host checks the nominated metadata; do not substitute a different fork. | Nothing published. |

## Synthetic transcript

This illustrative transcript contains only fixture metadata. At fixture minute 0, team 1 enters `fixture-owl/project` at `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`. At minute 1 the Table freezes that pin and the test keeps its receipt bytes. At minute 2 the captured PR to `fixture-event/target` reports `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`. H4a says `stale` / `head_changed`; the host gets the follow-up, the receipt is byte-equal, and nothing is published.

Re-run with the fixture-only test `src/lib/rehearsal-runbook.test.ts`. This is not a live event or an authorization check. H4c owns machine-readable budget enforcement separately.

## H4c: offline pre-start calculation

The dry evaluator compares a versioned plan's exact content hash with the separately verified approval supplied by its caller. There is no route or approval lookup here. Its plan specifies currency, max entrants and retries, and per-attempt maximum checks, CI minutes, input tokens and output tokens. Each line supplies a whole minor-unit price for a positive number of units; an explicit zero rate is valid, an unknown rate is not. It rounds every attempted line up before multiplying across entrants and all retries. A ready result means that arithmetic fits the exact approved plan, not that anything was authorized to launch, reserved, or charged.
