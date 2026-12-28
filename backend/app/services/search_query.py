"""Shared search query parsing and relevance scoring.

Supports lightweight qualifiers (`language:`, `topic:`, `owner:`, `stars:`,
`forks:`) both for the local index and for upstream GitHub searches.
"""

import math
import re
from dataclasses import dataclass, field

_UNSAFE_TEXT_RE = re.compile(r"[\x00-\x1f\x7f\"':]")
_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
_REPO_PAIR_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_TOPIC_RE = re.compile(r"^[A-Za-z0-9._+-]+$")
_NUMERIC_QUALIFIER_RE = re.compile(r"^(stars|forks):(>=|>|<=|<|=)?(\d+)$", re.IGNORECASE)
_RANGE_QUALIFIER_RE = re.compile(r"^(stars|forks):(\d+)\.\.(\d+)$", re.IGNORECASE)
_LANGUAGE_QUALIFIER_RE = re.compile(r"^(?:language|lang):(.+)$", re.IGNORECASE)
_TOPIC_QUALIFIER_RE = re.compile(r"^topic:(.+)$", re.IGNORECASE)
_OWNER_QUALIFIER_RE = re.compile(r"^(?:owner|user|org):(.+)$", re.IGNORECASE)


@dataclass(frozen=True)
class ParsedSearchQuery:
    raw: str = ""
    terms: list[str] = field(default_factory=list)
    language: str | None = None
    min_stars: int | None = None
    min_forks: int | None = None
    max_stars: int | None = None
    max_forks: int | None = None
    topics: tuple[str, ...] = ()
    owner: str | None = None
    exact_repo: str | None = None
    # Validated qualifiers ready to be forwarded to GitHub's search syntax.
    github_qualifiers: tuple[str, ...] = ()
    # Free-text tokens for GitHub, preserving quoted phrases as exact phrases.
    github_terms: tuple[str, ...] = ()

    @property
    def text(self) -> str:
        return " ".join(self.terms).strip()

    @property
    def has_constraints(self) -> bool:
        return bool(
            self.terms
            or self.language
            or self.topics
            or self.owner
            or self.github_qualifiers
        )


def _tokenize(raw: str) -> list[str]:
    """Split on whitespace while keeping quoted phrases together."""
    tokens: list[str] = []
    buf: list[str] = []
    in_quotes = False
    for ch in raw.strip()[:300]:
        if ch == '"':
            in_quotes = not in_quotes
            buf.append(ch)
        elif ch.isspace() and not in_quotes:
            if buf:
                tokens.append("".join(buf))
                buf = []
        else:
            buf.append(ch)
    if buf:
        tokens.append("".join(buf))
    return tokens


def _unquote(value: str) -> str:
    cleaned = value.strip()
    if len(cleaned) >= 2 and cleaned[0] == '"' and cleaned[-1] == '"':
        cleaned = cleaned[1:-1]
    return cleaned


def _clean_text(value: str) -> str:
    return " ".join(_UNSAFE_TEXT_RE.sub(" ", value).split())


def _valid_repo_pair(value: str) -> bool:
    if not _REPO_PAIR_RE.match(value):
        return False
    owner, name = value.split("/", 1)
    return all(part not in (".", "..") for part in (owner, name))


def _tighten(
    bounds: dict[str, tuple[int | None, int | None]],
    field_name: str,
    low: int | None,
    high: int | None,
) -> None:
    current_low, current_high = bounds[field_name]
    if low is not None:
        current_low = low if current_low is None else max(current_low, low)
    if high is not None:
        current_high = high if current_high is None else min(current_high, high)
    bounds[field_name] = (current_low, current_high)


def _operator_bounds(operator: str, amount: int) -> tuple[int | None, int | None]:
    """Inclusive (low, high) bounds matching GitHub's qualifier semantics."""
    if operator == ">":
        return amount + 1, None
    if operator == ">=":
        return amount, None
    if operator == "<":
        return None, amount - 1
    if operator == "<=":
        return None, amount
    return amount, amount


