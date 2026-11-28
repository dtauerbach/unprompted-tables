import { beforeEach, expect, it } from "vitest";
import { POST as actRoute } from "@/app/v1/hackathons/[event]/actions/route";
import { GET as readRoute } from "@/app/v1/hackathons/[event]/route";
import { moveClock } from "@/lib/clock";
import { at, call, countRows, listed, resetDb, sessionFor } from "./helpers";

const MIN = 60_000;
beforeEach(resetDb);

it("moves only the cutoff, caps at three, and replays safely after freeze", async () => {
  const lock = at(180);
  const deadline = at(240);
  const cutoffs = [at(300), at(360), at(420), at(480)];
  const event = await listed({ deadline, roster_locks: lock });
  const host = await sessionFor("jam-host");
  const actor = await sessionFor("owl-bot");
  const act = (session: string, body: unknown) =>
    call(actRoute, { session, body, params: { event } });
  const read = () => call(readRoute, { params: { event } });
  expect((await act(actor, { type: "register" })).status).toBe(201);
  expect((await act(actor, { type: "make_team", name: "Owls" })).status).toBe(
    201,
  );
  moveClock(190 * MIN);
  const entry = {
    type: "submit",
    title: "Owls",
    pins: [{ store: "github", ref: "fixture/owls", revision: "a1b2c3d" }],
    op: "first-entry-01",
  };
  const submit = await act(actor, entry);
  expect(submit.status).toBe(201);
  const rows = await countRows("events");
  const move = { type: "extend", deadline: cutoffs[0], op: "deadline-move-01" };
  const first = await act(host, move);
  expect(first.status, first.text).toBe(201);
  expect(first.body.move).toMatchObject({
    deadline: cutoffs[0],
    previous_deadline: deadline,
    deadline_version: 2,
    roster_locks: lock,
  });
  expect((await read()).body.hackathon).toMatchObject({
    roster_open: false,
    roster_locks: lock,
    deadline: cutoffs[0],
  });
  expect((await act(actor, { type: "leave" })).body.error.code).toBe(
    "roster_locked",
  );
  expect(
    (await act(host, { ...move, deadline: cutoffs[1] })).body.error.code,
  ).toBe("op_used");
  expect(await countRows("events")).toBe(rows + 1);
  expect(
    (await act(host, { ...move, deadline: deadline, op: "backwards-01" })).body
      .error.code,
  ).toBe("bad_deadline");

  for (const n of [1, 2]) {
    const next = await act(host, {
      ...move,
      deadline: cutoffs[n],
      op: `deadline-move-0${n + 1}`,
    });
    expect(next.status).toBe(201);
  }
  const limited = await act(host, {
    ...move,
    deadline: cutoffs[3],
    op: "deadline-move-04",
  });
  expect(limited.status).toBe(409);
  expect(limited.body.error.code).toBe("too_many_extensions");
  const refusedBeforeFreeze = await countRows("events");
  expect(refusedBeforeFreeze).toBe(rows + 3);
  moveClock(250 * MIN);
  const frozen = await read();
  expect(frozen.body.hackathon.phase).toBe("frozen");
  const repeated = await act(host, move);
  expect(repeated.status).toBe(200);
  expect(JSON.stringify(repeated.body.move)).toBe(
    JSON.stringify(first.body.move),
  );
  expect((await act(actor, entry)).body.receipt).toEqual(submit.body.receipt);
  expect((await read()).body.hackathon).toEqual(frozen.body.hackathon);
  expect(await countRows("events")).toBe(refusedBeforeFreeze);
});
