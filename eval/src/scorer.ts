import type { CommentCategory, FocusArea } from "@reviewpilot/shared";

export type EvalIssueCategory = FocusArea;

export interface EvalFixtureFile {
  filename: string;
  patch: string;
  content: string;
}

export interface ExpectedIssue {
  filePath: string;
  lineRange: [number, number];
  category: EvalIssueCategory;
  keywords: string[];
  description: string;
}

export interface EvalCase {
  id: string;
  title: string;
  type: "buggy" | "clean";
  files: EvalFixtureFile[];
  expectedIssues: ExpectedIssue[];
}

export interface PredictedComment {
  filePath: string;
  line: number;
  category: CommentCategory;
  body: string;
}

export interface CaseRunMetrics {
  latencyMs?: number;
  tokensUsed?: number;
}

export interface MatchedIssueRecord {
  expectedIndex: number;
  predictedIndex: number;
  filePath: string;
  category: EvalIssueCategory;
}

export interface CaseScoreResult {
  caseId: string;
  title: string;
  type: "buggy" | "clean";
  expectedCount: number;
  predictedCount: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  cleanPrFalsePositives: number;
  recall: number;
  precision: number;
  falsePositiveRate: number;
  latencyMs: number;
  tokensUsed: number;
  matches: MatchedIssueRecord[];
}

export interface EvalReportMetadata {
  runLabel: string;
  model: string;
  promptVersion: string;
  mode: "offline-baseline" | "live";
  timestamp?: string;
}

export interface CategoryMetrics {
  expected: number;
  matched: number;
  recall: number;
}

export interface EvalAggregateReport {
  metadata: Required<EvalReportMetadata>;
  totalCases: number;
  buggyCases: number;
  cleanCases: number;
  totalExpectedIssues: number;
  totalPredictedComments: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  recall: number;
  precision: number;
  falsePositiveRate: number;
  avgCommentsPerPr: number;
  avgLatencyMs: number;
  avgTokensUsed: number;
  cleanPrFalsePositives: number;
  cleanPrsWithFalsePositives: number;
  byCategory: Record<EvalIssueCategory, CategoryMetrics>;
  cases: CaseScoreResult[];
}

export const LINE_MATCH_TOLERANCE = 3;

function normalizeFilePath(filePath: string): string {
  return filePath.trim().replace(/^\.\/+/, "").replace(/^\/+/, "");
}

function isLineWithinTolerance(
  predictedLine: number,
  lineRange: [number, number],
  tolerance: number = LINE_MATCH_TOLERANCE,
): boolean {
  const [start, end] = lineRange;
  const minLine = Math.min(start, end) - tolerance;
  const maxLine = Math.max(start, end) + tolerance;
  return predictedLine >= minLine && predictedLine <= maxLine;
}

function matchesCategoryOrKeyword(
  predicted: PredictedComment,
  expected: ExpectedIssue,
): boolean {
  if (predicted.category === expected.category) {
    return true;
  }

  const normalizedBody = predicted.body.toLowerCase();
  return expected.keywords.some((keyword) => {
    const token = keyword.trim().toLowerCase();
    return token.length > 0 && normalizedBody.includes(token);
  });
}

function doesCommentMatchIssue(
  predicted: PredictedComment,
  expected: ExpectedIssue,
): boolean {
  if (normalizeFilePath(predicted.filePath) !== normalizeFilePath(expected.filePath)) {
    return false;
  }
  if (!isLineWithinTolerance(predicted.line, expected.lineRange)) {
    return false;
  }
  return matchesCategoryOrKeyword(predicted, expected);
}

/**
 * Scores a single PR evaluation case against its expected seeded issues.
 * Uses greedy 1-to-1 matching with ±3 line tolerance and category/keyword check.
 */
export function scoreCase(
  evalCase: EvalCase,
  predictedComments: readonly PredictedComment[],
  metrics: CaseRunMetrics = {},
): CaseScoreResult {
  const matchedPredictedIndices = new Set<number>();
  const matches: MatchedIssueRecord[] = [];

  for (let expectedIdx = 0; expectedIdx < evalCase.expectedIssues.length; expectedIdx += 1) {
    const expected = evalCase.expectedIssues[expectedIdx];
    if (!expected) {
      continue;
    }

    for (let predIdx = 0; predIdx < predictedComments.length; predIdx += 1) {
      if (matchedPredictedIndices.has(predIdx)) {
        continue;
      }
      const predicted = predictedComments[predIdx];
      if (!predicted) {
        continue;
      }

      if (doesCommentMatchIssue(predicted, expected)) {
        matchedPredictedIndices.add(predIdx);
        matches.push({
          expectedIndex: expectedIdx,
          predictedIndex: predIdx,
          filePath: expected.filePath,
          category: expected.category,
        });
        break;
      }
    }
  }

  const expectedCount = evalCase.expectedIssues.length;
  const predictedCount = predictedComments.length;
  const truePositives = matches.length;
  const falsePositives = predictedCount - truePositives;
  const falseNegatives = expectedCount - truePositives;
  const cleanPrFalsePositives = evalCase.type === "clean" ? predictedCount : 0;

  const recall = expectedCount > 0 ? truePositives / expectedCount : 1;
  const precision =
    predictedCount > 0
      ? truePositives / predictedCount
      : expectedCount === 0
        ? 1
        : 0;
  const falsePositiveRate = predictedCount > 0 ? falsePositives / predictedCount : 0;

  return {
    caseId: evalCase.id,
    title: evalCase.title,
    type: evalCase.type,
    expectedCount,
    predictedCount,
    truePositives,
    falsePositives,
    falseNegatives,
    cleanPrFalsePositives,
    recall,
    precision,
    falsePositiveRate,
    latencyMs: metrics.latencyMs ?? 0,
    tokensUsed: metrics.tokensUsed ?? 0,
    matches,
  };
}

