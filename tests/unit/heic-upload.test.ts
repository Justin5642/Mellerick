import { describe, it, expect } from "vitest";
import { isHeic, heicNotConverted } from "@/lib/image-resize";

// iPhone HEIC photos: converted to JPEG where the browser can, flagged where it can't (UX audit, Dec 2026).
describe("isHeic", () => {
  it("knows HEIC / HEIF by type or by name", () => {
    expect(isHeic({ name: "IMG_1.HEIC", type: "" })).toBe(true);
    expect(isHeic({ name: "x", type: "image/heic" })).toBe(true);
    expect(isHeic({ name: "x.heif", type: "image/heif" })).toBe(true);
    expect(isHeic({ name: "photo.jpg", type: "image/jpeg" })).toBe(false);
  });
});

describe("heicNotConverted", () => {
  it("is true only when a HEIC went up as HEIC", () => {
    expect(heicNotConverted({ name: "a.heic", type: "" }, { name: "a.heic", type: "" })).toBe(true);
    expect(heicNotConverted({ name: "a.heic", type: "" }, { name: "a.jpg", type: "image/jpeg" })).toBe(false);
    expect(heicNotConverted({ name: "a.jpg", type: "image/jpeg" }, { name: "a.jpg", type: "image/jpeg" })).toBe(false);
  });
});
