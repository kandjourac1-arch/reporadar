import { afterEach, describe, expect, it, vi } from "vitest";
import { api, downloadAuthenticated } from "./api/client";
import type { ViralScoreResult } from "./types";
import {
  detectRepositoryInput,
  formatBytes,
  formatRelativeDate,
  isSafeHttpUrl,
  parseRepoFullName,
  sanitizeFilename,
} from "./utils/format";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("REPORADAR frontend types & utilities", () => {
  it("validates viral score structure", () => {
    const sample: ViralScoreResult = {
      total_score: 78.5,
      is_provisional: false,
      snapshot_count: 3,
      breakdown: {
        star_growth: 28,
        fork_progression: 15,
        dev_activity: 16,
        community_signals: 11.5,
        consistency: 8,
      },
      explanations: {
        star_growth: "+200 stars",
      },
    };
    expect(sample.total_score).toBeGreaterThan(0);
    expect(sample.is_provisional).toBe(false);
  });

  it("blocks unsafe URL protocols", () => {
    expect(isSafeHttpUrl("https://github.com/org/repo")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:8000")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,hi")).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
  });

  it("formats byte sizes cleanly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(1024 * 1024 * 3.5)).toBe("3.5 MB");
  });

  it("validates owner/name repository input", () => {
    expect(parseRepoFullName("tiangolo/fastapi")).toEqual({
      owner: "tiangolo",
      name: "fastapi",
    });
    expect(parseRepoFullName("https://github.com/tiangolo/fastapi")).toEqual({
      owner: "tiangolo",
      name: "fastapi",
    });
    expect(parseRepoFullName("https://github.com/tiangolo/fastapi/tree/master/docs")).toEqual({
      owner: "tiangolo",
      name: "fastapi",
    });
    expect(parseRepoFullName("git@github.com:tiangolo/fastapi.git")).toEqual({
      owner: "tiangolo",
      name: "fastapi",
    });
    expect(parseRepoFullName("https://gitlab.com/group/project")).toBeNull();
    expect(parseRepoFullName("/")).toBeNull();
    expect(parseRepoFullName("only-one")).toBeNull();
    expect(parseRepoFullName("../secret")).toBeNull();
    expect(parseRepoFullName("a/b/c")).toBeNull();
  });

  it("detects repository links across hosting platforms", () => {
    expect(detectRepositoryInput("https://gitlab.com/group/sub/project/-/issues/42")).toEqual({
      provider: "gitlab",
      fullName: "group/sub/project",
      url: "https://gitlab.com/group/sub/project",
      explicit: true,
    });
    expect(detectRepositoryInput("https://bitbucket.org/atlassian/python-bitbucket/src/HEAD/")).toEqual({
      provider: "bitbucket",
      fullName: "atlassian/python-bitbucket",
      url: "https://bitbucket.org/atlassian/python-bitbucket",
      explicit: true,
    });
    expect(detectRepositoryInput("codeberg.org/forgejo/forgejo")).toEqual({
      provider: "codeberg",
      fullName: "forgejo/forgejo",
      url: "https://codeberg.org/forgejo/forgejo",
      explicit: true,
    });
    expect(detectRepositoryInput("gitea:gitea/act_runner")).toEqual({
      provider: "gitea",
      fullName: "gitea/act_runner",
      url: "https://gitea.com/gitea/act_runner",
      explicit: true,
    });
    expect(detectRepositoryInput("psf/requests")).toEqual({
      provider: "github",
      fullName: "psf/requests",
      url: "https://github.com/psf/requests",
      explicit: false,
    });
    expect(detectRepositoryInput("https://evil.example/a/b")).toBeNull();
    expect(detectRepositoryInput("javascript:alert(1)")).toBeNull();
    expect(detectRepositoryInput("https://github.com/a/..")).toBeNull();
    expect(detectRepositoryInput("https://user:pass@github.com/a/b")).toBeNull();
    expect(detectRepositoryInput("hello world")).toBeNull();
  });

  it("formats relative dates safely", () => {
    expect(formatRelativeDate(null)).toBe("Unknown");
    expect(formatRelativeDate("not-a-date")).toBe("Unknown");
    expect(formatRelativeDate(new Date().toISOString())).toBe("just now");
  });

  it("surfaces backend error messages in api client", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        json: async () => ({ detail: "GitHub API rate limit exceeded." }),
      })
    );
    await expect(api.getDashboard()).rejects.toThrow("GitHub API rate limit exceeded.");
  });

  it("gives helpful hint when backend is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(api.getDashboard()).rejects.toThrow(/start-backend\.bat/i);
  });

  it("sanitizes downloaded filenames and refuses external download URLs", async () => {
    expect(sanitizeFilename("../../../etc/passwd")).toBe("etc_passwd");
    expect(sanitizeFilename("...")).toBe("download");
    await expect(
      downloadAuthenticated("https://evil.example/steal", "file.txt")
    ).rejects.toThrow(/unexpected endpoint/i);
  });
});
