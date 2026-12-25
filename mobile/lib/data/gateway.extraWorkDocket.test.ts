// The extra-work-docket side effect sends the staged docket photo as multipart
// to the job's extra work docket route, then deletes the staged copy.

jest.mock("../supabase", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) } },
}));
const mockDelete = jest.fn(async () => {});
jest.mock("expo-file-system/legacy", () => ({ documentDirectory: "file:///docs/", deleteAsync: (...a: unknown[]) => mockDelete(...(a as [])) }));

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
  mockDelete.mockClear();
});

function load() {
  process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.test.local";
  jest.resetModules();
  return require("./gateway.supabase").apiBridge;
}

const payload = { jobId: "j1", entryId: "ew1", materialId: "m1", photoKey: "d1.jpg" };

it("posts photo + materialId as multipart to the docket route, then removes the staged photo", async () => {
  const fetchMock = jest.fn(async () => new Response("{}", { status: 200 }));
  global.fetch = fetchMock as never;
  await load().callSideEffect("extra-work-docket", payload);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://api.test.local/api/jobs/j1/extra-work/ew1/docket");
  const form = init.body as FormData;
  expect(form).toBeInstanceOf(FormData);
  expect(form.get("materialId")).toBe("m1");
  expect(form.get("photo")).toBeTruthy();
  expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  expect(mockDelete).toHaveBeenCalledWith("file:///docs/outbox-attachments/d1.jpg", { idempotent: true });
});

it("keeps the staged photo when the server refuses", async () => {
  global.fetch = jest.fn(async () => new Response("{}", { status: 404 })) as never;
  await expect(load().callSideEffect("extra-work-docket", payload)).rejects.toThrow(/extra-work-docket: HTTP 404/);
  expect(mockDelete).not.toHaveBeenCalled();
});
