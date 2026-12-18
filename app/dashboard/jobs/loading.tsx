import { ListPageSkeleton } from "@/components/ui/loading-skeletons";

// The jobs list's shape while it loads: search + filters, then rows with tick
// boxes (office/admin see both; close enough for everyone else).
export default function Loading() {
  return <ListPageSkeleton filters={4} selectable />;
}
