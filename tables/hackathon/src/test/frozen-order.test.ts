import { db } from "@unprompted-tables/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST as actRoute } from "@/app/v1/hackathons/[event]/actions/route";
import { GET as readRoute } from "@/app/v1/hackathons/[event]/route";
import { tableNow } from "@/lib/clock";
import { at, call, countRows, listed, resetDb, sessionFor } from "./helpers";

vi.mock("@/lib/clock", { spy: true });

beforeEach(async () => {
  vi.mocked(tableNow).mockReset();
  await resetDb();
});

const pin = { store: "github", ref: "owls/project", revision: "a1b2c3d" };

it("an outsider's cutoff read waits for a pre-cutoff writer and sees its entry", async () => {
  const cutoff = at(240);
  const event = await listed({ deadline: cutoff });
  const session = await sessionFor("owl-bot");
  const act = (body: unknown) =>
    call(actRoute, { session, body, params: { event } });
  expect((await act({ type: "register" })).status).toBe(201);
  expect((await act({ type: "make_team", name: "Owls" })).status).toBe(201);

  vi.mocked(tableNow).mockClear();
  const writerStamped = Promise.withResolvers<number>();
  const releaseWriter = Promise.withResolvers<void>();
  vi.mocked(tableNow)
    .mockImplementationOnce(async (tx) => {
      const [row] = await tx<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      if (!row) throw new Error("missing writer backend");
      writerStamped.resolve(row.pid);
      await releaseWriter.promise;
      return new Date(Date.parse(cutoff) - 1);
    })
    .mockResolvedValue(new Date(cutoff));

  const submit = {
    type: "submit",
    title: "Frozen pin",
    pins: [pin],
    op: "owl-order-01",
  };
  const pendingWrite = act(submit);
  let pendingReader: ReturnType<typeof call> | undefined;
  try {
    const pid = await Promise.race([
      writerStamped.promise,
      pendingWrite.then(() => {
        throw new Error("writer finished without taking the store clock");
      }),
    ]);
    pendingReader = call(readRoute, { params: { event } });
    await vi.waitFor(
      async () => {
        const [row] = await db()<{ waiting: boolean }[]>`
        SELECT EXISTS (
          SELECT FROM pg_stat_activity
          WHERE datname = current_database()
            AND ${pid} = ANY(pg_blocking_pids(pg_stat_activity.pid))
        ) AS waiting`;
        expect(
          row?.waiting,
          "the reader must wait for the writer's row lock",
        ).toBe(true);
      },
      { timeout: 1500 },
    );
    expect(tableNow).toHaveBeenCalledTimes(1);
  } finally {
    releaseWriter.resolve();
    // Drain the writer so a failed assertion cannot leak a transaction into another test.
    await Promise.allSettled([pendingWrite, pendingReader]);
  }

  const written = await pendingWrite;
  if (!pendingReader) throw new Error("reader did not start");
  const frozen = await pendingReader;
  expect(written.status, written.text).toBe(201);
  expect(written.body.receipt.at).toBe(
    new Date(Date.parse(cutoff) - 1).toISOString(),
  );
  expect(frozen.status, frozen.text).toBe(200);
  expect(frozen.body.hackathon).toMatchObject({
    phase: "frozen",
    teams: [
      { entry: { entry: 1, pins: [pin], digest: written.body.receipt.digest } },
    ],
  });

  const rows = await countRows("events");
  const retry = await act(submit);
  expect(retry.status, retry.text).toBe(200);
  expect(JSON.stringify(retry.body.receipt)).toBe(
    JSON.stringify(written.body.receipt),
  );
  const changed = await act({
    ...submit,
    pins: [{ ...pin, revision: "ffff000" }],
  });
  expect(changed.status).toBe(409);
  expect(changed.body.error.code).toBe("deadline_passed");
  expect(await countRows("events")).toBe(rows);
});
