"use client";

import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { draftSavedLabel } from "@/lib/form-draft";

/** "Picked up where you left off" strip shown above a form whose unsaved draft was restored. */
export function DraftBanner({ savedAt, onDiscard }: { savedAt: number; onDiscard: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100">
      <History className="h-4 w-4 shrink-0" aria-hidden />
      <span className="flex-1">
        Picked up your unsaved draft from {draftSavedLabel(savedAt, Date.now())}. It&apos;s kept on this computer only.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onDiscard}>
        Start again
      </Button>
    </div>
  );
}
