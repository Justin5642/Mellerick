import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  MAX_DIRECT_UPLOAD_BYTES,
  directUploadPath,
  fileNameFromPath,
  isDirectUploadPath,
  planDirectUpload,
  sniffDirectUpload,
} from "@/lib/job-document-upload";

// Camera reports (and any large document) from the phone: the rules, the
// signed-upload route, the completion route and the site-plans read.

const requireOnJob = vi.fn();
const requireRole = vi.fn();
const callerClient = vi.fn();
vi.mock("@/lib/api/guards", () => ({
  requireOnJob: (...a: unknown[]) => requireOnJob(...a),
  requireRole: (...a: unknown[]) => requireRole(...a),
}));
vi.mock("@/lib/api/caller-client", () => ({ callerClient: (...a: unknown[]) => callerClient(...a) }));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn() }));

import { POST as uploadUrl } from "@/app/api/jobs/[id]/documents/upload-url/route";
import { POST as complete } from "@/app/api/jobs/[id]/documents/complete/route";
import { GET as sitePlans } from "@/app/api/jobs/[id]/site-plans/route";

const { NextResponse } = await import("next/server");

const JOB = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const params = { params: Promise.resolve({ id: JOB }) };
const post = (body: unknown) =>
  new NextRequest(`https://app.test/api/jobs/${JOB}/documents/x`, { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify(body) });

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const PDF = new Uint8Array([...ascii("%PDF-1.7"), 0, 0, 0, 0, 0, 0, 0, 0]);
const MP4 = new Uint8Array([0, 0, 0, 0x20, ...ascii("ftypisom"), 0, 0, 0, 0]);
const MOV = new Uint8Array([0, 0, 0, 0x14, ...ascii("ftypqt  "), 0, 0, 0, 0]);
const EXE = new Uint8Array([...ascii("MZ"), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

const onJob = (role: string) => requireOnJob.mockResolvedValue({ ok: true, userId: "u1", role });

describe("upload rules", () => {
  it("accepts PDFs and photos up to the 50 MB limit, refuses videos, and names them safely", () => {
    expect(planDirectUpload({ fileName: "CCTV report Lot 12.pdf", size: 5_000_000 })).toEqual({
      ok: true,
      kind: "pdf",
      fileName: "CCTV_report_Lot_12.pdf",
      contentType: "application/pdf",
    });
    expect(MAX_DIRECT_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
    expect(planDirectUpload({ fileName: "IMG_0001.JPG", size: MAX_DIRECT_UPLOAD_BYTES })).toMatchObject({ ok: true, kind: "jpeg", fileName: "IMG_0001.jpg" });
    expect(planDirectUpload({ fileName: "scan", size: 10, contentType: "image/png" })).toMatchObject({ ok: true, fileName: "scan.png" });
    // Videos are shared as Drive / Dropbox links, never uploaded.
    expect(planDirectUpload({ fileName: "IMG_0001.MOV", size: 10 })).toEqual({ ok: false, error: expect.stringMatching(/can't be uploaded/) });
    expect(planDirectUpload({ fileName: "clip.mp4", size: 10 }).ok).toBe(false);
    expect(planDirectUpload({ fileName: "clip", size: 10, contentType: "video/mp4" }).ok).toBe(false);
    expect(planDirectUpload({ fileName: "clip", size: 10, contentType: "video/quicktime" }).ok).toBe(false);
    expect(planDirectUpload({ fileName: "a.exe", size: 10 }).ok).toBe(false);
    expect(planDirectUpload({ fileName: "a.docx", size: 10 }).ok).toBe(false);
    expect(planDirectUpload({ fileName: "a.pdf", size: 0 }).ok).toBe(false);
    expect(planDirectUpload({ fileName: "a.pdf", size: MAX_DIRECT_UPLOAD_BYTES + 1 }).ok).toBe(false);
    expect(planDirectUpload({ fileName: "a.pdf", size: "5" }).ok).toBe(false);
  });

  it("only ever hands out plain `{job}/{ts}_{name}` paths — never a money-file shape", () => {
    const p = directUploadPath(JOB, "expense-receipt-1.pdf", 1700000000000);
    expect(p).toBe(`${JOB}/1700000000000_expense-receipt-1.pdf`);
    // storage_object_is_money_document() matches '%/expense-%' — the ts_ prefix keeps it out.
    expect(p.includes("/expense-")).toBe(false);
    expect(isDirectUploadPath(JOB, p)).toBe(true);
    expect(isDirectUploadPath(JOB, `${JOB}/expense-receipt-PO-1-1700000000000_a.pdf`)).toBe(false);
    expect(isDirectUploadPath(JOB, `${JOB}/variations/1700000000000_a.pdf`)).toBe(false);
    expect(isDirectUploadPath(JOB, `${OTHER}/1700000000000_a.pdf`)).toBe(false);
    expect(isDirectUploadPath(JOB, `${JOB}/1700000000000_../x.pdf`)).toBe(false);
    expect(isDirectUploadPath(JOB, `${JOB}/1700000000000_a.exe`)).toBe(false);
    expect(isDirectUploadPath(JOB, `${JOB}/1700000000000_a.mp4`)).toBe(false);
    expect(isDirectUploadPath(JOB, `${JOB}/1700000000000_a.mov`)).toBe(false);
    expect(fileNameFromPath(p)).toBe("expense-receipt-1.pdf");
  });

  it("sniffs the first bytes; a video is not recognised", () => {
    expect(sniffDirectUpload(PDF)).toBe("pdf");
    expect(sniffDirectUpload(MP4)).toBeNull();
    expect(sniffDirectUpload(MOV)).toBeNull();
    expect(sniffDirectUpload(EXE)).toBeNull();
  });
});

function storageMock(opts: { info?: unknown; head?: Uint8Array; existing?: unknown; insertError?: unknown } = {}) {
  const bucket = {
    createSignedUploadUrl: vi.fn(async (path: string) => ({ data: { signedUrl: `https://s.test/upload/${path}?token=x`, path, token: "x" }, error: null })),
    info: vi.fn(async () => (opts.info === undefined ? { data: { size: 1000 }, error: null } : opts.info)),
    createSignedUrl: vi.fn(async () => ({ data: { signedUrl: "https://s.test/get" }, error: null })),
    remove: vi.fn(async () => ({ data: [], error: null })),
  };
  const inserts: Record<string, unknown>[] = [];
  const from = vi.fn(() => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) chain[m] = vi.fn(() => chain);
    chain.maybeSingle = vi.fn(async () => ({ data: opts.existing ?? null, error: null }));
    chain.insert = vi.fn((row: Record<string, unknown>) => {
      inserts.push(row);
      return { select: () => ({ single: async () => (opts.insertError ? { data: null, error: opts.insertError } : { data: { id: "d1" }, error: null }) }) };
    });
    return chain;
  });
  const client = { from, storage: { from: vi.fn(() => bucket) } };
  global.fetch = vi.fn(async () => new Response((opts.head ?? PDF) as unknown as BodyInit, { status: 206 })) as unknown as typeof fetch;
  return { client, bucket, inserts };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /documents/upload-url", () => {
  it("a technician on the job gets a signed URL for a path the SERVER chose", async () => {
    onJob("technician");
    const { client, bucket } = storageMock();
    callerClient.mockResolvedValue(client);
    const res = await uploadUrl(post({ fileName: "Camera report.pdf", size: 12_000_000, path: `${JOB}/expense-receipt-x.pdf` }), params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.path).toMatch(new RegExp(`^${JOB}/\\d+_Camera_report\\.pdf$`));
    expect(bucket.createSignedUploadUrl).toHaveBeenCalledWith(body.path);
    expect(requireOnJob).toHaveBeenCalledWith(expect.anything(), JOB);
  });

  it("a technician not on the job is refused before anything is signed", async () => {
    requireOnJob.mockResolvedValue({ ok: false, response: NextResponse.json({ error: "This job isn't one of yours." }, { status: 403 }) });
    const res = await uploadUrl(post({ fileName: "a.pdf", size: 10 }), params);
    expect(res.status).toBe(403);
    expect(callerClient).not.toHaveBeenCalled();
  });

  it("office is allowed; a bad type or size is refused with a fixed sentence", async () => {
    onJob("office");
    const { client } = storageMock();
    callerClient.mockResolvedValue(client);
    expect((await uploadUrl(post({ fileName: "a.pdf", size: MAX_DIRECT_UPLOAD_BYTES }), params)).status).toBe(200);
    const video = await uploadUrl(post({ fileName: "a.mp4", size: 100 }), params);
    expect(video.status).toBe(400);
    expect((await video.json()).error).toMatch(/a PDF or a photo/);
    const bad = await uploadUrl(post({ fileName: "a.zip", size: 100 }), params);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/can't be uploaded/);
    expect((await uploadUrl(post({ fileName: "a.pdf", size: MAX_DIRECT_UPLOAD_BYTES + 1 }), params)).status).toBe(400);
  });
});

describe("POST /documents/complete", () => {
  const path = `${JOB}/1700000000000_Camera_report.pdf`;

  it("records the row as the caller, in the chosen folder, never office-only for a technician", async () => {
    onJob("technician");
    const { client, inserts } = storageMock();
    callerClient.mockResolvedValue(client);
    const res = await complete(post({ path, folder: "camera_inspections" }), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "d1", fileName: "Camera_report.pdf", folder: "camera_inspections" });
    expect(inserts[0]).toMatchObject({
      job_id: JOB,
      uploaded_by: "u1",
      storage_path: path,
      office_only: false,
      folder: "camera_inspections",
      file_type: "application/pdf",
      file_size: 1000,
    });
  });

  it("a technician can't mark it office-only; office can", async () => {
    onJob("technician");
    callerClient.mockResolvedValue(storageMock().client);
    const res = await complete(post({ path, officeOnly: true }), params);
    expect(res.status).toBe(403);
    expect(callerClient).not.toHaveBeenCalled();

    onJob("admin");
    const { client, inserts } = storageMock();
    callerClient.mockResolvedValue(client);
    expect((await complete(post({ path, officeOnly: true }), params)).status).toBe(200);
    expect(inserts[0].office_only).toBe(true);
  });

  it("refuses a path the server wouldn't have handed out (another job, a money shape)", async () => {
    onJob("technician");
    for (const p of [`${OTHER}/1700000000000_a.pdf`, `${JOB}/expense-receipt-PO-1-1700000000000_a.pdf`, `${JOB}/x/1700000000000_a.pdf`, 3]) {
      const res = await complete(post({ path: p }), params);
      expect(res.status).toBe(400);
    }
    expect(callerClient).not.toHaveBeenCalled();
  });

  it("removes a file whose bytes aren't what its name says", async () => {
    onJob("technician");
    const { client, bucket, inserts } = storageMock({ head: EXE });
    callerClient.mockResolvedValue(client);
    const res = await complete(post({ path }), params);
    expect(res.status).toBe(400);
    expect(bucket.remove).toHaveBeenCalledWith([path]);
    expect(inserts).toHaveLength(0);
  });

  it("says the upload didn't finish when the object isn't there", async () => {
    onJob("technician");
    const { client } = storageMock({ info: { data: null, error: { message: "Object not found" } } });
    callerClient.mockResolvedValue(client);
    const res = await complete(post({ path }), params);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("The file didn't finish uploading. Try again.");
  });

  it("is idempotent: a retry finds the row already made", async () => {
    onJob("technician");
    const { client, inserts } = storageMock({ existing: { id: "d0", file_name: "Camera_report.pdf" } });
    callerClient.mockResolvedValue(client);
    const res = await complete(post({ path }), params);
    expect(await res.json()).toEqual({ id: "d0", fileName: "Camera_report.pdf" });
    expect(inserts).toHaveLength(0);
  });

  it("before 0126, a Repairs/Plans upload is saved under Other", async () => {
    onJob("technician");
    let n = 0;
    const { client, inserts } = storageMock();
    const realFrom = client.from;
    client.from = vi.fn((t: string) => {
      const chain = (realFrom as unknown as (t: string) => unknown)(t) as Record<string, unknown>;
      chain.insert = vi.fn((row: Record<string, unknown>) => {
        inserts.push(row);
        n += 1;
        return {
          select: () => ({
            single: async () =>
              n === 1
                ? { data: null, error: { code: "23514", message: 'violates check constraint "job_documents_folder_check"' } }
                : { data: { id: "d2" }, error: null },
          }),
        };
      });
      return chain;
    }) as typeof client.from;
    callerClient.mockResolvedValue(client);
    const res = await complete(post({ path, folder: "plans" }), params);
    expect(await res.json()).toEqual({ id: "d2", fileName: "Camera_report.pdf", folder: null });
    expect(inserts[1]).not.toHaveProperty("folder");
  });
});

describe("GET /site-plans", () => {
  function plansClient(docs: unknown[], docError: unknown = null) {
    const calls: { table: string; filters: unknown[][] }[] = [];
    const client = {
      from: vi.fn((table: string) => {
        const filters: unknown[][] = [];
        calls.push({ table, filters });
        const chain: Record<string, unknown> = {};
        for (const m of ["select", "eq", "neq", "in", "order", "limit"]) {
          chain[m] = vi.fn((...a: unknown[]) => {
            filters.push([m, ...a]);
            return chain;
          });
        }
        chain.maybeSingle = vi.fn(async () => ({ data: { id: JOB, site_id: "s1" }, error: null }));
        chain.then = (r: (v: unknown) => unknown) =>
          r(table === "jobs" ? { data: [{ id: OTHER, job_number: 2001, title: "Stage 1" }], error: null } : { data: docs, error: docError });
        return chain;
      }),
    };
    return { client, calls };
  }

  it("reads the other jobs' Plans as the caller, never office-only ones", async () => {
    requireRole.mockResolvedValue({ ok: true, userId: "u1", role: "technician" });
    const { client, calls } = plansClient([
      { id: "p1", job_id: OTHER, file_name: "Plan.pdf", file_size: 10, file_type: "application/pdf", created_at: "2026-11-01", storage_path: `${OTHER}/1_Plan.pdf` },
    ]);
    callerClient.mockResolvedValue(client);
    const res = await sitePlans(new NextRequest("https://app.test/x"), params);
    const body = await res.json();
    expect(body.plans).toEqual([expect.objectContaining({ id: "p1", job_number: 2001, job_title: "Stage 1" })]);
    const docCall = calls.find((c) => c.table === "job_documents")!;
    expect(docCall.filters).toContainEqual(["eq", "folder", "plans"]);
    expect(docCall.filters).toContainEqual(["eq", "office_only", false]);
    expect(calls.find((c) => c.table === "jobs" && c.filters.some((f) => f[0] === "neq"))!.filters).toContainEqual(["neq", "id", JOB]);
    // Nothing money-shaped in the answer.
    expect(JSON.stringify(body)).not.toMatch(/amount|price|rate|cost|total/i);
  });

  it("answers no plans before the folder column/key exists", async () => {
    requireRole.mockResolvedValue({ ok: true, userId: "u1", role: "office" });
    callerClient.mockResolvedValue(plansClient([], { code: "42703", message: "column job_documents.folder does not exist" }).client);
    const res = await sitePlans(new NextRequest("https://app.test/x"), params);
    expect(await res.json()).toEqual({ plans: [] });
  });

  it("refuses a signed-out caller", async () => {
    requireRole.mockResolvedValue({ ok: false, response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) });
    expect((await sitePlans(new NextRequest("https://app.test/x"), params)).status).toBe(401);
    expect(callerClient).not.toHaveBeenCalled();
  });
});
