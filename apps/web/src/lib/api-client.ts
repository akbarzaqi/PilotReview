import type {
  AnalyticsResponse,
  RepoSettingsInput,
  RepoSettingsResponse,
  RepositoryDto,
  RerunReviewResponse,
  ReviewDetailDto,
  ReviewListResponse,
  ReviewStatus,
} from "@reviewpilot/shared";

const DEFAULT_API_URL = "http://localhost:4000";

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!configured) {
    return DEFAULT_API_URL;
  }
  return configured.replace(/\/+$/, "");
}

export const GITHUB_APP_INSTALL_URL =
  process.env.NEXT_PUBLIC_GITHUB_APP_INSTALL_URL ??
  "https://github.com/apps/pilotreview/installations/new";

export const GITHUB_APP_SETTINGS_URL =
  process.env.NEXT_PUBLIC_GITHUB_APP_SETTINGS_URL ??
  "https://github.com/settings/installations";

export interface CurrentUser {
  id: string;
  githubId?: number;
  login: string;
  name?: string | null;
  avatarUrl?: string | null;
}

export interface ReviewListFilterParams {
  repoId?: string;
  status?: ReviewStatus;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface AnalyticsFilterParams {
  repoId?: string;
  from?: string;
  to?: string;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  get isOffline(): boolean {
    return this.status === 0;
  }
}

async function extractErrorMessage(response: Response): Promise<string> {
  try {
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const payload = (await response.json()) as {
        message?: unknown;
        error?: unknown;
      };
      if (typeof payload.message === "string" && payload.message.trim()) {
        return payload.message;
      }
      if (typeof payload.error === "string" && payload.error.trim()) {
        return payload.error;
      }
    } else {
      const text = await response.text();
      if (text.trim()) {
        return text.trim().slice(0, 240);
      }
    }
  } catch {
    // Fall back to HTTP status text below.
  }

  switch (response.status) {
    case 401:
      return "Sign in with GitHub to access your PilotReview dashboard.";
    case 403:
      return "You do not have permission to access this repository or review.";
    case 404:
      return "The requested resource could not be found.";
    default:
      return response.statusText || `Request failed with status ${response.status}.`;
  }
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
      credentials: "include",
    });
  } catch {
    throw new ApiError(
      0,
      `Could not reach the PilotReview API at ${getApiBaseUrl()}. Check that the server is running and try again.`,
    );
  }

  if (!response.ok) {
    const message = await extractErrorMessage(response);
    throw new ApiError(response.status, message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) {
    return undefined as T;
  }

  return JSON.parse(text) as T;
}

export function getGitHubLoginUrl(returnTo?: string): string {
  const base = `${getApiBaseUrl()}/api/auth/github`;
  if (!returnTo) {
    return base;
  }
  const params = new URLSearchParams({ returnTo });
  return `${base}?${params.toString()}`;
}

export async function logoutUser(): Promise<void> {
  await apiRequest<void>("/api/auth/logout", {
    method: "POST",
  });
}

export async function fetchCurrentUser(): Promise<CurrentUser | null> {
  try {
    const data = await apiRequest<
      CurrentUser | { user: CurrentUser | null } | null
    >("/api/auth/me", {
      method: "GET",
      cache: "no-store",
    });

    if (!data) {
      return null;
    }

    if ("user" in data) {
      return data.user ?? null;
    }

    return data;
  } catch (error) {
    if (error instanceof ApiError && error.isUnauthorized) {
      return null;
    }
    throw error;
  }
}

export async function fetchReviews(
  query: ReviewListFilterParams = {},
): Promise<ReviewListResponse> {
  const params = new URLSearchParams();
  if (query.repoId) {
    params.set("repoId", query.repoId);
  }
  if (query.status) {
    params.set("status", query.status);
  }
  if (query.from) {
    params.set("from", query.from);
  }
  if (query.to) {
    params.set("to", query.to);
  }
  if (typeof query.limit === "number") {
    params.set("limit", String(query.limit));
  }
  if (typeof query.offset === "number") {
    params.set("offset", String(query.offset));
  }

  const qs = params.toString();
  return apiRequest<ReviewListResponse>(`/api/reviews${qs ? `?${qs}` : ""}`, {
    method: "GET",
    cache: "no-store",
  });
}

export async function fetchReviewDetail(id: string): Promise<ReviewDetailDto> {
  return apiRequest<ReviewDetailDto>(
    `/api/reviews/${encodeURIComponent(id)}`,
    {
      method: "GET",
      cache: "no-store",
    },
  );
}

export async function triggerManualRerun(
  id: string,
): Promise<RerunReviewResponse> {
  return apiRequest<RerunReviewResponse>(
    `/api/reviews/${encodeURIComponent(id)}/rerun`,
    {
      method: "POST",
    },
  );
}

export async function fetchRepositories(): Promise<RepositoryDto[]> {
  const data = await apiRequest<
    RepositoryDto[] | { items: RepositoryDto[] } | { repositories: RepositoryDto[] }
  >("/api/repositories", {
    method: "GET",
    cache: "no-store",
  });

  if (Array.isArray(data)) {
    return data;
  }
  if ("items" in data && Array.isArray(data.items)) {
    return data.items;
  }
  if ("repositories" in data && Array.isArray(data.repositories)) {
    return data.repositories;
  }
  return [];
}

export async function deleteRepository(id: string): Promise<void> {
  await apiRequest<void>(`/api/repositories/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function syncRepositories(): Promise<RepositoryDto[]> {
  const data = await apiRequest<{ items: RepositoryDto[] }>(
    "/api/repositories/sync",
    {
      method: "POST",
      cache: "no-store",
    },
  );
  return Array.isArray(data.items) ? data.items : [];
}

export async function fetchRepoSettings(
  repoId: string,
): Promise<RepoSettingsResponse> {
  return apiRequest<RepoSettingsResponse>(
    `/api/repositories/${encodeURIComponent(repoId)}/settings`,
    {
      method: "GET",
      cache: "no-store",
    },
  );
}

export async function updateRepoSettings(
  repoId: string,
  settings: RepoSettingsInput,
): Promise<RepoSettingsResponse> {
  return apiRequest<RepoSettingsResponse>(
    `/api/repositories/${encodeURIComponent(repoId)}/settings`,
    {
      method: "PUT",
      body: JSON.stringify(settings),
    },
  );
}

export async function fetchAnalytics(
  query: AnalyticsFilterParams = {},
): Promise<AnalyticsResponse> {
  const params = new URLSearchParams();
  if (query.repoId) {
    params.set("repoId", query.repoId);
  }
  if (query.from) {
    params.set("from", query.from);
  }
  if (query.to) {
    params.set("to", query.to);
  }

  const qs = params.toString();
  return apiRequest<AnalyticsResponse>(`/api/analytics${qs ? `?${qs}` : ""}`, {
    method: "GET",
    cache: "no-store",
  });
}
