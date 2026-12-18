"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Users, Plus, Download, Mail, Phone, Shield, Wrench, Monitor, RotateCw, DollarSign, Pencil, Truck, KeyRound, MapPin, IdCard } from "lucide-react";
import Link from "next/link";
import { StaffCostDialog } from "@/components/staff/staff-cost-dialog";
import { StaffEditDialog } from "@/components/staff/staff-edit-dialog";
import { staffRoleColors } from "@/lib/badge-colors";
import { autoClockEnabled } from "@/lib/auto-clock";
import { describeAutoClockStatus, type AutoClockStatusRow } from "@/lib/auto-clock-status";

const roleIcons: Record<string, any> = {
  admin: Shield,
  office: Monitor,
  technician: Wrench,
};

interface Props {
  role: string | null;
  /** The signed-in user — their own role is locked in the edit dialog. */
  viewerId?: string | null;
  staff: any[];
  vehicles: any[];
  /** Each phone's auto clock status by staff id (0102); null = not available. */
  autoClockStatus?: Record<string, AutoClockStatusRow> | null;
  fetchError: string | null;
  /** Open this person's Leave Log on arrival (?leave=, from the schedule). */
  openLeaveFor?: string | null;
}

const STATUS_TONE: Record<string, string> = {
  ok: "text-green-700",
  warn: "text-amber-700",
  bad: "text-red-700",
  idle: "text-slate-400",
};

