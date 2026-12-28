import re
from collections import Counter
from app.schemas import RepositorySummary, TrendItem


TREND_RULES: list[tuple[str, str, list[str]]] = [
    (
        "AI Agents",
        "Artificial Intelligence",
        ["agent", "agents", "agentic", "autonomous", "multi-agent", "mcp", "tool-use", "crewai", "swarm", "langchain", "langgraph"],
    ),
    (
        "Local AI & LLMs",
        "Artificial Intelligence",
        ["ollama", "llama", "llama.cpp", "local-llm", "gguf", "vllm", "inference", "rag", "whisper", "llm"],
    ),
    (
        "Rust Ecosystem",
        "Systems & Tooling",
        ["rust", "cargo", "tauri", "tokio", "wasm", "webassembly"],
    ),
    (
        "Developer Automation",
        "Automation",
        ["cli", "workflow", "automation", "ci/cd", "github-actions", "devops", "pipeline", "terraform"],
    ),
    (
        "Desktop Apps",
        "Applications",
        ["electron", "tauri", "desktop", "qt", "gui", "cross-platform"],
    ),
    (
        "Databases & Storage",
        "Data",
        ["sqlite", "postgres", "postgresql", "vector", "vector-db", "duckdb", "database", "redis", "clickhouse"],
    ),
    (
        "Creative & UI Tools",
        "Design & Media",
        ["canvas", "3d", "shader", "webgl", "threejs", "video", "audio", "ui", "tailwind", "design-system"],
    ),
    (
        "Mobile Development",
        "Mobile",
        ["react-native", "flutter", "ios", "android", "swift", "kotlin", "expo"],
    ),
]

# Terms sent to GitHub when syncing one category. A category label such as "Creative & UI Tools"
# matches almost nothing as free text. GitHub accepts at most five OR operators per query.
_GITHUB_KEYWORDS: dict[str, tuple[str, ...]] = {
    "ai agents": ("agent", "agentic", "mcp", "autonomous", "langchain", "swarm"),
    "local ai & llms": ("llm", "ollama", "llama", "gguf", "rag", "inference"),
    "rust ecosystem": ("rust", "cargo", "tauri", "tokio", "wasm"),
    "developer automation": ("cli", "automation", "workflow", "devops", "terraform", "pipeline"),
    "desktop apps": ("desktop", "electron", "tauri", "gui", "qt"),
    "databases & storage": ("database", "sqlite", "postgres", "duckdb", "redis", "vector"),
    "creative & ui tools": ("ui", "threejs", "webgl", "canvas", "video", "tailwind"),
    "mobile development": ("android", "ios", "flutter", "react-native", "swift", "kotlin"),
}


def github_keywords_for_category(category: str | None) -> tuple[str, ...]:
    return _GITHUB_KEYWORDS.get(" ".join((category or "").lower().split()), ())


_COMPILED_RULES: list[tuple[str, str, list[re.Pattern[str]]]] = [
    (
        name,
        category,
        [re.compile(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])", re.IGNORECASE) for kw in keywords],
    )
    for name, category, keywords in TREND_RULES
]


def get_trend_categories() -> list[str]:
    return [name for name, _, _ in TREND_RULES]


def _repo_haystack(repo: RepositorySummary) -> str:
    return _fields_haystack(repo.name, repo.description, repo.language, repo.topics)


def _fields_haystack(
    name: str | None,
    description: str | None,
    language: str | None,
    topics: list[str] | tuple[str, ...] | None,
) -> str:
    return " ".join(
        [
            name or "",
            description or "",
            language or "",
            " ".join(topics or []),
        ]
    )


def repo_fields_match_category(
    name: str | None,
    description: str | None,
    language: str | None,
    topics: list[str] | tuple[str, ...] | None,
    category_or_trend: str,
) -> bool:
    """Match category against lightweight row fields (no hydrated summary needed)."""
    target = category_or_trend.strip().lower()
    if not target:
        return True
    haystack = _fields_haystack(name, description, language, topics)
    for trend_name, cat, patterns in _COMPILED_RULES:
        if target in (trend_name.lower(), cat.lower()):
            return any(p.search(haystack) for p in patterns)
    # Fallback: safe word-boundary match for custom topic/keyword filters
    pattern = re.compile(rf"(?<![a-z0-9]){re.escape(target)}(?![a-z0-9])", re.IGNORECASE)
    return bool(pattern.search(haystack))


def repo_matches_category(repo: RepositorySummary, category_or_trend: str) -> bool:
    return repo_fields_match_category(
        repo.name, repo.description, repo.language, repo.topics, category_or_trend
    )


def detect_trends(repos: list[RepositorySummary]) -> list[TrendItem]:
    if not repos:
        return []

    trends: list[TrendItem] = []
    for trend_name, category, patterns in _COMPILED_RULES:
        matched: list[RepositorySummary] = [
            repo for repo in repos if any(p.search(_repo_haystack(repo)) for p in patterns)
        ]

        if matched:
            total_stars = sum(r.stars for r in matched)
            avg_viral = round(
                sum((r.viral_score.total_score if r.viral_score else 0.0) for r in matched)
                / len(matched),
                1,
            )
            lang_counts = Counter(r.language for r in matched if r.language)
            top_langs = [lang for lang, _ in lang_counts.most_common(3)]
            sample_repos = [
                r.full_name for r in sorted(matched, key=lambda x: x.stars, reverse=True)[:4]
            ]

            trends.append(
                TrendItem(
                    name=trend_name,
                    category=category,
                    repo_count=len(matched),
                    total_stars=total_stars,
                    avg_viral_score=avg_viral,
                    top_languages=top_langs,
                    sample_repos=sample_repos,
                    justification=(
                        f"{len(matched)} tracked repositor{'y' if len(matched) == 1 else 'ies'} "
                        f"totaling {total_stars:,} stars (avg Viral Score {avg_viral}/100)."
                    ),
                )
            )

    trends.sort(key=lambda t: (t.repo_count, t.total_stars), reverse=True)
    return trends
