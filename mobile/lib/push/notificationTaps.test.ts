jest.mock("expo-notifications", () => ({ useLastNotificationResponse: jest.fn() }));
jest.mock("expo-router", () => ({ useRouter: jest.fn() }));
jest.mock("../auth-context", () => ({ useAuth: jest.fn() }));

import { routeForNotification } from "./notificationTaps";

describe("routeForNotification", () => {
  it("opens the job a job_assigned push is about", () => {
    const jobId = "3f1c2a9e-1b2c-4d5e-8f90-1234567890ab";
    expect(routeForNotification({ type: "job_assigned", jobId })).toBe(`/job/${jobId}`);
  });

  it("opens the job a job_sent_back push (0122) is about", () => {
    const jobId = "3f1c2a9e-1b2c-4d5e-8f90-1234567890ab";
    expect(routeForNotification({ type: "job_sent_back", jobId })).toBe(`/job/${jobId}`);
  });

  it("opens the job a return_visit push (0138) is about", () => {
    const jobId = "11111111-2222-3333-4444-555555555555";
    expect(routeForNotification({ type: "return_visit", jobId })).toBe(`/job/${jobId}`);
  });

  it("opens the job's Time tab on the entry for a clockout_backstop push", () => {
    const jobId = "3f1c2a9e-1b2c-4d5e-8f90-1234567890ab";
    const timeEntryId = "9a8b7c6d-1b2c-4d5e-8f90-1234567890ab";
    expect(routeForNotification({ type: "clockout_backstop", jobId, timeEntryId })).toBe(`/job/${jobId}?tab=time&edit=${timeEntryId}`);
    // a bad entry id still lands on the Time tab, never steers the route
    expect(routeForNotification({ type: "clockout_backstop", jobId, timeEntryId: "x&tab=po" })).toBe(`/job/${jobId}?tab=time`);
  });

  it("ignores payloads it does not recognise", () => {
    expect(routeForNotification(undefined)).toBeNull();
    expect(routeForNotification({})).toBeNull();
    expect(routeForNotification({ jobId: 42 })).toBeNull();
  });

  it("refuses a jobId that is not a uuid, so a payload cannot steer the router elsewhere", () => {
    expect(routeForNotification({ jobId: "../settings" })).toBeNull();
  });
});

describe("extra work pushes (0144)", () => {
  const jobId = "3f1c2a9e-1b2c-4d5e-8f90-1234567890ab";
  const entryId = "9a8b7c6d-1b2c-4d5e-8f90-1234567890ab";

  it("opens the entry the office replied to", () => {
    expect(routeForNotification({ type: "extra_work_reply", jobId, entryId })).toBe(`/job/${jobId}/extra-work?entry=${entryId}`);
  });

  it("falls back to the job's Extra work list when the entry id is missing or bad", () => {
    expect(routeForNotification({ type: "extra_work_reply", jobId })).toBe(`/job/${jobId}?tab=extrawork`);
    expect(routeForNotification({ type: "extra_work_reply", jobId, entryId: "x&tab=pos" })).toBe(`/job/${jobId}?tab=extrawork`);
  });

  it("opens the job for an OK request (sent to the office)", () => {
    expect(routeForNotification({ type: "extra_work_ok", jobId, entryId })).toBe(`/job/${jobId}`);
  });
});
