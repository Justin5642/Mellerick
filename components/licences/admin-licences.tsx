"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { LicenceCard } from "./licence-card";
import { LicenceFormDialog } from "./licence-form-dialog";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { LICENCE_TYPES, NOT_READY, licenceStatus, sortForAdmin, type StaffLicence } from "@/lib/staff-licences";

// Admin → Licences (0129, a draft until applied): everyone's licences, expired first, then expiring
// soonest, then the rest; filter by person and type; staff with none listed;
// photo, Mark checked / Unmark, and add / edit / delete for anyone.

interface Staff {
  id: string;
  full_name: string | null;
  role: string | null;
}

const ALL = "";
const sel = "rounded-md border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm";

/**
 * `staffId`: one person's licences only (the Staff page's Licences tab) —
 * no person filter, Add is for them, no page heading.
 */
export function AdminLicences({ staffId }: { staffId?: string } = {}) {
  const [licences, setLicences] = useState<StaffLicence[] | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [notReady, setNotReady] = useState(false);
  const [person, setPerson] = useState(staffId ?? ALL);
  const [type, setType] = useState(ALL);
  const [addFor, setAddFor] = useState("");
  const [editing, setEditing] = useState<{ licence: StaffLicence | null; renew: boolean; staffId?: string } | null>(null);
  const todayKey = useMemo(() => dateKeyInBusinessTZ(new Date()), []);

  async function load() {
    const res = await fetch("/api/licences?all=1").catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok || !data) {
      toast.error(data?.error ?? "Couldn't load the licences.");
      setLicences([]);
      return;
    }
    setNotReady(data.ready === false);
    setLicences(data.licences as StaffLicence[]);
    setStaff((data.staff as Staff[]) ?? []);
  }

  useEffect(() => {
    void load();
  }, []);

  const nameOf = (id: string | null | undefined) => staff.find((s) => s.id === id)?.full_name?.trim() || "Unnamed";
  const rows = useMemo(() => {
    const filtered = (licences ?? []).filter((l) => (!person || l.staff_id === person) && (!type || l.licence_type === type));
    return sortForAdmin(filtered, todayKey, (l) => nameOf(l.staff_id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [licences, person, type, todayKey, staff]);
  const withNone = staff.filter((s) => !(licences ?? []).some((l) => l.staff_id === s.id));
  const counts = useMemo(() => {
    const c = { expired: 0, expiring: 0, unchecked: 0 };
    for (const l of licences ?? []) {
      const s = licenceStatus(l.expiry_date, todayKey);
      if (s === "expired") c.expired++;
      if (s === "expiring") c.expiring++;
      if (!l.verified_at) c.unchecked++;
    }
    return c;
  }, [licences, todayKey]);

  if (staffId) {
    const mine = rows;
    return (
      <div className="space-y-3">
        {notReady ? (
          <p className="text-sm text-slate-600">{NOT_READY}</p>
        ) : licences === null ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-slate-500">{mine.length === 0 ? "No licences entered yet." : `${mine.length} licence${mine.length === 1 ? "" : "s"}`}</p>
              <Button size="sm" className="gap-1" onClick={() => setEditing({ licence: null, renew: false, staffId })}>
                <Plus className="h-4 w-4" /> Add licence
              </Button>
            </div>
            <div className="grid gap-3">
              {mine.map((l) => (
                <LicenceCard
                  key={l.id}
                  licence={l}
                  todayKey={todayKey}
                  staffName={nameOf(l.staff_id)}
                  canVerify
                  verifiedByName={l.verified_by ? nameOf(l.verified_by) : null}
                  onEdit={() => setEditing({ licence: l, renew: false })}
                  onRenew={() => setEditing({ licence: l, renew: true })}
                  onDeleted={() => setLicences((cur) => (cur ?? []).filter((x) => x.id !== l.id))}
                  onChanged={(n) => setLicences((cur) => (cur ?? []).map((x) => (x.id === n.id ? n : x)))}
                />
              ))}
            </div>
          </>
        )}
        <LicenceFormDialog
          open={!!editing}
          onOpenChange={(o) => !o && setEditing(null)}
          licence={editing?.licence ?? null}
          renew={editing?.renew}
          staffId={editing?.licence ? undefined : editing?.staffId}
          staffName={nameOf(editing?.licence?.staff_id ?? editing?.staffId)}
          onSaved={() => void load()}
        />
      </div>
    );
  }

  if (notReady) {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold text-slate-900">Licences</h1>
        <p className="mt-2 text-sm text-slate-600">{NOT_READY}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900">Licences</h1>
        <p className="text-sm text-slate-500">
          Everyone&rsquo;s licences and tickets. {counts.expired} expired · {counts.expiring} expiring in 60 days · {counts.unchecked} not checked.
          Staff get a reminder 60, 30 and 7 days before expiry; admins get a summary each Monday.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="f-person">Person</Label>
          <select id="f-person" className={sel} value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value={ALL}>Everyone</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name?.trim() || "Unnamed"}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="f-type">Type</Label>
          <select id="f-type" className={sel} value={type} onChange={(e) => setType(e.target.value)}>
            <option value={ALL}>All types</option>
            {LICENCE_TYPES.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="f-add">Add a licence for</Label>
          <div className="flex gap-2">
            <select id="f-add" className={sel} value={addFor} onChange={(e) => setAddFor(e.target.value)}>
              <option value="">Pick someone…</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name?.trim() || "Unnamed"}
                </option>
              ))}
            </select>
            <Button disabled={!addFor} className="gap-1" onClick={() => setEditing({ licence: null, renew: false, staffId: addFor })}>
              <Plus className="h-4 w-4" /> Add
            </Button>
          </div>
        </div>
      </div>

      {licences === null ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-500">No licences match.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {rows.map((l) => (
            <LicenceCard
              key={l.id}
              licence={l}
              todayKey={todayKey}
              staffName={nameOf(l.staff_id)}
              canVerify
              verifiedByName={l.verified_by ? nameOf(l.verified_by) : null}
              onEdit={() => setEditing({ licence: l, renew: false })}
              onRenew={() => setEditing({ licence: l, renew: true })}
              onDeleted={() => setLicences((cur) => (cur ?? []).filter((x) => x.id !== l.id))}
              onChanged={(n) => setLicences((cur) => (cur ?? []).map((x) => (x.id === n.id ? n : x)))}
            />
          ))}
        </div>
      )}

      {withNone.length > 0 && !person && !type && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
          <div className="font-medium text-slate-800">No licences entered ({withNone.length})</div>
          <div>{withNone.map((s) => s.full_name?.trim() || "Unnamed").join(", ")}</div>
        </div>
      )}

      <LicenceFormDialog
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        licence={editing?.licence ?? null}
        renew={editing?.renew}
        staffId={editing?.licence ? undefined : editing?.staffId}
        staffName={nameOf(editing?.licence?.staff_id ?? editing?.staffId)}
        onSaved={() => void load()}
      />
    </div>
  );
}
