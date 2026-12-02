"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { RepoSettingsResponse } from "@reviewpilot/shared";
import {
  ApiError,
  fetchRepoSettings,
  getGitHubLoginUrl,
} from "@/lib/api-client";
import { RepoSettingsForm } from "@/components/settings/repo-settings-form";

export default function RepoSettingsPage() {
  const params = useParams<{ id: string }>();
  const repoId = typeof params?.id === "string" ? params.id : "";

  const [data, setData] = useState<RepoSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);

  const loadSettings = useCallback(async () => {
    if (!repoId) {
      setError(new ApiError(404, "Repository ID is missing."));
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await fetchRepoSettings(repoId);
      setData(response);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err
          : new ApiError(500, "Failed to load repository review settings."),
      );
    } finally {
      setLoading(false);
    }
  }, [repoId]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  return (
    <>
      <Link href="/dashboard/repositories" className="dash-breadcrumb">
        &larr; Back to repositories
      </Link>

      {loading ? (
        <div
          className="dash-panel skeleton-stack"
          aria-busy="true"
          aria-live="polite"
        >
          <p className="sr-only">Loading repository settings...</p>
          <div className="skeleton-row" />
          <div className="skeleton-row" />
          <div className="skeleton-row" />
        </div>
      ) : error?.isUnauthorized ? (
        <section className="state-panel" aria-label="Authentication required">
          <h1 className="state-panel-title">Sign in to edit review settings</h1>
          <p className="state-panel-body">
            Sign in with GitHub to view and update per-repository review rules.
          </p>
          <div className="state-panel-actions">
            <a
              href={getGitHubLoginUrl(
                `/dashboard/repositories/${repoId}/settings`,
              )}
              className="btn btn-primary"
            >
              Sign in with GitHub
            </a>
          </div>
        </section>
      ) : error ? (
        <section className="state-panel" role="alert">
          <h1 className="state-panel-title">
            {error.isNotFound
              ? "Repository not found"
              : error.isForbidden
                ? "Access denied"
                : error.isOffline
                  ? "Unable to reach PilotReview API"
                  : "Could not load repository settings"}
          </h1>
          <p className="state-panel-body">{error.message}</p>
          <div className="state-panel-actions">
            <button
              type="button"
              className="btn btn-primary btn-compact"
              onClick={() => void loadSettings()}
            >
              Retry
            </button>
            <Link
              href="/dashboard/repositories"
              className="btn btn-secondary btn-compact"
            >
              Return to repositories
            </Link>
          </div>
        </section>
      ) : data ? (
        <>
          <header className="dash-page-header">
            <div className="dash-page-heading">
              <p className="review-repo-name" style={{ margin: "0 0 0.25rem" }}>
                {data.repoFullName}
              </p>
              <h1 className="dash-page-title">Review Settings</h1>
              <p className="dash-page-subtitle">
                Customize focus areas, strictness, custom prompt instructions,
                and ignored paths for pull requests opened on this repository.
              </p>
            </div>
          </header>

          <RepoSettingsForm
            repoId={data.repoId}
            initialSettings={data.settings}
            initialUpdatedAt={data.updatedAt}
            onSaved={(updated) => setData(updated)}
          />
        </>
      ) : null}
    </>
  );
}
