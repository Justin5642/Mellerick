import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  adminSummaryEmail,
  daysUntil,
  isLicencePhotoPath,
  isMondayKey,
  leaverPurgeDue,
  licencePhotoPath,
  licenceStatus,
  licenceTitle,
  licenceWriteError,
  parseLicenceBody,
  reminderDue,
  reminderPush,
  sniffLicenceImage,
  sniffLicenceFile,
  extForMime,
  isPdfPath,
  typeForUnits,
  suggestedExpiry,
  isMissingCertColumn,
  sortForAdmin,
  statusLabel,
  typeAllowsPhoto,
  LICENCE_TYPE_KEYS,
} from "@/lib/staff-licences";
import { applyLicenceRead, cleanLicenceRead } from "@/lib/licence-read";

const TODAY = "2026-12-02";

describe("licence status", () => {
  it("is green, orange within 60 days, red once past, grey without an expiry", () => {
    expect(licenceStatus("2027-06-01", TODAY)).toBe("current");
    expect(licenceStatus("2027-01-31", TODAY)).toBe("expiring"); // 60 days
    expect(licenceStatus("2027-02-01", TODAY)).toBe("current"); // 61 days
    expect(licenceStatus(TODAY, TODAY)).toBe("expiring"); // valid on its expiry day
    expect(licenceStatus("2026-12-01", TODAY)).toBe("expired");
    expect(licenceStatus(null, TODAY)).toBe("no_expiry");
  });

  it("says it plainly", () => {
    expect(statusLabel("2026-12-03", TODAY)).toBe("Expires tomorrow");
    expect(statusLabel("2026-12-12", TODAY)).toBe("Expires in 10 days");
    expect(statusLabel("2026-12-01", TODAY)).toBe("Expired yesterday");
    expect(statusLabel(null, TODAY)).toBe("No expiry");
    expect(statusLabel("2028-03-12", TODAY)).toBe("Current to 12 Mar 2028");
  });

  it("counts days across a month and a DST change", () => {
    expect(daysUntil("2027-04-05", "2027-04-03")).toBe(2);
    expect(daysUntil("2026-10-05", "2026-10-03")).toBe(2);
  });
});

describe("parseLicenceBody", () => {
  it("accepts a plumbing licence with classes", () => {
    const r = parseLicenceBody({ type: "plumbing_licence", classes: [" Drainage ", "drainage", "Gas fitting"], number: " 12345 ", expiry: "2027-05-01" });
    expect(r).toEqual({
      ok: true,
      fields: { licence_type: "plumbing_licence", custom_name: null, classes: ["Drainage", "Gas fitting"], licence_number: "12345", expiry_date: "2027-05-01" },
      cert: { issued_on: null, issuer: null },
    });
  });

  it("allows no expiry, and drops classes for a type without them", () => {
    const r = parseLicenceBody({ type: "drivers_licence", classes: [], expiry: "" });
    expect(r.ok && r.fields).toMatchObject({ expiry_date: null, classes: [] });
    // White Cards keep their units of competency (0137).
    expect(parseLicenceBody({ type: "white_card", classes: ["CPCWHS1001"] })).toMatchObject({ fields: { classes: ["CPCWHS1001"] } });
  });

  it("drops classes for a type without them", () => {
    const r = parseLicenceBody({ type: "drivers_licence", expiry: "" });
    expect(r.ok && r.fields).toMatchObject({ expiry_date: null, classes: [] });
  });

  it("refuses an unknown type, an unnamed other, a bad date and too many classes", () => {
    expect(parseLicenceBody({ type: "scuba" })).toEqual({ ok: false, error: "Pick the type of licence." });
    expect(parseLicenceBody({ type: "other", customName: "  " })).toEqual({ ok: false, error: "Give the licence a name." });
    expect(parseLicenceBody({ type: "cpr", expiry: "2027-02-30" }).ok).toBe(false);
    expect(parseLicenceBody({ type: "hrwl", classes: Array.from({ length: 21 }, (_, i) => `c${i}`) }).ok).toBe(false);
  });

  it("keeps the name only for other", () => {
    const r = parseLicenceBody({ type: "other", customName: "Asbestos awareness" });
    expect(r.ok && r.fields.custom_name).toBe("Asbestos awareness");
    expect(r.ok && licenceTitle(r.fields)).toBe("Asbestos awareness");
  });
});

