import numpy as np
from fd_common.prepare import load_prepare
from fd_common.synthetic import default_scenario
from fd_common.testing import synthetic_job
from support import frontal_landmarks

from fd_appearance import frames, regions


def test_left_and_right_are_the_subjects_own_sides() -> None:
    landmarks, _, scenario = frontal_landmarks()
    built = regions.build_regions(landmarks, scenario.width, scenario.height)
    # 画面の右側が対象者の左。
    assert built.iris["left"].cx > built.iris["right"].cx
    assert built.eye["left"][:, 0].mean() > built.eye["right"][:, 0].mean()
    assert built.cheek["left"][:, 0].mean() > built.cheek["right"][:, 0].mean()
    assert built.under_eye["left"][:, 0].mean() > built.under_eye["right"][:, 0].mean()
    assert abs(built.iris["right"].r * 2 - 23.4) < 0.1  # 虹彩 11.7mm × 2 画素/mm


def test_region_geometry_does_not_overlap_where_it_matters() -> None:
    landmarks, _, scenario = frontal_landmarks()
    built = regions.build_regions(landmarks, scenario.width, scenario.height)
    h, w = scenario.height, scenario.width
    for side in regions.SIDES:
        under = regions.polygon_mask(built.under_eye[side], h, w)
        eye = regions.polygon_mask(built.eye[side], h, w)
        cheek = regions.polygon_mask(built.cheek[side], h, w)
        assert under.sum() > 200
        assert not (under & eye).any()
        assert not (under & cheek).any()
        assert under[:, : w // 2].any() == (side == "right")
    forehead = regions.polygon_mask(built.forehead, h, w)
    assert forehead.sum() > 500
    assert built.forehead[:, 1].max() < built.iris["left"].cy  # 額は目より上
    assert built.under_eye["left"][:, 1].min() > built.iris["left"].cy  # 目の下は目より下
    lips = regions.polygon_mask(built.lips_outer, h, w) & ~regions.polygon_mask(built.lips_inner, h, w)
    assert lips.sum() > 100


def test_sclera_excludes_the_iris() -> None:
    landmarks, _, scenario = frontal_landmarks()
    built = regions.build_regions(landmarks, scenario.width, scenario.height)
    sclera = regions.sclera_mask(built)
    iris = regions.circle_mask(built.iris["left"], scenario.height, scenario.width)
    assert sclera.sum() > 100
    assert not (sclera & iris).any()
    assert regions.distance_map(built.iris["left"], scenario.height, scenario.width).min() < 1.0


def test_frame_selection_keeps_frontal_open_eyes_evenly(tmp_path) -> None:
    prep = load_prepare(synthetic_job(tmp_path) / "stages" / "prepare")
    chosen = frames.select_frames(prep)
    assert len(chosen) == frames.MAX_FRAMES
    assert chosen == sorted(set(chosen))
    candidates = set(frames.candidate_frames(prep).tolist())
    assert set(chosen) <= candidates
    yaw = prep.head_euler[chosen, 0]
    assert np.all(np.abs(yaw) < 10)
    assert np.all(prep.bs("eyeBlinkLeft")[chosen] < 0.2)
    # 顔が無い区間（19 秒以降）は入らない。
    times = prep.t[chosen]
    assert not np.any(times >= 19.0)
    # 時刻が偏っていない: 候補の時刻の全域にまたがる。
    assert times.max() - times.min() > 0.8 * (prep.t[sorted(candidates)[-1]] - prep.t[min(candidates)])
    gaps = np.diff(times)
    assert gaps.max() < 3 * np.median(gaps) + 1.0


def test_frame_selection_with_few_candidates_returns_all(tmp_path) -> None:
    scenario = default_scenario()
    scenario.yaw[:] = 40.0
    scenario.yaw[10:13] = 0.0
    prep = load_prepare(synthetic_job(tmp_path, scenario=scenario) / "stages" / "prepare")
    assert frames.select_frames(prep) == [10, 11, 12]


def test_frame_selection_rejects_pitch_and_blink(tmp_path) -> None:
    scenario = default_scenario()
    scenario.pitch[:] = 15.0
    prep = load_prepare(synthetic_job(tmp_path, scenario=scenario) / "stages" / "prepare")
    assert frames.select_frames(prep) == []
