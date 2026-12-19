import json
from pathlib import Path

import numpy as np
import pytest

from fd_common import contract as contract_module
from fd_common.contract import contract_dir, repo_root, validation_errors
from fd_common.facemesh import (
    AUX_LANDMARKS,
    BLENDSHAPE_NAMES,
    IRIS_LEFT,
    IRIS_RIGHT,
    KEYPOINT_LANDMARKS,
    canonical_points,
    named_points,
)
from fd_common.heavy import heavy_lock, lock_path
from fd_common.prepare import check_facetrack, load_prepare
from fd_common.synthetic import (
    BLINK_TIMES,
    SAMPLE_RATE,
    Scenario,
    build_facetrack,
    default_scenario,
    expected_measurements,
    face_region,
    jaw_from_audio,
    place_speech,
    read_wav,
    rotation,
    write_pulse_video,
    write_wav,
)
from fd_common.testing import synthetic_job
from fd_common.video import _apply_rotation, _rotation, iter_frames, read_meta


def short_scenario(seconds: float = 1.0) -> Scenario:
    scenario = Scenario(duration=seconds, width=160, height=120, px_per_mm=0.5)
    count = scenario.t.shape[0]
    scenario.yaw = np.zeros(count)
    scenario.pitch = np.zeros(count)
    scenario.roll = np.zeros(count)
    scenario.jaw_open = np.zeros(count)
    scenario.blink = np.zeros(count)
    scenario.present = np.ones(count, dtype=bool)
    return scenario


