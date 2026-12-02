"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { RepositoryDto } from "@reviewpilot/shared";
import {
  ApiError,
  GITHUB_APP_INSTALL_URL,
  GITHUB_APP_SETTINGS_URL,
  deleteRepository,
  fetchRepositories,
  getGitHubLoginUrl,
  syncRepositories,
} from "@/lib/api-client";

function formatInstallDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

export default function RepositoriesPage() {
  const [repositories, setRepositories] = useState<RepositoryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [confirmingRepoId, setConfirmingRepoId] = useState<string | null>(null);
  const [deletingRepoId, setDeletingRepoId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [actionMessage, setActionMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const loadRepositories = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const repos = await fetchRepositories();
      setRepositories(repos);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err
          : new ApiError(500, "Failed to load connected repositories."),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRepositories();
  }, [loadRepositories]);

  async function handleSyncFromGitHub() {
    setSyncing(true);
    setActionMessage(null);
    try {
      const repos = await syncRepositories();
      setRepositories(repos);
      setActionMessage({
        kind: "success",
        text:
          repos.length > 0
            ? `Synced ${repos.length} connected ${repos.length === 1 ? "repository" : "repositories"} from GitHub.`
            : "Sync completed. No repositories are currently granted to the GitHub App.",
      });
    } catch (err) {
      setActionMessage({
        kind: "error",
        text:
          err instanceof ApiError
            ? err.message
            : "Failed to sync repositories from GitHub.",
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleConfirmDelete(repo: RepositoryDto) {
    setDeletingRepoId(repo.id);
    setActionMessage(null);
    try {
      await deleteRepository(repo.id);
      setRepositories((prev) => prev.filter((item) => item.id !== repo.id));
      setConfirmingRepoId(null);
      setActionMessage({
        kind: "success",
        text: `Deleted all stored PilotReview data for ${repo.fullName}.`,
      });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : `Failed to delete data for ${repo.fullName}.`;
      setActionMessage({
        kind: "error",
        text: message,
      });
    } finally {
      setDeletingRepoId(null);
    }
  }

  return (
    <>
      <div className="dash-page-header">
        <div className="dash-page-heading">
          <h1 className="dash-page-title">Connected Repositories</h1>
          <p className="dash-page-subtitle">
            Configure per-repository review rules or remove stored PilotReview
            history for any repository connected to your GitHub account.
          </p>
        </div>

        <div className="dash-page-actions">
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={() => void handleSyncFromGitHub()}
            disabled={syncing || loading}
            aria-busy={syncing}
          >
            {syncing ? "Syncing..." : "Sync from GitHub"}
          </button>
          <a
            href={GITHUB_APP_INSTALL_URL}
            className="btn btn-primary btn-compact"
            target="_blank"
            rel="noopener noreferrer"
          >
            Add repositories on GitHub
          </a>
        </div>
      </div>

      <div aria-live="polite" aria-atomic="true">
        {actionMessage ? (
          <div
            className={`notice-banner ${
              actionMessage.kind === "error"
                ? "notice-banner-error"
                : "notice-banner-success"
            }`}
            style={{ marginBottom: "1.25rem" }}
            role={actionMessage.kind === "error" ? "alert" : "status"}
          >
            {actionMessage.text}
          </div>
        ) : null}
      </div>

      {loading ? (
        <div
          className="dash-panel skeleton-stack"
          aria-busy="true"
          aria-live="polite"
        >
          <p className="sr-only">Loading connected repositories...</p>
          <div className="skeleton-row" />
          <div className="skeleton-row" />
          <div className="skeleton-row" />
        </div>
      ) : error?.isUnauthorized ? (
        <section className="state-panel" aria-label="Authentication required">
          <h2 className="state-panel-title">Sign in to manage repositories</h2>
          <p className="state-panel-body">
            Sign in with GitHub to view repositories where the PilotReview
            GitHub App is installed, edit review rules, or delete stored data.
          </p>
          <div className="state-panel-actions">
            <a
              href={getGitHubLoginUrl("/dashboard/repositories")}
              className="btn btn-primary"
            >
              Sign in with GitHub
            </a>
          </div>
        </section>
      ) : error ? (
        <section className="state-panel" role="alert">
          <h2 className="state-panel-title">
            {error.isForbidden
              ? "Access restricted"
              : error.isOffline
                ? "Unable to reach PilotReview API"
                : "Could not load repositories"}
          </h2>
          <p className="state-panel-body">{error.message}</p>
          <div className="state-panel-actions">
            <button
              type="button"
              className="btn btn-primary btn-compact"
              onClick={() => void loadRepositories()}
            >
              Retry
            </button>
          </div>
        </section>
      ) : repositories.length === 0 ? (
        <section className="state-panel">
          <h2 className="state-panel-title">No repositories connected yet</h2>
          <p className="state-panel-body">
            Install the PilotReview GitHub App and select the public or private
            repositories you want reviewed automatically.
          </p>
          <div className="state-panel-actions">
            <a
              href={GITHUB_APP_INSTALL_URL}
              className="btn btn-primary"
              target="_blank"
              rel="noopener noreferrer"
            >
              Install GitHub App
            </a>
          </div>
        </section>
      ) : (
        <>
          <ul className="repo-list">
            {repositories.map((repo) => {
              const isConfirming = confirmingRepoId === repo.id;
              const isDeleting = deletingRepoId === repo.id;

              return (
                <li key={repo.id} className="repo-card">
                  <div className="repo-card-main">
                    <div className="repo-card-info">
                      <div className="repo-title-row">
                        <h2 className="repo-full-name">{repo.fullName}</h2>
                        <span
                          className={`privacy-badge${
                            repo.isPrivate ? " privacy-badge-private" : ""
                          }`}
                        >
                          {repo.isPrivate ? "Private" : "Public"}
                        </span>
                        {!repo.isActive ? (
                          <span className="status-badge status-skipped">
                            Inactive
                          </span>
                        ) : null}
                      </div>
                      <p className="repo-meta-line">
                        Installed{" "}
                        <time dateTime={repo.installedAt}>
                          {formatInstallDate(repo.installedAt)}
                        </time>
                      </p>
                    </div>

                    <div className="repo-card-actions">
                      <Link
                        href={`/dashboard/repositories/${encodeURIComponent(repo.id)}/settings`}
                        className="btn btn-secondary btn-compact"
                      >
                        Review settings
                      </Link>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-compact"
                        onClick={() =>
                          setConfirmingRepoId(isConfirming ? null : repo.id)
                        }
                        aria-expanded={isConfirming}
                        disabled={isDeleting}
                      >
                        Delete repo data
                      </button>
                    </div>
                  </div>

                  {isConfirming ? (
                    <div
                      className="confirm-box"
                      role="region"
                      aria-label={`Confirm deleting data for ${repo.fullName}`}
                    >
                      <p className="confirm-box-title">
                        Delete all stored data for {repo.fullName}?
                      </p>
                      <p className="confirm-box-text">
                        This permanently removes PilotReview settings, review
                        runs, inline comment records, and feedback metrics for
                        this repository from the database. Existing GitHub PR
                        comments are not deleted.
                      </p>
                      <div className="confirm-box-actions">
                        <button
                          type="button"
                          className="btn btn-danger btn-compact"
                          onClick={() => void handleConfirmDelete(repo)}
                          disabled={isDeleting}
                          aria-busy={isDeleting}
                        >
                          {isDeleting
                            ? "Deleting data..."
                            : "Confirm delete repo data"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-compact"
                          onClick={() => setConfirmingRepoId(null)}
                          disabled={isDeleting}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <aside className="uninstall-note" aria-label="Uninstall GitHub App">
            Deleting repository data removes stored records from PilotReview. To
            stop webhooks or revoke repository access completely, manage or
            uninstall the app in{" "}
            <a
              href={GITHUB_APP_SETTINGS_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub App installation settings
            </a>
            .
          </aside>
        </>
      )}
    </>
  );
}
