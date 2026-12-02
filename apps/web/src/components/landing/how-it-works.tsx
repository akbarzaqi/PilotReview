export function HowItWorks() {
  return (
    <section
      id="how-it-works"
      className="section-block"
      aria-labelledby="how-it-works-heading"
    >
      <div className="container">
        <div className="section-header">
          <h2 id="how-it-works-heading" className="section-title">
            How it works
          </h2>
          <p className="section-subtitle">
            Keep your workflow inside GitHub. Use the web dashboard only when
            you want to tune rules or measure comment quality.
          </p>
        </div>

        <ol className="steps-grid">
          <li className="step-item">
            <span className="step-num" aria-hidden="true">
              01
            </span>
            <h3 className="step-title">Install GitHub App &amp; pick repos</h3>
            <p className="step-desc">
              Authorize PilotReview on all repositories or select individual
              repos. Permissions are scoped to reading code and posting pull
              request reviews.
            </p>
            <p className="step-detail">
              Webhook events: opened, synchronize, reopened
            </p>
          </li>

          <li className="step-item">
            <span className="step-num" aria-hidden="true">
              02
            </span>
            <h3 className="step-title">Configure review rules per repo</h3>
            <p className="step-desc">
              Choose focus areas (security, bugs, performance, readability),
              set strictness, toggle style comments, add custom instructions,
              and ignore generated or test paths.
            </p>
            <p className="step-detail">
              Loaded fresh at the start of every review run
            </p>
          </li>

          <li className="step-item">
            <span className="step-num" aria-hidden="true">
              03
            </span>
            <h3 className="step-title">
              Open a PR &amp; track comment quality
            </h3>
            <p className="step-desc">
              PilotReview posts one summary and up to 8 grounded inline
              comments. React with thumbs up/down or resolve threads—acceptance
              rates and trends appear in your dashboard.
            </p>
            <p className="step-detail">
              Tracks reactions, resolutions, and follow-up edits
            </p>
          </li>
        </ol>
      </div>
    </section>
  );
}
