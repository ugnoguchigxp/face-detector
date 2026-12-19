import numpy as np

from fd_lipsync.envelope import change_magnitude, energy_db, envelope_on_grid
from fd_lipsync.mouth import activity, grid_times, raw_mouth_opening, smooth, to_grid
from fd_lipsync.speaking import (
    activity_threshold,
    audio_from_envelope,
    audio_from_utterances,
    clean_mask,
    find_regions,
    runs,
    shift_to_mouth_time,
    total_seconds,
)
from fd_lipsync.sync import estimate_offset


def mask(*ranges: tuple[int, int], size: int = 300) -> np.ndarray:
    out = np.zeros(size, dtype=bool)
    for a, b in ranges:
        out[a:b] = True
    return out


def test_to_grid_does_not_interpolate_across_missing_frames() -> None:
    t = np.arange(30) / 30.0
    values = np.arange(30, dtype=float)
    values[10:20] = np.nan
    grid = np.arange(0, 0.95, 1 / 60)
    out = to_grid(t, values, grid)
    inside_gap = (grid > t[10]) & (grid < t[19])
    assert np.isnan(out[inside_gap]).all()
    assert np.isfinite(out[grid < t[9]]).all()
    assert np.isnan(to_grid(t, np.full(30, np.nan), grid)).all()


def test_smooth_ignores_missing_and_keeps_them_missing() -> None:
    values = np.array([1.0, 1.0, np.nan, 1.0, 1.0, 1.0, 1.0, 1.0])
    out = smooth(values)
    assert np.isnan(out[2])
    assert np.allclose(out[np.isfinite(out)], 1.0)


def test_activity_is_absolute_difference_smoothed() -> None:
    signal = np.concatenate([np.zeros(30), np.ones(30)])
    out = activity(signal)
    assert np.isnan(out[0])
    assert out[30] > out[10]
    assert out[10] == 0


def test_raw_mouth_opening_uses_jaw_and_lip_distance() -> None:
    landmarks = np.zeros((2, 478, 3), dtype=np.float32)
    landmarks[:, 468, :2] = [0.4, 0.4]
    landmarks[:, 473, :2] = [0.6, 0.4]
    landmarks[:, 13, :2] = [0.5, 0.6]
    landmarks[:, 14, :2] = [0.5, 0.62]
    out = raw_mouth_opening(np.array([True, False]), landmarks, np.array([0.2, 0.2]))
    assert out[0] == np.float64(np.float32(0.2) + 0.1) / 2 or abs(out[0] - 0.15) < 1e-4
    assert np.isnan(out[1])
    landmarks[0, 473, :2] = [0.4, 0.4]  # 両目が重なる → 比を作れない
    assert np.isnan(raw_mouth_opening(np.array([True, True]), landmarks, np.array([0.2, 0.2]))[0])


def test_grid_times_start_at_zero_in_30hz_steps() -> None:
    grid = grid_times(2.0)
    assert grid[0] == 0 and np.isclose(grid[1], 1 / 30) and grid[-1] <= 2.0


def test_energy_db_and_envelope() -> None:
    samples = np.zeros(16000, dtype=np.float32)
    samples[8000:] = 0.5
    db, centers = energy_db(samples)
    assert db[0] < db[-1] and np.isclose(db[-1], 10 * np.log10(0.25), atol=0.1)
    assert centers[0] == 0.0125
    assert db.min() >= db.max() - 80.0
    grid = grid_times(1.0)
    envelope = envelope_on_grid(samples, grid)
    assert np.isfinite(envelope[1:-1]).all()
    change = change_magnitude(envelope)
    assert np.nanargmax(change) in range(13, 18)
    assert energy_db(np.zeros(10, dtype=np.float32))[0].size == 0
    assert np.isnan(envelope_on_grid(np.zeros(10, dtype=np.float32), grid)).all()


