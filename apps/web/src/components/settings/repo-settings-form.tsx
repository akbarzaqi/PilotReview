"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import type {
  FocusArea,
  RepoSettingsInput,
  RepoSettingsResponse,
  StrictnessLevel,
} from "@reviewpilot/shared";
import { ApiError, updateRepoSettings } from "@/lib/api-client";

interface RepoSettingsFormProps {
  repoId: string;
  initialSettings: RepoSettingsInput;
  initialUpdatedAt: string | null;
  onSaved?: (response: RepoSettingsResponse) => void;
}

const MAX_CUSTOM_INSTRUCTIONS = 2000;
const MAX_IGNORED_PATHS = 50;
const MAX_PATH_LENGTH = 200;

const FOCUS_AREA_OPTIONS: Array<{
  value: FocusArea;
  label: string;
  description: string;
}> = [
  {
    value: "security",
    label: "Security",
    description:
      "Auth checks, injection risks, secret exposure, and unsafe deserialization.",
  },
  {
    value: "bug",
    label: "Bugs & correctness",
    description:
      "Logic defects, null/undefined dereferences, race conditions, and broken edge cases.",
  },
  {
    value: "performance",
    label: "Performance",
    description:
      "N+1 queries, unnecessary allocations, blocking I/O, and hot-path regressions.",
  },
  {
    value: "readability",
    label: "Readability & maintainability",
    description:
      "Confusing control flow, dead code, and unclear contracts that invite future bugs.",
  },
];

const STRICTNESS_OPTIONS: Array<{
  value: StrictnessLevel;
  label: string;
  description: string;
}> = [
  {
    value: "relaxed",
    label: "Relaxed",
    description:
      "Flags only high-confidence critical issues such as security vulnerabilities and clear runtime bugs.",
  },
  {
    value: "standard",
    label: "Standard",
    description:
      "Balanced review covering correctness, security, performance regressions, and maintainability.",
  },
  {
    value: "strict",
    label: "Strict",
    description:
      "Thorough review that also surfaces subtle edge cases, missing error handling, and defensive gaps.",
  },
];

