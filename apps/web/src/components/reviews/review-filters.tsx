"use client";

import type { RepositoryDto, ReviewStatus } from "@reviewpilot/shared";

export interface ReviewFilterState {
  repoId: string;
  status: ReviewStatus | "all";
  from: string;
  to: string;
}

interface ReviewFiltersProps {
  repositories: RepositoryDto[];
  value: ReviewFilterState;
  onChange: (next: ReviewFilterState) => void;
  onReset: () => void;
  disabled?: boolean;
}

const STATUS_OPTIONS: Array<{ value: ReviewStatus | "all"; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "queued", label: "Queued" },
  { value: "running", label: "Running" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "skipped", label: "Skipped" },
];

export function ReviewFilters({
  repositories,
  value,
  onChange,
  onReset,
  disabled = false,
}: ReviewFiltersProps) {
  const hasActiveFilters =
    value.repoId !== "" ||
    value.status !== "all" ||
    value.from !== "" ||
    value.to !== "";

  return (
    <section
      className="dash-panel filters-bar"
      aria-label="Filter pull request reviews"
    >
      <div className="filters-grid">
        <div className="field-group">
          <label htmlFor="filter-repo" className="field-label">
            Repository
          </label>
          <select
            id="filter-repo"
            className="field-control"
            value={value.repoId}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, repoId: event.target.value })
            }
          >
            <option value="">All repositories</option>
            {repositories.map((repo) => (
              <option key={repo.id} value={repo.id}>
                {repo.fullName}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="filter-status" className="field-label">
            Status
          </label>
          <select
            id="filter-status"
            className="field-control"
            value={value.status}
            disabled={disabled}
            onChange={(event) =>
              onChange({
                ...value,
                status: event.target.value as ReviewStatus | "all",
              })
            }
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="filter-from" className="field-label">
            From date
          </label>
          <input
            id="filter-from"
            type="date"
            className="field-control"
            value={value.from}
            max={value.to || undefined}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, from: event.target.value })
            }
          />
        </div>

        <div className="field-group">
          <label htmlFor="filter-to" className="field-label">
            To date
          </label>
          <input
            id="filter-to"
            type="date"
            className="field-control"
            value={value.to}
            min={value.from || undefined}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, to: event.target.value })}
          />
        </div>

        <div className="field-group">
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={onReset}
            disabled={disabled || !hasActiveFilters}
          >
            Reset
          </button>
        </div>
      </div>
    </section>
  );
}
