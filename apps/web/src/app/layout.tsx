import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "PilotReview — Automated GitHub PR Reviews",
  description:
    "Automated pull request reviews directly in GitHub, grounded in full file context, capped at 8 comments per PR, with per-repo rules and quality analytics.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
