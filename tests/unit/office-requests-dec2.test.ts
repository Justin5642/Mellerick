import { describe, expect, it } from "vitest";
import { buildZip, crc32 } from "@/lib/zip-store";
import { photoFileNames, photoZipName, slug } from "@/lib/photo-download";
import { summariseStageHours } from "@/lib/stage-hours";
import { isRepairEntry, summariseJobHours } from "@/lib/over-hours";
import { jobReportFileName, parseJobReportRequest } from "@/lib/job-report";
import { isMissingSiteContactColumn, normalizeSiteContact, telHref } from "@/lib/site-contact";

describe("zip-store", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("writes a stored zip that lists every file", () => {
    const a = new TextEncoder().encode("hello");
    const b = new Uint8Array([1, 2, 3]);
    const zip = buildZip([{ name: "a.txt", data: a, date: new Date(2026, 11, 2, 10, 30) }, { name: "b.bin", data: b }]);
    const dv = new DataView(zip.buffer);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    const end = zip.length - 22;
    expect(dv.getUint32(end, true)).toBe(0x06054b50);
    expect(dv.getUint16(end + 10, true)).toBe(2);
    const centralOffset = dv.getUint32(end + 16, true);
    expect(dv.getUint32(centralOffset, true)).toBe(0x02014b50);
    // first file's data sits right after its 30-byte header and name
    expect(new TextDecoder().decode(zip.slice(30 + 5, 30 + 5 + 5))).toBe("hello");
    expect(dv.getUint32(14, true)).toBe(crc32(a));
  });
});

describe("photo download names", () => {
  it("numbers photos per Melbourne day in time order", () => {
    const names = photoFileNames(123, [
      { id: "b", storage_path: "j/2.PNG", created_at: "2026-11-30T03:00:00Z" },
      { id: "a", storage_path: "j/1.jpg", created_at: "2026-11-30T01:00:00Z" },
      { id: "c", storage_path: "j/3", created_at: "2026-11-30T14:30:00Z" }, // 1:30 am 1 Dec in Melbourne
    ]);
    expect(names.get("a")).toBe("job-123-2026-11-30-1.jpg");
    expect(names.get("b")).toBe("job-123-2026-11-30-2.png");
    expect(names.get("c")).toBe("job-123-2026-12-01-1.jpg");
  });

  it("names the zip after the folder", () => {
    expect(photoZipName(123, "Soil & Rock")).toBe("job-123-soil-and-rock-photos.zip");
    expect(photoZipName(123, null)).toBe("job-123-photos.zip");
    expect(slug("R1")).toBe("r1");
  });
});

describe("stage hours and repairs", () => {
  const lines = [
    { id: "s1", name: "Sewer", cost_centre_id: "bg", allocated_hours: 16, completed_at: "2026-11-20T06:00:00Z" },
    { id: "s2", name: "Stormwater", cost_centre_id: "bg", allocated_hours: 10, completed_at: null },
    { id: "s3", name: "Rough in", cost_centre_id: null, allocated_hours: 8, completed_at: null },
  ];
  const entries = [
    { cost_center_id: "s1", hours: 15, clock_in: "2026-11-19T21:00:00Z" },
    { cost_center_id: "s1", hours: 3, clock_in: "2026-11-25T21:00:00Z" }, // back for repairs
    { cost_center_id: "s2", hours: 4, clock_in: "2026-11-21T21:00:00Z" },
    { cost_center_id: "s2", hours: 2, clock_in: "2026-11-22T21:00:00Z", entry_type: "travel" },
    { cost_center_id: "s2", hours: 5, clock_in: "2026-11-22T21:00:00Z", variation_id: "v1" },
  ];

  it("keeps repairs out of the finished stage's hours", () => {
    const r = summariseStageHours(lines, entries);
    expect(r.byLine.s1).toEqual({ stageHours: 15, repairHours: 3 });
    expect(r.byLine.s2).toEqual({ stageHours: 4, repairHours: 0 });
  });

  it("counts repairs for the cost centre as a whole", () => {
    const r = summariseStageHours(lines, entries);
    expect(r.byCentre[0]).toEqual({ centreId: "bg", stageCount: 2, allocatedHours: 26, stageHours: 19, repairHours: 3, totalHours: 22 });
    expect(r.byCentre[1].centreId).toBeNull();
  });

  it("over-hours: repairs don't push a finished stage over, but count for the job", () => {
    const hours = summariseJobHours({
      pos: [],
      lines: lines.map((l) => ({ ...l, job_id: "j" })),
      entries: entries.map((e) => ({ ...e, job_id: "j", clock_out: "x" })),
      nowMs: Date.parse("2026-12-02T00:00:00Z"),
    });
    expect(hours.j.lines.s1.usedHours).toBe(15);
    expect(hours.j.lines.s1.repairHours).toBe(3);
    expect(hours.j.usedHours).toBe(22);
  });

  it("isRepairEntry compares instants", () => {
    expect(isRepairEntry({ clock_in: "2026-11-20T17:00:00+11:00" }, "2026-11-20T06:00:00Z")).toBe(true);
    expect(isRepairEntry({ clock_in: "2026-11-20T16:59:00+11:00" }, "2026-11-20T06:00:00Z")).toBe(false);
    expect(isRepairEntry({ clock_in: "2026-11-20T06:00:00Z" }, null)).toBe(false);
  });
});

describe("photos-only report", () => {
  it("drops notes and sign-off when photos only", () => {
    const r = parseJobReportRequest({ notes: "secret", photoIds: ["p"], includeSignature: true, photosOnly: true });
    expect(r).toEqual({ ok: true, value: { notes: "", photoIds: ["p"], includeSignature: false, photosOnly: true } });
  });
  it("is the full report otherwise", () => {
    const r = parseJobReportRequest({ notes: "n", photoIds: [], includeSignature: true });
    expect(r.ok && r.value.photosOnly).toBeFalsy();
  });
  it("names the file", () => {
    expect(jobReportFileName(42, true)).toBe("photos-42.pdf");
    expect(jobReportFileName(42, false)).toBe("job-report-42.pdf");
  });
});

describe("site contact", () => {
  it("trims and blanks", () => {
    expect(normalizeSiteContact("  Sam ", " ")).toEqual({ site_contact_name: "Sam", site_contact_phone: null });
  });
  it("knows a database without 0130", () => {
    expect(isMissingSiteContactColumn({ code: "PGRST204", message: "Could not find the 'site_contact_name' column" })).toBe(true);
    expect(isMissingSiteContactColumn({ code: "42703", message: "column notes does not exist" })).toBe(false);
  });
  it("makes a tel link", () => {
    expect(telHref("0400 123 456")).toBe("tel:0400123456");
    expect(telHref("ask")).toBeNull();
  });
});
