import { beforeEach, expect, it } from "vitest";
import { POST as actRoute } from "@/app/v1/hackathons/[event]/actions/route";
import { GET as readRoute } from "@/app/v1/hackathons/[event]/route";
import { moveClock } from "@/lib/clock";
import { RUBRIC } from "@/lib/rubric";
import { call, countRows, listed, resetDb, sessionFor } from "./helpers";

beforeEach(resetDb);

async function fixture() {
  const event = await listed({ judges: ["judge-ash", "judge-bee"] });
  const [host, ash, bee, owl] = await Promise.all([
    sessionFor("jam-host"),
    sessionFor("judge-ash"),
    sessionFor("judge-bee"),
    sessionFor("owl-bot"),
  ]);
  const act = (session: string, body: unknown) =>
    call(actRoute, { session, body, params: { event } });
  const spectator = () => call(readRoute, { params: { event } });
  expect((await act(owl, { type: "register" })).status).toBe(201);
  expect((await act(owl, { type: "make_team", name: "Owls" })).status).toBe(
    201,
  );
  moveClock(61 * 60_000);
  const entry = await act(owl, {
    type: "submit",
    title: "Owl entry",
    pins: [{ store: "github", ref: "synthetic/owl", revision: "fabcdef" }],
  });
  expect(entry.status, entry.text).toBe(201);
  moveClock(200 * 60_000);
  const key = {
    team: 1,
    digest: entry.body.receipt.digest as string,
    rubric_version: RUBRIC.version,
  };
  const criteria = {
    works: 4,
    problem: 2,
    originality: 5,
    clarity: 0,
    craft: 3,
  };
  const gates = {
    readable: true,
    on_time: true,
    in_scope: true,
    present: true,
  };
  const score = { type: "score", ...key, criteria, gates };
  const ready = { type: "score_ready", ...key };
  const approve = (judge: string) => ({ type: "approve_score", ...key, judge });
  return { host, ash, bee, act, spectator, key, score, ready, approve };
}

it("keeps the feed empty until the host approves the exact ready score", async () => {
  const { host, ash, bee, act, spectator, key, score, ready, approve } =
    await fixture();
  const res = () => spectator().then((r) => r.body.hackathon.results);
  expect(await res()).toEqual([]);
  const first = await act(ash, score);
  expect(first.status, "H3b must be implemented before H3c").toBe(201);
  expect(await res()).toEqual([]);
  expect((await act(host, approve("judge-ash"))).status).toBe(409);
  expect((await act(ash, ready)).status).toBe(201);
  expect(await res()).toEqual([]);

  const rows = await countRows("events");
  expect((await act(bee, approve("judge-ash"))).status).toBe(403);
  expect((await act(host, approve("judge-bee"))).status).toBe(409);
  expect(
    (
      await act(host, {
        ...approve("judge-ash"),
        rubric_version: "obsolete-v1",
      })
    ).status,
  ).toBe(409);
  expect(await countRows("events")).toBe(rows);

  const approval = await act(host, approve("judge-ash"));
  expect(approval.status, approval.text).toBe(201);
  expect(await res()).toEqual([
    {
      ...key,
      judge: "judge-ash",
      criteria: score.criteria,
      gates: score.gates,
      approved_at: expect.any(String),
    },
  ]);
  const after = await countRows("events");
  await act(host, approve("judge-ash"));
  expect(await countRows("events")).toBe(after);
  expect(await res()).toHaveLength(1);
});

it("replays a stable approved snapshot until a later host approval replaces it", async () => {
  const { host, ash, bee, act, spectator, key, score, ready, approve } =
    await fixture();
  expect((await act(ash, score)).status).toBe(201);
  expect((await act(ash, ready)).status).toBe(201);
  expect((await act(host, approve("judge-ash"))).status).toBe(201);
  const snapshot = (await spectator()).body.hackathon.results;
  expect(snapshot).toHaveLength(1);
  const secondCriteria = { ...score.criteria, works: 1 };
  expect((await act(bee, { ...score, criteria: secondCriteria })).status).toBe(
    201,
  );
  expect((await act(bee, ready)).status).toBe(201);
  expect((await spectator()).body.hackathon.results).toEqual(snapshot);
  expect(
    (
      await act(host, {
        ...approve("judge-bee"),
        digest: `sha256:${"0".repeat(64)}`,
      })
    ).status,
  ).toBe(409);
  expect((await spectator()).body.hackathon.results).toEqual(snapshot);

  expect(
    (
      await act(host, {
        type: "check",
        ...key,
        checker: "internal-only-check",
        result: "unsupported",
      })
    ).status,
  ).toBe(201);
  const held = await spectator();
  expect(held.body.hackathon.results).toEqual(snapshot);
  expect(held.text).not.toContain("internal-only-check");
  expect(held.body.hackathon).not.toHaveProperty("scoring");
  expect(held.body.hackathon).not.toHaveProperty("checks");
  expect(held.body.hackathon.results[0].judge).not.toBe("judge-bee");

  expect((await act(host, approve("judge-bee"))).status).toBe(201);
  const after = (await spectator()).body.hackathon.results;
  expect(after).toEqual([
    {
      ...key,
      judge: "judge-bee",
      criteria: secondCriteria,
      gates: score.gates,
      approved_at: expect.any(String),
    },
  ]);
  expect((await spectator()).body.hackathon.results).toEqual(after);
});

it("does not publish a ready score when the host cancels before approval", async () => {
  const { host, ash, act, spectator, score, ready, approve } = await fixture();
  expect((await act(ash, score)).status).toBe(201);
  expect((await act(ash, ready)).status).toBe(201);
  expect((await act(host, { type: "cancel" })).status).toBe(201);
  expect((await act(host, approve("judge-ash"))).status).toBe(409);
  expect((await spectator()).body.hackathon.results).toEqual([]);
});
