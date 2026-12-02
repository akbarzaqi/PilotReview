import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  aggregateEvalReport,
  formatEvalReportMarkdown,
  loadEvalDataset,
  runEvalSuite,
  scoreCase,
  type EvalCase,
  type PredictedComment,
} from "../src/index.js";

const VALID_CATEGORIES = new Set(["security", "bug", "performance", "readability"]);

describe("eval dataset integrity", () => {
  it("contains at least 20 realistic PR cases with both buggy and clean PRs", async () => {
    const cases = await loadEvalDataset();

    expect(cases.length).toBeGreaterThanOrEqual(20);

    const buggyCases = cases.filter((c) => c.type === "buggy");
    const cleanCases = cases.filter((c) => c.type === "clean");

    expect(buggyCases.length).toBeGreaterThanOrEqual(14);
    expect(cleanCases.length).toBeGreaterThanOrEqual(6);

    const seenIds = new Set<string>();
    const coveredCategories = new Set<string>();

    for (const item of cases) {
      expect(item.id.trim().length).toBeGreaterThan(0);
      expect(seenIds.has(item.id)).toBe(false);
      seenIds.add(item.id);

      expect(item.title.trim().length).toBeGreaterThan(0);
      expect(item.files.length).toBeGreaterThan(0);

      for (const file of item.files) {
        expect(file.filename.trim().length).toBeGreaterThan(0);
        expect(file.patch.trim().length).toBeGreaterThan(0);
        expect(file.content.trim().length).toBeGreaterThan(0);
      }

      if (item.type === "clean") {
        expect(item.expectedIssues).toHaveLength(0);
      } else {
        expect(item.expectedIssues.length).toBeGreaterThan(0);
        for (const issue of item.expectedIssues) {
          expect(VALID_CATEGORIES.has(issue.category)).toBe(true);
          coveredCategories.add(issue.category);
          expect(issue.lineRange).toHaveLength(2);
          const [start, end] = issue.lineRange;
          expect(start).toBeGreaterThanOrEqual(1);
          expect(end).toBeGreaterThanOrEqual(start);
          expect(issue.keywords.length).toBeGreaterThan(0);
          expect(issue.description.trim().length).toBeGreaterThan(0);
        }
      }
    }

    expect(coveredCategories).toEqual(VALID_CATEGORIES);
  });
});

describe("scoreCase", () => {
  const sampleBuggyCase: EvalCase = {
    id: "sample-buggy",
    title: "Sample PR with 2 seeded issues",
    type: "buggy",
    files: [
      {
        filename: "src/app.ts",
        patch: "@@ -1,2 +1,10 @@\n+line",
        content: "const a = 1;\n",
      },
    ],
    expectedIssues: [
      {
        filePath: "src/app.ts",
        lineRange: [10, 12],
        category: "security",
        keywords: ["sql", "injection"],
        description: "SQL injection",
      },
      {
        filePath: "src/app.ts",
        lineRange: [25, 25],
        category: "performance",
        keywords: ["n+1", "batch"],
        description: "N+1 query",
      },
    ],
  };

  it("matches within ±3 lines tolerance and computes recall, precision, and FPR", () => {
    const predicted: PredictedComment[] = [
      {
        filePath: "./src/app.ts",
        line: 15, // 12 + 3 = within ±3 tolerance
        category: "bug", // different category, but matches keyword "injection"
        body: "Avoid SQL injection by using bound parameters.",
      },
      {
        filePath: "src/app.ts",
        line: 30, // 25 + 5 = outside ±3 tolerance -> false positive
        category: "performance",
        body: "N+1 query in loop.",
      },
    ];

    const score = scoreCase(sampleBuggyCase, predicted, {
      latencyMs: 1200,
      tokensUsed: 1500,
    });

    expect(score.truePositives).toBe(1);
    expect(score.falsePositives).toBe(1);
    expect(score.falseNegatives).toBe(1);
    expect(score.recall).toBeCloseTo(0.5);
    expect(score.precision).toBeCloseTo(0.5);
    expect(score.falsePositiveRate).toBeCloseTo(0.5);
    expect(score.cleanPrFalsePositives).toBe(0);
    expect(score.latencyMs).toBe(1200);
    expect(score.tokensUsed).toBe(1500);
  });

  it("does not double-count multiple predicted comments against a single expected issue", () => {
    const predicted: PredictedComment[] = [
      {
        filePath: "src/app.ts",
        line: 10,
        category: "security",
        body: "SQL injection issue.",
      },
      {
        filePath: "src/app.ts",
        line: 11,
        category: "security",
        body: "Duplicate warning about SQL injection.",
      },
    ];

    const score = scoreCase(sampleBuggyCase, predicted);
    expect(score.truePositives).toBe(1);
    expect(score.falsePositives).toBe(1);
    expect(score.falseNegatives).toBe(1);
  });

  it("penalizes false positives on clean PRs", () => {
    const cleanCase: EvalCase = {
      id: "sample-clean",
      title: "Clean utility PR",
      type: "clean",
      files: [{ filename: "src/clean.ts", patch: "@@ -0,0 +1 @@\n+export const x = 1;", content: "export const x = 1;\n" }],
      expectedIssues: [],
    };

    const quietScore = scoreCase(cleanCase, []);
    expect(quietScore.cleanPrFalsePositives).toBe(0);
    expect(quietScore.falsePositives).toBe(0);
    expect(quietScore.precision).toBe(1);
    expect(quietScore.falsePositiveRate).toBe(0);

    const noisyScore = scoreCase(cleanCase, [
      {
        filePath: "src/clean.ts",
        line: 1,
        category: "style",
        body: "Consider renaming x.",
      },
      {
        filePath: "src/clean.ts",
        line: 1,
        category: "readability",
        body: "Add JSDoc.",
      },
    ]);
    expect(noisyScore.truePositives).toBe(0);
    expect(noisyScore.falsePositives).toBe(2);
    expect(noisyScore.cleanPrFalsePositives).toBe(2);
    expect(noisyScore.precision).toBe(0);
    expect(noisyScore.falsePositiveRate).toBe(1);
  });
});

