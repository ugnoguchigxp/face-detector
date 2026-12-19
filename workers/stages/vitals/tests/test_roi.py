import numpy as np
from fd_common.synthetic import build_facetrack, default_scenario
from fd_common.video import Frame

from fd_vitals.roi import MIN_PIXELS, ROI_NAMES, extract_series, mean_rgb, overlay_image, roi_polygons


def _frame_landmarks() -> np.ndarray:
    return build_facetrack(default_scenario())["landmarks"][0]


def test_polygons_stay_on_skin_away_from_eyes_brows_and_mouth() -> None:
    polygons = roi_polygons(_frame_landmarks(), 640, 480)
    assert tuple(polygons) == ROI_NAMES
    # 標準の顔の形を投影した点で、領域の高さの範囲を確かめる（画素の y は下向きが正）。
    face = _frame_landmarks()[:, :2] * [640, 480]
    brow_top = face[[66, 107, 9, 336, 296], 1].min()
    eye_bottom = face[[145, 374], 1].max()
    mouth_corner = face[[61, 291], 1].min()
    assert polygons["forehead"][:, 1].max() < brow_top  # 眉より上（画素の y は下向きが正）
    for name in ("cheek_left", "cheek_right"):
        assert polygons[name][:, 1].min() > eye_bottom
        assert polygons[name][:, 1].max() < mouth_corner
    left, right = polygons["cheek_left"], polygons["cheek_right"]
    assert left[:, 0].min() > right[:, 0].max()  # 対象者の左の頬は画面の右側


def test_mean_rgb_is_the_float_mean_inside_the_polygon_only() -> None:
    image = np.zeros((40, 60, 3), dtype=np.uint8)
    image[10:30, 10:30] = [10, 20, 31]
    image[10:30, 30:50] = [11, 21, 30]
    polygon = np.array([[10.0, 10.0], [49.0, 10.0], [49.0, 29.0], [10.0, 29.0]])
    mean, count = mean_rgb(image, polygon)
    assert count > 600
    # 8 ビット整数の丸めで消える差（0.5 未満）が、float64 の平均には残る。
    assert 10 < mean[0] < 11 and 20 < mean[1] < 21 and 30 < mean[2] < 31


def test_mean_rgb_rejects_polygons_outside_or_invalid() -> None:
    image = np.full((20, 20, 3), 100, dtype=np.uint8)
    outside = np.array([[30.0, 30.0], [40.0, 30.0], [40.0, 40.0]])
    assert mean_rgb(image, outside)[1] == 0
    assert mean_rgb(image, np.full((4, 2), np.nan))[1] == 0
    # 外接矩形は画像に掛かるが、多角形そのものは画像の外にある。
    corner = np.array([[-10.0, 55.0], [55.0, -10.0], [55.0, 55.0]])
    mean, count = mean_rgb(image, corner)
    assert count == 0 and np.isnan(mean).all()
    degenerate = np.array([[5.0, 5.0], [5.0, 5.0], [5.0, 5.0]])
    assert mean_rgb(image, degenerate)[1] < MIN_PIXELS
    clipped = np.array([[-10.0, 5.0], [10.0, 5.0], [10.0, 10.0], [-10.0, 10.0]])
    assert mean_rgb(image, clipped)[1] > 0  # 画像の外にはみ出した分は数えない


def test_extract_series_marks_missing_faces_and_small_regions() -> None:
    arrays = build_facetrack(default_scenario())
    landmarks, present = arrays["landmarks"], arrays["present"].copy()
    rgb = np.full((480, 640, 3), 128, dtype=np.uint8)
    rgb[..., 0] = 200
    frames = [Frame(index=i, t=i / 30.0, rgb=rgb) for i in range(5)] + [
        Frame(index=100000, t=9999.0, rgb=rgb)  # 範囲外の番号で打ち切る
    ]
    present[2] = False
    series = extract_series(frames, landmarks[:5], present[:5], capture=3)
    assert series.snapshot is not None and series.snapshot.shape == rgb.shape
    assert np.isnan(series.rgb[2]).all() and (series.pixels[2] == 0).all()
    assert np.allclose(series.rgb[0, :, 0], 200.0)
    assert (series.pixels[0] >= MIN_PIXELS).all()
    tiny = extract_series(frames[:1], landmarks[:5], present[:5], min_pixels=10**9)
    assert np.isnan(tiny.rgb[0]).all() and tiny.snapshot is None


def test_overlay_draws_the_three_regions_without_changing_the_source() -> None:
    rgb = np.full((480, 640, 3), 120, dtype=np.uint8)
    before = rgb.copy()
    out = overlay_image(rgb, _frame_landmarks())
    assert out.shape == rgb.shape and (out != rgb).any()
    assert (rgb == before).all()
