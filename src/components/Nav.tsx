"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Navigation.
 *
 * A bar across the bottom on phones, where the thumb is, and a row at the top
 * from the small breakpoint upwards.
 */

const LINKS = [
  { href: "/", label: "Home", icon: "M3 11 12 3l9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" },
  { href: "/train", label: "Train", icon: "M12 2 4 7v6c0 4.4 3.4 8.3 8 9 4.6-.7 8-4.6 8-9V7z" },
  { href: "/assessment", label: "Assess", icon: "M4 19h16M7 16V9m5 7V5m5 11v-5" },
  { href: "/progress", label: "Progress", icon: "M4 18 9 11l4 4 7-9" },
  { href: "/settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 12h2m12 0h2M12 4v2m0 12v2" },
];

export function Nav({ appName }: { appName: string }) {
  const pathname = usePathname();
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <>
      <header className="flex items-center justify-between px-4 pt-5 sm:pt-6">
        <Link href="/" className="flex items-center gap-2">
          <span
            aria-hidden
            className="grid h-8 w-8 place-items-center rounded-lg text-lg"
            style={{ background: "var(--surface-2)" }}
          >
            ♞
          </span>
          <span className="text-lg font-bold tracking-tight">{appName}</span>
        </Link>

        <nav className="hidden gap-1 sm:flex">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="rounded-lg px-3 py-2 text-sm font-semibold transition-colors"
              style={{
                background: isActive(link.href) ? "var(--surface-2)" : "transparent",
                color: isActive(link.href) ? "var(--text)" : "var(--muted)",
              }}
            >
              {link.label}
            </Link>
          ))}
        </nav>
      </header>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 flex border-t sm:hidden"
        style={{
          background: "color-mix(in srgb, var(--bg) 92%, transparent)",
          backdropFilter: "blur(8px)",
          borderColor: "var(--border)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        {LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-semibold"
            style={{ color: isActive(link.href) ? "var(--accent)" : "var(--muted)" }}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d={link.icon} />
            </svg>
            {link.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
