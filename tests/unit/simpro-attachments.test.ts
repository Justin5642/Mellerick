import { describe, it, expect } from "vitest";
import {
  FOLDER_KEYS,
  MAX_BYTES,
  csv,
  documentHidden,
  folderFor,
  jobStatus,
  placementFor,
  simproFolderName,
  storagePathFor,
} from "../../scripts/lib/simpro-attachments.mjs";
import { DOCUMENT_FOLDERS } from "@/lib/document-folders";

// scripts/simpro-attachments-audit.mjs copies Simpro job attachments into the
// app. The failure that matters most is a price reaching a technician, so a
// copied document must be hidden unless plainly safe.

describe("folder keys", () => {
  it("match the app's folder list", () => {
    expect(FOLDER_KEYS).toEqual([...DOCUMENT_FOLDERS]);
  });
  it("every rule files into a real folder", () => {
    for (const name of ["plan.pdf", "CCTV report.pdf", "soil test.pdf", "sewer.pdf", "permit.pdf", "repair.jpg", "rough in.jpg", "fit off.jpg"]) {
      const f = folderFor("", name);
      expect(f === null || (FOLDER_KEYS as string[]).includes(f)).toBe(true);
    }
  });
});

describe("folderFor", () => {
  it.each([
    ["Plans", "anything.pdf", "plans"],
    ["Drawings", "x.pdf", "plans"],
    ["", "Site Plan Lot 12.pdf", "plans"],
    ["", "Hydraulic_Layout_Rev_B.pdf", "plans"],
    ["", "CCTV Inspection 12 Smith St.pdf", "camera_inspections"],
    ["Camera", "report.pdf", "camera_inspections"],
    ["", "Soil Report.pdf", "soil_rock"],
    ["", "rock_breaking.jpg", "soil_rock"],
    ["", "Sewer connection.pdf", "drains"],
    ["", "Stormwater LPD.pdf", "drains"],
    ["", "Rough-in photos.jpg", "rough_in"],
    ["", "fit_off_kitchen.jpg", "fit_off"],
    ["", "Plumbing permit.pdf", "site_docs"],
    ["", "SWMS.pdf", "site_docs"],
    ["", "Certificate of Compliance.pdf", "site_docs"],
    ["", "repair to burst main.jpg", "repairs"],
    ["R1", "a.jpg", "r1"],
    ["", "IMG_1234.jpg", null],
  ])("%s / %s → %s", (folder, name, want) => {
    expect(folderFor(folder, name)).toBe(want);
  });

  it("the Simpro folder wins over the file name", () => {
    expect(folderFor("Plans", "CCTV.pdf")).toBe("plans");
  });

  it("camera inspection beats plain inspection", () => {
    expect(folderFor("", "camera inspection.pdf")).toBe("camera_inspections");
  });
});

describe("simproFolderName", () => {
  it("reads either shape", () => {
    expect(simproFolderName({ Folder: { ID: 3, Name: "Plans" } })).toBe("Plans");
    expect(simproFolderName({ Folder: "Photos" })).toBe("Photos");
    expect(simproFolderName({ Folder: null })).toBe("");
    expect(simproFolderName({})).toBe("");
  });
});

describe("placementFor", () => {
  it("photos go to Photos", () => {
    expect(placementFor({ fileName: "IMG_1.jpg", mimeType: "image/jpeg", folder: null })).toEqual({ kind: "photo" });
    expect(placementFor({ fileName: "IMG_1.HEIC", mimeType: undefined, folder: null })).toEqual({ kind: "photo" });
  });

  it("an image named like a money document goes to Documents, hidden", () => {
    expect(placementFor({ fileName: "Invoice 4412.jpg", mimeType: "image/jpeg", folder: null })).toEqual({
      kind: "document",
      officeOnly: true,
    });
    expect(placementFor({ fileName: "PO 1234 docket.png", mimeType: "image/png", folder: null }).kind).toBe("document");
  });

  it("videos and big files are not copied", () => {
    expect(placementFor({ fileName: "cctv.mp4", mimeType: "video/mp4", folder: null }).kind).toBe("skip");
    expect(placementFor({ fileName: "a.MOV", mimeType: undefined, folder: null }).kind).toBe("skip");
    expect(placementFor({ fileName: "big.pdf", mimeType: "application/pdf", bytes: MAX_BYTES + 1, folder: null }).kind).toBe(
      "skip"
    );
  });
});

describe("documentHidden — never shows a price", () => {
  it.each([
    ["Quote 12.pdf", "plans"],
    ["Purchase Order.pdf", "plans"],
    ["costing.xlsx", "plans"],
    ["Tax Invoice.pdf", null],
    ["report.pdf", "site_docs"],
    ["something.docx", null],
  ])("%s in %s is hidden", (name, folder) => {
    expect(documentHidden(name, "application/pdf", folder)).toBe(true);
  });

  it("plans and CAD drawings stay visible", () => {
    expect(documentHidden("Site Plan.pdf", "application/pdf", "plans")).toBe(false);
    expect(documentHidden("layout.dwg", "application/octet-stream", null)).toBe(false);
  });
});

describe("jobStatus", () => {
  it.each([
    [{ inSimpro: 0, copied: 0, skipped: 0 }, "no files in Simpro"],
    [{ inSimpro: 2, copied: 0, skipped: 2 }, "nothing to copy"],
    [{ inSimpro: 3, copied: 3, skipped: 0 }, "complete"],
    [{ inSimpro: 3, copied: 2, skipped: 1 }, "complete"],
    [{ inSimpro: 3, copied: 0, skipped: 0 }, "none copied"],
    [{ inSimpro: 3, copied: 1, skipped: 0 }, "partly copied"],
  ])("%o → %s", (input, want) => {
    expect(jobStatus(input)).toBe(want);
  });
});

describe("paths and CSV", () => {
  it("keeps the first sync's storage path, so a re-run finds the file", () => {
    expect(storagePathFor("job-1", "77", "Site Plan (1).pdf")).toBe("job-1/simpro-77-Site_Plan__1_.pdf");
  });
  it("quotes CSV cells", () => {
    expect(csv([{ a: 'x,"y"', b: 1 }], ["a", "b"])).toBe('a,b\n"x,""y""",1\n');
  });
});
