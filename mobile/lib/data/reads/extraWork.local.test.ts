// Extra work reads (0144, draft): local-first for technicians with IDENTICAL
// shapes on both paths, no money anywhere, and "not switched on" on a database
// without 0144.
const mockResponses: Record<string, unknown> = {};
jest.mock("../../supabase", () => ({
  supabase: {
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "not", "is", "limit"]) builder[m] = () => builder;
      builder.then = (resolve: (v: unknown) => unknown) => resolve(mockResponses[table] ?? { data: [], error: null });
      return builder;
    },
  },
}));
const mockStore = new Map<string, string>();
jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItem: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
}));

import { resetSourceForTests, setLocalReads, type LocalReads, type LocalRole } from "./source";
import { extraWorkSwitchedOn, resetExtraWorkSwitchForTests } from "../../extraWorkSwitch";
import {
  listJobExtraWork,
  listJobExtraWorkMaterials,
  SQL_ANY_EXTRA_WORK_OPTION,
  SQL_EXTRA_WORK_JOB_IN_MIRROR,
  SQL_JOB_EXTRA_WORK,
  SQL_JOB_EXTRA_WORK_MATERIALS,
} from "./extraWork";

const MONEY = /\b(rate|amount|price|cost|outcome|docket_photo_path)\b/i;

function fakeReads(role: LocalRole, rows: Record<string, unknown[]>, optional: Record<string, unknown> = { [SQL_EXTRA_WORK_JOB_IN_MIRROR]: { id: "j1" } }): LocalReads {
  return {
    hasSynced: () => true,
    role: () => role,
    getAll: (async (sql: string) => rows[sql] ?? []) as LocalReads["getAll"],
    getOptional: (async (sql: string) => optional[sql] ?? null) as LocalReads["getOptional"],
  };
}

const ENTRY = {
  id: "ew1", job_id: "j1", raised_by: "u1", status: "draft", note: "Pipe", started_at: null, finished_at: null, open_reason: null,
  ok_requested_at: null, ok_answered_at: null, ok_reply_note: null, sent_at: null, created_at: "2026-12-20T00:00:00Z", updated_at: null,
};
const MATERIAL = { id: "m1", entry_id: "ew1", job_id: "j1", option_id: "o1", name: "PVC pipe", quantity: "3", unit: "m", created_by: "u1", created_at: "2026-12-20T00:00:00Z" };

afterEach(() => {
  resetSourceForTests();
  resetExtraWorkSwitchForTests();
  mockStore.clear();
  for (const k of Object.keys(mockResponses)) delete mockResponses[k];
});

it("names no money or decision column in the local SQL", () => {
  expect(SQL_JOB_EXTRA_WORK).not.toMatch(MONEY);
  expect(SQL_JOB_EXTRA_WORK_MATERIALS).not.toMatch(MONEY);
});

it("entries and materials: local and remote return identical shapes", async () => {
  setLocalReads(fakeReads("technician", { [SQL_JOB_EXTRA_WORK]: [ENTRY], [SQL_JOB_EXTRA_WORK_MATERIALS]: [MATERIAL] }));
  const localEntries = await listJobExtraWork("j1");
  const localMaterials = await listJobExtraWorkMaterials("j1");
  resetSourceForTests();
  mockResponses.extra_work_entries = { data: [ENTRY], error: null };
  mockResponses.extra_work_materials = { data: [{ ...MATERIAL, quantity: 3 }], error: null };
  expect(await listJobExtraWork("j1")).toEqual(localEntries);
  expect(await listJobExtraWorkMaterials("j1")).toEqual(localMaterials);
  expect(localMaterials[0].quantity).toBe(3);
});

it("office reads go to the server (the crew's stream isn't on their phone)", async () => {
  setLocalReads(fakeReads("office", { [SQL_JOB_EXTRA_WORK]: [ENTRY] }));
  mockResponses.extra_work_entries = { data: [], error: null };
  expect(await listJobExtraWork("j1")).toEqual([]);
});

describe("extraWorkSwitchedOn", () => {
  it("is on when the pick list is in the mirror", async () => {
    setLocalReads(fakeReads("technician", {}, { [SQL_ANY_EXTRA_WORK_OPTION]: { id: "o1" } }));
    expect(await extraWorkSwitchedOn()).toBe(true);
  });
  it("is off when the server has no 0144 table, and remembers that offline", async () => {
    mockResponses.extra_work_material_options = { data: null, error: { code: "PGRST205", message: "Could not find the table" } };
    expect(await extraWorkSwitchedOn()).toBe(false);
    resetExtraWorkSwitchForTests();
    mockResponses.extra_work_material_options = { data: null, error: { code: "", message: "Network request failed" } };
    expect(await extraWorkSwitchedOn()).toBe(false);
  });
  it("is on when the server has the table; offline later remembers it", async () => {
    mockResponses.extra_work_material_options = { data: [], error: null };
    expect(await extraWorkSwitchedOn()).toBe(true);
    resetExtraWorkSwitchForTests();
    mockResponses.extra_work_material_options = { data: null, error: { code: "", message: "Network request failed" } };
    expect(await extraWorkSwitchedOn()).toBe(true);
  });
});
