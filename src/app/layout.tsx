import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "GeoVista AI — 3D Digital Twin & Geospatial Intelligence",
  description:
    "Explore a living 3D digital twin of Srinagar, Jammu & Kashmir — real Terrarium terrain, Dal Lake & Jhelum hydrology, live Open-Meteo weather, transparent traffic intelligence, and an autonomous geospatial AI assistant.",
};

export const viewport: Viewport = {
  themeColor: "#080D16",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} dark h-full antialiased`}>
      <body className="min-h-full bg-[#080D16] font-sans text-slate-100 selection:bg-cyan-400/25 selection:text-cyan-100">
        {children}
      </body>
    </html>
  );
}
