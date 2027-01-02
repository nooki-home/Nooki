import type { Metadata, Viewport } from "next";
import { Schibsted_Grotesk } from "next/font/google";
import { AppShell } from "@/components/shell/AppShell";
import { StoreProvider } from "@/components/data/StoreProvider";
import { SampleNotice } from "@/components/ui/SampleNotice";
import { ServiceWorker } from "@/components/shell/ServiceWorker";
import { FRAME_BUSTER, HIDE_UNTIL_TOP } from "@/components/shell/frameGuard";
import "./globals.css";

const schibsted = Schibsted_Grotesk({ variable: "--font-schibsted", subsets: ["latin"], weight: ["400", "500", "600", "700", "800"] });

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
    { media: "(prefers-color-scheme: light)", color: "#d6e6f7" },
    { media: "(prefers-color-scheme: dark)", color: "#1a2a40" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${schibsted.variable} h-full antialiased`}>
      <head>
        <style>{HIDE_UNTIL_TOP}</style>
        <script>{FRAME_BUSTER}</script>
      </head>
      <body className="min-h-full">
        <StoreProvider>
          <AppShell>{children}</AppShell>
          <SampleNotice />
          <ServiceWorker />
        </StoreProvider>
      </body>
    </html>
  );
}
