import { AlertCircle } from "lucide-react";

/** Field name → what's wrong with it. `undefined` = fine. */
export type FieldErrors = Record<string, string | undefined>;

/** The first field (in `order`, then any other) that has a message, or null. */
export function firstErrorField(errors: FieldErrors, order: string[] = []): string | null {
  for (const f of order) if (errors[f]) return f;
  for (const [f, m] of Object.entries(errors)) if (m) return f;
  return null;
}

/** The message under a field that needs fixing. Renders nothing when fine. */
export function FieldError({ id, message }: { id?: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="flex items-start gap-1.5 text-xs text-red-600 dark:text-red-400">
      <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
      {message}
    </p>
  );
}
