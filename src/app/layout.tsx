import type { Metadata } from "next";
import type { ReactNode } from "react";

import { CouponProvider } from "@/components/CouponContext";
import { Navbar } from "@/components/Navbar";
import { PromoBanner } from "@/components/PromoBanner";

import "./globals.css";

export const metadata: Metadata = {
  title: "AcmeFans — Book 1:1 Live Sessions with Your Favorite Celebrities",
  description:
    "Book private 1-on-1 live video sessions with musicians, athletes, chefs, actors, and creators.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col bg-[#faf9f6] text-neutral-950">
        <CouponProvider>
          <PromoBanner />
          <Navbar />
          <main className="flex-1">{children}</main>
          <footer className="mt-20 border-t border-stone-200 bg-white/70">
            <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 py-8 text-xs text-neutral-500 sm:flex-row sm:px-6">
              <p>© {new Date().getFullYear()} AcmeFans · Open-source 1:1 celebrity booking showcase</p>
              <p>Sign in with Google · Book a 1:1 · Join your private live room</p>
            </div>
          </footer>
        </CouponProvider>
      </body>
    </html>
  );
}
