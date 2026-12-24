import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { displayGreek, displaySerif, logoSerif } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "presents.design",
  description: "FF&E procurement and client presentations for interior designers",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} ${displaySerif.variable} ${displayGreek.variable} ${logoSerif.variable}`}>
      <body>{children}</body>
    </html>
  );
}