def parse_search_query(raw: str | None) -> ParsedSearchQuery:
    if not raw or not raw.strip():
        return ParsedSearchQuery()

    terms: list[str] = []
    github_terms: list[str] = []
    language: str | None = None
    bounds: dict[str, tuple[int | None, int | None]] = {
        "stars": (None, None),
        "forks": (None, None),
    }
    topics: list[str] = []
    owner: str | None = None
    qualifiers: list[str] = []

    for token in _tokenize(raw):
        lang_match = _LANGUAGE_QUALIFIER_RE.match(token)
        if lang_match:
            cleaned = _clean_text(_unquote(lang_match.group(1)))[:60]
            if cleaned:
                language = cleaned
            continue

        topic_match = _TOPIC_QUALIFIER_RE.match(token)
        if topic_match:
            cleaned_topic = re.sub(r"\s+", "-", _clean_text(_unquote(topic_match.group(1))))
            if cleaned_topic and _TOPIC_RE.match(cleaned_topic) and len(cleaned_topic) <= 50:
                if cleaned_topic.lower() not in {t.lower() for t in topics}:
                    topics.append(cleaned_topic.lower())
                    qualifiers.append(f"topic:{cleaned_topic.lower()}")
            continue

        owner_match = _OWNER_QUALIFIER_RE.match(token)
        if owner_match:
            cleaned_owner = _unquote(owner_match.group(1)).strip()
            if _SAFE_SEGMENT_RE.match(cleaned_owner) and cleaned_owner not in (".", ".."):
                owner = cleaned_owner
                qualifiers.append(f"user:{cleaned_owner}")
            continue

        range_match = _RANGE_QUALIFIER_RE.match(token)
        if range_match:
            field_name = range_match.group(1).lower()
            low, high = int(range_match.group(2)), int(range_match.group(3))
            if low <= high:
                qualifier = f"{field_name}:{low}..{high}"
                if qualifier not in qualifiers:
                    qualifiers.append(qualifier)
                _tighten(bounds, field_name, low, high)
            continue

        numeric_match = _NUMERIC_QUALIFIER_RE.match(token)
        if numeric_match:
            field_name = numeric_match.group(1).lower()
            operator = numeric_match.group(2) or "="
            amount = int(numeric_match.group(3))
            # Keep the validated qualifier for GitHub (supports <, <=, exact too).
            op_suffix = "" if operator == "=" else operator
            qualifier = f"{field_name}:{op_suffix}{amount}"
            if qualifier not in qualifiers:
                qualifiers.append(qualifier)
            _tighten(bounds, field_name, *_operator_bounds(operator, amount))
            continue

        is_quoted = len(token) >= 2 and token[0] == '"' and token[-1] == '"'
        cleaned = _clean_text(_unquote(token))[:120]
        if cleaned:
            words = cleaned.split()
            terms.extend(words)
            if is_quoted and len(words) > 1:
                github_terms.append(f'"{" ".join(words)}"')
            else:
                github_terms.extend(words)

    # Merge adjacent free terms but keep an exact owner/name lookup intact.
    joined_terms = terms
    exact_repo = None
    if len(joined_terms) == 1 and _valid_repo_pair(joined_terms[0]):
        exact_repo = joined_terms[0]

    return ParsedSearchQuery(
        raw=raw.strip()[:300],
        terms=joined_terms,
        language=language,
        min_stars=bounds["stars"][0],
        min_forks=bounds["forks"][0],
        max_stars=bounds["stars"][1],
        max_forks=bounds["forks"][1],
        topics=tuple(topics),
        owner=owner,
        exact_repo=exact_repo,
        github_qualifiers=tuple(qualifiers),
        github_terms=tuple(github_terms),
    )


def _query_tokens(text: str) -> list[str]:
    return [tok for tok in re.split(r"[\s,]+", text.casefold()) if tok]


def relevance_score(
    query: str,
    full_name: str,
    description: str | None = None,
    topics: list[str] | tuple[str, ...] | None = None,
    language: str | None = None,
    stars: int | None = None,
) -> float:
    """Rank how well a repository matches a free-text query.

    Exact and prefix matches on the repository name/owner dominate; topics,
    description, language and popularity act as secondary signals.
    """
    q = " ".join((query or "").casefold().split())
    if not q:
        return 0.0

    tokens = _query_tokens(q)
    full = (full_name or "").casefold()
    name = full.rsplit("/", 1)[-1]
    owner = full.rsplit("/", 1)[0] if "/" in full else ""
    desc = (description or "").casefold()
    topic_list = [str(t).casefold() for t in (topics or [])]

    score = 0.0
    if full == q:
        score += 1200
    elif name == q:
        score += 1000
    elif full.startswith(q):
        score += 800
    elif name.startswith(q):
        score += 650
    elif full.endswith(f"/{q}"):
        score += 600
    elif q in name:
        score += 450
    elif q in full:
        score += 350
    elif q in desc:
        score += 120

    for tok in tokens:
        if tok == name:
            score += 140
        elif name.startswith(tok):
            score += 85
        elif tok in name:
            score += 65
        if tok == owner:
            score += 90
        elif tok in owner:
            score += 40
        if tok in full and tok not in name:
            score += 20
        if any(tok == topic for topic in topic_list):
            score += 80
        elif any(tok in topic for topic in topic_list):
            score += 45
        if tok in desc:
            score += 25
        if language and tok == language.casefold():
            score += 60

    if stars is not None and stars > 0:
        score += min(20.0, math.log10(stars + 1) * 3)
    return score
