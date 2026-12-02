import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-provider";

const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Mellerick Office",
  description: "Mellerick Plumbing Business Management",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Mellerick Office",
  },
  icons: {
    icon: "/office-icon-192.png",
    apple: "/office-apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#0f172a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning is scoped to THIS element's attributes and does
    // not affect children. Browser extensions inject attributes into <html>
    // before React hydrates — Scribe adds data-scribe-recorder-ready, password
    // managers and theme switchers do similar — and React then reports a
    // hydration mismatch that looks like an app bug and is not. Suppressing it
    // here removes a recurring false alarm that costs every developer with such
    // an extension the same wasted investigation.
    //
    // The trade-off, stated plainly: a genuine server/client mismatch in the
    // <html> attributes themselves would now go unreported. Nothing dynamic is
    // rendered there — lang and className are both static — so there is nothing
    // for that to hide. next-themes also sets the "dark" class on <html> before
    // hydration (dark mode, Dec 2026), which this covers too.
    <html lang="en" className={`${geist.variable} h-full`} suppressHydrationWarning>
      <body className="h-full antialiased">
        <ThemeProvider>
        {children}
        {/* Bottom-right (Justin, 1 Dec 2026): at the top the green "scheduled"
            box sat under the browser's own bars and the phone's status bar,
            too high to read. On a phone-width screen sonner puts it full
            width at the bottom, clear of the home indicator. */}
        <Toaster
          richColors
          position="bottom-right"
          offset={{ bottom: 24, right: 24 }}
          mobileOffset={{ bottom: "calc(env(safe-area-inset-bottom) + 16px)", left: 16, right: 16 }}
        />
        </ThemeProvider>
      </body>
    </html>
  );
}
