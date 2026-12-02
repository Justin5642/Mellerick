// Password rules (UX audit, Dec 2026): at least 8 characters, everywhere a
// password is set on the website (/update-password covers invites, resets and
// "Forgot password?" — every emailed auth link lands there).
//
// The browser check is for a clear message; the real gate is Supabase Auth's
// `minimum_password_length` (supabase/config.toml locally; the hosted
// project's Auth settings must say 8 too — a dashboard setting, not code).

export const MIN_PASSWORD_LENGTH = 8;

/** The sentence to show, or null when the password is acceptable. */
export function passwordProblem(password: string, confirm?: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (confirm !== undefined && password !== confirm) return "Passwords do not match";
  return null;
}
