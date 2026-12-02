export const EVAL_HARNESS_VERSION = "0.1.0";

export {
  LINE_MATCH_TOLERANCE,
  aggregateEvalReport,
  formatEvalReportMarkdown,
  scoreCase,
  type CaseRunMetrics,
  type CaseScoreResult,
  type CategoryMetrics,
  type EvalAggregateReport,
  type EvalCase,
  type EvalFixtureFile,
  type EvalIssueCategory,
  type EvalReportMetadata,
  type ExpectedIssue,
  type MatchedIssueRecord,
  type PredictedComment,
} from "./scorer.js";

export {
  DEFAULT_BASELINE_REPORT_PATH,
  DEFAULT_DATASET_PATH,
  createOfflineBaselinePredictor,
  loadEvalDataset,
  runEvalSuite,
  type EvalPredictionResult,
  type EvalPredictor,
  type RunEvalSuiteOptions,
  type RunEvalSuiteOutput,
} from "./runner.js";