/**
 * Aggregates individual PR case scores into an overall evaluation report.
 */
export function aggregateEvalReport(
  caseResults: readonly CaseScoreResult[],
  metadata: EvalReportMetadata,
  datasetCases?: readonly EvalCase[],
): EvalAggregateReport {
  const totalCases = caseResults.length;
  let buggyCases = 0;
  let cleanCases = 0;
  let totalExpectedIssues = 0;
  let totalPredictedComments = 0;
  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  let totalLatencyMs = 0;
  let totalTokensUsed = 0;
  let cleanPrFalsePositives = 0;
  let cleanPrsWithFalsePositives = 0;

  const byCategory: Record<EvalIssueCategory, CategoryMetrics> = {
    security: { expected: 0, matched: 0, recall: 1 },
    bug: { expected: 0, matched: 0, recall: 1 },
    performance: { expected: 0, matched: 0, recall: 1 },
    readability: { expected: 0, matched: 0, recall: 1 },
  };

  if (datasetCases) {
    for (const evalCase of datasetCases) {
      for (const issue of evalCase.expectedIssues) {
        byCategory[issue.category].expected += 1;
      }
    }
  }

  for (const result of caseResults) {
    if (result.type === "buggy") {
      buggyCases += 1;
    } else {
      cleanCases += 1;
      cleanPrFalsePositives += result.cleanPrFalsePositives;
      if (result.cleanPrFalsePositives > 0) {
        cleanPrsWithFalsePositives += 1;
      }
    }

    totalExpectedIssues += result.expectedCount;
    totalPredictedComments += result.predictedCount;
    truePositives += result.truePositives;
    falsePositives += result.falsePositives;
    falseNegatives += result.falseNegatives;
    totalLatencyMs += result.latencyMs;
    totalTokensUsed += result.tokensUsed;

    for (const match of result.matches) {
      byCategory[match.category].matched += 1;
    }
  }

  for (const cat of Object.keys(byCategory) as EvalIssueCategory[]) {
    const entry = byCategory[cat];
    entry.recall = entry.expected > 0 ? entry.matched / entry.expected : 1;
  }

  const recall = totalExpectedIssues > 0 ? truePositives / totalExpectedIssues : 1;
  const precision =
    totalPredictedComments > 0
      ? truePositives / totalPredictedComments
      : totalExpectedIssues === 0
        ? 1
        : 0;
  const falsePositiveRate =
    totalPredictedComments > 0 ? falsePositives / totalPredictedComments : 0;
  const avgCommentsPerPr = totalCases > 0 ? totalPredictedComments / totalCases : 0;
  const avgLatencyMs = totalCases > 0 ? totalLatencyMs / totalCases : 0;
  const avgTokensUsed = totalCases > 0 ? totalTokensUsed / totalCases : 0;

  return {
    metadata: {
      ...metadata,
      timestamp: metadata.timestamp ?? new Date().toISOString(),
    },
    totalCases,
    buggyCases,
    cleanCases,
    totalExpectedIssues,
    totalPredictedComments,
    truePositives,
    falsePositives,
    falseNegatives,
    recall,
    precision,
    falsePositiveRate,
    avgCommentsPerPr,
    avgLatencyMs,
    avgTokensUsed,
    cleanPrFalsePositives,
    cleanPrsWithFalsePositives,
    byCategory,
    cases: [...caseResults],
  };
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

/**
 * Formats one or more evaluation reports into a Markdown comparison table
 * suitable for `eval/reports/baseline.md` and `README.md`.
 */
export function formatEvalReportMarkdown(
  reportOrReports: EvalAggregateReport | readonly EvalAggregateReport[],
): string {
  const reports = Array.isArray(reportOrReports)
    ? reportOrReports
    : [reportOrReports];

  const lines: string[] = [
    "# PilotReview Agent Evaluation Report",
    "",
    "| Run | Model | Prompt | Mode | Recall | Precision | FPR | Clean-PR FPs | Avg Comments/PR | Avg Latency | Avg Tokens |",
    "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const report of reports) {
    lines.push(
      `| ${report.metadata.runLabel} | ${report.metadata.model} | ${report.metadata.promptVersion} | ${report.metadata.mode} | ${formatPercent(report.recall)} | ${formatPercent(report.precision)} | ${formatPercent(report.falsePositiveRate)} | ${report.cleanPrFalsePositives} (${report.cleanPrsWithFalsePositives}/${report.cleanCases}) | ${report.avgCommentsPerPr.toFixed(2)} | ${Math.round(report.avgLatencyMs)}ms | ${Math.round(report.avgTokensUsed)} |`,
    );
  }

  const primary = reports[0];
  if (primary) {
    lines.push(
      "",
      `Dataset: **${primary.totalCases} PRs** (${primary.buggyCases} seeded-issue PRs with ${primary.totalExpectedIssues} expected issues, ${primary.cleanCases} clean PRs).`,
      "",
      "## Category Breakdown (Primary Run)",
      "",
      "| Category | Matched / Expected | Recall |",
      "| --- | ---: | ---: |",
    );

    const categories: EvalIssueCategory[] = [
      "security",
      "bug",
      "performance",
      "readability",
    ];
    for (const category of categories) {
      const stats = primary.byCategory[category];
      lines.push(
        `| ${category} | ${stats.matched} / ${stats.expected} | ${formatPercent(stats.recall)} |`,
      );
    }

    lines.push(
      "",
      `_Generated at ${primary.metadata.timestamp}_`,
      "",
    );
  }

  return lines.join("\n");
}
