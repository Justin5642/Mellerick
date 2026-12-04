"use client";

import { useState } from "react";
import { toast } from "sonner";
import { BadgeCheck, FileText, Image as ImageIcon, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LicenceStatusChip } from "./licence-status-chip";
import { expiryLabel, isPdfPath, licenceTitle, licenceTypeInfo, typeAllowsPhoto, type StaffLicence } from "@/lib/staff-licences";
import { confirmDialog, confirmFromText } from "@/components/ui/confirm-dialog";

// One licence: title, status chip, number, classes, checked mark, and the
// actions the viewer may take (their own, or any for an admin).

interface Props {
  licence: StaffLicence;
  todayKey: string;
  staffName?: string;
  /** Admin: show Mark checked / Unmark. */
  canVerify?: boolean;
  verifiedByName?: string | null;
  onEdit: () => void;
  onRenew: () => void;
  onDeleted: () => void;
  onChanged: (l: StaffLicence) => void;
}

export function LicenceCard({ licence, todayKey, staffName, canVerify, verifiedByName, onEdit, onRenew, onDeleted, onChanged }: Props) {
  const [busy, setBusy] = useState(false);

  async function viewPhoto() {
    const tab = window.open("", "_blank");
    const res = await fetch(`/api/licences/${licence.id}/photo`).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok || !data?.url) {
      tab?.close();
      return toast.error(data?.error ?? "The file couldn't be opened.");
    }
    if (tab) tab.location.href = data.url;
    else window.location.href = data.url;
  }

  async function remove() {
    if (!(await confirmDialog(confirmFromText(`Delete ${licenceTitle(licence)}${staffName ? ` for ${staffName}` : ""}? Its photo or PDF is deleted too.`, { destructive: true })))) return;
    setBusy(true);
    const res = await fetch(`/api/licences/${licence.id}`, { method: "DELETE" }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) return toast.error(data?.error ?? "The licence couldn't be deleted.");
    onDeleted();
  }

  async function verify(verified: boolean) {
    setBusy(true);
    const res = await fetch(`/api/licences/${licence.id}/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ verified }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) return toast.error(data?.error ?? "Couldn't save that.");
    onChanged(data.licence as StaffLicence);
  }

  const photoKept = typeAllowsPhoto(licence.licence_type);

  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {staffName && <div className="text-xs font-medium text-slate-500">{staffName}</div>}
            <div className="font-medium text-slate-900">{licenceTitle(licence)}</div>
          </div>
          <LicenceStatusChip expiry={licence.expiry_date} todayKey={todayKey} />
        </div>
        <div className="space-y-0.5 text-sm text-slate-600">
          {licence.licence_number && <div>No. {licence.licence_number}</div>}
          {licence.classes.length > 0 && (
            <div>
              {licenceTypeInfo(licence.licence_type)?.classes === "units" ? "Units" : "Class"}: {licence.classes.join(", ")}
            </div>
          )}
          {(licence.issued_on || licence.issuer) && (
            <div>
              Issued{licence.issued_on ? ` ${expiryLabel(licence.issued_on)}` : ""}
              {licence.issuer ? ` by ${licence.issuer}` : ""}
            </div>
          )}
          {photoKept && !licence.photo_path && <div className="text-amber-700">No photo or PDF yet</div>}
          {licence.verified_at ? (
            <div className="flex items-center gap-1 text-emerald-700">
              <BadgeCheck className="h-4 w-4" /> Checked{verifiedByName ? ` by ${verifiedByName}` : ""}
            </div>
          ) : (
            <div className="text-slate-400">Not checked yet</div>
          )}
        </div>
        <div className="flex flex-wrap gap-1 pt-1">
          {licence.photo_path && (
            <Button variant="outline" size="sm" className="gap-1" onClick={viewPhoto}>
              {isPdfPath(licence.photo_path) ? <FileText className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
              {isPdfPath(licence.photo_path) ? "PDF" : "Photo"}
            </Button>
          )}
          <Button variant="outline" size="sm" className="gap-1" onClick={onRenew} disabled={busy}>
            <RefreshCw className="h-4 w-4" /> Renew
          </Button>
          <Button variant="ghost" size="sm" className="gap-1" onClick={onEdit} disabled={busy}>
            <Pencil className="h-4 w-4" /> Edit
          </Button>
          {canVerify && (
            <Button variant="ghost" size="sm" onClick={() => verify(!licence.verified_at)} disabled={busy}>
              {licence.verified_at ? "Unmark" : "Mark checked"}
            </Button>
          )}
          <Button variant="ghost" size="sm" className="gap-1 text-slate-400 hover:text-red-600" onClick={remove} disabled={busy} aria-label="Delete">
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
