import json
from itertools import combinations
from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import repo_root, validation_errors
from fd_common.prepare import load_prepare
from fd_common.synthetic import SAMPLE_RATE, read_wav
from fd_common.testing import ANALYSIS_SCOPES, plan_stages, run_main
from support import ScriptedFace, ScriptedPose, detectors, make_job, raw_faces_from_scenario, short_scenario

from fd_prepare import pipeline
from fd_prepare.pipeline import run
from fd_prepare.types import Detectors, RawFace

FIXTURE_VIDEO = repo_root() / "fixtures" / "video" / "testsrc-2s.mp4"
OTHER = 0.777


def read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def other_person(face: RawFace, scale: float = 0.3, center: tuple[float, float] = (0.86, 0.3)) -> RawFace:
    """対象者から離れた位置にいる、小さな別人。値は目印の 0.777。"""
    landmarks = face.landmarks.copy()
    landmarks[:, :2] = (landmarks[:, :2] - [0.5, 0.4]) * scale + center
    return RawFace(
        landmarks, np.full(52, OTHER, dtype=np.float32), face.blendshape_names, face.matrix * 0 + np.eye(4)
    )


def run_prepare(job_dir: Path, open_detectors) -> dict:
    return run_main("prepare", lambda ctx: run(ctx, open_detectors), job_dir)


def test_full_run_writes_the_contract_outputs(tmp_path: Path) -> None:
    scenario = short_scenario()
    faces, poses = raw_faces_from_scenario(scenario)
    for i in range(5):
        faces[40 + i] = [*faces[40 + i], other_person(faces[40 + i][0])]
        poses[40 + i] = [*poses[40 + i], np.array([[0.95, 0.9, 0.9], [0.77, 0.9, 0.9]], dtype=np.float32)]
    job_dir = make_job(tmp_path, scenario)
    closed: list[bool] = []
    models = [{"name": "m", "version": "1", "license": "Apache-2.0", "source": "https://example.invalid"}]

    def open_(_models_dir: Path) -> Detectors:
        return Detectors(
            ScriptedFace(faces), ScriptedPose(poses), close=lambda: closed.append(True), models=models
        )

    result = run_prepare(job_dir, open_)
    assert (result["status"], result["reason"]) == ("ok", None)
    assert closed == [True]
    assert result["models"] == models
    assert validation_errors("stage-result", result) == []

    stage_dir = job_dir / "stages" / "prepare"
    data = load_prepare(stage_dir)  # 契約どおりでなければ例外になる
    meta = data.meta
    assert (meta["frameCount"], meta["width"], meta["height"]) == (120, 640, 480)
    assert meta["subjectPresentRatio"] == pytest.approx(0.75)
    assert meta["faceCountMax"] == 2 and meta["hasAudio"] is False
    assert data.audio_path is None

    # 追跡と頭の向き: 台本どおり。見えないフレームは NaN。
    assert data.present.tolist() == scenario.present.tolist()
    shown = data.present
    assert data.head_euler[shown] == pytest.approx(
        np.stack([scenario.yaw, scenario.pitch, scenario.roll], axis=1)[shown], abs=1e-3
    )
    assert data.head_euler[10] == pytest.approx([0, 0, 0], abs=1e-3)
    assert data.head_euler[45] == pytest.approx([20, 0, 10], abs=1e-3)
    assert data.head_euler[75] == pytest.approx([0, 15, 0], abs=1e-3)
    for name in ("landmarks", "blendshapes", "head_matrix", "head_euler", "box"):
        assert np.isnan(getattr(data, name)[~shown]).all(), name
        assert not np.isnan(getattr(data, name)[shown]).any(), name
    assert data.blendshape_names[0] == "_neutral"
    assert not np.isnan(data.shoulders[shown]).any() and np.isnan(data.shoulders[~shown]).all()

    # 対象者以外の情報は、どの出力にも無い。
    for name in ("landmarks", "blendshapes", "head_matrix", "box", "shoulders"):
        values = getattr(data, name)
        assert not np.isclose(values[np.isfinite(values)], OTHER).any(), name
    assert data.shoulders[40:45, :, 0].max() < 0.9

    # 品質: 最後の 1 秒は顔が映っていない。
    segments = data.quality["segments"]
    assert [s["usable"] for s in segments] == [True, True, True, False]
    assert segments[3]["reasons"] == ["no_face"]
    assert segments[0]["eyeDistancePx"] == pytest.approx(124.0, rel=0.03)
    assert segments[0]["brightness"] == pytest.approx(0.299 * 200 + 0.587 * 150 + 0.114 * 125, abs=3)
    assert [(s["kind"], s["t0"], s["t1"], s["label"]) for s in result["segments"]] == [
        ("prepare.unusable", 3.0, 4.0, "no_face")
    ]

    # 成果物
    assert [(a["name"], a["path"]) for a in result["artifacts"]] == [
        ("prepare.quality", "quality.json"),
        ("prepare.track_overlay", "debug/track_overlay.jpg"),
    ]
    assert (stage_dir / "debug" / "track_overlay.jpg").stat().st_size > 1000
    keyframes = read(stage_dir / "keyframes" / "keyframes.json")
    assert validation_errors("keyframes", keyframes) == []
    assert 1 <= len(keyframes) <= 8
    assert all(entry["t"] < 3.0 for entry in keyframes)
    assert [e["file"] for e in keyframes] == [f"kf_{i:02d}.jpg" for i in range(len(keyframes))]
    assert all((stage_dir / "keyframes" / e["file"]).is_file() for e in keyframes)
    assert sorted(p.name for p in (stage_dir / "keyframes").iterdir()) == sorted(
        [*(e["file"] for e in keyframes), "keyframes.json"]
    )
    # 代表フレームは、正面に近いフレームも含む。
    assert any(e["t"] < 1.0 for e in keyframes)


