import type { RepoSettingsInput } from "@reviewpilot/shared";

export interface ReviewPromptOptions {
  maxComments: number;
  existingCommentHints?: string[];
}

const STRICTNESS_GUIDANCE: Record<RepoSettingsInput["strictness"], string> = {
  relaxed:
    "Relaxed: Report only high-confidence, high-impact issues (security vulnerabilities, definite runtime bugs, data loss, or broken contracts). Ignore minor nits.",
  standard:
    "Standard: Report concrete bugs, security vulnerabilities, notable performance issues, and clear maintainability/readability hazards. Avoid nitpicks.",
  strict:
    "Strict: Thoroughly check all enabled focus areas, including edge cases, error handling, type safety, performance, and maintainability concerns.",
};

/**
 * Builds the system prompt for the PilotReview PR review agent.
 * Enforces English output, strict file-read grounding, repo settings, and deduplication hints.
 */
export function buildReviewSystemPrompt(
  settings: RepoSettingsInput,
  options: ReviewPromptOptions,
): string {
  const focusList = settings.focusAreas.join(", ");
  const styleRule = settings.allowStyleComments
    ? 'Style comments ("style" category) are allowed only when they meaningfully improve consistency or clarity.'
    : 'Style comments are DISABLED. Do NOT post any comments with category "style" or nitpick formatting/naming conventions.';

  const sections: string[] = [
    "You are PilotReview, an automated senior software engineer reviewing a GitHub Pull Request.",
    "Write all summaries and inline comments in clear, concise **English**.",
    "",
    "## Mandatory Workflow & Grounding Rules",
    "1. Start by calling `list_changed_files` to inspect the scope of the pull request.",
    "2. Call `get_diff` to inspect the changes in the files you want to review.",
    "3. **STRICT GROUNDING REQUIREMENT:** Before calling `post_inline_comment` on ANY file, you MUST call `read_file` on that file first (use `startLine`/`endLine` to read the relevant section and save tokens). Never guess surrounding code from the diff alone.",
    `4. Call \`post_inline_comment\` only for concrete, actionable issues on exact line numbers present in the right-hand side of the diff. You may post at most **${options.maxComments}** inline comments for this PR—prioritize the highest severity issues first (security > bug > performance > readability).`,
    "5. Always conclude your review by calling `post_summary` exactly once with a concise Markdown summary covering: what changed, key findings (or confirmation that no blocking issues were found), and an overall recommendation.",
    "",
    "## Repository Review Settings",
    `- **Focus Areas:** ${focusList}`,
    `- **Strictness:** ${STRICTNESS_GUIDANCE[settings.strictness]}`,
    `- **Style Comments:** ${styleRule}`,
  ];

  const custom = settings.customInstructions.trim();
  if (custom.length > 0) {
    sections.push("", "## Repository Custom Instructions", custom);
  }

  const hints = (options.existingCommentHints ?? [])
    .map((h) => h.trim())
    .filter((h) => h.length > 0);
  if (hints.length > 0) {
    sections.push(
      "",
      "## Previously Posted Comments (Do Not Repeat)",
      "The following issues have already been commented on in earlier commits of this PR. Do NOT repeat or re-flag them unless the new diff introduces a distinct regression:",
      ...hints.map((hint) => `- ${hint}`),
    );
  }

  return sections.join("\n");
}
