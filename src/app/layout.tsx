import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { GeistMono } from "geist/font/mono";
import { displayGreek, displaySerif, logoSerif, nameSerif, nameSerifGreek } from "./fonts";
import "./globals.css";

/** The everyday font. Inter carries Greek, which Geist did not, so Greek looks the same on every computer (founder, 27 Dec 2026). */
const ui = Inter({ subsets: ["latin", "latin-ext", "greek"], variable: "--font-ui", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(`https://${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "presents.design"}`),
  title: "presents.design",
  description: "Interior designed for Interior Designers. From inspiration to presentation, from suppliers to clients, and everything in between.",
  openGraph: { title: "presents.design", description: "Interior designed for Interior Designers.", siteName: "presents.design", type: "website" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${ui.variable} ${GeistMono.variable} ${displaySerif.variable} ${displayGreek.variable} ${nameSerif.variable} ${nameSerifGreek.variable} ${logoSerif.variable}`}>
      <body>{children}</body>
    </html>
  );
}
