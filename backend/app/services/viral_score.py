import math
from datetime import datetime, timezone
from app.schemas import ViralScoreBreakdown, ViralScoreResult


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
    watchers: int,
    created_at: str | None,
    pushed_at: str | None,
    snapshots: list[dict],
) -> ViralScoreResult:
    """
    Compute a transparent 0-100 Viral Score.
    Weights:
      - Star growth: 35%
      - Fork progression: 20%
      - Dev activity: 20%
      - Community signals: 15%
      - Consistency: 10%

    Note: Measures observable popularity/activity signals, not code quality.
    """
    now = datetime.now(timezone.utc)
    stars = max(0, int(stars))
    forks = max(0, int(forks))
    open_issues = max(0, int(open_issues))
    watchers = max(0, int(watchers))

    # Sort newest first defensively regardless of caller order
    ordered = sorted(
        snapshots,
        key=lambda s: _parse_iso(s.get("recorded_at")) or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    )
    snapshot_count = len(ordered)
    is_provisional = snapshot_count < 2

    # 1. Star growth (35 pts)
    if snapshot_count >= 2:
        newest = ordered[0]
        oldest = ordered[-1]
        newest_stars = max(0, int(newest.get("stars", 0)))
        oldest_stars = max(0, int(oldest.get("stars", 0)))
        star_delta = max(0, newest_stars - oldest_stars)
        base_stars = max(1, oldest_stars)
        rel_growth = star_delta / base_stars
        star_score = min(35.0, (math.log1p(star_delta) * 3.5) + (rel_growth * 25.0))
        star_exp = (
            f"+{star_delta:,} stars across {snapshot_count} snapshots "
            f"({rel_growth * 100:.1f}% measured growth)."
        )
    else:
        created_dt = _parse_iso(created_at)
        age_days = max(1.0, (now - created_dt).total_seconds() / 86400.0) if created_dt else 30.0
        stars_per_day = stars / age_days
        star_score = min(35.0, math.log1p(stars_per_day) * 7.5)
        star_exp = (
            f"Provisional: ~{stars_per_day:.1f} stars/day since creation "
            "(need >=2 snapshots for real delta)."
        )

    # 2. Fork progression (20 pts)
    if snapshot_count >= 2:
        newest = ordered[0]
        oldest = ordered[-1]
        fork_delta = max(
            0, int(newest.get("forks", 0)) - int(oldest.get("forks", 0))
        )
        fork_score = min(20.0, math.log1p(fork_delta) * 4.5)
        fork_exp = f"+{fork_delta:,} forks across {snapshot_count} snapshots."
    else:
        fork_ratio = forks / max(1, stars)
        fork_score = min(20.0, (math.log1p(forks) * 1.8) + (fork_ratio * 20.0))
        fork_exp = (
            f"Provisional: {forks:,} total forks ({fork_ratio * 100:.1f}% fork-to-star ratio)."
        )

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

    # 4. Community signals (15 pts)
    community_raw = math.log1p(open_issues) * 2.0 + math.log1p(watchers) * 1.5
    community_score = min(15.0, community_raw)
    community_exp = f"{open_issues:,} open issues and {watchers:,} watchers."

    # 5. Consistency (10 pts)
    if snapshot_count >= 5:
        consistency_score = 10.0
        consistency_exp = f"Tracked consistently across {snapshot_count} snapshots."
    elif snapshot_count >= 3:
        consistency_score = 8.5
        consistency_exp = f"Tracked across {snapshot_count} snapshots."
    elif snapshot_count == 2:
        consistency_score = 6.5
        consistency_exp = "2 snapshots recorded; tracking consistency building."
    else:
        consistency_score = 3.0
        consistency_exp = "Provisional: fewer than 2 snapshots recorded."

    b_star = round(star_score, 1)
    b_fork = round(fork_score, 1)
    b_dev = round(dev_score, 1)
    b_comm = round(community_score, 1)
    b_cons = round(consistency_score, 1)
    total = round(min(100.0, b_star + b_fork + b_dev + b_comm + b_cons), 1)

    return ViralScoreResult(
        total_score=total,
        is_provisional=is_provisional,
        snapshot_count=snapshot_count,
        breakdown=ViralScoreBreakdown(
            star_growth=b_star,
            fork_progression=b_fork,
            dev_activity=b_dev,
            community_signals=b_comm,
            consistency=b_cons,
        ),
        explanations={
            "star_growth": star_exp,
            "fork_progression": fork_exp,
            "dev_activity": dev_exp,
            "community_signals": community_exp,
            "consistency": consistency_exp,
        },
    )
