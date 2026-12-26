export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / 1024 ** idx;
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatRelativeDate(iso: string | null | undefined): string {
  if (!iso) return "Unknown";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return date.toLocaleDateString();
}

export type RepositoryPlatform = "github" | "gitlab" | "bitbucket" | "codeberg" | "gitea";

export interface DetectedRepositoryInput {
  provider: RepositoryPlatform;
  fullName: string;
  url: string;
  /** True when detected from a URL, SSH remote or provider: prefix (not a bare owner/name). */
  explicit: boolean;
}

const PLATFORM_HOSTS: Record<string, RepositoryPlatform> = {
  "github.com": "github",
  "gitlab.com": "gitlab",
  "bitbucket.org": "bitbucket",
  "codeberg.org": "codeberg",
  "gitea.com": "gitea",
};

const PLATFORM_BASES: Record<RepositoryPlatform, string> = {
  github: "https://github.com",
  gitlab: "https://gitlab.com",
  bitbucket: "https://bitbucket.org",
  codeberg: "https://codeberg.org",
  gitea: "https://gitea.com",
};

const SHORTHAND_ALIASES: Record<string, RepositoryPlatform> = {
  github: "github",
  gh: "github",
  gitlab: "gitlab",
  gl: "gitlab",
  bitbucket: "bitbucket",
  bb: "bitbucket",
  codeberg: "codeberg",
  cb: "codeberg",
  gitea: "gitea",
};

const GITLAB_ROUTE_SEGMENTS = new Set([
  "-",
  "issues",
  "merge_requests",
  "tree",
  "blob",
  "commits",
  "commit",
  "releases",
  "wikis",
  "wiki",
  "pipelines",
  "jobs",
  "charts",
  "graphs",
  "network",
  "forks",
  "stars",
  "branches",
  "tags",
  "edit",
  "raw",
  "compare",
  "milestones",
  "labels",
  "boards",
  "snippets",
  "settings",
  "activity",
  "members",
  "hooks",
  "packages",
  "environments",
  "clusters",
  "security",
  "archive",
]);

const SAFE_SEGMENT_RE = /^[A-Za-z0-9_.~+-]+$/;

function decodePath(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function buildRepositoryInput(
  provider: RepositoryPlatform,
  rawSegments: string[],
  explicit: boolean
): DetectedRepositoryInput | null {
  let segments = rawSegments.filter(Boolean);
  if (!segments.length) return null;

  if (provider === "gitlab") {
    const dashIndex = segments.indexOf("-");
    if (dashIndex >= 2) {
      segments = segments.slice(0, dashIndex);
    } else {
      for (let index = 2; index < segments.length; index += 1) {
        if (GITLAB_ROUTE_SEGMENTS.has(segments[index].toLowerCase())) {
          segments = segments.slice(0, index);
          break;
        }
      }
    }
    if (segments.length > 10) return null;
  } else {
    if (segments.length < 2) return null;
    segments = segments.slice(0, 2);
  }

  if (segments.length < 2) return null;
  const cleaned = [...segments];
  const last = cleaned[cleaned.length - 1];
  if (last.toLowerCase().endsWith(".git") && last.length > 4) {
    cleaned[cleaned.length - 1] = last.slice(0, -4);
  }
  if (
    cleaned.some(
      (segment) =>
        !segment ||
        segment === "." ||
        segment === ".." ||
        segment === "-" ||
        segment.length > 100 ||
        !SAFE_SEGMENT_RE.test(segment)
    )
  ) {
    return null;
  }
  const fullName = cleaned.join("/");
  if (fullName.length > 250) return null;
  return {
    provider,
    fullName,
    url: `${PLATFORM_BASES[provider]}/${fullName}`,
    explicit,
  };
}

/**
 * Detect a repository reference from a URL, SSH remote, `provider:owner/repo`
 * shorthand or bare `owner/repo` input. Mirrors the backend detector.
 */
export function detectRepositoryInput(input: string): DetectedRepositoryInput | null {
  if (!input) return null;
  let text = input.trim();
  if (!text || text.length > 600) return null;
  text = text.replace(/^[<>"'`\s]+/, "").replace(/[<>"'`\s]+$/, "");
  const markdownLink = text.match(/^\[[^\]]*\]\(([^)\s]+)\)$/);
  if (markdownLink) text = markdownLink[1];
  text = text.replace(/[).,;!?>\]]+$/g, "");
  if (!text) return null;

  const sshMatch = text.match(/^(?:ssh:\/\/)?git@([A-Za-z0-9.-]+)(?::|\/)(.+)$/);
  if (sshMatch) {
    const host = sshMatch[1].toLowerCase().replace(/^www\./, "");
    const provider = PLATFORM_HOSTS[host];
    if (!provider) return null;
    const rawPath = decodePath(sshMatch[2].split("?")[0].split("#")[0]);
    return buildRepositoryInput(
      provider,
      rawPath.split("/").filter((segment) => segment && segment !== "~"),
      true
    );
  }

  const shorthandMatch = text.match(/^([A-Za-z]+):(?:\/\/)?(.+)$/);
  if (shorthandMatch && SHORTHAND_ALIASES[shorthandMatch[1].toLowerCase()]) {
    const provider = SHORTHAND_ALIASES[shorthandMatch[1].toLowerCase()];
    let rest = shorthandMatch[2].trim().split("?")[0].split("#")[0].replace(/^\/+|\/+$/g, "");
    const hostPrefix = rest.toLowerCase().split("/")[0].replace(/^www\./, "");
    if (PLATFORM_HOSTS[hostPrefix] && rest.includes("/")) {
      rest = rest.split("/").slice(1).join("/");
    }
    return buildRepositoryInput(provider, decodePath(rest).split("/").filter(Boolean), true);
  }

  const lowered = text.toLowerCase();
  let candidate: string | null = null;
  if (text.includes("://")) {
    if (!lowered.startsWith("http://") && !lowered.startsWith("https://")) return null;
    candidate = text;
  } else if (text.startsWith("//")) {
    candidate = `https:${text}`;
  } else {
    const firstPart = lowered.split("/")[0].split(":")[0].replace(/^www\./, "");
    if (PLATFORM_HOSTS[firstPart] && text.includes("/")) {
      candidate = `https://${text}`;
    }
  }

  if (candidate) {
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "80" && parsed.port !== "443") return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const provider = PLATFORM_HOSTS[host];
    if (!provider) return null;
    return buildRepositoryInput(provider, decodePath(parsed.pathname).split("/").filter(Boolean), true);
  }

  if (/\s/.test(text) || !text.includes("/")) return null;
  const plain = decodePath(text.split("?")[0].split("#")[0]);
  const segments = plain.split("/").filter(Boolean);
  if (segments.length !== 2) return null;
  return buildRepositoryInput("github", segments, false);
}

export function parseRepoFullName(input: string): { owner: string; name: string } | null {
  const detected = detectRepositoryInput(input);
  if (!detected || detected.provider !== "github") return null;
  const parts = detected.fullName.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const safe = /^[A-Za-z0-9._-]+$/;
  if (!safe.test(parts[0]) || !safe.test(parts[1])) return null;
  if (parts[0] === "." || parts[0] === ".." || parts[1] === "." || parts[1] === "..") return null;
  return { owner: parts[0], name: parts[1] };
}

export function sanitizeFilename(filename: string, fallback = "download"): string {
  const cleaned = filename.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+|[._-]+$/g, "");
  return cleaned.slice(0, 80) || fallback;
}

export function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = sanitizeFilename(filename);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  triggerBlobDownload(filename, new Blob([content], { type: mimeType }));
}
