import numpy as np
import pytest
from PIL import Image
from support import band_segmenter, frontal_landmarks, paint_face

from fd_appearance import aggregate, hair, images, pigment, report, weights
from fd_appearance.regions import build_regions


def test_median_helpers_and_enough_frames() -> None:
    lab, spread, count = aggregate.median_lab(
        [np.array([50.0, 1, 1]), np.array([52.0, 1, 1]), None, np.array([60.0, 1, 1])], 4
    )
    assert lab == pytest.approx([52.0, 1, 1])
    assert count == 3
    assert spread > 0
    assert aggregate.median_lab([np.array([50.0, 1, 1]), None, None, None], 4)[0] is None
    assert aggregate.median_lab([None, None], 2) == (None, 0.0, 0)
    assert aggregate.median_scalar([1.0, 3.0, None], 3)[0] == pytest.approx(2.0)
    assert aggregate.median_scalar([1.0, None, None], 3)[0] is None
    assert aggregate.enough(2, 3) and not aggregate.enough(1, 3) and not aggregate.enough(0, 0)


def test_confidence_falls_with_spread_and_few_frames() -> None:
    full = aggregate.confidence(0.0, 10.0, 12)
    assert full == aggregate.MAX_CONFIDENCE
    assert aggregate.confidence(5.0, 10.0, 12) < full
    assert aggregate.confidence(20.0, 10.0, 12) == 0.0
    assert aggregate.confidence(0.0, 10.0, 3) == pytest.approx(0.45)


def test_upscale_is_linear_not_nearest() -> None:
    probability = np.zeros((256, 256), dtype=np.float32)
    probability[:, 128:] = 1.0
    up = hair.upscale_probability(probability, 480, 640)
    assert up.shape == (480, 640)
    assert up.dtype == np.float32
    row = up[10]
    assert set(np.unique(row)) - {0.0, 1.0}  # 境界に中間の値がある（最近傍なら 0 と 1 だけ）
    assert hair.resize_rgb(np.zeros((480, 640, 3), dtype=np.uint8)).shape == (256, 256, 3)


def test_hair_mask_threshold_window_and_area() -> None:
    landmarks, box, scenario = frontal_landmarks()
    face = paint_face(landmarks, scenario.width, scenario.height)
    mask = hair.hair_mask(face.image, box, band_segmenter(box, (-0.15, 0.0)))
    assert mask is not None
    assert mask.shape == face.image.shape[:2]
    x0, y0, x1, y1 = (float(v) for v in box)
    area = (x1 - x0) * scenario.width * (y1 - y0) * scenario.height
    assert mask.sum() / area >= hair.MIN_AREA_RATIO
    # 顔の枠を広げた範囲の外（遠い背景）は、確率が高くても髪にしない。
    far = np.zeros((256, 256), dtype=np.float32)
    far[:20, :20] = 1.0
    assert hair.hair_mask(face.image, box, lambda _rgb: far) is None
    # 面積が顔の枠の 5% 未満なら None。
    assert hair.hair_mask(face.image, box, band_segmenter(box, (-0.01, 0.0))) is None
    # 確率が 0.7 未満なら髪にしない。
    weak = band_segmenter(box, (-0.15, 0.0))
    assert hair.hair_mask(face.image, box, lambda rgb: weak(rgb) * 0.6) is None


def test_head_window_is_clipped_to_the_image() -> None:
    rows, cols = hair.head_window(np.array([0.0, 0.0, 0.5, 0.5]), 100, 200)
    assert (rows.start, cols.start) == (0, 0)
    rows, cols = hair.head_window(np.array([0.5, 0.5, 1.0, 1.0]), 100, 200)
    assert (rows.stop, cols.stop) == (100, 200)