def test_contract_files_are_found(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    assert (repo_root() / "package.json").exists()
    assert contract_dir() == repo_root() / "shared" / "generated"
    assert "prepare" in contract_module.contract()["stages"]
    assert set(contract_module.contract()["keypointNames"]) == set(KEYPOINT_LANDMARKS)
    assert validation_errors("quality", {"version": 2, "segments": []}) == ["version: 1 was expected"]
    monkeypatch.setenv("FD_CONTRACT_DIR", str(tmp_path))
    assert contract_dir() == tmp_path


def test_face_mesh_tables_are_consistent() -> None:
    points = canonical_points()
    assert points.shape == (478, 3)
    assert len(BLENDSHAPE_NAMES) == 52 and BLENDSHAPE_NAMES[0] == "_neutral"
    key = named_points(points)
    # 原点は両瞳孔の中点。+x は対象者の左。
    np.testing.assert_allclose(key["pupil_l"] + key["pupil_r"], 0.0, atol=1e-9)
    for name in KEYPOINT_LANDMARKS:
        if name.endswith("_l"):
            mirrored = key[name[:-2] + "_r"] * [-1, 1, 1]
            assert key[name][0] > 0
            np.testing.assert_allclose(key[name], mirrored, atol=0.01)
    aux = named_points(points, AUX_LANDMARKS)
    assert aux["chin_side_l"][0] > 0 > aux["chin_side_r"][0]
    for iris in (IRIS_LEFT, IRIS_RIGHT):
        ring = points[list(iris["ring"])]
        assert np.linalg.norm(ring[0] - ring[2]) == pytest.approx(11.7)
        assert np.linalg.norm(ring[1] - ring[3]) == pytest.approx(11.7)
    assert key["nose_tip"][2] > key["cheek_l"][2]
    assert key["forehead_top"][1] > 0 > key["chin_tip"][1]


def test_rotation_signs_follow_the_contract() -> None:
    nose, up = np.array([0.0, 0.0, 1.0]), np.array([0.0, 1.0, 0.0])
    assert (rotation(30, 0, 0) @ nose)[0] > 0  # yaw: 画面の右を向くと正
    assert (rotation(0, 30, 0) @ nose)[1] > 0  # pitch: 上を向くと正
    assert (rotation(0, 0, 30) @ up)[0] > 0  # roll: 時計回りが正
    np.testing.assert_allclose(rotation(0, 0, 0), np.eye(3), atol=1e-12)


def test_synthetic_facetrack_follows_the_contract() -> None:
    scenario = default_scenario()
    arrays = build_facetrack(scenario)
    assert check_facetrack(arrays) == []
    assert arrays["landmarks"].dtype == np.float32
    visible = arrays["present"]
    assert visible.sum() == 570 and not visible[-1]
    assert np.isnan(arrays["landmarks"][~visible]).all()
    landmarks = arrays["landmarks"][visible]
    assert np.nanmin(landmarks[..., :2]) > 0 and np.nanmax(landmarks[..., :2]) < 1
    # 対象者の左目は画面の右側。
    assert landmarks[0, IRIS_LEFT["center"], 0] > landmarks[0, IRIS_RIGHT["center"], 0]
    # 鼻は手前（z が負）。
    assert landmarks[0, 4, 2] < landmarks[0, 234, 2]
    # 画面の右を向くと、鼻先は右へ動く。
    right = int(np.argmax(scenario.yaw))
    assert arrays["head_euler"][right, 0] == pytest.approx(30.0, abs=0.1)
    assert landmarks[right, 4, 0] > landmarks[0, 4, 0]
    names = list(arrays["blendshape_names"])
    blink = arrays["blendshapes"][:, names.index("eyeBlinkLeft")]
    for start in BLINK_TIMES:
        assert blink[round((start + 0.1) * scenario.fps)] > 0.9
    assert arrays["shoulders"][0, 0, 0] > arrays["shoulders"][0, 1, 0]


def test_expected_measurements_can_be_recovered_from_a_frontal_frame() -> None:
    scenario = default_scenario()
    arrays = build_facetrack(scenario)
    frame = arrays["landmarks"][0].astype(np.float64)
    pixels = frame[:, :2] * [scenario.width, scenario.height]
    iris = np.linalg.norm(pixels[469] - pixels[471])
    mm_per_pixel = 11.7 / iris
    expected = expected_measurements()["measurements"]
    width = abs(pixels[454, 0] - pixels[234, 0]) * mm_per_pixel
    height = abs(pixels[10, 1] - pixels[152, 1]) * mm_per_pixel
    assert width == pytest.approx(expected["face.width"], rel=0.005)
    assert height == pytest.approx(expected["face.height"], rel=0.005)
    assert expected["eyes.interpupillary"] == pytest.approx(63.0, abs=0.5)
    assert expected["nose.tipProjection"] > 0 > expected["jaw.chinProjection"]
    assert set(expected_measurements()["keypoints"]) == set(KEYPOINT_LANDMARKS)


def test_left_side_can_be_made_different() -> None:
    scenario = default_scenario()
    scenario.scale_x = 1.2
    pixels = build_facetrack(scenario)["landmarks"][0, :, 0] * scenario.width
    left = abs(pixels[263] - pixels[362])
    right = abs(pixels[133] - pixels[33])
    assert left == pytest.approx(right * 1.2, rel=0.01)


def test_jaw_opening_moves_the_chin_and_follows_audio(tmp_path: Path) -> None:
    speech = (np.sin(2 * np.pi * 200 * np.arange(SAMPLE_RATE) / SAMPLE_RATE) * 0.5).astype(np.float32)
    path = tmp_path / "a" / "speech.wav"
    write_wav(path, speech)
    np.testing.assert_allclose(read_wav(path), speech, atol=1e-4)
    scenario = default_scenario()
    track = place_speech(read_wav(path), scenario.duration)
    assert track.shape[0] == 20 * SAMPLE_RATE
    assert np.abs(track[: 15 * SAMPLE_RATE]).max() == 0
    assert place_speech(speech, 15.5).shape[0] == round(15.5 * SAMPLE_RATE)
    jaw = jaw_from_audio(track, scenario)
    assert jaw.max() == pytest.approx(0.6, abs=0.01)
    assert jaw[: 14 * 30].max() == 0 and jaw[round(15.5 * 30)] > 0.5
    assert jaw_from_audio(np.zeros(100, dtype=np.float32), scenario).max() == 0
    talking = default_scenario(jaw)
    arrays = build_facetrack(talking)
    assert arrays["landmarks"][round(15.5 * 30), 152, 1] > arrays["landmarks"][0, 152, 1]

    bad = tmp_path / "bad.wav"
    import wave

    with wave.open(str(bad), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(44100)
        handle.writeframes(b"\x00" * 8)
    with pytest.raises(ValueError, match="16 kHz mono"):
        read_wav(bad)


def test_prepare_output_loads_and_is_checked(tmp_path: Path) -> None:
    audio = np.zeros(SAMPLE_RATE, dtype=np.float32)
    job_dir = synthetic_job(tmp_path, audio=audio)
    prepare_dir = job_dir / "stages" / "prepare"
    data = load_prepare(prepare_dir)
    assert data.frame_count == 600 and data.meta["hasAudio"] is True
    assert data.audio_path == prepare_dir / "audio.wav"
    assert data.bs("jawOpen").shape == (600,)
    with pytest.raises(KeyError, match="unknown blendshape"):
        data.bs("jawOpenLeft")
    mask = data.usable_mask()
    assert mask[:570].all() and not mask[570:].any()

    (prepare_dir / "audio.wav").unlink()
    assert load_prepare(prepare_dir).audio_path is None

    arrays = dict(np.load(prepare_dir / "facetrack.npz"))
    assert check_facetrack({name: value for name, value in arrays.items() if name != "box"}) == [
        "missing array: box"
    ]
    arrays["landmarks"] = arrays["landmarks"][:, :468]
    assert "landmarks" in check_facetrack(arrays)[0]

    meta = json.loads((prepare_dir / "meta.json").read_text(encoding="utf-8"))
    (prepare_dir / "meta.json").write_text(json.dumps({**meta, "frameCount": 599}), encoding="utf-8")
    with pytest.raises(ValueError, match="differs from meta\\.frameCount"):
        load_prepare(prepare_dir)
    (prepare_dir / "meta.json").write_text(json.dumps({**meta, "fps": "30"}), encoding="utf-8")
    with pytest.raises(ValueError, match="meta\\.json fps"):
        load_prepare(prepare_dir)


def test_frames_are_counted_from_the_start(tmp_path: Path) -> None:
    scenario = short_scenario()
    path = tmp_path / "video" / "short.mp4"
    write_pulse_video(path, scenario)
    frames = list(iter_frames(path))
    assert [frame.index for frame in frames] == list(range(30))
    assert frames[0].t == 0.0 and frames[15].t == pytest.approx(0.5, abs=1e-3)
    assert frames[0].rgb.shape == (120, 160, 3) and frames[0].rgb.dtype == np.uint8
    x0, y0, x1, y1 = face_region(scenario)
    skin = frames[0].rgb[(y0 + y1) // 2, (x0 + x1) // 2].astype(int)
    assert abs(skin[0] - 200) <= 3 and abs(skin[1] - 150) <= 3
    picked = list(iter_frames(path, start=4, stop=20, step=5))
    assert [frame.index for frame in picked] == [4, 9, 14, 19]
    assert picked[1].t == pytest.approx(frames[9].t)
    with pytest.raises(ValueError):
        next(iter_frames(path, step=0))

    meta = read_meta(path)
    assert meta["frameCount"] == 30 and meta["fps"] == pytest.approx(30.0, rel=1e-3)
    assert meta["durationSec"] == pytest.approx(1.0, rel=1e-3)
    assert (meta["width"], meta["height"], meta["hasAudio"], meta["videoCodec"]) == (160, 120, False, "h264")


def test_rotation_metadata_is_applied() -> None:
    image = np.arange(6, dtype=np.uint8).reshape(2, 3, 1).repeat(3, axis=2)
    assert _apply_rotation(image, 0) is image
    turned = _apply_rotation(image, 90)
    assert turned.shape == (3, 2, 3)
    # 時計回りに 90 度: 左下の画素が左上に来る。
    assert turned[0, 0, 0] == image[1, 0, 0]
    assert _apply_rotation(image, 180)[0, 0, 0] == image[1, 2, 0]

    class Fake:
        def __init__(self, rotation: float | None) -> None:
            self.rotation = rotation

    assert _rotation(Fake(None)) == 0
    assert _rotation(Fake(-90)) == 90
    assert _rotation(Fake(90)) == 270
    assert _rotation(Fake(180)) == 180


def test_heavy_lock_is_exclusive(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from filelock import Timeout

    assert lock_path().name == "face-detector-heavy.lock"
    monkeypatch.setenv("FD_HEAVY_LOCK", str(tmp_path / "heavy.lock"))
    assert lock_path() == tmp_path / "heavy.lock"
    with heavy_lock():
        from filelock import FileLock

        with pytest.raises(Timeout):
            FileLock(str(lock_path()), timeout=0.05).acquire()
    with heavy_lock(timeout=1):
        pass


def test_fixture_job_copies_the_committed_job(tmp_path: Path) -> None:
    from fd_common.stage import load_manifest
    from fd_common.testing import fixture_job

    job_dir = fixture_job(tmp_path)
    manifest = load_manifest(job_dir)
    assert manifest.job_dir == job_dir and manifest.video_path.name == "pulse-72bpm-20s.mp4"
    assert load_prepare(job_dir / "stages" / "prepare").frame_count == 600
    for stage in manifest.stages:
        result = json.loads((job_dir / "stages" / stage / "result.json").read_text(encoding="utf-8"))
        assert validation_errors("stage-result", result) == [], stage
        assert result["status"] == "ok"
        for artifact in result["artifacts"]:
            assert (job_dir / "stages" / stage / artifact["path"]).is_file()


def test_synthetic_job_can_include_the_video(tmp_path: Path) -> None:
    job_dir = synthetic_job(tmp_path, scenario=short_scenario(0.2), video=True)
    assert len(list(iter_frames(tmp_path / "source.mp4"))) == 6
    assert load_prepare(job_dir / "stages" / "prepare").frame_count == 6


def test_saved_frames_exclude_everything_outside_subject() -> None:
    from fd_common.prepare import subject_image

    source = np.full((100, 100, 3), 145, dtype=np.uint8)
    masked = subject_image(source, np.array([0.2, 0.3, 0.6, 0.7]))
    assert np.all(masked[30:70, 20:60] == 145)
    assert np.count_nonzero(masked) == 40 * 40 * 3
    assert not np.any(subject_image(source, np.full(4, np.nan)))
    assert np.all(source == 145)
