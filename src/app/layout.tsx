import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Press_Start_2P } from "next/font/google";
import "./globals.css";

const arcadeFont = Press_Start_2P({
  weight: "400",
  variable: "--font-arcade",
  subsets: ["latin"],
  display: "swap",
});

const monoFont = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin", "vietnamese"],
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0b0c0e",
};

export const metadata: Metadata = {
  title: "PIXEL CLASH: MUGEN ONLINE",
  description:
    "2D Anime Pixel Fighting Game — 60Hz Deterministic Engine & Crossplay Rollback Netcode on Vercel.",
  appleWebApp: {
    capable: true,
    title: "PIXEL CLASH",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/apple-touch-icon.png",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="vi" className={`${arcadeFont.variable} ${monoFont.variable} h-full antialiased`}>
      <body className="min-h-[100dvh] bg-[#0b0c0e] text-[#f3f4f6] flex flex-col overflow-x-hidden">
        {children}
      </body>
    </html>
  );
}
