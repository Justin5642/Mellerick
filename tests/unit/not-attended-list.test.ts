import { describe, it, expect } from "vitest";
import {
  notAttendedLine,
  notAttendedPeople,
  notAttendedText,
  rowsForPerson,
  shortSiteAddress,
  type NotAttendedRow,
} from "@/lib/not-attended-list";

const row = (over: Partial<NotAttendedRow>): NotAttendedRow => ({
  bookingId: "b1",
  jobId: "j1",
  jobNumber: 2594,
  title: "Templestowe",
  staffId: "dave",
  staffName: "Dave Smith",
  dayKeys: ["2026-11-24"],
  address: "12 Smith St, Templestowe",
  costCentre: "Sewer",
  ...over,
});

const rows = [
  row({}),
  row({ bookingId: "b2", jobNumber: 2601, title: "Epping", dayKeys: ["2026-11-20", "2026-11-21"], address: null, costCentre: null }),
  row({ bookingId: "b3", staffId: "iggy", staffName: "Iggy Petrovic", jobNumber: 2602, title: "Sessions Rd", dayKeys: ["2026-11-25"] }),
];

describe("not-attended list by person", () => {
  it("lists each person A–Z with a count", () => {
    expect(notAttendedPeople(rows)).toEqual([
      { staffId: "dave", name: "Dave Smith", count: 2 },
      { staffId: "iggy", name: "Iggy Petrovic", count: 1 },
    ]);
  });

  it("filters to one person, oldest day first", () => {
    expect(rowsForPerson(rows, "dave").map((r) => r.bookingId)).toEqual(["b2", "b1"]);
    expect(rowsForPerson(rows, null)).toHaveLength(3);
  });

  it("writes one line per booking: day, job, address, cost centre", () => {
    expect(notAttendedLine(rows[0])).toBe("Tue 24 Nov — #2594 Templestowe, 12 Smith St, Templestowe — Sewer");
    expect(notAttendedLine(rows[1])).toBe("Fri 20 – Sat 21 Nov — #2601 Epping");
  });

  it("copies a person's list under their name", () => {
    expect(notAttendedText(rows, "dave")).toBe(
      [
        "Bookings not attended — Dave Smith",
        "• Fri 20 – Sat 21 Nov — #2601 Epping",
        "• Tue 24 Nov — #2594 Templestowe, 12 Smith St, Templestowe — Sewer",
      ].join("\n"),
    );
  });

  it("copies everyone grouped by person", () => {
    expect(notAttendedText(rows, null).split("\n")).toEqual([
      "Bookings not attended",
      "",
      "Dave Smith",
      "• Fri 20 – Sat 21 Nov — #2601 Epping",
      "• Tue 24 Nov — #2594 Templestowe, 12 Smith St, Templestowe — Sewer",
      "",
      "Iggy Petrovic",
      "• Wed 25 Nov — #2602 Sessions Rd, 12 Smith St, Templestowe — Sewer",
    ]);
  });

  it("short site address", () => {
    expect(shortSiteAddress({ address_line1: "327 Sessions Road ", suburb: "Lysterfield" })).toBe("327 Sessions Road, Lysterfield");
    expect(shortSiteAddress({ suburb: "Epping" })).toBe("Epping");
    expect(shortSiteAddress(null)).toBeNull();
  });

  it("carries no money", () => {
    expect(notAttendedText(rows, null)).not.toMatch(/\$/);
  });
});
