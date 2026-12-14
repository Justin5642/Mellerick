import {
  reportUploadProgress,
  reportUploadFinished,
  reportUploadFailed,
  uploadState,
  uploadLabel,
  subscribeUploadProgress,
  waitingPhotos,
  waitingPhotoCount,
  waitingBadge,
} from "./uploadProgress";
import type { Operation } from "./outbox/types";

const photo = (rowId: string, jobId: string, status: Operation["status"] = "pending", op: "insert" | "update" = "insert"): Operation => ({
  kind: "write",
  id: `op-${rowId}`,
  rowId,
  aggregate: "job_photo",
  op,
  table: "job_photos",
  payload: { job_id: jobId, storage_path: `${jobId}/${rowId}.jpg` },
  status,
  attempts: 0,
  nextAttemptAt: 0,
  createdAt: 1,
});

describe("upload progress", () => {
  it("tracks a file from uploading to done, telling listeners", () => {
    const seen: number[] = [];
    const off = subscribeUploadProgress(() => seen.push(1));
    reportUploadProgress("j/a.jpg", 50, 200);
    expect(uploadState("j/a.jpg")).toEqual({ state: "uploading", fraction: 0.25 });
    expect(uploadLabel(uploadState("j/a.jpg"))).toBe("Uploading 25%");
    reportUploadProgress("j/a.jpg", 50, 200); // same per cent: no re-render
    reportUploadFinished("j/a.jpg");
    expect(uploadState("j/a.jpg")).toBeNull();
    expect(seen).toHaveLength(2);
    off();
  });

  it("labels waiting and failed uploads", () => {
    expect(uploadLabel(null)).toBe("Waiting to upload");
    reportUploadFailed("j/b.jpg");
    expect(uploadLabel(uploadState("j/b.jpg"))).toBe("Upload failed — will retry");
    reportUploadFinished("j/b.jpg");
  });

  it("guards a zero total", () => {
    reportUploadProgress("j/c.jpg", 10, 0);
    expect(uploadState("j/c.jpg")).toEqual({ state: "uploading", fraction: 0 });
    reportUploadFinished("j/c.jpg");
  });
});

describe("waiting photos", () => {
  it("counts this job's photo inserts still in the outbox", () => {
    const ops = [photo("p1", "job-1"), photo("p2", "job-1", "failed"), photo("p3", "job-1", "done"), photo("p4", "job-2"), photo("p5", "job-1", "pending", "update")];
    expect([...waitingPhotos(ops, "job-1").entries()]).toEqual([
      ["p1", "job-1/p1.jpg"],
      ["p2", "job-1/p2.jpg"],
    ]);
    expect(waitingPhotoCount(ops, "job-1")).toBe(2);
    expect(waitingBadge(2)).toBe("2 waiting to upload");
    expect(waitingBadge(0)).toBeNull();
  });
});

describe("failedPhotoCount", () => {
  it("counts this job's refused photo uploads only", () => {
    const op = (status: string, jobId: string, table = "job_photos") =>
      ({ kind: "write", op: "insert", table, status, rowId: Math.random().toString(), payload: { job_id: jobId } }) as never;
    const { failedPhotoCount } = jest.requireActual("./uploadProgress");
    expect(failedPhotoCount([op("dead", "j1"), op("dead", "j1"), op("pending", "j1"), op("dead", "j2"), op("dead", "j1", "job_notes")], "j1")).toBe(2);
  });
});
