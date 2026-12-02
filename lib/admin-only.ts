// Buttons office can see but not use (UX audit, Dec 2026). The server already
// refuses office for these (requireAdmin); the button now says so up front —
// disabled, with this as its tooltip — instead of failing after the click.
// UI only: no guard changes here.
export const ADMIN_ONLY_HINT = "Admin only — ask an admin to do this.";