def test_hint_selects_who_is_followed(tmp_path: Path) -> None:
    scenario = short_scenario()
    faces, poses = raw_faces_from_scenario(scenario)
    both = [[f[0], other_person(f[0])] if f else [] for f in faces]
    job_dir = make_job(tmp_path, scenario, hint={"t": 0.5, "x": 0.5, "y": 0.4})
    result = run_prepare(job_dir, detectors(ScriptedFace(both), ScriptedPose(poses)))
    assert result["status"] == "ok"
    data = load_prepare(job_dir / "stages" / "prepare")
    assert np.array_equal(data.blendshapes[10], faces[10][0].blendshapes)
    assert not np.isclose(data.blendshapes[np.isfinite(data.blendshapes)], OTHER).any()
    assert data.present.tolist() == scenario.present.tolist()
    assert data.meta["faceCountMax"] == 2

    job_dir = make_job(
        tmp_path / "small", scenario, hint={"t": 0.5, "x": 0.86, "y": 0.3}, video=tmp_path / "source.mp4"
    )
    result = run_prepare(job_dir, detectors(ScriptedFace(both), ScriptedPose(poses)))
    assert result["status"] == "ok"
    data = load_prepare(job_dir / "stages" / "prepare")
    assert np.allclose(data.blendshapes[data.present], OTHER)


def test_two_people_without_a_hint_is_ambiguous_but_keeps_the_meta(tmp_path: Path) -> None:
    scenario = short_scenario()
    faces, poses = raw_faces_from_scenario(scenario)
    both = [[f[0], other_person(f[0])] if f else [] for f in faces]
    job_dir = make_job(tmp_path, scenario)
    result = run_prepare(job_dir, detectors(ScriptedFace(both), ScriptedPose(poses)))
    assert (result["status"], result["reason"]) == ("skipped", "subject_ambiguous")
    assert result["message"] == "対象者を画面上で指定してください"
    stage_dir = job_dir / "stages" / "prepare"
    meta = read(stage_dir / "meta.json")
    assert validation_errors("prepare-meta", meta) == []
    assert meta["subjectPresentRatio"] == 0.0 and meta["faceCountMax"] == 2
    assert not (stage_dir / "facetrack.npz").exists()


def test_hint_that_matches_no_face_is_ambiguous(tmp_path: Path) -> None:
    scenario = short_scenario()
    faces, poses = raw_faces_from_scenario(scenario)
    job_dir = make_job(tmp_path, scenario, hint={"t": 0.5, "x": 0.02, "y": 0.98})
    result = run_prepare(job_dir, detectors(ScriptedFace(faces), ScriptedPose(poses)))
    assert (result["status"], result["reason"]) == ("skipped", "subject_ambiguous")
    assert (job_dir / "stages" / "prepare" / "meta.json").is_file()


