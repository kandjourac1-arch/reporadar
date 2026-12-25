from datetime import datetime, timedelta, timezone
from app.services.viral_score import compute_viral_score


def _iso(days_ago: float = 0) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat()


def test_viral_score_provisional_single_snapshot():
    res = compute_viral_score(
        stars=1200,
        forks=150,
        open_issues=25,
        watchers=1200,
        created_at=_iso(20),
        pushed_at=_iso(0.5),
        snapshots=[
            {
                "stars": 1200,
                "forks": 150,
                "open_issues": 25,
                "watchers": 1200,
                "recorded_at": _iso(0),
            }
        ],
    )
    assert res.is_provisional is True
    assert res.snapshot_count == 1
    assert 0 <= res.total_score <= 100
    assert "Provisional" in res.explanations["star_growth"]


def test_viral_score_multi_snapshot_growth_and_unsorted_input():
    older = {
        "stars": 1000,
        "forks": 120,
        "open_issues": 20,
        "watchers": 1000,
        "recorded_at": _iso(3),
    }
    newer = {
        "stars": 2000,
        "forks": 300,
        "open_issues": 40,
        "watchers": 2000,
        "recorded_at": _iso(0),
    }
    # Deliberately pass oldest first to verify internal sorting
    res = compute_viral_score(
        stars=2000,
        forks=300,
        open_issues=40,
        watchers=2000,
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
        + res.breakdown.consistency,
        1,
    )
    assert res.total_score == min(100.0, expected_sum)


def test_viral_score_handles_negative_and_naive_timestamps():
    res = compute_viral_score(
        stars=-10,
        forks=-5,
        open_issues=-1,
        watchers=-2,
        created_at="2026-12-01T00:00:00",  # naive ISO
        pushed_at="2026-12-20T00:00:00",   # naive ISO
        snapshots=[],
    )
    assert res.is_provisional is True
    assert 0 <= res.total_score <= 100


def test_viral_score_consistency_max_with_five_snapshots():
    snaps = [
        {"stars": 100 + i * 20, "forks": 10 + i * 2, "open_issues": 5, "watchers": 100, "recorded_at": _iso(5 - i)}
        for i in range(5)
    ]
    res = compute_viral_score(
        stars=180,
        forks=18,
        open_issues=5,
        watchers=100,
        created_at=_iso(15),
        pushed_at=_iso(0.5),
        snapshots=snaps,
    )
    assert res.breakdown.consistency == 10.0
    assert res.is_provisional is False