// The roster and its actions. The page (app/dashboard/staff/page.tsx) loads the
// rows and the viewer's role on the server and hands them in.
export function StaffClient({ role, viewerId = null, staff: initialStaff, vehicles, autoClockStatus = null, fetchError, openLeaveFor = null }: Props) {
  const supabase = createClient();
  const [staff, setStaff] = useState(initialStaff);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ full_name: "", email: "", phone: "", role: "technician" });
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);
  // A leave tile on the schedule links here with ?leave=<staff id>: open that
  // person's Leave Log straight away (admin only — the record is admin-only).
  const [costDialogFor, setCostDialogFor] = useState<{ id: string; name: string; tab?: "cost" | "leave" | "licences" } | null>(() => {
    if (!openLeaveFor || role !== "admin") return null;
    const member = initialStaff.find((m: { id: string }) => m.id === openLeaveFor) as { id: string; full_name: string } | undefined;
    return member ? { id: member.id, name: member.full_name, tab: "leave" } : null;
  });
  const [editingMember, setEditingMember] = useState<any>(null);

  // Equipment (vehicles) assigned to a staff member -- folded into that
  // technician's true hourly cost (see StaffCostDialog) and shown here so it's
  // obvious at a glance who has which vehicle.
  const vehiclesByStaff = useMemo(() => {
    const byStaff = new Map<string, any[]>();
    vehicles.forEach((e: any) => {
      const list = byStaff.get(e.assigned_to) ?? [];
      list.push(e);
      byStaff.set(e.assigned_to, list);
    });
    return byStaff;
  }, [vehicles]);

  const isAdmin = role === "admin";

  function setField(field: string, value: string) {
    setForm(p => ({ ...p, [field]: value }));
    if (errors[field]) setErrors(p => ({ ...p, [field]: false }));
  }

  function fieldErr(field: string) {
    return errors[field] ? "border-red-500 focus-visible:ring-red-500" : "";
  }

  async function handleInvite() {
    const newErrors: Record<string, boolean> = {};
    if (!form.full_name.trim()) newErrors.full_name = true;
    if (!form.email.trim()) newErrors.email = true;
    if (Object.keys(newErrors).length > 0) { setErrors(newErrors); return; }

    setSaving(true);
    const res = await fetch("/api/staff/invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = await res.json();

    if (!res.ok) {
      toast.error(data.error ?? "Failed to invite staff member");
    } else {
      toast.success(`Invite sent to ${form.email}`);
      setShowForm(false);
      setForm({ full_name: "", email: "", phone: "", role: "technician" });
      // Same columns as the page's initial load.
      const { data: updated } = await supabase.from("profiles").select("id, full_name, email, phone, role, is_active, auto_clock").order("full_name");
      setStaff(updated ?? []);
    }
    setSaving(false);
  }

  async function resendInvite(member: any) {
    setResendingId(member.id);
    const res = await fetch("/api/staff/resend-invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: member.email, full_name: member.full_name, role: member.role }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error ?? "Failed to resend invite");
    } else {
      toast.success(`Invite re-sent to ${member.email}`);
    }
    setResendingId(null);
  }

  // Sent through the same server route as /forgot-password (18 Dec 2026 auth
  // audit). This used to call resetPasswordForEmail on the browser client,
  // which is PKCE: the emailed link only worked in the browser that asked —
  // the ADMIN's — so the technician always got "invalid or expired" (and an
  // admin opening it would have signed in as them). The route sends an
  // implicit link that works on any device, with the fixed appUrl() redirect.
  async function sendPasswordReset(member: any) {
    setResettingId(member.id);
    const res = await fetch("/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: member.email }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setResettingId(null);
    if (!res?.ok) {
      toast.error(`Could not send reset email: ${body?.error ?? "no connection — try again"}`);
    } else {
      toast.success(`Password reset email sent to ${member.email}`);
    }
  }

  // Auto clock-in on site arrival (0082). Shows the effective value — by role
  // until an admin sets it — and a click stores the opposite explicitly.
  async function toggleAutoClock(member: any) {
    const next = !autoClockEnabled(member);
    const res = await fetch("/api/staff/set-auto-clock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: member.id, enabled: next }),
    }).catch(() => null);
    if (!res?.ok) {
      toast.error("Could not change auto clock for this person.");
      return;
    }
    setStaff((s) => s.map((m) => (m.id === member.id ? { ...m, auto_clock: next } : m)));
    toast.success(`Auto clock ${next ? "on" : "off"} for ${member.full_name}`);
  }

  async function toggleActive(id: string, current: boolean) {
    // Server route, not a direct profiles update: deactivating must also ban
    // the login (see app/api/staff/set-active), which needs the service role.
    let error: string | null = null;
    try {
      const res = await fetch("/api/staff/set-active", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, active: !current }),
      });
      if (!res.ok) error = (await res.json().catch(() => null))?.error ?? "The change was refused.";
    } catch {
      error = "Network error.";
    }

    if (error) {
      toast.error(
        current
          ? `Could not deactivate this person — they still have access. ${error}`
          : `Could not reactivate this person. ${error}`
      );
      return;
    }

    setStaff(s => s.map(m => m.id === id ? { ...m, is_active: !current } : m));
    toast.success(current ? "Staff member deactivated" : "Staff member reactivated");
  }

  if (fetchError) return <div className="p-6 text-red-500 text-sm">Error loading staff: {fetchError}</div>;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Staff</h1>
          <p className="text-slate-500 text-sm mt-1">{staff.filter(s => s.is_active).length} active team members</p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <Link prefetch={false} href="/dashboard/staff/xero-import">
              <Button variant="outline" className="gap-2"><Download className="w-4 h-4" />Import from Xero</Button>
            </Link>
          )}
          <Button className="gap-2" onClick={() => setShowForm(v => !v)}>
            <Plus className="w-4 h-4" />Add Staff
          </Button>
        </div>
      </div>

      {/* Invite form */}
      {showForm && (
        <Card>
          <CardHeader><CardTitle className="text-base">Invite Team Member</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Full Name *</Label>
                <Input value={form.full_name} onChange={e => setField("full_name", e.target.value)} placeholder="e.g. Jane Smith" className={fieldErr("full_name")} />
                {errors.full_name && <p className="text-xs text-red-500">Name is required</p>}
              </div>
              <div className="space-y-1.5">
                <Label>Email *</Label>
                <Input type="email" value={form.email} onChange={e => setField("email", e.target.value)} placeholder="jane@example.com" className={fieldErr("email")} />
                {errors.email && <p className="text-xs text-red-500">Email is required</p>}
              </div>
              <div className="space-y-1.5">
                <Label>Phone</Label>
                <Input value={form.phone} onChange={e => setField("phone", e.target.value)} placeholder="04xx xxx xxx" />
              </div>
              <div className="space-y-1.5">
                <Label>Role *</Label>
                <Select value={form.role} onValueChange={v => setField("role", v ?? "technician")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin">Admin</SelectItem>
                    <SelectItem value="office">Office</SelectItem>
                    <SelectItem value="technician">Technician</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <p className="text-xs text-slate-400">They'll receive an email to set their own password and log in.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button onClick={handleInvite} disabled={saving}>{saving ? "Sending invite..." : "Send Invite"}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Staff list */}
      <Card>
        <CardContent className="p-0">
          {staff.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-slate-400">
              <Users className="w-12 h-12 mb-3 opacity-40" />
              <p className="text-sm">No staff added yet</p>
            </div>
          ) : (
            <div className="divide-y">
              {staff.map(member => {
                const RoleIcon = roleIcons[member.role] ?? Shield;
                const vehicles = vehiclesByStaff.get(member.id) ?? [];
                return (
                  <div key={member.id} className="flex flex-col gap-3 px-4 py-4 sm:px-6 xl:flex-row xl:items-center xl:justify-between">
                    <div className="flex min-w-0 items-center gap-4">
                      <div className="w-10 h-10 shrink-0 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 font-semibold text-sm">
                        {(member.full_name ?? "?").split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-sm text-slate-900">{member.full_name}</p>
                          {!member.is_active && <span className="text-xs text-slate-400">(inactive)</span>}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                          <span className="text-xs text-slate-500 flex min-w-0 items-center gap-1">
                            <Mail className="w-3 h-3 shrink-0" /><span className="truncate">{member.email}</span>
                          </span>
                          {member.phone && (
                            <span className="text-xs text-slate-500 flex items-center gap-1">
                              <Phone className="w-3 h-3" />{member.phone}
                            </span>
                          )}
                          {vehicles.length > 0 && (
                            <span className="text-xs text-slate-500 flex items-center gap-1">
                              <Truck className="w-3 h-3" />{vehicles.map((v) => v.name).join(", ")}
                            </span>
                          )}
                        </div>
                        {autoClockStatus && autoClockEnabled(member) && (() => {
                          const st = describeAutoClockStatus(autoClockStatus[member.id]);
                          const row = autoClockStatus[member.id];
                          return (
                            <p
                              className={`text-xs mt-0.5 flex items-center gap-1 ${STATUS_TONE[st.tone]}`}
                              title={[st.fix, row?.app_version ? `App ${row.app_version}` : null].filter(Boolean).join(" · ") || undefined}
                            >
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span>Auto clock: {st.text}</span>
                              {st.fix && <span className="text-slate-400 hidden md:inline">— {st.fix}</span>}
                            </p>
                          );
                        })()}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:pl-14 xl:shrink-0 xl:justify-end xl:pl-0">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium flex items-center gap-1 ${staffRoleColors[member.role]}`}>
                        <RoleIcon className="w-3 h-3" />{member.role}
                      </span>
                      <button
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => toggleAutoClock(member)}
                        title={isAdmin ? "Clock this person in and out automatically when they arrive at and leave a job site" : undefined}
                        className={`text-xs px-2 py-0.5 rounded-full font-medium flex items-center gap-1 border ${
                          autoClockEnabled(member) ? "border-green-200 bg-green-50 text-green-700" : "border-slate-200 bg-white text-slate-400"
                        } ${isAdmin ? "hover:opacity-80 cursor-pointer" : "cursor-default"}`}
                      >
                        <MapPin className="w-3 h-3" />Auto clock {autoClockEnabled(member) ? "on" : "off"}
                      </button>
                      {isAdmin && (
                        <Button
                          variant="ghost" size="sm"
                          className="text-xs h-7 gap-1 text-slate-400 hover:text-blue-700"
                          onClick={() => setEditingMember(member)}
                        >
                          <Pencil className="w-3 h-3" />Edit
                        </Button>
                      )}
                      {isAdmin && (
                        <Button
                          variant="ghost" size="sm"
                          className="text-xs h-7 gap-1 text-slate-400 hover:text-green-700"
                          onClick={() => setCostDialogFor({ id: member.id, name: member.full_name })}
                        >
                          <DollarSign className="w-3 h-3" />Cost &amp; Leave
                        </Button>
                      )}
                      {isAdmin && (
                        <Button
                          variant="ghost" size="sm"
                          className="text-xs h-7 gap-1 text-slate-400 hover:text-blue-700"
                          onClick={() => setCostDialogFor({ id: member.id, name: member.full_name, tab: "licences" })}
                        >
                          <IdCard className="w-3 h-3" />Licences
                        </Button>
                      )}
                      <Button
                        variant="ghost" size="sm"
                        className="text-xs h-7 gap-1 text-slate-400 hover:text-blue-600"
                        disabled={resendingId === member.id}
                        onClick={() => resendInvite(member)}
                      >
                        <RotateCw className="w-3 h-3" />
                        {resendingId === member.id ? "Sending..." : "Resend Invite"}
                      </Button>
                      {isAdmin && (
                        <Button
                          variant="ghost" size="sm"
                          className="text-xs h-7 gap-1 text-slate-400 hover:text-blue-600"
                          disabled={resettingId === member.id}
                          onClick={() => sendPasswordReset(member)}
                        >
                          <KeyRound className="w-3 h-3" />
                          {resettingId === member.id ? "Sending..." : "Reset Password"}
                        </Button>
                      )}
                      <Button
                        variant="ghost" size="sm"
                        className={`text-xs h-7 ${member.is_active ? "text-slate-400 hover:text-red-500" : "text-slate-400 hover:text-green-600"}`}
                        onClick={() => toggleActive(member.id, member.is_active)}
                      >
                        {member.is_active ? "Deactivate" : "Reactivate"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {costDialogFor && (
        <StaffCostDialog
          staffId={costDialogFor.id}
          staffName={costDialogFor.name}
          open={!!costDialogFor}
          onOpenChange={(open) => !open && setCostDialogFor(null)}
          initialTab={costDialogFor.tab ?? "cost"}
        />
      )}

      {editingMember && (
        <StaffEditDialog
          member={editingMember}
          viewerId={viewerId}
          open={!!editingMember}
          onOpenChange={(open) => !open && setEditingMember(null)}
          onSaved={(updated) => {
            setStaff(s => s.map(m => m.id === updated.id ? { ...m, ...updated } : m));
          }}
        />
      )}
    </div>
  );
}