def test_video_without_any_face_keeps_only_meta(tmp_path: Path) -> None:
    job_dir = make_job(tmp_path, short_scenario(), video=FIXTURE_VIDEO)
    result = run_prepare(job_dir, detectors(ScriptedFace([])))
    assert (result["status"], result["reason"]) == ("skipped", "no_face")
    stage_dir = job_dir / "stages" / "prepare"
    meta = read(stage_dir / "meta.json")
    assert validation_errors("prepare-meta", meta) == []
    assert (meta["hasAudio"], meta["frameCount"], meta["faceCountMax"]) == (True, 60, 0)
    assert not (stage_dir / "audio.wav").exists()
    assert not (stage_dir / "facetrack.npz").exists() and not (stage_dir / "quality.json").exists()
    assert result["artifacts"] == [] and result["segments"] == []


def test_inconsistent_frame_counts_fail_instead_of_writing_a_misaligned_track(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    scenario = short_scenario()
    faces, poses = raw_faces_from_scenario(scenario)
    real_scan = pipeline.scan_video

    def short_scan(frames, *args, **kwargs):
        scan = real_scan([next(iter(frames))], *args, **kwargs)
        return scan

    monkeypatch.setattr(pipeline, "scan_video", short_scan)
    job_dir = make_job(tmp_path, scenario)
    result = run_prepare(job_dir, detectors(ScriptedFace(faces), ScriptedPose(poses)))
    assert (result["status"], result["reason"]) == ("failed", "crashed")
    assert "scanned frames" in result["message"]


def test_a_video_without_frames_fails(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(pipeline, "read_meta", lambda _path: {"frameCount": 0})
    job_dir = make_job(tmp_path, short_scenario(), video=FIXTURE_VIDEO)
    result = run_prepare(job_dir, detectors(ScriptedFace([])))
    assert (result["status"], result["reason"]) == ("failed", "crashed")
    assert "no frames" in result["message"]


@pytest.mark.parametrize(
    ("speech", "multiple", "moving"),
    [(False, False, True), (True, True, True), (True, False, False), (True, False, True)],
)
def test_only_the_visible_speaking_subject_has_audio(
    tmp_path: Path, speech: bool, multiple: bool, moving: bool
) -> None:
    scenario = short_scenario(2.0)
    if moving:
        scenario.jaw_open[:20:2] = 0.5
    scenario.present[50:] = False
    faces, poses = raw_faces_from_scenario(scenario)
    if multiple:
        faces[10].append(other_person(faces[10][0]))
    job = make_job(tmp_path, scenario, video=FIXTURE_VIDEO, speech=speech)
    wav = job / "stages" / "prepare" / "audio.wav"
    wav.parent.mkdir(parents=True, exist_ok=True)
    wav.write_bytes(b"obsolete")
    result = run_prepare(job, detectors(ScriptedFace(faces), ScriptedPose(poses)))
    assert result["status"] == "ok", result
    if not speech or multiple or not moving:
        assert not wav.exists()
        return
    samples = read_wav(wav)
    assert abs(len(samples) / SAMPLE_RATE - 2.0) <= 0.1
    assert np.any(samples[: SAMPLE_RATE // 2])
    assert not np.any(samples[SAMPLE_RATE:])


VALID_SCOPES = [
    scopes
    for count in range(1, len(ANALYSIS_SCOPES) + 1)
    for scopes in combinations(ANALYSIS_SCOPES, count)
    if "ethnicity" not in scopes or "appearance" in scopes
]


@pytest.mark.parametrize("scopes", VALID_SCOPES, ids=lambda scopes: "+".join(scopes))
def test_audio_files_on_completion_and_interrupt(
    tmp_path: Path, scopes, monkeypatch: pytest.MonkeyPatch
) -> None:
    scenario = short_scenario(2.0)
    scenario.jaw_open[:20:2] = 0.5
    job = make_job(tmp_path, scenario, video=FIXTURE_VIDEO)
    manifest = job / "manifest.json"
    manifest.write_text(json.dumps({**read(manifest), "scopes": scopes, "stages": plan_stages(scopes)}))
    wav = job / "stages" / "prepare" / "audio.wav"

    def prepare():
        faces, poses = raw_faces_from_scenario(scenario)
        return run_prepare(job, detectors(ScriptedFace(faces), ScriptedPose(poses)))

    assert prepare()["status"] == "ok"
    assert wav.is_file() == ("speech" in scopes)

    def interrupt(*_args):
        raise SystemExit(143)

    monkeypatch.setattr(pipeline, "_render_images", interrupt)
    with pytest.raises(SystemExit, match="143"):
        prepare()
    assert not wav.exists()
