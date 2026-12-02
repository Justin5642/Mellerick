import { getViewer } from "@/lib/auth/viewer";
import { AdminLicences } from "@/components/licences/admin-licences";

// Licences (admin only, 0129, a draft until applied): every active staff member's licences. Office
// and technicians get a sentence — the route (?all=1 is admin-only) and RLS
// refuse them anyway.

export default async function LicencesPage() {
  const viewer = await getViewer();
  if (viewer?.profile?.role !== "admin") {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold text-slate-900">Licences</h1>
        <p className="mt-2 text-sm text-slate-600">This page is for admins. Your own licences are under My Licences.</p>
      </div>
    );
  }
  return <AdminLicences />;
}
