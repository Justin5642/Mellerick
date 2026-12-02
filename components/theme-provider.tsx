"use client";

// Dark mode (Justin, 2 Dec 2026): follows the device's setting by default
// (defaultTheme "system"), with a System / Light / Dark choice in the sidebar
// that the browser remembers (next-themes keeps it in localStorage). The
// "dark" class on <html> switches the .dark tokens in app/globals.css.
import { ThemeProvider as NextThemesProvider } from "next-themes";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      {children}
    </NextThemesProvider>
  );
}
