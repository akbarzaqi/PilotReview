import { describe, expect, it } from "vitest";
import {
  DEFAULT_AGENT_LIMITS,
  DEFAULT_REPO_SETTINGS,
  repoSettingsSchema,
} from "../src/index.js";

describe("shared schemas", () => {
  it("parses default repo settings", () => {
    const parsed = repoSettingsSchema.parse({});
    expect(parsed).toEqual(DEFAULT_REPO_SETTINGS);
  });

  it("rejects empty focusAreas", () => {
    const result = repoSettingsSchema.safeParse({ focusAreas: [] });
    expect(result.success).toBe(false);
  });

  it("exposes PRD guardrail defaults", () => {
    expect(DEFAULT_AGENT_LIMITS.maxCommentsPerPr).toBe(8);
  });
});
