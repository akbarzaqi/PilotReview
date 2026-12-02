import Link from "next/link";
import { CommentPreview } from "@/components/landing/comment-preview";
import { Faq } from "@/components/landing/faq";
import { GITHUB_APP_INSTALL_URL, Header } from "@/components/landing/header";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";

export default function HomePage() {
  return (
    <>
      <Header />

      <main id="main-content">
        <Hero />
        <CommentPreview />
        <HowItWorks />
        <Faq />

        <section
          className="closing-band"
          aria-labelledby="closing-cta-heading"
        >
          <div className="container closing-inner">
            <div>
              <h2 id="closing-cta-heading" className="closing-title">
                Ready for quieter, higher-signal PR reviews?
              </h2>
              <p className="closing-copy">
                Install PilotReview on a single repository first, tune your
                rules, and see how it performs on your next pull request.
              </p>
            </div>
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
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <p style={{ margin: 0 }}>
            <strong>PilotReview</strong> &mdash; Automated GitHub PR reviews
            with full-file context.
          </p>
          <nav className="footer-links" aria-label="Footer">
            <a href="#how-it-works" className="footer-link">
              How it works
            </a>
            <a href="#example" className="footer-link">
              Example
            </a>
            <a href="#faq" className="footer-link">
              Privacy &amp; FAQ
            </a>
            <Link href="/dashboard" className="footer-link">
              Dashboard
            </Link>
            <a
              href={GITHUB_APP_INSTALL_URL}
              className="footer-link"
              rel="noopener noreferrer"
            >
              Install GitHub App
            </a>
          </nav>
        </div>
      </footer>
    </>
  );
}
