import type { Metadata, Viewport } from "next";
import { config } from "@/lib/config";
import { Nav } from "@/components/Nav";
import "./globals.css";

export const metadata: Metadata = {
  title: config.app.name,
  description: config.app.tagline,
  applicationName: config.app.name,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The board is a grid of drag targets; zooming it mid-drag is never wanted.
  maximumScale: 1,
  themeColor: "#0b0f14",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh">
        <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col">
          <Nav appName={config.app.name} />
          <main className="flex-1 px-4 pb-28 pt-4 sm:pb-8">{children}</main>
        </div>
      </body>
    </html>
  );
}
