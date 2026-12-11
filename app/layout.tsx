import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Abstractly — Pay only for successful lease abstracts",
  description:
    "Turn commercial lease PDFs into source-backed Excel workbooks. Pay only for successful abstractions.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>{children}</body>
    </html>
  );
}

