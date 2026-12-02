"use client";

// One in-app confirm dialog for the website (UX audit, Dec 2026), replacing
// the browser's window.confirm — a plain grey box that looks different in
// every browser, can't say "Delete" on its button, and is easy to click past.
//
//   if (!(await confirmDialog({ title: "Delete this note?", message, confirmLabel: "Delete", destructive: true }))) return;
//
// confirmDialog() mounts its own small React root on document.body, so it
// works from any event handler without a provider in the layout. useConfirm()
// is the same function for components that prefer a hook. <ConfirmDialog> is
// the presentational part, also usable directly with your own open state.

import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export interface ConfirmOptions {
  title: string;
  /** Body text; line breaks are kept. */
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button (delete, remove, discard). */
  destructive?: boolean;
}

export function ConfirmDialog({
  open,
  options,
  onAnswer,
}: {
  open: boolean;
  options: ConfirmOptions;
  onAnswer: (ok: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onAnswer(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{options.title}</DialogTitle>
          {options.message ? (
            <DialogDescription className="whitespace-pre-line text-sm">{options.message}</DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onAnswer(false)}>
            {options.cancelLabel ?? "Cancel"}
          </Button>
          <Button variant={options.destructive ? "destructive" : "default"} onClick={() => onAnswer(true)} autoFocus>
            {options.confirmLabel ?? "OK"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Host({ options, done }: { options: ConfirmOptions; done: (ok: boolean) => void }) {
  const [open, setOpen] = useState(true);
  return (
    <ConfirmDialog
      open={open}
      options={options}
      onAnswer={(ok) => {
        setOpen(false);
        done(ok);
      }}
    />
  );
}

/** Ask, and resolve true for the confirm button, false for Cancel / Esc / clicking away. */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(false);
  return new Promise((resolve) => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
      // Let the close animation play before unmounting.
      setTimeout(() => {
        root.unmount();
        el.remove();
      }, 250);
    };
    root.render(<Host options={options} done={done} />);
  });
}

/** Hook form of confirmDialog, for components. */
export function useConfirm(): (options: ConfirmOptions) => Promise<boolean> {
  return confirmDialog;
}

/**
 * Split old window.confirm text ("Title\n\nBody") into a title and a message:
 * the first line or sentence becomes the title.
 */
export function confirmFromText(text: string, extra: Omit<ConfirmOptions, "title" | "message"> = {}): ConfirmOptions {
  const t = text.trim();
  const nl = t.indexOf("\n");
  if (nl > 0) return { title: t.slice(0, nl).trim(), message: t.slice(nl + 1).trim() || undefined, ...extra };
  const m = /^(.+?[?.!])\s+([\s\S]+)$/.exec(t);
  if (m && m[1].length <= 120) return { title: m[1], message: m[2], ...extra };
  return { title: t, ...extra };
}
