// lib/jobDocumentUpload.ts — the crew's camera reports (and any document) from
// the phone: signed upload URL → streamed PUT → complete.

const mockOfficeApi = jest.fn();
jest.mock("./officeApi", () => {
  class OfficeApiError extends Error {
    status: number;
    constructor(message: string, code: number) {
      super(message);
      this.status = code;
    }
  }
  return { OfficeApiError, officeApi: (...a: unknown[]) => mockOfficeApi(...a) };
});

const mockUploadAsync = jest.fn();
const mockCreateUploadTask = jest.fn((..._a: unknown[]) => ({ uploadAsync: mockUploadAsync, cancelAsync: jest.fn() }));
const mockInfo = jest.fn();
jest.mock("expo-file-system/legacy", () => ({
  createUploadTask: (...a: unknown[]) => mockCreateUploadTask(...a),
  getInfoAsync: (...a: unknown[]) => mockInfo(...a),
  FileSystemUploadType: { BINARY_CONTENT: 0 },
  deleteAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  EncodingType: { Base64: "base64" },
}));
const mockPrepare = jest.fn();
jest.mock("./imageUpload", () => ({ prepareImage: (...a: unknown[]) => mockPrepare(...a) }));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));

import {
  MAX_DOCUMENT_UPLOAD_BYTES,
  documentContentType,
  documentUploadName,
  documentUploadProblem,
  loadSitePlans,
  prepareDocument,
  uploadJobDocumentFile,
} from "./jobDocumentUpload";

beforeEach(() => jest.clearAllMocks());

describe("what can be uploaded", () => {
  it("takes PDFs and photos, by name or reported type — never a video", () => {
    expect(documentContentType({ name: "Report.PDF", mimeType: null })).toBe("application/pdf");
    expect(documentContentType({ name: "scan", mimeType: "image/png" })).toBe("image/png");
    expect(documentContentType({ name: "IMG_1.MOV", mimeType: null })).toBeNull();
    expect(documentContentType({ name: "clip", mimeType: "video/mp4" })).toBeNull();
    expect(documentContentType({ name: "notes.docx", mimeType: "application/msword" })).toBeNull();
  });

  it("refuses videos, other types and anything over 50 MB (a photo is shrunk, so no size check)", () => {
    expect(MAX_DOCUMENT_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
    expect(documentUploadProblem({ name: "a.zip", uri: "f", size: 10, mimeType: null })).toMatch(/can't be uploaded/);
    expect(documentUploadProblem({ name: "a.mp4", uri: "f", size: 10, mimeType: "video/mp4" })).toMatch(/choose a PDF or a photo/);
    expect(documentUploadProblem({ name: "IMG_1.MOV", uri: "f", size: 10, mimeType: null })).toMatch(/can't be uploaded/);
    expect(documentUploadProblem({ name: "a.pdf", uri: "f", size: MAX_DOCUMENT_UPLOAD_BYTES + 1, mimeType: null })).toMatch(/at most/);
    expect(documentUploadProblem({ name: "a.pdf", uri: "f", size: MAX_DOCUMENT_UPLOAD_BYTES, mimeType: null })).toBeNull();
    expect(documentUploadProblem({ name: "a.heic", uri: "f", size: MAX_DOCUMENT_UPLOAD_BYTES * 2, mimeType: null })).toBeNull();
  });

  it("names the upload from the label, keeping the file's own extension", () => {
    expect(documentUploadName("CCTV Lot 12", "Report.PDF")).toBe("CCTV Lot 12.pdf");
    expect(documentUploadName("", "Report.pdf")).toBe("Report.pdf");
  });
});

describe("prepareDocument", () => {
  it("shrinks a photo to a JPEG; sends a PDF as it is", async () => {
    mockPrepare.mockResolvedValue({ uri: "file:///small.jpg" });
    mockInfo.mockResolvedValue({ exists: true, size: 300_000 });
    expect(await prepareDocument({ uri: "file:///big.heic", name: "IMG.heic", image: true }, "Before")).toEqual({
      uri: "file:///small.jpg",
      fileName: "Before.jpg",
      size: 300_000,
      contentType: "image/jpeg",
    });
    mockInfo.mockResolvedValue({ exists: true, size: 9_000_000 });
    expect(await prepareDocument({ uri: "file:///r.pdf", name: "r.pdf", mimeType: "application/pdf", image: false }, "")).toMatchObject({
      uri: "file:///r.pdf",
      contentType: "application/pdf",
      size: 9_000_000,
    });
  });
});

describe("uploadJobDocumentFile", () => {
  const doc = { uri: "file:///r.pdf", fileName: "Camera report.pdf", size: 9_000_000, contentType: "application/pdf" };

  it("asks for a URL, streams the file with PUT, then completes with the server's path", async () => {
    mockOfficeApi
      .mockResolvedValueOnce({ path: "j1/170_Camera_report.pdf", signedUrl: "https://s.test/up?token=x", contentType: "application/pdf" })
      .mockResolvedValueOnce({ id: "d1", fileName: "Camera_report.pdf", folder: "camera_inspections" });
    mockUploadAsync.mockResolvedValue({ status: 200, body: "{}" });
    const res = await uploadJobDocumentFile("j1", doc, { folder: "camera_inspections" });
    expect(res.id).toBe("d1");
    expect(mockOfficeApi).toHaveBeenNthCalledWith(1, "/api/jobs/j1/documents/upload-url", {
      method: "POST",
      body: { fileName: "Camera report.pdf", size: 9_000_000, contentType: "application/pdf" },
    });
    expect(mockCreateUploadTask).toHaveBeenCalledWith(
      "https://s.test/up?token=x",
      "file:///r.pdf",
      expect.objectContaining({ httpMethod: "PUT" }),
      expect.any(Function)
    );
    expect(mockOfficeApi).toHaveBeenNthCalledWith(2, "/api/jobs/j1/documents/complete", {
      method: "POST",
      body: { path: "j1/170_Camera_report.pdf", folder: "camera_inspections", officeOnly: false },
    });
  });

  it("never completes a failed upload", async () => {
    mockOfficeApi.mockResolvedValueOnce({ path: "p", signedUrl: "u", contentType: "application/pdf" });
    mockUploadAsync.mockResolvedValue({ status: 400, body: "{}" });
    await expect(uploadJobDocumentFile("j1", doc, { folder: null })).rejects.toThrow(/Couldn't upload/);
    expect(mockOfficeApi).toHaveBeenCalledTimes(1);
  });

  it("says it needs signal when the transfer drops", async () => {
    mockOfficeApi.mockResolvedValueOnce({ path: "p", signedUrl: "u", contentType: "application/pdf" });
    mockUploadAsync.mockRejectedValue(new Error("network"));
    await expect(uploadJobDocumentFile("j1", doc, { folder: null })).rejects.toThrow(/needs signal/);
  });

  it("site plans are best-effort: a failure is an empty list", async () => {
    mockOfficeApi.mockRejectedValueOnce(new Error("offline"));
    expect(await loadSitePlans("j1")).toEqual([]);
    mockOfficeApi.mockResolvedValueOnce({ plans: [{ id: "p1" }] });
    expect(await loadSitePlans("j1")).toEqual([{ id: "p1" }]);
  });
});
