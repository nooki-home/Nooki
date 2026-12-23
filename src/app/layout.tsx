import type { Metadata, Viewport } from "next";
import { Geist, Hedvig_Letters_Serif } from "next/font/google";
import { AppShell } from "@/components/shell/AppShell";
import "./globals.css";

const geist = Geist({ variable: "--font-geist", subsets: ["latin"], weight: ["400", "500", "600"] });
const hedvig = Hedvig_Letters_Serif({ variable: "--font-hedvig", subsets: ["latin"] });

// Clickjacking guard (architecture S11): a meta CSP cannot set frame-ancestors, so hide
// the app when framed. Inline and hash-covered by scripts/csp.mjs; keep it free of
// characters React would escape so the hash matches the emitted text.
const FRAME_BUSTER = "try{if(top!==self)document.documentElement.style.display='none'}catch(e){document.documentElement.style.display='none'}";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const metadata: Metadata = {
  title: { default: "Nooki", template: "%s | Nooki" },
  description: "Your Home. Your Intelligence.",
  icons: {
    icon: [
      { url: `${base}/icon.svg`, type: "image/svg+xml" },
      { url: `${base}/favicon-32.png`, sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: `${base}/apple-touch-icon.png`, sizes: "180x180" }],
  },
  appleWebApp: { capable: true, title: "Nooki", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f6f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1520" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${hedvig.variable} h-full antialiased`}>
      <head>
        <script>{FRAME_BUSTER}</script>
      </head>
      <body className="min-h-full">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
