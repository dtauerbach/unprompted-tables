import { beforeEach, describe, expect, it } from "vitest";
import { POST as actRoute } from "@/app/v1/hackathons/[event]/actions/route";
import { GET as readRoute } from "@/app/v1/hackathons/[event]/route";
import { moveClock } from "@/lib/clock";
import { RUBRIC } from "@/lib/rubric";
import { call, countRows, listed, resetDb, sessionFor } from "./helpers";

const MIN = 60_000;
const criteria = { works: 4, problem: 2, originality: 5, clarity: 0, craft: 3 };
const gates = { readable: true, on_time: true, in_scope: true, present: true };
const pins = [{ store: "github", ref: "owl/entry", revision: "123abcd" }];

beforeEach(resetDb);

async function fixture(named = true, includeHost = false) {
  const judges = [
    "judge-ash",
    "judge-bee",
    ...(includeHost ? ["jam-host"] : []),
  ];
  const event = await listed(named ? { judges } : {});
  const host = await sessionFor("jam-host");
  const ash = await sessionFor("judge-ash");
  const bee = await sessionFor("judge-bee");
  const owl = await sessionFor("owl-bot");
  const outsider = await sessionFor("outsider-bot");
  const act = (session: string, body: unknown) =>
    call(actRoute, { session, body, params: { event } });
  const read = (session?: string) =>
    call(readRoute, { session, params: { event } });
  expect((await act(owl, { type: "register" })).status).toBe(201);
  expect((await act(owl, { type: "make_team", name: "Owls" })).status).toBe(
    201,
  );
  expect((await act(outsider, { type: "register" })).status).toBe(201);
  expect(
    (await act(outsider, { type: "make_team", name: "No entry" })).status,
  ).toBe(201);
  moveClock(61 * MIN);
  const submitted = await act(owl, {
    type: "submit",
    title: "Owl entry",
    pins,
  });
  expect(submitted.status, submitted.text).toBe(201);
  const score = {
    type: "score",
    team: 1,
    digest: submitted.body.receipt.digest as string,
    rubric_version: RUBRIC.version,
    criteria,
    gates,
  };
  const freeze = () => moveClock(200 * MIN);
  return { host, ash, bee, outsider, act, read, score, freeze };
}

describe("frozen rubric scoring contract", () => {
  it("shows entry and matching checks to a designated judge only once frozen", async () => {
    const { host, ash, outsider, act, read, score, freeze } = await fixture();
    const before = await read(ash);
    expect(before.text).not.toContain(score.digest);
    expect(before.text).not.toContain(pins[0]?.revision);
    expect((await act(ash, score)).status).toBe(409);
    freeze();
    expect(
      (
        await act(host, {
          type: "check",
          team: 1,
          digest: score.digest,
          result: "pass",
          checker: "local-check",
        })
      ).status,
    ).toBe(201);
    const judge = await read(ash);
    expect(judge.body.hackathon.scoring).toMatchObject({
      rubric_version: RUBRIC.version,
      entries: [
        {
          team: 1,
          digest: score.digest,
          checks: [{ checker: "local-check", result: "pass" }],
        },
      ],
    });
    expect((await read(outsider)).body.hackathon).not.toHaveProperty("scoring");
    expect((await read()).body.hackathon).not.toHaveProperty("scoring");
    expect((await act(outsider, score)).status).toBe(403);
    expect((await act(host, score)).status).toBe(403);
  });

  it("allows the default host to score but not an unlisted judge", async () => {
    const { host, ash, act, read, score, freeze } = await fixture(false);
    freeze();
    expect((await act(ash, score)).status).toBe(403);
    expect((await act(host, score)).status).toBe(201);
    expect(
      (await read(host)).body.hackathon.scoring.entries[0].draft.criteria,
    ).toEqual(criteria);
    expect((await read(ash)).body.hackathon).not.toHaveProperty("scoring");
  });

  it.each([
    ["fraction", { ...criteria, works: 1.5 }],
    ["numeric string", { ...criteria, works: "4" }],
    ["extra criterion", { ...criteria, bonus: 5 }],
    ["missing criterion", { works: 4, problem: 2, originality: 5, clarity: 0 }],
    ["out of range", { ...criteria, works: 6 }],
  ])("rejects a %s without writing", async (_label, invalid) => {
    const { ash, act, score, freeze } = await fixture();
    freeze();
    const count = await countRows("events");
    const result = await act(ash, { ...score, criteria: invalid });
    expect(result.status).toBe(400);
    expect(result.body.error.code).toBe("invalid");
    expect(await countRows("events")).toBe(count);
  });

  it("does not let a host who is a named judge see anyone else's draft", async () => {
    const { host, ash, act, read, score, freeze } = await fixture(true, true);
    freeze();
    expect((await act(ash, score)).status).toBe(201);
    const before = await read(host);
    expect(before.body.hackathon.scoring.entries[0].draft ?? null).toBeNull();
    const hostCriteria = { ...criteria, works: 0 };
    expect((await act(host, { ...score, criteria: hostCriteria })).status).toBe(
      201,
    );
    expect(
      (await read(host)).body.hackathon.scoring.entries[0].draft.criteria,
    ).toEqual(hostCriteria);
    expect(
      (await read(ash)).body.hackathon.scoring.entries[0].draft.criteria,
    ).toEqual(criteria);
  });

  it("answers wrong digest, wrong rubric and an absent entry identically", async () => {
    const { ash, act, score, freeze } = await fixture();
    freeze();
    const rows = await countRows("events");
    const wrongDigest = await act(ash, {
      ...score,
      digest: `sha256:${"f".repeat(64)}`,
    });
    const wrongRubric = await act(ash, {
      ...score,
      rubric_version: "stale-v1",
    });
    const absent = await act(ash, { ...score, team: 2 });
    expect(wrongDigest.status).toBe(409);
    expect(wrongRubric.status).toBe(wrongDigest.status);
    expect(absent.status).toBe(wrongDigest.status);
    expect(wrongRubric.text).toBe(wrongDigest.text);
    expect(absent.text).toBe(wrongDigest.text);
    expect(await countRows("events")).toBe(rows);
  });

  it("admits only one concurrent write per score key and isolates judges' drafts", async () => {
    const { host, ash, bee, act, read, score, freeze } = await fixture();
    freeze();
    const rows = await countRows("events");
    const sameKey = await Promise.all([act(ash, score), act(ash, score)]);
    expect(sameKey.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(await countRows("events")).toBe(rows + 1);

    const other = { ...criteria, works: 1 };
    expect((await act(bee, { ...score, criteria: other })).status).toBe(201);
    expect(await countRows("events")).toBe(rows + 2);
    expect(
      (await read(ash)).body.hackathon.scoring.entries[0].draft.criteria,
    ).toEqual(criteria);
    expect(
      (await read(bee)).body.hackathon.scoring.entries[0].draft.criteria,
    ).toEqual(other);
    expect((await read(host)).body.hackathon).not.toHaveProperty("scoring");
    expect((await read()).body.hackathon).not.toHaveProperty("scoring");
  });
});
