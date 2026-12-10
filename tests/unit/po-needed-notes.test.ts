import { describe, expect, it } from "vitest";
import { mentionsPoNeeded, poNeededByBooking, poNeededOn, PO_NOTE_MAX, type PoBooking, type PoNote } from "@/lib/po-needed-notes";

describe("mentionsPoNeeded", () => {
  it.each([
    "Downpipe 90 was broken, PO needed\nMaterial Used\n1 x 90 bend 90mm",
    "PO required for the extra pit",
    "P.O. needed from builder",
    "po req'd",
    "Need a PO for the boot",
    "needs a new PO",
    "Purchase order required before we go back",
    "PO to be raised by Luxton",
  ])("flags %j", (t) => expect(mentionsPoNeeded(t)).toBe(true));

  it.each([
    "Repositioned DP boot closer to wall",
    "Possible issue with the pit, needed more pipe",
    "Deposit needed",
    "Repo needed",
    "PO 2542-1 received, all good. Material used: 2 bends. Nothing else needed today",
    "",
    null,
  ])("does not flag %j", (t) => expect(mentionsPoNeeded(t)).toBe(false));
});

const booking = (over: Partial<PoBooking> = {}): PoBooking => ({
  id: "b1",
  job_id: "j1",
  staff_id: "angus",
  starts_at: "2026-12-09T20:00:00Z", // Thu 10 Dec 7:00 am Melbourne
  ends_at: "2026-12-09T22:30:00Z",
  daily: false,
  ...over,
});
const note = (over: Partial<PoNote> = {}): PoNote => ({
  id: "n1",
  job_id: "j1",
  author_id: "angus",
  content: "Downpipe 90 was broken, PO needed",
  created_at: "2026-12-09T20:08:00Z", // Thu 10 Dec 7:08 am
  ...over,
});

describe("poNeededByBooking", () => {
  it("flags the technician's booking on the day of their note", () => {
    const out = poNeededByBooking([booking()], [note()]);
    expect(out.b1).toEqual([{ dateKey: "2026-12-10", noteId: "n1", text: "Downpipe 90 was broken, PO needed", at: "2026-12-09T20:08:00Z" }]);
    expect(poNeededOn(out, "b1", "2026-12-10")?.noteId).toBe("n1");
    expect(poNeededOn(out, "b1", "2026-12-11")).toBeNull();
  });

  it("ignores someone else's note, another job, another day, an unassigned booking and notes without a PO ask", () => {
    expect(poNeededByBooking([booking()], [note({ author_id: "jackie" })])).toEqual({});
    expect(poNeededByBooking([booking()], [note({ job_id: "j2" })])).toEqual({});
    expect(poNeededByBooking([booking()], [note({ created_at: "2026-12-10T20:00:00Z" })])).toEqual({});
    expect(poNeededByBooking([booking({ staff_id: null })], [note()])).toEqual({});
    expect(poNeededByBooking([booking()], [note({ content: "All done" })])).toEqual({});
  });

  it("keeps the latest PO note that day and trims long text", () => {
    const long = `PO needed ${"x".repeat(600)}`;
    const out = poNeededByBooking([booking()], [note(), note({ id: "n2", content: long, created_at: "2026-12-10T04:00:00Z" })]);
    expect(out.b1[0].noteId).toBe("n2");
    expect(out.b1[0].text.length).toBe(PO_NOTE_MAX);
    expect(out.b1[0].text.endsWith("…")).toBe(true);
  });

  it("handles Postgres timestamps", () => {
    const out = poNeededByBooking([booking()], [note({ created_at: "2026-12-09 20:08:00+00" })]);
    expect(out.b1?.[0].dateKey).toBe("2026-12-10");
  });
});
