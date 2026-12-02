export function CommentPreview() {
  return (
    <section
      id="example"
      className="section-block"
      aria-labelledby="example-heading"
    >
      <div className="container">
        <div className="section-header">
          <h2 id="example-heading" className="section-title">
            What PilotReview posts on your pull request
          </h2>
          <p className="section-subtitle">
            One summary comment for the PR and targeted inline comments on the
            exact lines that matter. No repetitive style nitpicks unless you opt
            in.
          </p>
        </div>

        <article
          className="pr-frame"
          aria-label="Example GitHub pull request review from PilotReview"
        >
          <div className="pr-topbar">
            <div className="pr-title-group">
              <h3 className="pr-title">
                Add invoice export endpoint and webhook retry handler{" "}
                <span className="pr-number">#142</span>
              </h3>
              <div className="pr-meta">
                <span className="pr-status-pill">Open</span>
                <span>
                  <code className="pr-branch">feat/invoice-export</code> into{" "}
                  <code className="pr-branch">main</code>
                </span>
                <span>4 files changed &middot; 2 inline comments</span>
              </div>
            </div>
          </div>

          <div className="pr-body">
            {/* Concise PR Summary Comment */}
            <div className="bot-comment">
              <div className="bot-comment-header">
                <span className="bot-author">
                  <span>pilotreview</span>
                  <span className="bot-tag">bot</span>
                </span>
                <span>reviewed commit 8f3a19c in 34s</span>
              </div>
              <div className="bot-comment-body">
                <p>
                  <strong>PilotReview Summary:</strong> Reviewed 4 changed files
                  against your repository rules (focus:{" "}
                  <code className="inline-code">security</code>,{" "}
                  <code className="inline-code">bug</code>; strictness:{" "}
                  <code className="inline-code">standard</code>). Found 2
                  blocking issues before merge.
                </p>

                <ul className="summary-stats" aria-label="Severity breakdown">
                  <li className="severity-badge severity-security">
                    1 security
                  </li>
                  <li className="severity-badge severity-bug">1 bug</li>
                  <li className="severity-badge severity-neutral">
                    0 style (disabled)
                  </li>
                </ul>

                <div className="scope-note">
                  <strong>Scope note:</strong> Skipped{" "}
                  <code className="inline-code">pnpm-lock.yaml</code> (lockfile)
                  and <code className="inline-code">tests/fixtures/</code>{" "}
                  (ignored path). Full diff within 500-line budget; no
                  truncation needed.
                </div>
              </div>
            </div>

            {/* Grounded Inline Code Comments */}
            <div className="diff-stack">
              {/* Inline Comment 1: Security */}
              <div className="diff-file">
                <div className="diff-file-header">
                  <span className="diff-file-path">src/api/billing.ts</span>
                  <span className="diff-line-ref">Line 48</span>
                </div>

                <div
                  className="diff-scroll"
                  tabIndex={0}
                  aria-label="Code diff for src/api/billing.ts"
                >
                  <table className="diff-table">
                    <tbody>
                      <tr>
                        <td className="diff-gutter">46</td>
                        <td className="diff-code">
                          {"  const invoiceId = req.params.id;"}
                        </td>
                      </tr>
                      <tr className="diff-row-add">
                        <td className="diff-gutter">47</td>
                        <td className="diff-code">
                          {
                            "+ const result = await db.query(`SELECT * FROM invoices WHERE id = '${invoiceId}'`);"
                          }
                        </td>
                      </tr>
                      <tr className="diff-row-add">
                        <td className="diff-gutter">48</td>
                        <td className="diff-code">
                          {"+ return res.json(result.rows[0]);"}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="inline-thread">
                  <div className="inline-thread-meta">
                    <span className="bot-author">
                      <span>pilotreview</span>
                      <span className="bot-tag">bot</span>
                    </span>
                    <span className="severity-badge severity-security">
                      security
                    </span>
                    <span className="diff-line-ref">
                      src/api/billing.ts:47-48
                    </span>
                  </div>
                  <p className="inline-thread-text">
                    Two issues here: <code className="inline-code">invoiceId</code>{" "}
                    is interpolated directly into SQL (SQL injection), and the
                    query does not scope by{" "}
                    <code className="inline-code">req.user.orgId</code> (broken
                    object-level authorization). Checked{" "}
                    <code className="inline-code">src/middleware/auth.ts</code>—
                    <code className="inline-code">req.user.orgId</code> is
                    already attached by{" "}
                    <code className="inline-code">requireAuth</code>. Use a
                    parameterized query filtered by{" "}
                    <code className="inline-code">
                      WHERE id = $1 AND org_id = $2
                    </code>
                    .
                  </p>
                  <div className="inline-thread-footer">
                    <div
                      className="reaction-row"
                      aria-label="Developer reactions"
                    >
                      <span
                        className="reaction-chip reaction-chip-active"
                        aria-label="1 thumbs up reaction"
                      >
                        <span aria-hidden="true">👍</span> 1
                      </span>
                      <span
                        className="reaction-chip"
                        aria-label="0 thumbs down reactions"
                      >
                        <span aria-hidden="true">👎</span> 0
                      </span>
                    </div>
                    <span className="grounding-note">
                      Verified via read_file(src/middleware/auth.ts)
                    </span>
                  </div>
                </div>
              </div>

              {/* Inline Comment 2: Logic Bug */}
              <div className="diff-file">
                <div className="diff-file-header">
                  <span className="diff-file-path">
                    src/services/webhook.ts
                  </span>
                  <span className="diff-line-ref">Line 92</span>
                </div>

                <div
                  className="diff-scroll"
                  tabIndex={0}
                  aria-label="Code diff for src/services/webhook.ts"
                >
                  <table className="diff-table">
                    <tbody>
                      <tr className="diff-row-del">
                        <td className="diff-gutter">91</td>
                        <td className="diff-code">
                          {"- if (attempt <= maxRetries) {"}
                        </td>
                      </tr>
                      <tr className="diff-row-add">
                        <td className="diff-gutter">91</td>
                        <td className="diff-code">
                          {"+ if (attempt < maxRetries) {"}
                        </td>
                      </tr>
                      <tr className="diff-row-add">
                        <td className="diff-gutter">92</td>
                        <td className="diff-code">
                          {
                            "+   await scheduleRetry(event, attempt * 1000);"
                          }
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="inline-thread">
                  <div className="inline-thread-meta">
                    <span className="bot-author">
                      <span>pilotreview</span>
                      <span className="bot-tag">bot</span>
                    </span>
                    <span className="severity-badge severity-bug">bug</span>
                    <span className="diff-line-ref">
                      src/services/webhook.ts:92
                    </span>
                  </div>
                  <p className="inline-thread-text">
                    <code className="inline-code">attempt</code> starts at{" "}
                    <code className="inline-code">0</code> in{" "}
                    <code className="inline-code">enqueueWebhook</code> (line
                    34), so <code className="inline-code">attempt * 1000</code>{" "}
                    schedules the first retry with a{" "}
                    <code className="inline-code">0ms</code> delay and triggers
                    an immediate duplicate delivery. Use{" "}
                    <code className="inline-code">(attempt + 1) * 1000</code> or
                    exponential backoff.
                  </p>
                  <div className="inline-thread-footer">
                    <div
                      className="reaction-row"
                      aria-label="Developer reactions"
                    >
                      <span
                        className="reaction-chip reaction-chip-active"
                        aria-label="1 thumbs up reaction"
                      >
                        <span aria-hidden="true">👍</span> 1
                      </span>
                      <span
                        className="reaction-chip"
                        aria-label="0 thumbs down reactions"
                      >
                        <span aria-hidden="true">👎</span> 0
                      </span>
                    </div>
                    <span className="grounding-note">
                      Verified via read_file(src/services/webhook.ts)
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </article>
      </div>
    </section>
  );
}
