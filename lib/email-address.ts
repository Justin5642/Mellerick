// A plain check that an address is complete enough to send to:
// something@domain.tld — catches "emma@mellerick" (no .com), which the email
// service refuses. Not a full RFC check; the email service has the last word.
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[A-Za-z]{2,}$/;

export function isEmailAddress(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

/** The addresses in a list that aren't complete, for a fixed-sentence refusal. */
export function incompleteAddresses(list: string[]): string[] {
  return list.filter((a) => !isEmailAddress(a));
}

export function incompleteAddressMessage(bad: string[]): string {
  const shown = bad.slice(0, 3).join(", ");
  return `${shown} isn't a complete email address — check it (for example name@company.com.au).`;
}
