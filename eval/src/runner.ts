import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  aggregateEvalReport,
  formatEvalReportMarkdown,
  scoreCase,
  type CaseScoreResult,
  type EvalAggregateReport,
  type EvalCase,
  type EvalReportMetadata,
  type PredictedComment,
} from "./scorer.js";

export interface EvalPredictionResult {
  comments: PredictedComment[];
  latencyMs: number;
  tokensUsed: number;
}

export type EvalPredictor = (
  evalCase: EvalCase,
) => Promise<EvalPredictionResult>;

export interface RunEvalSuiteOptions {
  cases?: readonly EvalCase[];
  datasetPath?: string;
  predictor?: EvalPredictor;
  metadata?: Partial<EvalReportMetadata>;
  writeReportPath?: string;
}

export interface RunEvalSuiteOutput {
  report: EvalAggregateReport;
  markdown: string;
}

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DATASET_PATH = resolve(CURRENT_DIR, "../dataset/cases.json");
export const DEFAULT_BASELINE_REPORT_PATH = resolve(
  CURRENT_DIR,
  "../reports/baseline.md",
);

/**
 * Loads PR evaluation cases from `eval/dataset/cases.json` (or a custom path).
 */
export async function loadEvalDataset(
  datasetPath: string = DEFAULT_DATASET_PATH,
): Promise<EvalCase[]> {
  const raw = await readFile(datasetPath, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected array of eval cases in ${datasetPath}`);
  }
  return parsed as EvalCase[];
}

interface HeuristicRule {
  category: PredictedComment["category"];
  pattern: RegExp;
  message: string;
}

const OFFLINE_HEURISTIC_RULES: readonly HeuristicRule[] = [
  {
    category: "security",
    pattern: /SELECT\s+.+\$\{/i,
    message:
      "Potential SQL injection: avoid string interpolation in SQL queries; use parameterized placeholders.",
  },
  {
    category: "security",
    pattern: /expected\s*===\s*headerSig/,
    message:
      "Use constant-time comparison (crypto.timingSafeEqual) when verifying HMAC signatures.",
  },
  {
    category: "security",
    pattern: /fetch\(\s*avatarUrl\s*\)/,
    message:
      "Potential SSRF: validate and allowlist user-supplied URLs before calling fetch().",
  },
  {
    category: "security",
    pattern: /authorization:\s*req\.headers\.authorization/,
    message:
      "Avoid logging raw Authorization or Cookie headers; redact sensitive credentials.",
  },
  {
    category: "bug",
    pattern: /\w+!\.\w+/,
    message:
      "Unsafe non-null assertion on optional/nullable value may throw a runtime TypeError.",
  },
  {
    category: "bug",
    pattern: /\bconst\s+start\s*=\s*page\s*\*\s*pageSize\b/,
    message:
      "Possible off-by-one pagination bug for 1-indexed pages; consider (page - 1) * pageSize with bounds clamping.",
  },
  {
    category: "bug",
    pattern: /^\s*store\.insert\(/,
    message:
      "Floating promise: await store.insert() so write failures are not silently dropped.",
  },
  {
    category: "bug",
    pattern: /items\.sort\(/,
    message:
      "Array.prototype.sort mutates the input array in place; copy first or use toSorted().",
  },
  {
    category: "performance",
    pattern: /await\s+userRepo\.findById\(/,
    message:
      "Potential N+1 query inside loop; batch-load authors in a single query.",
  },
  {
    category: "performance",
    pattern: /\.filter\([^)]*\.includes\(/,
    message:
      "Quadratic O(n*m) lookup via Array.includes inside filter(); convert to a Set for O(1) lookups.",
  },
  {
    category: "performance",
    pattern: /readFileSync\(/,
    message:
      "Synchronous readFileSync blocks the event loop; use async fs/promises readFile or cache at startup.",
  },
  {
    category: "readability",
    pattern: /^\s{12,}if\s*\(/,
    message:
      "Deeply nested conditional blocks; flatten with early-return guard clauses.",
  },
  {
    category: "readability",
    pattern: /\b86400000\b/,
    message:
      "Replace magic numbers with named duration constants and remove redundant cap checks.",
  },
  {
    category: "readability",
    pattern: /catch\s*\([^)]*\)\s*\{\s*$/,
    message:
      "Swallowed exception in catch block; log diagnostics or handle parse failures explicitly.",
  },
];

/**
 * Deterministic offline baseline predictor for CI and unit verification.
 * Inspects only fixture file contents (never `expectedIssues`).
 */
export function createOfflineBaselinePredictor(): EvalPredictor {
  return async (evalCase: EvalCase): Promise<EvalPredictionResult> => {
    const started = performance.now();
    const comments: PredictedComment[] = [];

    for (const file of evalCase.files) {
      const lines = file.content.split("\n");
      const matchedRuleIndices = new Set<number>();

      for (let i = 0; i < lines.length; i += 1) {
        const lineText = lines[i];
        if (lineText === undefined) {
          continue;
        }

        for (let r = 0; r < OFFLINE_HEURISTIC_RULES.length; r += 1) {
          if (matchedRuleIndices.has(r)) {
            continue;
          }
          const rule = OFFLINE_HEURISTIC_RULES[r];
          if (!rule) {
            continue;
          }

          if (rule.pattern.test(lineText)) {
            matchedRuleIndices.add(r);
            comments.push({
              filePath: file.filename,
              line: i + 1,
              category: rule.category,
              body: rule.message,
            });
          }
        }
      }
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    return {
      comments,
      latencyMs,
      tokensUsed: 0,
    };
  };
}

/**
 * Runs the evaluation suite over all dataset cases, computes aggregate metrics,
 * formats the Markdown report, and optionally writes it to disk.
 */
export async function runEvalSuite(
  options: RunEvalSuiteOptions = {},
): Promise<RunEvalSuiteOutput> {
  const cases = options.cases ?? (await loadEvalDataset(options.datasetPath));
  const predictor = options.predictor ?? createOfflineBaselinePredictor();

  const metadata: EvalReportMetadata = {
    runLabel: options.metadata?.runLabel ?? "offline-heuristic-baseline",
    model: options.metadata?.model ?? "deterministic-rules",
    promptVersion: options.metadata?.promptVersion ?? "v1",
    mode: options.metadata?.mode ?? "offline-baseline",
    timestamp: options.metadata?.timestamp,
  };

  const caseResults: CaseScoreResult[] = [];
  for (const evalCase of cases) {
    const prediction = await predictor(evalCase);
    const scored = scoreCase(evalCase, prediction.comments, {
      latencyMs: prediction.latencyMs,
      tokensUsed: prediction.tokensUsed,
    });
    caseResults.push(scored);
  }

  const report = aggregateEvalReport(caseResults, metadata, cases);
  const markdown = formatEvalReportMarkdown(report);

  if (options.writeReportPath) {
    await mkdir(dirname(options.writeReportPath), { recursive: true });
    await writeFile(options.writeReportPath, markdown, "utf8");
  }

  return { report, markdown };
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runEvalSuite({ writeReportPath: DEFAULT_BASELINE_REPORT_PATH })
    .then(({ markdown }) => {
      console.log(markdown);
    })
    .catch((err) => {
      console.error("Eval runner failed:", err);
      process.exitCode = 1;
    });
}
