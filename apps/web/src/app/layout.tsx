import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { AuthHashHandler } from "@/components/AuthHashHandler";
import { HeaderNav } from "@/components/HeaderNav";
import { PwaRegister } from "@/components/PwaRegister";
import "./globals.css";

export const metadata: Metadata = {
  title: "Qartly Studio",
  description: "Cloud AI video generator — script to beats to finished MP4 on Modal.",
  applicationName: "Qartly Studio",
  appleWebApp: { capable: true, title: "Qartly", statusBarStyle: "black-translucent" },
  icons: { icon: "/icon.svg", apple: "/pwa-icon/192" },
};

export const viewport: Viewport = {
  themeColor: "#0b0d12",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">
        <header className="sticky top-0 z-30 border-b border-ink-700 bg-ink-900/90 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-[1800px] items-center gap-3 px-4 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
            <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-500 text-sm text-white">Q</span>
              Qartly Studio
            </Link>
            <span className="text-xs text-ink-400 max-lg:hidden">AI video · Modal · ComfyUI</span>
            <HeaderNav />
          </div>
        </header>
        {children}
        <PwaRegister />
        <AuthHashHandler />
      </body>
    </html>
  );
}
