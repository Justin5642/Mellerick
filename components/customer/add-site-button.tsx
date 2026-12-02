"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AddSiteDialog } from "@/components/site-add-dialog";

// "Add site" on the customer page (UX audit, Dec 2026): the same dialog New
// Job and the job Overview use (address rules, duplicate check, confirm
// location), then the page reloads its Sites list.
export function AddSiteButton({ customerId }: { customerId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen(true)}>
        <Plus className="h-3.5 w-3.5" /> Add site
      </Button>
      <AddSiteDialog
        customerId={customerId}
        open={open}
        onOpenChange={setOpen}
        onCreated={(site) => {
          toast.success(`${site.name} is on this customer's sites.`);
          router.refresh();
        }}
      />
    </>
  );
}
