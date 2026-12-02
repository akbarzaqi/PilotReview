"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  fetchCurrentUser,
  getGitHubLoginUrl,
  logoutUser,
  type CurrentUser,
} from "@/lib/api-client";

interface DashboardShellProps {
  children: ReactNode;
}

interface NavItem {
  href: string;
  label: string;
  isActive: (pathname: string) => boolean;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/dashboard",
    label: "Reviews",
    isActive: (pathname) =>
      pathname === "/dashboard" || pathname.startsWith("/dashboard/reviews"),
  },
  {
    href: "/dashboard/repositories",
    label: "Repositories",
    isActive: (pathname) => pathname.startsWith("/dashboard/repositories"),
  },
  {
    href: "/dashboard/analytics",
    label: "Analytics",
    isActive: (pathname) => pathname.startsWith("/dashboard/analytics"),
  },
  {
    href: "/",
    label: "Home",
    isActive: (pathname) => pathname === "/",
  },
];

export function DashboardShell({ children }: DashboardShellProps) {
  const pathname = usePathname() ?? "/dashboard";
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchCurrentUser()
      .then((current) => {
        if (!cancelled) {
          setUser(current);
          setAuthLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUser(null);
          setAuthLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await logoutUser();
      setUser(null);
      router.refresh();
    } catch {
      // Even if the network request fails, clear local user display and let pages re-check.
      setUser(null);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="dash-shell">
      <header className="dash-header">
        <div className="container dash-header-inner">
          <Link href="/dashboard" className="brand-link">
            <span className="brand-mark" aria-hidden="true">
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M4.25 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm0 0v9m7.5-6a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm0 0v2.25a2.25 2.25 0 0 1-2.25 2.25H4.25"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span>PilotReview</span>
          </Link>

          <nav className="dash-nav" aria-label="Dashboard navigation">
            {NAV_ITEMS.map((item) => {
              const active = item.isActive(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="dash-nav-link"
                  aria-current={active ? "page" : undefined}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="dash-auth-area">
            {authLoaded && user ? (
              <>
                <span className="dash-user-handle" title={`Signed in as ${user.login}`}>
                  @{user.login}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={handleSignOut}
                  disabled={signingOut}
                >
                  {signingOut ? "Signing out..." : "Sign out"}
                </button>
              </>
            ) : (
              <a
                href={getGitHubLoginUrl(pathname)}
                className="btn btn-primary btn-compact"
              >
                Sign in with GitHub
              </a>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="dash-main">
        <div className="container">{children}</div>
      </main>
    </div>
  );
}
