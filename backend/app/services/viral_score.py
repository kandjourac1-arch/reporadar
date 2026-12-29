import math
from datetime import datetime, timezone
from app.schemas import ViralScoreBreakdown, ViralScoreResult


# Growth measured over a shorter window is mostly noise: two syncs a few minutes apart would
# read as "no growth" and sink a project that is actually taking off.
MIN_GROWTH_WINDOW_DAYS = 1.0

# Relative growth is measured against at least this many stars: a handful of stars on a tiny
# repository is not a surge.
MIN_RELATIVE_BASE_STARS = 500

# Points per natural log of the daily rate. A component only reaches its maximum for extreme
# velocity (about 6,300 stars, 785 forks or 147 % of its size per day), so that fast-rising
# repositories can still be told apart.
STAR_RATE_FACTOR = 4.0
FORK_RATE_FACTOR = 3.0
RELATIVE_RATE_FACTOR = 2.0


def _parse_iso(dt_str: str | None) -> datetime | None:
    if not dt_str:
        return None
    try:
        parsed = datetime.fromisoformat(dt_str.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed
    except ValueError:
        return None


def compute_viral_score(
    stars: int,
    forks: int,
    open_issues: int,
    created_at: str | None,
    pushed_at: str | None,
    snapshots: list[dict],
    *,
    snapshot_count: int | None = None,
) -> ViralScoreResult:
    """
    Compute a transparent 0-100 Viral Score.
    Weights:
      - Star growth: 35% (stars per day)
      - Fork progression: 20% (forks per day)
      - Dev activity: 20%
      - Community signals (open issues and pull requests): 15%
      - Growth relative to the repository's size: 10%

    GitHub's `watchers_count` is a copy of the star count, so it is deliberately not an input.
    Nothing depends on how many snapshots exist beyond the two needed to measure growth: syncing
    more often must not change a repository's score by itself.

    `snapshots` may contain only the oldest and newest snapshots when
    `snapshot_count` supplies the total number of recorded snapshots. This keeps
    database reads bounded while preserving the exact scoring semantics.

    Daily rates are measured between the oldest and newest snapshots once they are at least
    MIN_GROWTH_WINDOW_DAYS apart. Until then the score is provisional and uses the average
    since the repository was created. Both use the same scale, so scores stay comparable.

    Note: Measures observable popularity/activity signals, not code quality.
    """
    now = datetime.now(timezone.utc)
    stars = max(0, int(stars))
    forks = max(0, int(forks))
    open_issues = max(0, int(open_issues))

    # Sort newest first defensively regardless of caller order
    ordered = sorted(
        snapshots,
        key=lambda s: _parse_iso(s.get("recorded_at")) or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    )
    effective_count = len(ordered) if snapshot_count is None else max(0, int(snapshot_count))
    if not ordered:
        effective_count = 0
    snapshot_count = effective_count
    window_days = 0.0
    if snapshot_count >= 2 and len(ordered) >= 2:
        newest_at = _parse_iso(ordered[0].get("recorded_at"))
        oldest_at = _parse_iso(ordered[-1].get("recorded_at"))
        if newest_at and oldest_at:
            window_days = (newest_at - oldest_at).total_seconds() / 86400.0
    has_growth_samples = window_days >= MIN_GROWTH_WINDOW_DAYS
    is_provisional = not has_growth_samples
    created_dt = _parse_iso(created_at)
    age_days = max(1.0, (now - created_dt).total_seconds() / 86400.0) if created_dt else 30.0

    # 1. Star growth (35 pts)
    if has_growth_samples:
        newest = ordered[0]
        oldest = ordered[-1]
        newest_stars = max(0, int(newest.get("stars", 0)))
        oldest_stars = max(0, int(oldest.get("stars", 0)))
        star_delta = max(0, newest_stars - oldest_stars)
        base_stars = max(1, oldest_stars)
        rel_growth = star_delta / base_stars
        stars_per_day = star_delta / window_days
        size_stars = oldest_stars
        star_exp = (
            f"+{star_delta:,} stars over {window_days:.1f} days, ~{stars_per_day:.1f}/day "
            f"({rel_growth * 100:.1f}% measured growth, {snapshot_count} snapshots)."
        )
    else:
        stars_per_day = stars / age_days
        size_stars = stars
        star_exp = (
            f"Provisional: ~{stars_per_day:.1f} stars/day since creation "
            "(needs snapshots at least 24 h apart to measure real growth)."
        )
    star_score = min(35.0, math.log1p(stars_per_day) * STAR_RATE_FACTOR)

    # 2. Fork progression (20 pts)
    if has_growth_samples:
        newest = ordered[0]
        oldest = ordered[-1]
        fork_delta = max(
            0, int(newest.get("forks", 0)) - int(oldest.get("forks", 0))
        )
        forks_per_day = fork_delta / window_days
        fork_exp = (
            f"+{fork_delta:,} forks over {window_days:.1f} days, ~{forks_per_day:.1f}/day."
        )
    else:
        forks_per_day = forks / age_days
        fork_exp = (
            f"Provisional: ~{forks_per_day:.1f} forks/day since creation ({forks:,} total forks)."
        )
    fork_score = min(20.0, math.log1p(forks_per_day) * FORK_RATE_FACTOR)

    # 3. Dev activity (20 pts)
    pushed_dt = _parse_iso(pushed_at)
    if pushed_dt:
        days_since_push = max(0.0, (now - pushed_dt).total_seconds() / 86400.0)
        if days_since_push <= 1:
            dev_score = 20.0
        elif days_since_push <= 7:
            dev_score = 16.0
        elif days_since_push <= 30:
            dev_score = 11.0
        elif days_since_push <= 90:
            dev_score = 5.0
        else:
            dev_score = 1.0
        dev_exp = f"Last push {days_since_push:.1f} days ago."
    else:
        dev_score = 5.0
        dev_exp = "Push timestamp unavailable."

    # 4. Community signals (15 pts). GitHub counts pull requests among open issues.
    community_score = min(15.0, math.log1p(open_issues) * 2.5)
    community_exp = f"{open_issues:,} open issues and pull requests."

    # 5. Relative growth (10 pts): a rising project must not be hidden behind giants that gain
    # more stars in absolute terms.
    daily_percent = stars_per_day / max(MIN_RELATIVE_BASE_STARS, size_stars) * 100
    relative_score = min(10.0, math.log1p(daily_percent) * RELATIVE_RATE_FACTOR)
    relative_exp = f"{daily_percent:.2f}% of its size in new stars per day"
    if size_stars < MIN_RELATIVE_BASE_STARS:
        relative_exp += f" (size counted as {MIN_RELATIVE_BASE_STARS} stars)"
    relative_exp = (
        f"Provisional: {relative_exp}, averaged since creation."
        if is_provisional
        else f"{relative_exp}."
    )

    b_star = round(star_score, 1)
    b_fork = round(fork_score, 1)
    b_dev = round(dev_score, 1)
    b_comm = round(community_score, 1)
    b_rel = round(relative_score, 1)
    total = round(min(100.0, b_star + b_fork + b_dev + b_comm + b_rel), 1)

    return ViralScoreResult(
        total_score=total,
        is_provisional=is_provisional,
        snapshot_count=snapshot_count,
        breakdown=ViralScoreBreakdown(
            star_growth=b_star,
            fork_progression=b_fork,
            dev_activity=b_dev,
            community_signals=b_comm,
            relative_growth=b_rel,
        ),
        explanations={
            "star_growth": star_exp,
            "fork_progression": fork_exp,
            "dev_activity": dev_exp,
            "community_signals": community_exp,
            "relative_growth": relative_exp,
        },
    )