def test_runs_and_clean_mask_merge_short_gaps_and_drop_short_runs() -> None:
    assert runs(mask((3, 5), (9, 12), size=20)) == [(3, 5), (9, 12)]
    assert runs(mask(size=5)) == []
    # 0.3 秒 = 9 格子。8 格子の途切れは結合、9 格子の途切れは結合しない。
    merged = clean_mask(mask((10, 40), (48, 80)))
    assert runs(merged) == [(10, 80)]
    apart = clean_mask(mask((10, 40), (49, 80)))
    assert runs(apart) == [(10, 40), (49, 80)]
    # 9 格子未満の区間は捨てる。
    assert runs(clean_mask(mask((10, 18), (100, 120)))) == [(100, 120)]


def test_shift_to_mouth_time_moves_audio_back_by_the_delay() -> None:
    audio = mask((60, 90))
    shifted = shift_to_mouth_time(audio, 0.2)  # 音声が 0.2 秒遅れている → 口の時刻では 6 格子前
    assert runs(shifted) == [(54, 84)]
    assert runs(shift_to_mouth_time(audio, -0.2)) == [(66, 96)]
    assert runs(shift_to_mouth_time(audio, 0.0)) == [(60, 90)]


def test_activity_threshold_and_audio_masks() -> None:
    assert activity_threshold(np.full(5, np.nan)) is None
    values = np.array([0.0, 0.0, 0.0, 1.0, 5.0])
    assert activity_threshold(values) == 0.0 + 1e-6 or activity_threshold(values) > 0
    grid = grid_times(10.0)
    assert audio_from_utterances([(2.0, 3.0)], grid).sum() in (30, 31)
    envelope = np.full(grid.shape, -60.0)
    envelope[100:150] = -20.0
    assert audio_from_envelope(envelope).sum() == 50
    assert not audio_from_envelope(np.full(10, np.nan)).any()


def test_find_regions_requires_both_mouth_motion_and_audio() -> None:
    grid = grid_times(20.0)
    moving = np.zeros(grid.shape)
    moving[60:150] = 1.0  # 2〜5 秒（口だけ）
    moving[300:450] = 1.0  # 10〜15 秒（音も）
    audio = np.zeros(grid.shape, dtype=bool)
    audio[300:450] = True
    audio[500:560] = True  # 音だけ
    regions = find_regions(moving, grid, audio)
    assert len(regions) == 1
    assert regions[0].t0 == 10.0 and abs(regions[0].t1 - 15.0) < 0.05
    assert regions[0].mouth_activity == 1.0
    assert abs(total_seconds(regions) - 5.0) < 0.05
    # 音声が無いとき（None）は口の動きだけで決める。
    assert len(find_regions(moving, grid, None)) == 2
    assert find_regions(np.full(grid.shape, np.nan), grid, None) == []


def test_estimate_offset_needs_enough_varying_data() -> None:
    short = np.random.default_rng(0).normal(size=30)
    assert estimate_offset(short, short).offset_ms is None
    flat = np.ones(300)
    result = estimate_offset(flat, np.random.default_rng(0).normal(size=300))
    assert result.offset_ms is None and result.note
    nan = np.full(300, np.nan)
    assert estimate_offset(nan, nan).overlap_ratio == 0.0


def test_estimate_offset_flags_peak_at_edge() -> None:
    rng = np.random.default_rng(2)
    base = np.abs(np.convolve(rng.normal(size=1500), np.ones(5) / 5, mode="same"))
    result = estimate_offset(base[:-15], base[15:])  # 0.5 秒のずれ → 範囲の端
    assert result.note and "端" in result.note


def test_correlation_needs_variation_and_enough_pairs() -> None:
    from fd_lipsync.sync import _correlation

    assert _correlation(np.ones(10), np.arange(10.0)) is None
    assert _correlation(np.array([1.0, np.nan, 2.0]), np.array([1.0, 2.0, 3.0])) is None
    assert abs(_correlation(np.arange(10.0), np.arange(10.0)) - 1.0) < 1e-9
