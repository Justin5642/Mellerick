// Wording for taking a job off the Ready to Invoice queue by hand.

export function clearReadyMessage(variationsCount: number): string {
  const base =
    "It comes off Ready to Invoice. Use this when the job was already invoiced outside the app (e.g. in Xero). Nothing is sent or changed in Xero.";
  if (variationsCount <= 0) return base;
  return `${base} Its ${variationsCount} unbilled variation${variationsCount === 1 ? "" : "s"} will still show here until invoiced.`;
}
