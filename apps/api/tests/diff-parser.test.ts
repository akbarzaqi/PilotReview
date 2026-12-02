import { describe, expect, it } from "vitest";
import { isLineInDiff, parseValidDiffLines } from "../src/github/diff-parser.js";

describe("diff-parser", () => {
  it("tracks added and context lines while excluding deleted lines across multiple hunks", () => {
    const patch = [
      "@@ -10,5 +10,6 @@ function greet(name: string) {",
      " const a = 1;",
      "-const oldVal = 2;",
      "+const newVal = 2;",
      "+const extra = 3;",
      " return a + newVal;",
      " }",
      "@@ -40,4 +41,3 @@ function farewell() {",
      " const msg = 'bye';",
      "-console.log('debug');",
      "-console.log('more debug');",
      "+console.info(msg);",
      "\\ No newline at end of file",
    ].join("\n");

    const validLines = parseValidDiffLines(patch);

    // Hunk 1 starts at +10:
    // 10: context (" const a = 1;")
    // (deleted line does not increment)
    // 11: added ("+const newVal = 2;")
    // 12: added ("+const extra = 3;")
    // 13: context (" return a + newVal;")
    // 14: context (" }")
    // Hunk 2 starts at +41:
    // 41: context (" const msg = 'bye';")
    // (2 deleted lines do not increment)
    // 42: added ("+console.info(msg);")
    expect([...validLines].sort((a, b) => a - b)).toEqual([10, 11, 12, 13, 14, 41, 42]);

    expect(isLineInDiff(patch, 11)).toBe(true);
    expect(isLineInDiff(patch, 42)).toBe(true);
    expect(isLineInDiff(patch, 9)).toBe(false);
    expect(isLineInDiff(patch, 15)).toBe(false);
    expect(isLineInDiff(patch, 40)).toBe(false);
    expect(isLineInDiff(patch, 43)).toBe(false);
  });

  it("handles single-line hunks where count is omitted in @@ header", () => {
    const patch = ["@@ -1 +1 @@", "-old", "+new"].join("\n");
    expect([...parseValidDiffLines(patch)]).toEqual([1]);
    expect(isLineInDiff(patch, 1)).toBe(true);
    expect(isLineInDiff(patch, 2)).toBe(false);
  });

  it("returns false for undefined, empty, or non-positive/non-integer line numbers", () => {
    const patch = "@@ -1,1 +1,1 @@\n+const x = 1;";
    expect(isLineInDiff(undefined, 1)).toBe(false);
    expect(isLineInDiff("", 1)).toBe(false);
    expect(isLineInDiff(patch, 0)).toBe(false);
    expect(isLineInDiff(patch, -5)).toBe(false);
    expect(isLineInDiff(patch, 1.5)).toBe(false);
  });
});