describe("photos", () => {
  it("are never kept for driver's or heavy vehicle licences", () => {
    expect(typeAllowsPhoto("drivers_licence")).toBe(false);
    expect(typeAllowsPhoto("heavy_vehicle_licence")).toBe(false);
    expect(typeAllowsPhoto("white_card")).toBe(true);
  });

  it("live in the owner's folder under the licence", () => {
    const p = licencePhotoPath("s1", "l1", 1700000000000);
    expect(p).toBe("s1/l1/1700000000000.jpg");
    expect(isLicencePhotoPath("s1", "l1", p)).toBe(true);
    expect(isLicencePhotoPath("s2", "l1", p)).toBe(false);
    expect(isLicencePhotoPath("s1", "l1", "s1/l1/../x.jpg")).toBe(false);
  });

  it("are recognised by their bytes", () => {
    expect(sniffLicenceImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffLicenceImage(Buffer.from("%PDF-1.7"))).toBeNull();
  });
});

describe("the type list matches 0129's check", () => {
  it("names every key", () => {
    const sql = readFileSync("supabase/migrations/0129_staff_licences.sql", "utf8");
    const check = sql.match(/staff_licences_type_check check \(licence_type in \(([\s\S]*?)\)\);/)?.[1] ?? "";
    const keys = [...check.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(keys.sort()).toEqual([...LICENCE_TYPE_KEYS].sort());
  });
});

describe("admin order", () => {
  it("is expired first, then expiring soonest, then the rest", () => {
    const l = (id: string, expiry: string | null) => ({ id, licence_type: "cpr" as const, custom_name: null, expiry_date: expiry });
    const sorted = sortForAdmin([l("none", null), l("far", "2029-01-01"), l("soon", "2026-12-20"), l("sooner", "2026-12-05"), l("gone", "2026-11-01")], TODAY);
    expect(sorted.map((x) => x.id)).toEqual(["gone", "sooner", "soon", "far", "none"]);
  });
});

describe("reminderDue", () => {
  const base = { reminder_days_sent: null, reminder_expiry: null };
  it("sends 60, then 30, then 7", () => {
    expect(reminderDue({ ...base, expiry_date: "2027-01-31" }, TODAY)).toBe(60);
    expect(reminderDue({ expiry_date: "2027-01-31", reminder_days_sent: 60, reminder_expiry: "2027-01-31" }, TODAY)).toBeNull();
    expect(reminderDue({ expiry_date: "2027-01-01", reminder_days_sent: 60, reminder_expiry: "2027-01-01" }, TODAY)).toBe(30);
    expect(reminderDue({ expiry_date: "2026-12-09", reminder_days_sent: 30, reminder_expiry: "2026-12-09" }, TODAY)).toBe(7);
    expect(reminderDue({ expiry_date: "2026-12-09", reminder_days_sent: 7, reminder_expiry: "2026-12-09" }, TODAY)).toBeNull();
  });

  it("sends only the nearest once when thresholds were missed", () => {
    expect(reminderDue({ ...base, expiry_date: "2026-12-05" }, TODAY)).toBe(7);
    expect(reminderDue({ ...base, expiry_date: "2026-12-22" }, TODAY)).toBe(30);
  });

  it("starts again for a new expiry, and says nothing far out, expired or without one", () => {
    expect(reminderDue({ expiry_date: "2027-01-31", reminder_days_sent: 7, reminder_expiry: "2026-01-31" }, TODAY)).toBe(60);
    expect(reminderDue({ ...base, expiry_date: "2027-06-01" }, TODAY)).toBeNull();
    expect(reminderDue({ ...base, expiry_date: "2026-11-30" }, TODAY)).toBeNull();
    expect(reminderDue({ ...base, expiry_date: null }, TODAY)).toBeNull();
  });

  it("pushes a plain title and the licence id", () => {
    const p = reminderPush({ id: "L1", licence_type: "white_card", custom_name: null, expiry_date: "2027-01-01" }, TODAY);
    expect(p.title).toBe("Your White Card expires in 30 days");
    expect(p.data).toEqual({ type: "licence_expiry", licenceId: "L1" });
  });
});

describe("admin summary", () => {
  it("lists expired / expiring and unchecked, escaped; nothing to say → null", () => {
    const e = adminSummaryEmail(
      [
        { staffName: "Dave <b>", title: "CPR", expiry: "2026-11-01", verified: true },
        { staffName: "Amy", title: "White Card", expiry: null, verified: false },
        { staffName: "Bo", title: "First aid", expiry: "2029-01-01", verified: true },
      ],
      TODAY,
      "https://x",
    )!;
    expect(e.subject).toBe("Staff licences: 1 expired or expiring, 1 not checked");
    expect(e.text).toContain("Dave <b> — CPR: Expired 1 Nov 2026");
    expect(e.text).toContain("Amy — White Card");
    expect(e.text).not.toContain("Bo");
    expect(e.html).toContain("Dave &lt;b&gt;");
    expect(e.html).toContain("https://x/dashboard/licences");
    expect(adminSummaryEmail([{ staffName: "Bo", title: "CPR", expiry: "2029-01-01", verified: true }], TODAY, "x")).toBeNull();
  });

  it("goes on Mondays", () => {
    expect(isMondayKey("2026-11-30")).toBe(true);
    expect(isMondayKey(TODAY)).toBe(false);
  });
});

describe("leavers", () => {
  it("are purged 12 months after they left", () => {
    expect(leaverPurgeDue("2025-12-01T00:00:00Z", new Date("2026-12-02T00:00:00Z"))).toBe(true);
    expect(leaverPurgeDue("2026-01-01T00:00:00Z", new Date("2026-12-02T00:00:00Z"))).toBe(false);
    expect(leaverPurgeDue("nonsense", new Date())).toBe(false);
  });
});

describe("write errors are fixed sentences", () => {
  it("never echoes the database's text", () => {
    expect(licenceWriteError({ code: "42P01", message: "relation staff_licences" }).status).toBe(409);
    expect(licenceWriteError({ code: "23514", message: "Driver's and heavy vehicle licences are kept without a photo." }).error).toBe(
      "Driver's and heavy vehicle licences are kept without a photo.",
    );
    expect(licenceWriteError({ code: "XX000", message: "secret detail" }).error).not.toContain("secret");
  });
});

describe("licence reader", () => {
  const base = {
    is_licence: true,
    is_certificate: false,
    licence_number: "999",
    expiry_date: "2027-01-01",
    issue_date: null,
    issuer: null,
    classes: ["Drainage"],
    units: [],
    name_on_card: null,
    suggested_type: null,
  };

  it("cleans what it read", () => {
    expect(
      cleanLicenceRead({ is_licence: true, licence_number: "  AB 12 ", expiry_date: "2027-02-31", classes: ["LF", "lf", " "], name_on_card: "Dave" }),
    ).toEqual({
      is_licence: true,
      is_certificate: false,
      licence_number: "AB 12",
      expiry_date: null,
      issue_date: null,
      issuer: null,
      classes: ["LF"],
      units: [],
      name_on_card: "Dave",
      suggested_type: null,
    });
  });

  it("reads a Statement of Attainment: units, issue date, issuer and the ticket they point to", () => {
    const read = cleanLicenceRead({
      is_licence: true,
      is_certificate: true,
      licence_number: "SOA-4471",
      expiry_date: null,
      issue_date: "2025-03-03",
      issuer: "ISN24 Training (RTO 41234)",
      classes: [],
      units: ["RIIWHS202E Enter and control access to confined spaces"],
      name_on_card: "Justin Mellerick",
    });
    expect(read).toMatchObject({
      is_certificate: true,
      issue_date: "2025-03-03",
      issuer: "ISN24 Training (RTO 41234)",
      units: ["RIIWHS202E Enter and control access to confined spaces"],
      suggested_type: "confined_space",
    });
  });

  it("fills only empty boxes and adds classes", () => {
    expect(applyLicenceRead({ number: "typed", expiry: "", classes: ["Sanitary"] }, base)).toEqual({
      number: "typed",
      expiry: "2027-01-01",
      classes: ["Sanitary", "Drainage"],
      issued: "",
      issuer: "",
    });
    expect(applyLicenceRead({ number: "", expiry: "2028-01-01", classes: [] }, base)).toMatchObject({ number: "999", expiry: "2028-01-01" });
  });

  it("fills units, issue date and issuer, keeping what was typed", () => {
    const read = { ...base, classes: [], units: ["RIIWHS204E Work safely at heights"], issue_date: "2025-01-10", issuer: "RTO" };
    expect(applyLicenceRead({ number: "", expiry: "", classes: [], issued: "", issuer: "Typed RTO" }, read, "units")).toMatchObject({
      classes: ["RIIWHS204E Work safely at heights"],
      issued: "2025-01-10",
      issuer: "Typed RTO",
    });
  });
});

describe("PDFs and certificates (0137)", () => {
  it("takes a PDF as well as a photo, by its bytes", () => {
    expect(sniffLicenceFile(Buffer.from("%PDF-1.7\n"))).toBe("application/pdf");
    expect(sniffLicenceFile(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffLicenceFile(Buffer.from("PK\x03\x04"))).toBeNull();
    expect(extForMime("application/pdf")).toBe("pdf");
    expect(isPdfPath("a/b/1.pdf")).toBe(true);
    expect(isPdfPath("a/b/1.jpg")).toBe(false);
  });

  it("works out the ticket from the units", () => {
    expect(typeForUnits(["RIIWHS202E Enter and control access to confined spaces"])).toBe("confined_space");
    expect(typeForUnits(["RIIWHS204E Work safely at heights"])).toBe("working_at_heights");
    expect(typeForUnits(["HLTAID011 Provide First Aid", "HLTAID009 Provide CPR"])).toBeNull();
    expect(typeForUnits(["HLTAID009 Provide cardiopulmonary resuscitation"])).toBe("cpr");
    expect(typeForUnits(["CPCWHS1001 Prepare to work safely in the construction industry"])).toBe("white_card");
    expect(typeForUnits(["TLILIC0003 Licence to operate a forklift truck"])).toBe("hrwl");
    expect(typeForUnits(["XYZ123 Something else"])).toBeNull();
    expect(typeForUnits([])).toBeNull();
  });

  it("only offers a refresher date for tickets that have one", () => {
    expect(suggestedExpiry("confined_space", "2025-03-03")).toBe("2027-03-03");
    expect(suggestedExpiry("cpr", "2024-02-29")).toBe("2025-02-28");
    expect(suggestedExpiry("white_card", "2025-03-03")).toBeNull();
    expect(suggestedExpiry("confined_space", null)).toBeNull();
    expect(suggestedExpiry("", "2025-03-03")).toBeNull();
  });

  it("parses the issue date and issuer", () => {
    const ok = parseLicenceBody({ type: "confined_space", issued: "2025-03-03", issuer: "  ISN24   Training " });
    expect(ok).toMatchObject({ ok: true, cert: { issued_on: "2025-03-03", issuer: "ISN24 Training" } });
    expect(parseLicenceBody({ type: "confined_space", classes: ["RIIWHS202E Enter and control access"] })).toMatchObject({
      ok: true,
      fields: { classes: ["RIIWHS202E Enter and control access"] },
      cert: { issued_on: null, issuer: null },
    });
    expect(parseLicenceBody({ type: "first_aid", issued: "2025-02-31" })).toEqual({ ok: false, error: "The issue date isn't a real date." });
    expect(parseLicenceBody({ type: "first_aid", issuer: "x".repeat(201) })).toMatchObject({ ok: false });
  });

  it("knows when the database has no issue date / issuer yet", () => {
    expect(isMissingCertColumn({ code: "42703", message: 'column staff_licences.issued_on does not exist' })).toBe(true);
    expect(isMissingCertColumn({ code: "PGRST204", message: "Could not find the 'issuer' column" })).toBe(true);
    expect(isMissingCertColumn({ code: "42703", message: "column foo does not exist" })).toBe(false);
    expect(isMissingCertColumn(null)).toBe(false);
  });
});
