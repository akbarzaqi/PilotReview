import Link from "next/link";
import { GITHUB_APP_INSTALL_URL } from "./header";

export function Hero() {
  return (
    <section className="hero-section" aria-labelledby="hero-heading">
      <div className="container hero-grid">
        <div>
          <h1 id="hero-heading" className="hero-title">
            Pull request reviews that read the whole file, not just the diff.
          </h1>
          <p className="hero-lead">
            PilotReview runs automatically on GitHub pull requests. It inspects
            surrounding repository files before commenting, catches security and
            logic bugs early, and stays quiet on noise.
          </p>

          <div className="hero-cta-row">
            <a
              href={GITHUB_APP_INSTALL_URL}
              className="btn btn-primary"
              rel="noopener noreferrer"
            >
              Install on your repo
            </a>
            <Link href="/dashboard" className="btn btn-secondary">
              Open Dashboard
            </Link>
          </div>

          <p className="hero-note">
            Works on public and private GitHub repositories. Review-only
            permissions—never pushes commits to your branches.
          </p>
        </div>

        <aside className="hero-specs" aria-label="Review guardrails">
          <p className="hero-specs-heading">REVIEW CONTRACT</p>
          <dl className="spec-list">
            <div className="spec-row">
              <dt className="spec-label">Inline comment cap</dt>
              <dd className="spec-value">&le; 8 per PR</dd>
            </div>
            <div className="spec-row">
              <dt className="spec-label">Target turnaround</dt>
              <dd className="spec-value">&lt; 2 min</dd>
            </div>
            <div className="spec-row">
              <dt className="spec-label">Context strategy</dt>
              <dd className="spec-value">Full-file grounding</dd>
            </div>
            <div className="spec-row">
              <dt className="spec-label">On force-push / update</dt>
              <dd className="spec-value">Deduplicated</dd>
            </div>
          </dl>
        </aside>
      </div>
    </section>
  );
}
