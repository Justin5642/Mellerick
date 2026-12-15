// The backflow-report side effect sends the staged photo as multipart to the
// web's save route, then deletes the staged copy — only once the server has it.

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

const payload = { photoKey: "p1.jpg", data: { testId: "t-1", serial_number: "ABC" } };

it("posts the photo and the form as multipart and then removes the staged photo", async () => {
  const fetchMock = jest.fn(async () => new Response("{}", { status: 200 }));
  global.fetch = fetchMock as never;
  await load().callSideEffect("backflow-report", payload);

  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://api.test.local/api/backflow/reports");
  expect(init.body).toBeInstanceOf(FormData);
  // No JSON content type: multipart needs its boundary set by fetch.
  expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t");
  const form = init.body as FormData;
  expect(JSON.parse(String(form.get("data")))).toEqual(payload.data);
  expect(form.get("file")).toBeTruthy();
  expect(mockDelete).toHaveBeenCalledWith("file:///docs/outbox-attachments/p1.jpg", { idempotent: true });
});

it("keeps the staged photo when the server refuses or can't be reached", async () => {
  global.fetch = jest.fn(async () => new Response("{}", { status: 503 })) as never;
  await expect(load().callSideEffect("backflow-report", payload)).rejects.toThrow(/backflow-report: HTTP 503/);
  global.fetch = jest.fn(async () => {
    throw new TypeError("Network request failed");
  }) as never;
  await expect(load().callSideEffect("backflow-report", payload)).rejects.toThrow(/Network request failed/);
  expect(mockDelete).not.toHaveBeenCalled();
});
