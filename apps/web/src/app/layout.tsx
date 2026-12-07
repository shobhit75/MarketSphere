import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MarketSphere",
  description: "Multi-vendor commerce, inventory and order platform",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
