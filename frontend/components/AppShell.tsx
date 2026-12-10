"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { FeedbackProvider, useFeedback } from "@/components/FeedbackProvider";
import { ToastProvider } from "@/components/Toast";
import { IconMic, IconSliders, IconUpload, Logo } from "@/components/ui";
import s from "./Workspace.module.css";

type NavItem = { href: string; label: string; icon: ReactNode };

const NAV: NavItem[] = [
  { href: "/settings", label: "模型设置", icon: <IconSliders className="h-4.5 w-4.5" /> },
  { href: "/interview/new", label: "开始面试", icon: <IconMic className="h-4.5 w-4.5" /> },
  { href: "/resume/upload", label: "简历管理", icon: <IconUpload className="h-4.5 w-4.5" /> },
];

function isNavActive(pathname: string, href: string) {
  if (href === "/resume/upload") return pathname.startsWith("/resume");
  return pathname === href || pathname.startsWith(href + "/");
}

const SIDE_NAV = NAV;

function IconMail({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6M3 17l6.5-5M21 17l-6.5-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SidebarFeedbackButton() {
  const { openContact } = useFeedback();
  return (
    <button
      type="button"
      onClick={openContact}
      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm text-slate-600 transition-colors hover:bg-sky-50/70 hover:text-slate-900"
    >
      <IconMail className="h-4.5 w-4.5" />
      意见反馈
    </button>
  );
}

function AppShellInner({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { openContact } = useFeedback();
  const navItems = NAV;

  return (
    <div className={`app-canvas ${s.shell}`}>
        <div className="flex items-center justify-between border-b border-sky-100/80 bg-white/90 px-4 py-3 backdrop-blur md:hidden">
          <Link href="/settings">
            <Logo size="sm" />
          </Link>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={openContact}
              className="text-slate-500"
              aria-label="意见反馈"
            >
              <IconMail className="h-5 w-5" />
            </button>
          </div>
        </div>

        <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col border-r border-sky-100/80 bg-white/85 px-4 py-6 backdrop-blur md:flex">
          <div className="px-2">
            <Link href="/settings">
              <Logo size="sm" />
            </Link>
          </div>
          <nav aria-label="主导航" className="mt-7 flex flex-col gap-1">
            {SIDE_NAV.map((item) => {
              const active = isNavActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm transition-colors ${
                    active
                      ? "bg-sky-50 font-medium text-sky-800"
                      : "text-slate-600 hover:bg-sky-50/70 hover:text-slate-900"
                  }`}
                >
                  {item.icon}
                  {item.label}
                </Link>
              );
            })}
            <SidebarFeedbackButton />
          </nav>
        </aside>

        <nav aria-label="移动端导航" className={s.mobileNavigation}>
          {navItems.slice(0, 5).map((item) => {
            const active = isNavActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex flex-1 flex-col items-center gap-1 py-2.5 text-xs ${
                  active ? "text-sky-700" : "text-slate-500"
                }`}
              >
                {item.icon}
                {item.label}
              </Link>
            );
          })}
        </nav>

        <main id="main-content" className={s.main}>{children}</main>
      </div>
  );
}

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const bare = pathname === "/";
  const fullscreen = pathname.startsWith("/interview/") && pathname !== "/interview/new";

  if (bare || fullscreen) {
    return (
      <ToastProvider>
        <div className="flex h-full min-h-0 flex-1 flex-col">{children}</div>
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      <FeedbackProvider>
        <AppShellInner>{children}</AppShellInner>
      </FeedbackProvider>
    </ToastProvider>
  );
}
