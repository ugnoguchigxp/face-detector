import numpy as np

from fd_vitals.timeline import (
    decimate,
    finite_runs,
    longest_run,
    resample_gapped,
    uniform_grid,
    usable_mask,
)


def test_uniform_grid_covers_the_span_at_the_requested_rate() -> None:
    grid = uniform_grid(np.array([0.0, 0.5, 1.2, 2.0]), 30.0)
    assert grid[0] == 0.0
    assert np.allclose(np.diff(grid), 1 / 30)
    assert grid[-1] <= 2.0 < grid[-1] + 1 / 30 + 1e-9
    assert uniform_grid(np.zeros(0)).size == 0


def test_resample_handles_variable_frame_rate() -> None:
    # 不等間隔の時刻（可変フレームレート）。値は時刻に比例するので、補間後も時刻に一致する。
    t = np.cumsum(np.random.default_rng(1).uniform(0.02, 0.05, size=200))
    grid = uniform_grid(t)
    out = resample_gapped(grid, t, t.copy())
    assert np.allclose(out, grid)


def test_short_gap_is_interpolated_and_long_gap_is_split() -> None:
    t = np.arange(300) / 30.0
    x = np.sin(t)
    values = x.copy()
    values[100:109] = np.nan  # 0.3 秒の欠測
    values[200:260] = np.nan  # 2 秒の欠測
    grid = uniform_grid(t)
    out = resample_gapped(grid, t, values)
    assert np.all(np.isfinite(out[95:115]))
    assert np.allclose(out[100:109], x[100:109], atol=1e-2)
    assert np.all(np.isnan(out[201:259]))
    assert [(a, b) for a, b in finite_runs(out)] == [(0, 200), (260, 300)]


def test_resample_outside_the_observed_range_is_missing() -> None:
    t = np.arange(90) / 30.0
    values = np.full(90, np.nan)
    values[30:60] = 1.0
    out = resample_gapped(t, t, values)
    assert np.isnan(out[:30]).all() and np.isnan(out[60:]).all()
    assert np.isfinite(out[30:60]).all()


def test_resample_with_too_few_observations_is_all_missing() -> None:
    t = np.arange(10) / 30.0
    out = resample_gapped(t, t, np.full((10, 3), np.nan))
    assert np.isnan(out).all() and out.shape == (10, 3)


def test_resample_keeps_all_channels_aligned() -> None:
    t = np.arange(60) / 30.0
    rgb = np.stack([t, 2 * t, 3 * t], axis=1)
    rgb[20:25, 1] = np.nan  # 1 チャンネルだけ欠けても、その時刻は全体を欠測として扱う
    out = resample_gapped(t, t, rgb)
    assert np.allclose(out[:, 2], 3 * t)


def test_finite_runs_and_longest_run() -> None:
    x = np.array([1, np.nan, 2, 3, 4, np.nan, np.nan, 5.0])
    assert finite_runs(x) == [(0, 1), (2, 5), (7, 8)]
    assert longest_run(np.isfinite(x)) == (2, 5)
    assert longest_run(np.zeros(4, dtype=bool)) is None
    assert finite_runs(np.zeros((3, 2))) == [(0, 3)]


def test_usable_mask_follows_the_quality_segments() -> None:
    segments = [
        {"t0": 0.0, "t1": 1.0, "usable": True},
        {"t0": 1.0, "t1": 2.0, "usable": False},
    ]
    mask = usable_mask(np.array([0.0, 0.99, 1.0, 1.5, 2.0, 5.0]), segments)
    assert mask.tolist() == [True, True, False, False, False, False]


def test_decimate_respects_the_30hz_and_20000_point_limits() -> None:
    t = np.arange(100) / 60.0  # 60Hz
    out_t, series = decimate(t, {"a": t * 2})
    assert 1 / np.median(np.diff(out_t)) <= 30.0 + 1e-6
    assert series["a"].shape == out_t.shape
    long = np.arange(50_000) / 30.0
    out_t, _ = decimate(long, {"a": long})
    assert out_t.size <= 20_000
    single_t, single = decimate(np.array([0.0]), {"a": np.array([1.0])})
    assert single_t.size == 1 and single["a"].size == 1
