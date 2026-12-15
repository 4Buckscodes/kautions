import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { RegisterServiceWorker } from "@/components/register-sw";

export const metadata: Metadata = {
  title: "Kautions",
  description: "Caution deposits held fairly. Neutral custody, verifiable evidence and transparent decisions.",
  manifest: "/manifest.webmanifest",
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }] },
};

export const viewport: Viewport = { themeColor: "#0b5d3b", width: "device-width", initialScale: 1 };

const geist = Geist({ subsets: ["latin"], display: "swap", variable: "--kautions-geist" });
const geistMono = Geist_Mono({ subsets: ["latin"], display: "swap", variable: "--kautions-geist-mono" });

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable}`}>
      <body>
        {children}
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
