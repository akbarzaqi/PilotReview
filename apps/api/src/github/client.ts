import { App } from "@octokit/app";

export interface PullRequestFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
  previousFilename?: string;
}

export interface InlineReviewCommentInput {
  filePath: string;
  line: number;
  body: string;
}

export interface PostedInlineComment {
  filePath: string;
  line: number;
  githubCommentId: number;
}

export interface GitHubPrClient {
  listChangedFiles(
    owner: string,
    repo: string,
    prNumber: number,
  ): Promise<PullRequestFile[]>;
  getFileContent(
    owner: string,
    repo: string,
    path: string,
    ref: string,
  ): Promise<string | null>;
  postSummaryComment(
    owner: string,
    repo: string,
    prNumber: number,
    body: string,
  ): Promise<{ githubCommentId: number }>;
  postInlineReviewComments(
    owner: string,
    repo: string,
    prNumber: number,
    commitSha: string,
    comments: InlineReviewCommentInput[],
  ): Promise<PostedInlineComment[]>;
}

export interface GitHubAppClientOptions {
  appId: string | number;
  privateKey: string;
  installationId: number;
}

interface RawPrFileResponse {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
  previous_filename?: string;
}

interface RawContentResponse {
  type?: string;
  encoding?: string;
  content?: string;
}

interface RawReviewCommentResponse {
  id: number;
  path?: string;
  line?: number | null;
  original_line?: number | null;
}

const MAX_FILE_PAGES = 3; // Cap at 300 files (3 * 100) to bound API latency & quota.
const PER_PAGE = 100;

function isNotFoundError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === 404
  );
}

/**
 * Creates a GitHubPrClient authenticated as a GitHub App installation.
 */
export async function createGitHubAppPrClient(
  options: GitHubAppClientOptions,
): Promise<GitHubPrClient> {
  const app = new App({
    appId: String(options.appId),
    privateKey: options.privateKey,
  });

  const octokit = await app.getInstallationOctokit(options.installationId);

  return {
    async listChangedFiles(
      owner: string,
      repo: string,
      prNumber: number,
    ): Promise<PullRequestFile[]> {
      const files: PullRequestFile[] = [];

      for (let page = 1; page <= MAX_FILE_PAGES; page++) {
        const response = await octokit.request(
          "GET /repos/{owner}/{repo}/pulls/{pull_number}/files",
          {
            owner,
            repo,
            pull_number: prNumber,
            per_page: PER_PAGE,
            page,
          },
        );

        const batch = response.data as RawPrFileResponse[];
        for (const item of batch) {
          files.push({
            filename: item.filename,
            status: item.status,
            additions: item.additions,
            deletions: item.deletions,
            changes: item.changes,
            patch: item.patch,
            previousFilename: item.previous_filename,
          });
        }

        if (batch.length < PER_PAGE) {
          break;
        }
      }

      return files;
    },

    async getFileContent(
      owner: string,
      repo: string,
      path: string,
      ref: string,
    ): Promise<string | null> {
      try {
        const response = await octokit.request(
          "GET /repos/{owner}/{repo}/contents/{path}",
          {
            owner,
            repo,
            path,
            ref,
          },
        );

        const data = response.data as RawContentResponse | RawContentResponse[];
        if (Array.isArray(data) || data.type !== "file" || typeof data.content !== "string") {
          return null;
        }

        if (data.encoding === "base64") {
          return Buffer.from(data.content.replace(/\n/g, ""), "base64").toString("utf8");
        }

        return data.content;
      } catch (err) {
        if (isNotFoundError(err)) {
          return null;
        }
        throw err;
      }
    },

    async postSummaryComment(
      owner: string,
      repo: string,
      prNumber: number,
      body: string,
    ): Promise<{ githubCommentId: number }> {
      const response = await octokit.request(
        "POST /repos/{owner}/{repo}/issues/{issue_number}/comments",
        {
          owner,
          repo,
          issue_number: prNumber,
          body,
        },
      );

      return { githubCommentId: (response.data as { id: number }).id };
    },

    async postInlineReviewComments(
      owner: string,
      repo: string,
      prNumber: number,
      commitSha: string,
      comments: InlineReviewCommentInput[],
    ): Promise<PostedInlineComment[]> {
      if (comments.length === 0) {
        return [];
      }

      try {
        const reviewResponse = await octokit.request(
          "POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
          {
            owner,
            repo,
            pull_number: prNumber,
            commit_id: commitSha,
            event: "COMMENT",
            comments: comments.map((c) => ({
              path: c.filePath,
              line: c.line,
              side: "RIGHT" as const,
              body: c.body,
            })),
          },
        );

        const reviewId = (reviewResponse.data as { id: number }).id;

        const reviewCommentsResponse = await octokit.request(
          "GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews/{review_id}/comments",
          {
            owner,
            repo,
            pull_number: prNumber,
            review_id: reviewId,
          },
        );

        const posted = reviewCommentsResponse.data as RawReviewCommentResponse[];
        if (posted.length > 0) {
          return posted.map((item, idx) => ({
            filePath: item.path ?? comments[idx]?.filePath ?? "",
            line: item.line ?? item.original_line ?? comments[idx]?.line ?? 0,
            githubCommentId: item.id,
          }));
        }

        return comments.map((c) => ({
          filePath: c.filePath,
          line: c.line,
          githubCommentId: reviewId,
        }));
      } catch {
        // Fallback: submit comments individually so a single rejected line does not lose valid comments.
        const results: PostedInlineComment[] = [];
        for (const comment of comments) {
          try {
            const res = await octokit.request(
              "POST /repos/{owner}/{repo}/pulls/{pull_number}/comments",
              {
                owner,
                repo,
                pull_number: prNumber,
                commit_id: commitSha,
                path: comment.filePath,
                line: comment.line,
                side: "RIGHT",
                body: comment.body,
              },
            );
            results.push({
              filePath: comment.filePath,
              line: comment.line,
              githubCommentId: (res.data as { id: number }).id,
            });
          } catch {
            // Skip individual invalid comment without failing the entire review.
          }
        }
        return results;
      }
    },
  };
}

export interface InstalledGitHubRepository {
  githubRepoId: number;
  githubInstallationId: number;
  fullName: string;
  isPrivate: boolean;
}

/**
 * Fetches all repositories accessible to installations owned by `githubUserId`.
 */
export async function listUserInstalledRepositories(options: {
  appId: string | number;
  privateKey: string;
  githubUserId: number;
}): Promise<InstalledGitHubRepository[]> {
  const app = new App({
    appId: String(options.appId),
    privateKey: options.privateKey,
  });

  const installationsRes = await app.octokit.request("GET /app/installations", {
    per_page: 100,
  });

  const matchingInstallations = (
    installationsRes.data as Array<{
      id: number;
      account?: { id?: number } | null;
    }>
  ).filter((inst) => inst.account?.id === options.githubUserId);

  const results: InstalledGitHubRepository[] = [];

  for (const inst of matchingInstallations) {
    const octokit = await app.getInstallationOctokit(inst.id);
    const reposRes = await octokit.request("GET /installation/repositories", {
      per_page: 100,
    });
    const repos = (
      reposRes.data as {
        repositories?: Array<{
          id: number;
          full_name: string;
          private?: boolean;
        }>;
      }
    ).repositories ?? [];

    for (const repo of repos) {
      results.push({
        githubRepoId: repo.id,
        githubInstallationId: inst.id,
        fullName: repo.full_name,
        isPrivate: Boolean(repo.private),
      });
    }
  }

  return results;
}
