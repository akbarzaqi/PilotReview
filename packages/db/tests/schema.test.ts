import { getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  comments,
  feedback,
  repositories,
  reviews,
  settings,
  users,
} from "../src/schema.js";

describe("database schema", () => {
  it("defines all 6 PRD tables with expected names", () => {
    expect(getTableName(users)).toBe("users");
    expect(getTableName(repositories)).toBe("repositories");
    expect(getTableName(settings)).toBe("settings");
    expect(getTableName(reviews)).toBe("reviews");
    expect(getTableName(comments)).toBe("comments");
    expect(getTableName(feedback)).toBe("feedback");
  });
});
