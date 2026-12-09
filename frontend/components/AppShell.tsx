"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { FeedbackProvider, useFeedback } from "@/components/FeedbackProvider";
import { ToastProvider } from "@/components/Toast";
import { IconMic, IconSliders, IconUpload, Logo } from "@/components/ui";
import { ApiError, api, clearToken, getToken } from "@/lib/api";
import { loadRememberedLogin } from "@/lib/auth-storage";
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

function usernameOf(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem("username");
  } catch {
    return null;
  }
}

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
  const router = useRouter();
  const { openContact } = useFeedback();
  const [username, setUsername] = useState<string | null>(null);

  useEffect(() => {
    if (pathname === "/" || pathname === "/login" || pathname === "/register") return;
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    let active = true;
    const token = getToken();
    api<{ username: string; is_admin?: boolean }>("/api/auth/me")
      .then((me) => {
        if (!active || getToken() !== token) return;
        localStorage.setItem("username", me.username);
        setUsername(me.username);
      })
      .catch((err) => {
        if (!active || getToken() !== token || !(err instanceof ApiError) || ![401, 403].includes(err.status)) return;
        clearToken();
        localStorage.removeItem("username");
        localStorage.removeItem("is_admin");
        router.replace("/login");
      });
    return () => { active = false; };
  }, [router, pathname]);

  function logout() {
    clearToken();
    localStorage.removeItem("username");
    localStorage.removeItem("is_admin");
    router.replace("/login");
  }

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
            <button type="button" onClick={logout} className="text-sm text-slate-500">
              退出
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
          <div className="mt-auto flex flex-col gap-1 border-t border-sky-100/80 pt-4">
            <div className="flex items-center gap-2.5 px-3 py-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-100 text-sm font-semibold text-sky-800">
                {(username ?? "?")[0]?.toUpperCase()}
              </div>
              <span className="min-w-0 truncate text-sm text-slate-600">{username ?? "…"}</span>
            </div>
            <button
              type="button"
              onClick={logout}
              className="px-3 py-1.5 text-left text-sm text-slate-500 transition-colors hover:text-slate-900"
            >
              退出登录
            </button>
          </div>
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
  useEffect(() => {
    // Remove credentials saved by older versions even for already signed-in users.
    loadRememberedLogin();
  }, []);
  const bare =
    pathname === "/" || pathname === "/login" || pathname === "/register";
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
