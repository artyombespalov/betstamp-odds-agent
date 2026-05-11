import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Betstamp Odds Agent",
  description: "AI-powered NBA odds analysis: anomalies, value, and daily briefings",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