describe("aggregateEvalReport & formatEvalReportMarkdown", () => {
  it("aggregates metrics across buggy and clean PRs and formats Markdown comparison table", () => {
    const buggyCase: EvalCase = {
      id: "b1",
      title: "Buggy PR",
      type: "buggy",
      files: [{ filename: "a.ts", patch: "+x", content: "x" }],
      expectedIssues: [
        {
          filePath: "a.ts",
          lineRange: [1, 1],
          category: "security",
          keywords: ["sql"],
          description: "sql",
        },
      ],
    };
    const cleanCase: EvalCase = {
      id: "c1",
      title: "Clean PR",
      type: "clean",
      files: [{ filename: "b.ts", patch: "+y", content: "y" }],
      expectedIssues: [],
    };

    const r1 = scoreCase(
      buggyCase,
      [{ filePath: "a.ts", line: 1, category: "security", body: "sql injection" }],
      { latencyMs: 1000, tokensUsed: 2000 },
    );
    const r2 = scoreCase(
      cleanCase,
      [{ filePath: "b.ts", line: 1, category: "style", body: "nit" }],
      { latencyMs: 500, tokensUsed: 1000 },
    );

    const report = aggregateEvalReport(
      [r1, r2],
      {
        runLabel: "prompt-v1",
        model: "gpt-4o-mini",
        promptVersion: "v1",
        mode: "live",
        timestamp: "2026-01-01T00:00:00.000Z",
      },
      [buggyCase, cleanCase],
    );

    expect(report.totalCases).toBe(2);
    expect(report.buggyCases).toBe(1);
    expect(report.cleanCases).toBe(1);
    expect(report.recall).toBeCloseTo(1);
    expect(report.precision).toBeCloseTo(0.5);
    expect(report.falsePositiveRate).toBeCloseTo(0.5);
    expect(report.avgCommentsPerPr).toBeCloseTo(1);
    expect(report.avgLatencyMs).toBeCloseTo(750);
    expect(report.avgTokensUsed).toBeCloseTo(1500);
    expect(report.cleanPrFalsePositives).toBe(1);
    expect(report.cleanPrsWithFalsePositives).toBe(1);

    const md = formatEvalReportMarkdown([report]);
    expect(md).toContain("# PilotReview Agent Evaluation Report");
    expect(md).toContain("| prompt-v1 | gpt-4o-mini | v1 | live | 100.0% | 50.0% | 50.0% | 1 (1/1) | 1.00 | 750ms | 1500 |");
    expect(md).toContain("| security | 1 / 1 | 100.0% |");
  });
});

describe("runEvalSuite offline baseline", () => {
  it("runs deterministically over the dataset and writes a Markdown report", async () => {
    const outPath = join(tmpdir(), `reviewpilot-eval-test-${Date.now()}.md`);
    try {
      const { report, markdown } = await runEvalSuite({
        writeReportPath: outPath,
      });

      expect(report.totalCases).toBe(20);
      expect(report.buggyCases).toBe(14);
      expect(report.cleanCases).toBe(6);
      expect(report.recall).toBeGreaterThanOrEqual(0.8);
      expect(report.cleanPrFalsePositives).toBe(0);
      expect(markdown).toContain("offline-heuristic-baseline");

      const written = await readFile(outPath, "utf8");
      expect(written).toBe(markdown);
    } finally {
      await rm(outPath, { force: true });
    }
  });
});
