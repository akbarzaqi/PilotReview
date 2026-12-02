import Link from "next/link";

export const GITHUB_APP_INSTALL_URL =
  process.env.NEXT_PUBLIC_GITHUB_APP_INSTALL_URL ??
  "https://github.com/apps/pilotreview/installations/new";

export function Header() {
  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link href="/" className="brand-link">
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

        <nav className="header-nav" aria-label="Primary">
          <a href="#how-it-works" className="nav-link">
            How it works
          </a>
          <a href="#example" className="nav-link">
            Example
          </a>
          <a href="#faq" className="nav-link">
            Privacy &amp; FAQ
          </a>
          <Link href="/dashboard" className="nav-link">
            Dashboard
          </Link>
        </nav>

        <div className="header-actions">
          <a
            href={GITHUB_APP_INSTALL_URL}
            className="btn btn-primary btn-compact"
            rel="noopener noreferrer"
          >
            Install GitHub App
          </a>
        </div>
      </div>
    </header>
  );
}
