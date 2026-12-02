"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LicenceCard } from "@/components/licences/licence-card";
import { LicenceFormDialog } from "@/components/licences/licence-form-dialog";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { NOT_READY, sortForAdmin, type StaffLicence } from "@/lib/staff-licences";

// My Licences (0129, a draft until applied): every signed-in staff member — technician, office or
// admin — keeps their own licences and tickets here, with a photo of each card
// (read automatically to fill the form in). Built to work in a phone browser.
// The routes run as the caller, so RLS keeps everyone to their own.

export default function MyLicencesPage() {
  const [licences, setLicences] = useState<StaffLicence[] | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [editing, setEditing] = useState<{ licence: StaffLicence | null; renew: boolean } | null>(null);
  const todayKey = useMemo(() => dateKeyInBusinessTZ(new Date()), []);

  async function load() {
    const res = await fetch("/api/licences").catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok || !data) {
      toast.error(data?.error ?? "Couldn't load your licences.");
      setLicences([]);
      return;
    }
    setNotReady(data.ready === false);
    setLicences(data.licences as StaffLicence[]);
  }

  useEffect(() => {
    void load();
  }, []);

  const sorted = licences ? sortForAdmin(licences, todayKey) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900">My Licences</h1>
        <p className="text-sm text-slate-500">
          Your licences and tickets. Take a photo of each card — the details fill themselves in for you to check. You&rsquo;ll get a
          reminder 60, 30 and 7 days before one expires. Only you and the admins can see these.
        </p>
      </div>

      {notReady ? (
        <p className="text-sm text-slate-600">{NOT_READY}</p>
      ) : (
        <>
          <Button className="w-full gap-1.5 sm:w-auto" onClick={() => setEditing({ licence: null, renew: false })}>
            <Plus className="h-4 w-4" /> Add licence
          </Button>
          {sorted === null ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : sorted.length === 0 ? (
            <p className="text-sm text-slate-500">No licences yet. Add your White Card, plumbing licence, first aid and the rest.</p>
          ) : (
            <div className="space-y-3">
              {sorted.map((l) => (
                <LicenceCard
                  key={l.id}
                  licence={l}
                  todayKey={todayKey}
                  onEdit={() => setEditing({ licence: l, renew: false })}
                  onRenew={() => setEditing({ licence: l, renew: true })}
                  onDeleted={() => setLicences((cur) => (cur ?? []).filter((x) => x.id !== l.id))}
                  onChanged={(n) => setLicences((cur) => (cur ?? []).map((x) => (x.id === n.id ? n : x)))}
                />
              ))}
            </div>
          )}
        </>
      )}

      <LicenceFormDialog
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        licence={editing?.licence ?? null}
        renew={editing?.renew}
        onSaved={() => void load()}
      />
    </div>
  );
}
