import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "./providers";
import { Header } from "@/components/Header";

export const metadata: Metadata = {
  title: "MarketSphere",
  description: "A database-backed multi-vendor marketplace demo.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a href="#main" className="skip-link">Skip to content</a>
        <Providers>
          <Header />
          <main id="main" className="main-shell">{children}</main>
          <footer className="site-footer">MarketSphere · Synthetic development data · No real payments</footer>
        </Providers>
      </body>
    </html>
  );
}
