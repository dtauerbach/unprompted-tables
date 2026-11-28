import { beforeEach, expect, it } from "vitest";
import { POST as actRoute } from "@/app/v1/hackathons/[event]/actions/route";
import { GET as readRoute } from "@/app/v1/hackathons/[event]/route";
import { moveClock } from "@/lib/clock";
import { RUBRIC } from "@/lib/rubric";
import { call, countRows, listed, resetDb, sessionFor } from "./helpers";

const criteria = { works: 4, problem: 2, originality: 5, clarity: 0, craft: 3 };
const gates = { readable: true, on_time: true, in_scope: true, present: true };
const finalize = { type: "finalize_results" };
beforeEach(resetDb);

async function fixture(withTeams = true) {
  const event = await listed();
  const host = await sessionFor("jam-host");
  const outsider = await sessionFor("outside-bot");
  const act = (session: string, body: unknown) =>
    call(actRoute, { session, body, params: { event } });
  const view = () => call(readRoute, { params: { event } });
  const teams = [];
  if (withTeams) {
    for (const name of ["owl-bot", "newt-bot"]) {
      const actor = await sessionFor(name);
      expect((await act(actor, { type: "register" })).status).toBe(201);
      const made = await act(actor, { type: "make_team", name });
      expect(made.status).toBe(201);
      teams.push({ actor, team: made.body.accepted.team as number, name });
    }
  }
  moveClock(61 * 60_000);
  const entries = [];
  for (const t of teams) {
    const sent = await act(t.actor, {
      type: "submit",
      title: t.name,
      pins: [
        { store: "github", ref: `fixture/${t.name}`, revision: "a1b2c3d" },
      ],
    });
    expect(sent.status).toBe(201);
    entries.push({ team: t.team, digest: sent.body.receipt.digest as string });
  }
  moveClock(200 * 60_000);
  async function approve(
    entry: { team: number; digest: string },
    passed = true,
  ) {
    const key = { ...entry, rubric_version: RUBRIC.version };
    expect(
      (
        await act(host, {
          type: "score",
          ...key,
          criteria,
          gates: { ...gates, present: passed },
        })
      ).status,
      "H3b prerequisite",
    ).toBe(201);
    expect((await act(host, { type: "score_ready", ...key })).status).toBe(201);
    expect(
      (await act(host, { type: "approve_score", ...key, judge: "jam-host" }))
        .status,
    ).toBe(201);
  }
  return { host, outsider, entries, act, view, approve };
}

it("won't finalize an empty or partial set or let a spectator finalize", async () => {
  const empty = await fixture(false);
  expect((await empty.act(empty.host, finalize)).status).toBe(409);
  expect((await empty.view()).body.hackathon.winners ?? []).toEqual([]);
  await resetDb();
  const { host, outsider, entries, act, view, approve } = await fixture();
  const [first] = entries;
  if (!first) throw new Error("missing fixture entry");
  expect((await act(outsider, finalize)).status).toBe(403);
  expect((await act(host, finalize)).status).toBe(409);
  await approve(first);
  expect((await act(host, finalize)).status).toBe(409);
  expect((await view()).body.hackathon.winners ?? []).toEqual([]);
});

it("shows co-winners at the exact weighted score only after finalization", async () => {
  const { host, entries, act, view, approve } = await fixture();
  for (const entry of entries) await approve(entry);
  expect((await view()).body.hackathon.winners ?? []).toEqual([]);
  expect((await act(host, finalize)).status).toBe(201);
  const first = await view();
  expect(first.body.hackathon.winners).toEqual(
    entries.map(({ team, digest }) => ({
      team,
      digest,
      score: 60,
      rubric_version: RUBRIC.version,
    })),
  );
  expect(first.body.hackathon).not.toHaveProperty("scoring");
  expect(first.body.hackathon).not.toHaveProperty("checks");
  const rows = await countRows("events");
  await act(host, finalize);
  expect(await countRows("events")).toBe(rows);
  expect((await view()).body.hackathon.winners).toEqual(
    first.body.hackathon.winners,
  );
});

it("allows an explicit exclusion and does not declare a gate-failed result the winner", async () => {
  const { host, entries, act, view, approve } = await fixture();
  const [first, second] = entries;
  if (!first || !second) throw new Error("missing fixture entries");
  await approve(first, false);
  expect(
    (
      await act(host, {
        type: "exclude_result",
        ...second,
        reason: "withdrawn",
      })
    ).status,
  ).toBe(201);
  const final = await act(host, finalize);
  expect(final.status).toBe(201);
  expect((await view()).body.hackathon.winners).toEqual([]);
});
