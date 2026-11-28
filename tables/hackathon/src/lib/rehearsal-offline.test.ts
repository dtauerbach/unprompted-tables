import { execFileSync } from "node:child_process";
import { lookup } from "node:dns";
import { get } from "node:http";
import { request } from "node:https";
import { connect } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { expect, it } from "vitest";
import { runOffline, STAGES } from "../../evals/rehearsal-offline";

it("replays whole output; a simulated judge never returns success", () => {
  const result = runOffline();
  expect(result.exit).toBe(2);
  expect(result.record.stages.map((s) => s.name)).toEqual(STAGES);
  expect(result.record.stages.find((s) => s.name === "judge")?.status).toBe(
    "stand_in",
  );
  expect(result.record.first_failure).toEqual({
    stage: "judge",
    reason: "judge_unverified",
  });
  expect(result.record.digest).toMatch(/^sha256:[a-f0-9]{64}$/);
  expect(result.record.revision).toMatch(/^[a-f0-9]{40}$/);
  expect(JSON.stringify(result)).toBe(JSON.stringify(runOffline()));
  expect(JSON.stringify(result.record)).not.toMatch(
    /https?:\/\/|Bearer|test\//,
  );
});

it.each(STAGES)("stops at a failed %s step, hiding later stages", (stage) => {
  const result = runOffline({
    beforeStage: (name) => {
      if (name === stage) throw new Error("do not echo this input");
    },
  });
  expect(result.exit).toBe(1);
  expect(result.record.first_failure).toEqual({
    stage,
    reason: "assertion_failed",
  });
  expect(result.record.stages.at(-1)?.status).toBe("failed");
  expect(JSON.stringify(result)).not.toContain("do not echo this input");
});

it.each([
  ["fetch", () => fetch("http://127.0.0.1:9")],
  ["http", () => get("http://127.0.0.1:9")],
  ["https", () => request("https://127.0.0.1:9")],
  ["net", () => connect(9, "127.0.0.1")],
  ["tls", () => tlsConnect(9, "127.0.0.1")],
  ["dns", () => lookup("localhost", () => {})],
  ["child process", () => execFileSync(process.execPath, ["-v"])],
])("blocks %s and treats an attempted call as failure", (_name, tryCall) => {
  const result = runOffline({
    beforeStage: () => {
      try {
        tryCall();
      } catch {
        /* even a swallowed attempt fails */
      }
    },
  });
  expect(result.exit).toBe(1);
  expect(result.record.first_failure?.reason).toBe("offline_violation");
});

it("fails closed on stale or missing approval fixtures", () => {
  expect(runOffline({ fixture: "stale" }).record.first_failure).toEqual({
    stage: "intake",
    reason: "assertion_failed",
  });
  expect(runOffline({ fixture: "no_approval" }).record.first_failure).toEqual({
    stage: "feed",
    reason: "assertion_failed",
  });
});
