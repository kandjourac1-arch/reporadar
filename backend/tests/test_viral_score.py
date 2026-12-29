from datetime import datetime, timedelta, timezone
from app.services.viral_score import compute_viral_score


def _iso(days_ago: float = 0) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat()


def _measured(old_stars: int, new_stars: int, *, days: float = 7, snapshot_count: int = 2, open_issues: int = 20):
    """Score of a repository observed twice, `days` apart."""
    return compute_viral_score(
        stars=new_stars,
        forks=50,
        open_issues=open_issues,
        created_at=_iso(400),
        pushed_at=_iso(0.5),
        snapshots=[
            {"stars": new_stars, "forks": 50, "recorded_at": _iso(0)},
            {"stars": old_stars, "forks": 50, "recorded_at": _iso(days)},
        ],
        snapshot_count=snapshot_count,
    )


def test_viral_score_provisional_single_snapshot():
    res = compute_viral_score(
        stars=1200,
        forks=150,
        open_issues=25,
        created_at=_iso(20),
        pushed_at=_iso(0.5),
        snapshots=[
            {
                "stars": 1200,
                "forks": 150,
                "open_issues": 25,
                "recorded_at": _iso(0),
            }
        ],
    )
    assert res.is_provisional is True
    assert res.snapshot_count == 1
    assert 0 <= res.total_score <= 100
    assert "Provisional" in res.explanations["star_growth"]
    assert "Provisional" in res.explanations["relative_growth"]


def test_viral_score_multi_snapshot_growth_and_unsorted_input():
    older = {
        "stars": 1000,
        "forks": 120,
        "open_issues": 20,
        "recorded_at": _iso(3),
    }
    newer = {
        "stars": 2000,
        "forks": 300,
        "open_issues": 40,
        "recorded_at": _iso(0),
    }
    # Deliberately pass oldest first to verify internal sorting
    res = compute_viral_score(
        stars=2000,
        forks=300,
        open_issues=40,
        created_at=_iso(20),
        pushed_at=_iso(0.2),
        snapshots=[older, newer],
    )
    assert res.is_provisional is False
    assert res.snapshot_count == 2
    assert res.breakdown.star_growth > 0
    assert res.breakdown.fork_progression > 0
    assert "+1,000 stars" in res.explanations["star_growth"]
    expected_sum = round(
        res.breakdown.star_growth
        + res.breakdown.fork_progression
        + res.breakdown.dev_activity
        + res.breakdown.community_signals
        + res.breakdown.relative_growth,
        1,
    )
    assert res.total_score == min(100.0, expected_sum)


def test_viral_score_handles_negative_and_naive_timestamps():
    res = compute_viral_score(
        stars=-10,
        forks=-5,
        open_issues=-1,
        created_at="2026-12-01T00:00:00",  # naive ISO
        pushed_at="2026-12-20T00:00:00",   # naive ISO
        snapshots=[],
    )
    assert res.is_provisional is True
    assert 0 <= res.total_score <= 100


def test_syncing_more_often_does_not_change_the_score():
    twice = _measured(900, 1000, snapshot_count=2)
    often = _measured(900, 1000, snapshot_count=50)
    assert often.total_score == twice.total_score
    assert often.breakdown == twice.breakdown


def test_community_signals_ignore_stars():
    """GitHub's `watchers_count` is the star count: it used to count stars a second time."""
    small = _measured(100, 100, open_issues=20)
    giant = _measured(200_000, 200_000, open_issues=20)
    assert small.breakdown.community_signals == giant.breakdown.community_signals
    assert 0 < giant.breakdown.community_signals < 15


def test_relative_growth_favours_a_rising_project_over_a_giant():
    rising = _measured(600, 1200)
    giant = _measured(100_000, 100_600)  # the same 600 new stars
    assert rising.breakdown.star_growth == giant.breakdown.star_growth
    assert rising.breakdown.relative_growth > 5
    assert giant.breakdown.relative_growth < 1


def test_relative_growth_of_a_tiny_repository_is_not_inflated():
    res = _measured(1, 5, days=2)  # +400 % of four stars
    assert res.breakdown.relative_growth < 2
    assert "counted as 500 stars" in res.explanations["relative_growth"]


def test_fast_rising_repositories_can_still_be_told_apart():
    """Star and size-relative growth used to be at their maximum for every trending repository."""
    fast, faster = (
        compute_viral_score(
            stars=stars,
            forks=stars // 10,
            open_issues=50,
            created_at=_iso(days),
            pushed_at=_iso(0.1),
            snapshots=[],
        )
        for stars, days in ((2_000, 6), (12_000, 3))
    )
    for component, maximum in (("star_growth", 35), ("fork_progression", 20), ("relative_growth", 10)):
        low = getattr(fast.breakdown, component)
        high = getattr(faster.breakdown, component)
        assert low < high < maximum, component
