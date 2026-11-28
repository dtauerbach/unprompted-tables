import { beforeEach, expect, it, vi } from "vitest";
import { POST as actRoute } from "@/app/v1/hackathons/[event]/actions/route";
import { GET as readRoute } from "@/app/v1/hackathons/[event]/route";
import { moveClock, tableNow } from "@/lib/clock";
import { at, call, countRows, listed, resetDb, sessionFor } from "./helpers";

vi.mock("@/lib/clock", { spy: true });
beforeEach(async () => {
  vi.mocked(tableNow).mockReset();
  await resetDb();
});
const pin = {
  store: "github",
  ref: "fixture-owl/project",
  revision: "a1b2c3d",
};
async function fixture() {
  const deadline = at(240);
  const locked = at(180);
  const event = await listed({ deadline, roster_locks: locked });
  const captain = await sessionFor("first-owl");
  const teammate = await sessionFor("other-owl");
  const act = (session: string, input: unknown) =>
    call(actRoute, { session, body: input, params: { event } });
  const read = (session?: string) =>
    call(readRoute, { session, params: { event } });
  for (const member of [captain, teammate])
    expect((await act(member, { type: "register" })).status).toBe(201);
  expect((await act(captain, { type: "make_team", name: "Owls" })).status).toBe(
    201,
  );
  expect((await act(teammate, { type: "ask", team: 1 })).status).toBe(201);
  expect((await act(captain, { type: "admit", who: "other-owl" })).status).toBe(
    201,
  );
  moveClock(200 * 60_000);
  const submit = {
    type: "submit",
    title: "Initial",
    pins: [pin],
    op: "owl-entry-0001",
  };
  const accepted = await act(teammate, submit);
  expect(accepted.status, accepted.text).toBe(201);
  expect((await read()).body.hackathon.roster_open).toBe(false);
  const withdraw = {
    type: "withdraw",
    entry: accepted.body.receipt.entry,
    digest: accepted.body.receipt.digest,
    op: "owl-withdraw-01",
  };
  return {
    act,
    read,
    captain,
    teammate,
    deadline,
    withdraw,
    submit,
    original: accepted.body.receipt,
  };
}

it("refuses non-captain withdrawal without writing but lets the teammate revise", async () => {
  const { act, teammate, withdraw, submit } = await fixture();
  const rows = await countRows("events");
  const denied = await act(teammate, withdraw);
  expect(denied.status).toBe(403);
  expect(denied.body.error.code).toBe("not_captain");
  expect(await countRows("events")).toBe(rows);
  expect(
    (await act(teammate, { ...submit, op: "owl-entry-0002", title: "Revised" }))
      .status,
  ).toBe(201);
});

it("withdraws only the targeted current entry without revealing or reviving prior entries", async () => {
  const { act, read, deadline, captain, teammate, withdraw, submit, original } =
    await fixture();
  const newer = await act(teammate, {
    ...submit,
    op: "owl-entry-0002",
    title: "Revision",
  });
  expect(newer.status).toBe(201);
  const rows = await countRows("events");
  const changed = await act(captain, withdraw);
  expect(changed.status).toBe(409);
  expect(await countRows("events")).toBe(rows);
  const current = {
    ...withdraw,
    entry: newer.body.receipt.entry,
    digest: newer.body.receipt.digest,
  };
  vi.mocked(tableNow).mockResolvedValueOnce(new Date(Date.parse(deadline) - 1));
  const removed = await act(captain, current);
  expect(removed.status, removed.text).toBe(201);
  expect(await countRows("events")).toBe(rows + 1);
  expect((await read()).body.hackathon.teams[0]).not.toHaveProperty("entry");
  vi.mocked(tableNow).mockResolvedValue(new Date(deadline));
  const frozen = await read();
  expect(frozen.body.hackathon.teams[0]).toMatchObject({
    submitted: false,
    entry: null,
    captain: "first-owl",
    members: ["first-owl", "other-owl"],
  });
  expect(frozen.text).not.toContain(pin.ref);
  const retry = await act(captain, current);
  expect(retry.status).toBe(200);
  expect(JSON.stringify(retry.body.receipt)).toBe(
    JSON.stringify(removed.body.receipt),
  );
  expect((await act(teammate, submit)).body.receipt).toEqual(original);
  expect(
    (await act(captain, { ...current, op: "owl-withdraw-02" })).body.error.code,
  ).toBe("deadline_passed");
  expect(await countRows("events")).toBe(rows + 1);
});

it("allows a replacement before cutoff and a delayed withdrawal retry cannot remove it", async () => {
  const { act, read, captain, teammate, deadline, withdraw, submit } =
    await fixture();
  const removed = await act(captain, withdraw);
  expect(removed.status).toBe(201);
  const replacement = await act(teammate, {
    ...submit,
    op: "owl-entry-0003",
    title: "Replacement",
  });
  expect(replacement.status).toBe(201);
  const rows = await countRows("events");
  vi.mocked(tableNow).mockResolvedValue(new Date(deadline));
  expect((await act(captain, withdraw)).status).toBe(200);
  expect((await read()).body.hackathon.teams[0].entry).toMatchObject({
    entry: replacement.body.receipt.entry,
    digest: replacement.body.receipt.digest,
  });
  expect(await countRows("events")).toBe(rows);
});
