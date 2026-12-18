export const dynamic = "force-dynamic";

import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { loadCostModel } from "@/lib/overhead-data";
import { CostModelUnavailable } from "@/components/overhead/not-ready";
import { OverheadItemsEditor } from "@/components/overhead/overhead-items-editor";

// Overhead settings (build step 1): the line-item table, grouped by category.

export default async function OverheadItemsPage() {
  const viewer = await getViewer();
  if (viewer?.profile?.role !== "admin") return null;
  const res = await loadCostModel(await createClient());
  if (!res.ready) return <CostModelUnavailable result={res} />;
  const { model } = res;
  return (
    <OverheadItemsEditor
      items={model.items}
      categories={model.categories}
      overheadTotal={model.overheadTotal}
      overheadRate={model.overheadRate}
    />
  );
}
