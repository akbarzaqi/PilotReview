const FAQ_ITEMS = [
  {
    question: "How is my source code handled and sent to the LLM?",
    answer:
      "Pull request diffs and any repository files the agent reads for context are sent exclusively to OpenAI to generate the review. Source code is never stored longer than needed to execute the review job, and PilotReview only persists review metadata, posted comments, and reaction metrics in its database.",
  },
  {
    question: "Does PilotReview work on private repositories?",
    answer:
      "Yes. You install PilotReview as a GitHub App and choose exactly which public or private repositories to grant access to. Access tokens are short-lived installation tokens scoped only to pull requests and repository contents—PilotReview cannot push commits, merge PRs, or access repositories you did not select.",
  },
  {
    question: "How does PilotReview avoid noisy or duplicate comments?",
    answer:
      "Three guardrails run on every review: the agent reads full surrounding files before flagging an issue, inline comments are hard-capped at 8 per pull request (with lockfiles and generated files skipped automatically), and subsequent commits on the same PR are deduplicated against previously posted comments.",
  },
  {
    question: "Can I delete my repository data and uninstall anytime?",
    answer:
      "Yes. You can delete a repository's stored review history, comments, and settings directly from the PilotReview dashboard, and uninstall the GitHub App at any time from your GitHub installation settings to immediately revoke all access.",
  },
];

export function Faq() {
  return (
    <section id="faq" className="section-block" aria-labelledby="faq-heading">
      <div className="container faq-layout">
        <div className="faq-intro">
          <h2 id="faq-heading" className="section-title">
            Privacy &amp; FAQ
          </h2>
          <p className="section-subtitle">
            Straight answers on code handling, repository permissions, and how
            the bot stays signal-heavy.
          </p>

          <div className="privacy-callout">
            <strong>Data handling guarantee:</strong> Code is transmitted only
            to OpenAI for active PR review processing and is never retained
            longer than needed.
          </div>
        </div>

        <div className="faq-list">
          {FAQ_ITEMS.map((item, index) => (
            <details
              key={item.question}
              className="faq-item"
              open={index === 0}
            >
              <summary className="faq-summary">
                <span>{item.question}</span>
                <svg
                  className="faq-chevron"
                  viewBox="0 0 20 20"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M5 7.5L10 12.5L15 7.5"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </summary>
              <div className="faq-answer">
                <p>{item.answer}</p>
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