def test_pigment_axes_recover_known_amounts() -> None:
    def skin(melanin: float, hemoglobin: float, shading: float = 0.4) -> np.ndarray:
        od = melanin * pigment.MELANIN_OD + hemoglobin * pigment.HEMOGLOBIN_OD + shading * pigment.SHADING_OD
        linear = np.exp(-od)
        from fd_appearance.white_balance import linear_to_srgb

        return np.tile(linear_to_srgb(linear), (50, 1))

    base = pigment.pigment_indices(skin(0.3, 0.2))
    assert base[0] == pytest.approx(0.2, abs=0.02)
    assert base[1] == pytest.approx(0.3, abs=0.02)
    redder = pigment.pigment_indices(skin(0.3, 0.35))
    darker = pigment.pigment_indices(skin(0.6, 0.2))
    brighter_light = pigment.pigment_indices(skin(0.3, 0.2, shading=0.1))
    assert redder[0] > base[0] + 0.1
    assert redder[1] == pytest.approx(base[1], abs=0.03)
    assert darker[1] > base[1] + 0.2
    assert darker[0] == pytest.approx(base[0], abs=0.03)
    # 照明の強さ（陰影）が変わっても指標は動かない。
    assert brighter_light == pytest.approx(base, abs=0.02)
    assert np.isfinite(pigment.pigment_indices(np.zeros((30, 3), dtype=np.uint8))).all()


def test_ensure_model_downloads_once_and_cleans_up(tmp_path) -> None:
    calls: list[str] = []

    def fetch(url: str, destination) -> None:
        calls.append(url)
        destination.write_bytes(b"weights")

    path = weights.ensure_model(tmp_path / "m", "x.tflite", "http://example.test/x", fetch)
    assert path.read_bytes() == b"weights"
    assert weights.ensure_model(tmp_path / "m", "x.tflite", "http://example.test/x", fetch) == path
    assert calls == ["http://example.test/x"]
    assert [p.name for p in path.parent.iterdir()] == ["x.tflite"]


def test_ensure_model_failures_are_model_unavailable(tmp_path) -> None:
    def empty(_url: str, destination) -> None:
        destination.write_bytes(b"")

    def broken(_url: str, _destination) -> None:
        raise OSError("offline")

    for fetch in (empty, broken):
        with pytest.raises(weights.ModelUnavailableError):
            weights.ensure_model(tmp_path, "y.tflite", "http://example.test/y", fetch)
    assert list(tmp_path.iterdir()) == []


def test_default_downloader_reads_the_url(tmp_path, monkeypatch) -> None:
    import io

    class Response(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *_args) -> None:
            self.close()

    monkeypatch.setattr(weights.urllib.request, "urlopen", lambda url, timeout: Response(b"abc"))
    target = tmp_path / "file"
    weights._download("http://example.test/a", target)
    assert target.read_bytes() == b"abc"


def test_common_notes_say_how_white_balance_went() -> None:
    assert report.WHITE_APPLIED_NOTE in report.common_notes(0, 5)
    assert report.WHITE_MISSING_NOTE in report.common_notes(5, 5)
    partial = report.common_notes(2, 5)
    assert report.WHITE_PARTIAL_NOTE in partial
    assert report.LIGHTING_NOTE in partial


def test_images_are_drawn_with_all_regions_and_swatches(tmp_path) -> None:
    landmarks, box, scenario = frontal_landmarks()
    face = paint_face(landmarks, scenario.width, scenario.height)
    mask = hair.hair_mask(face.image, box, band_segmenter(box, (-0.15, 0.0)))
    overlay = images.draw_overlay(face.image, face.regions, mask)
    assert overlay.size == (scenario.width, scenario.height)
    changed = np.any(np.asarray(overlay) != face.image, axis=2)
    assert changed.sum() > 500
    plain = images.draw_overlay(face.image, face.regions, None)
    assert np.any(np.asarray(plain) != face.image)
    swatches = images.draw_swatches([("eye", np.array([40.0, 10, 20])), ("hair", None)])
    assert swatches.size[0] == 400
    path = tmp_path / "out" / "a.jpg"
    images.save_jpeg(swatches, path)
    assert Image.open(path).format == "JPEG"
    assert build_regions(landmarks, 640, 480).width == 640


def test_metrics_are_null_with_a_reason_when_nothing_could_be_measured(tmp_path) -> None:
    from fd_common.testing import run_main, synthetic_job

    from fd_appearance.measure import FrameMeasure

    def main(ctx) -> None:
        colors = report.write_metrics(ctx, [(0.0, FrameMeasure()), (1.0, FrameMeasure())], 2, False)
        assert colors == {"eye": None, "hair": None, "skin": None, "lips": None}

    result = run_main("appearance", main, synthetic_job(tmp_path))
    assert result["status"] == "ok"
    assert len(result["metrics"]) == 5
    for metric in result["metrics"]:
        assert metric["value"] is None
        assert metric["confidence"] is None
        assert metric["quality"]["usableRatio"] == 0.0
        assert report.WHITE_MISSING_NOTE in metric["quality"]["notes"]