function formatUpdatedAt(iso: string | null): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function RepoSettingsForm({
  repoId,
  initialSettings,
  initialUpdatedAt,
  onSaved,
}: RepoSettingsFormProps) {
  const [focusAreas, setFocusAreas] = useState<FocusArea[]>(
    initialSettings.focusAreas,
  );
  const [strictness, setStrictness] = useState<StrictnessLevel>(
    initialSettings.strictness,
  );
  const [allowStyleComments, setAllowStyleComments] = useState<boolean>(
    initialSettings.allowStyleComments,
  );
  const [customInstructions, setCustomInstructions] = useState<string>(
    initialSettings.customInstructions,
  );
  const [ignoredPaths, setIgnoredPaths] = useState<string[]>(
    initialSettings.ignoredPaths,
  );
  const [pathDraft, setPathDraft] = useState("");
  const [pathError, setPathError] = useState<string | null>(null);
  const [focusError, setFocusError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(initialUpdatedAt);
  const [status, setStatus] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  function toggleFocusArea(area: FocusArea) {
    setFocusAreas((prev) => {
      const next = prev.includes(area)
        ? prev.filter((item) => item !== area)
        : [...prev, area];
      if (next.length > 0) {
        setFocusError(null);
      }
      return next;
    });
    setStatus(null);
  }

  function addIgnoredPathsFromDraft() {
    const rawEntries = pathDraft
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);

    if (rawEntries.length === 0) {
      setPathError("Enter a glob pattern such as tests/** or docs/**.");
      return;
    }

    const tooLong = rawEntries.find((entry) => entry.length > MAX_PATH_LENGTH);
    if (tooLong) {
      setPathError(
        `Each path pattern must be ${MAX_PATH_LENGTH} characters or fewer.`,
      );
      return;
    }

    const next = [...ignoredPaths];
    for (const entry of rawEntries) {
      if (!next.includes(entry)) {
        next.push(entry);
      }
    }

    if (next.length > MAX_IGNORED_PATHS) {
      setPathError(`You can configure at most ${MAX_IGNORED_PATHS} ignored paths.`);
      return;
    }

    setIgnoredPaths(next);
    setPathDraft("");
    setPathError(null);
    setStatus(null);
  }

  function handlePathKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      addIgnoredPathsFromDraft();
    }
  }

  function removeIgnoredPath(pattern: string) {
    setIgnoredPaths((prev) => prev.filter((item) => item !== pattern));
    setPathError(null);
    setStatus(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus(null);

    if (focusAreas.length === 0) {
      setFocusError("Select at least one focus area before saving.");
      return;
    }

    if (customInstructions.length > MAX_CUSTOM_INSTRUCTIONS) {
      setStatus({
        kind: "error",
        text: `Custom instructions must be ${MAX_CUSTOM_INSTRUCTIONS} characters or fewer.`,
      });
      return;
    }

    const payload: RepoSettingsInput = {
      focusAreas,
      strictness,
      allowStyleComments,
      customInstructions,
      ignoredPaths,
    };

    setSaving(true);
    try {
      const response = await updateRepoSettings(repoId, payload);
      setFocusAreas(response.settings.focusAreas);
      setStrictness(response.settings.strictness);
      setAllowStyleComments(response.settings.allowStyleComments);
      setCustomInstructions(response.settings.customInstructions);
      setIgnoredPaths(response.settings.ignoredPaths);
      setUpdatedAt(response.updatedAt);
      setStatus({
        kind: "success",
        text: "Review settings saved. Changes take effect on the next pull request review.",
      });
      onSaved?.(response);
    } catch (error) {
      setStatus({
        kind: "error",
        text:
          error instanceof ApiError
            ? error.message
            : "Failed to save repository settings. Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  const remainingChars = MAX_CUSTOM_INSTRUCTIONS - customInstructions.length;
  const counterClass =
    remainingChars <= 0
      ? "char-counter char-counter-limit"
      : remainingChars <= 150
        ? "char-counter char-counter-warn"
        : "char-counter";

  const formattedUpdated = formatUpdatedAt(updatedAt);

  return (
    <form className="settings-form" onSubmit={handleSubmit} noValidate>
      {/* 1. Focus Areas */}
      <fieldset
        className="settings-fieldset"
        aria-describedby={focusError ? "focus-areas-error" : "focus-areas-desc"}
      >
        <legend className="settings-legend">Focus areas</legend>
        <p id="focus-areas-desc" className="settings-section-desc">
          Choose which categories PilotReview should evaluate on pull requests.
          At least one category must stay selected.
        </p>

        <div className="checkbox-grid">
          {FOCUS_AREA_OPTIONS.map((option) => {
            const checked = focusAreas.includes(option.value);
            return (
              <label
                key={option.value}
                className={`choice-card${checked ? " choice-card-selected" : ""}`}
              >
                <input
                  type="checkbox"
                  name="focusAreas"
                  value={option.value}
                  checked={checked}
                  disabled={saving}
                  onChange={() => toggleFocusArea(option.value)}
                />
                <span className="choice-card-text">
                  <span className="choice-card-title">{option.label}</span>
                  <span className="choice-card-desc">{option.description}</span>
                </span>
              </label>
            );
          })}
        </div>

        {focusError ? (
          <p
            id="focus-areas-error"
            className="field-error"
            role="alert"
            style={{ marginTop: "0.75rem" }}
          >
            {focusError}
          </p>
        ) : null}
      </fieldset>

      {/* 2. Strictness */}
      <fieldset className="settings-fieldset">
        <legend className="settings-legend">Review strictness</legend>
        <p className="settings-section-desc">
          Controls how aggressively PilotReview filters borderline findings
          before posting inline comments.
        </p>

        <div className="radio-stack">
          {STRICTNESS_OPTIONS.map((option) => {
            const selected = strictness === option.value;
            return (
              <label
                key={option.value}
                className={`choice-card${selected ? " choice-card-selected" : ""}`}
              >
                <input
                  type="radio"
                  name="strictness"
                  value={option.value}
                  checked={selected}
                  disabled={saving}
                  onChange={() => {
                    setStrictness(option.value);
                    setStatus(null);
                  }}
                />
                <span className="choice-card-text">
                  <span className="choice-card-title">{option.label}</span>
                  <span className="choice-card-desc">{option.description}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* 3. Style Comments Toggle */}
      <fieldset className="settings-fieldset">
        <legend className="settings-legend">Style comments</legend>
        <label
          className={`choice-card${allowStyleComments ? " choice-card-selected" : ""}`}
        >
          <input
            type="checkbox"
            name="allowStyleComments"
            checked={allowStyleComments}
            disabled={saving}
            onChange={(event) => {
              setAllowStyleComments(event.target.checked);
              setStatus(null);
            }}
          />
          <span className="choice-card-text">
            <span className="choice-card-title">Allow style comments</span>
            <span className="choice-card-desc">
              Disabled by default so linters and formatters handle formatting.
              Enable this only if you want PilotReview to comment on naming or
              stylistic conventions.
            </span>
          </span>
        </label>
      </fieldset>

      {/* 4. Custom Instructions */}
      <fieldset className="settings-fieldset">
        <legend className="settings-legend">Custom instructions</legend>
        <div className="field-group">
          <label htmlFor="custom-instructions" className="field-label">
            Repository-specific guidance for the reviewer
          </label>
          <textarea
            id="custom-instructions"
            className="field-control field-textarea"
            value={customInstructions}
            maxLength={MAX_CUSTOM_INSTRUCTIONS}
            disabled={saving}
            placeholder="Example: Flag raw SQL string concatenation, require idempotency keys on payment endpoints, and ignore legacy v1 adapters."
            aria-describedby="custom-instructions-hint custom-instructions-count"
            onChange={(event) => {
              setCustomInstructions(event.target.value);
              setStatus(null);
            }}
          />
          <div className="textarea-footer">
            <p id="custom-instructions-hint" className="field-hint">
              Injected directly into the agent system prompt for this repository.
            </p>
            <span
              id="custom-instructions-count"
              className={counterClass}
              aria-live="polite"
            >
              {customInstructions.length} / {MAX_CUSTOM_INSTRUCTIONS}
            </span>
          </div>
        </div>
      </fieldset>

      {/* 5. Ignored Paths */}
      <fieldset className="settings-fieldset">
        <legend className="settings-legend">Ignored paths</legend>
        <p className="settings-section-desc">
          Add glob patterns for files or folders PilotReview should skip (for
          example <code className="inline-code">tests/**</code> or{" "}
          <code className="inline-code">docs/**</code>). Lockfiles and binary
          files are always skipped automatically.
        </p>

        <div className="field-group">
          <label htmlFor="ignored-path-input" className="field-label">
            Add glob pattern
          </label>
          <div className="path-add-row">
            <input
              id="ignored-path-input"
              type="text"
              className="field-control"
              value={pathDraft}
              disabled={saving || ignoredPaths.length >= MAX_IGNORED_PATHS}
              placeholder="tests/**, docs/**, generated/*.ts"
              aria-describedby={pathError ? "ignored-path-error" : undefined}
              aria-invalid={pathError ? "true" : undefined}
              onChange={(event) => {
                setPathDraft(event.target.value);
                if (pathError) {
                  setPathError(null);
                }
              }}
              onKeyDown={handlePathKeyDown}
            />
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={addIgnoredPathsFromDraft}
              disabled={saving || ignoredPaths.length >= MAX_IGNORED_PATHS}
            >
              Add pattern
            </button>
          </div>

          {pathError ? (
            <p id="ignored-path-error" className="field-error" role="alert">
              {pathError}
            </p>
          ) : null}

          {ignoredPaths.length > 0 ? (
            <ul className="path-tag-list" aria-label="Configured ignored paths">
              {ignoredPaths.map((pattern) => (
                <li key={pattern} className="path-tag">
                  <span>{pattern}</span>
                  <button
                    type="button"
                    className="path-tag-remove"
                    aria-label={`Remove ignored path pattern ${pattern}`}
                    disabled={saving}
                    onClick={() => removeIgnoredPath(pattern)}
                  >
                    &times;
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="field-hint" style={{ marginTop: "0.375rem" }}>
              No custom ignored paths configured.
            </p>
          )}
        </div>
      </fieldset>

      {/* Submit & Live Status */}
      <div className="form-actions-bar">
        <button
          type="submit"
          className="btn btn-primary"
          disabled={saving || focusAreas.length === 0}
          aria-busy={saving}
        >
          {saving ? "Saving settings..." : "Save settings"}
        </button>

        {formattedUpdated ? (
          <span className="field-hint">Last saved {formattedUpdated}</span>
        ) : null}
      </div>

      <div aria-live="polite" aria-atomic="true">
        {status ? (
          <div
            className={`notice-banner ${
              status.kind === "error"
                ? "notice-banner-error"
                : "notice-banner-success"
            }`}
            role={status.kind === "error" ? "alert" : "status"}
          >
            {status.text}
          </div>
        ) : null}
      </div>
    </form>
  );
}
