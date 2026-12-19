"""合成の前処理出力と試験データを作る（人物は映っていない）。契約 §12。

顔の点は、標準の顔の形を既知の向きに回して、弱透視（平行投影）で画像に置いたもの。
寸法の正解は `expected_measurements()` が返す。
"""

from __future__ import annotations

import json
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import av
import numpy as np

from fd_common.facemesh import (
    AUX_LANDMARKS,
    BLENDSHAPE_NAMES,
    IRIS_DIAMETER_MM,
    KEYPOINT_LANDMARKS,
    canonical_points,
    measure_keypoints,
    named_points,
)

SAMPLE_RATE = 16000


def rotation(yaw_deg: float, pitch_deg: float, roll_deg: float) -> np.ndarray:
    """契約 §5 の符号（yaw: 画面の右を向くと正、pitch: 上を向くと正、roll: 時計回りが正）の回転行列。"""
    yaw, pitch, roll = np.radians([yaw_deg, -pitch_deg, -roll_deg])
    ry = np.array([[np.cos(yaw), 0, np.sin(yaw)], [0, 1, 0], [-np.sin(yaw), 0, np.cos(yaw)]])
    rx = np.array([[1, 0, 0], [0, np.cos(pitch), -np.sin(pitch)], [0, np.sin(pitch), np.cos(pitch)]])
    rz = np.array([[np.cos(roll), -np.sin(roll), 0], [np.sin(roll), np.cos(roll), 0], [0, 0, 1]])
    return ry @ rx @ rz


@dataclass
class Scenario:
    """合成する動きの台本。配列はフレームごと。"""

    duration: float = 20.0
    fps: float = 30.0
    width: int = 640
    height: int = 480
    px_per_mm: float = 2.0
    center: tuple[float, float] = (0.5, 0.40)
    yaw: np.ndarray = field(default_factory=lambda: np.zeros(0))
    pitch: np.ndarray = field(default_factory=lambda: np.zeros(0))
    roll: np.ndarray = field(default_factory=lambda: np.zeros(0))
    jaw_open: np.ndarray = field(default_factory=lambda: np.zeros(0))
    blink: np.ndarray = field(default_factory=lambda: np.zeros(0))
    present: np.ndarray = field(default_factory=lambda: np.zeros(0, dtype=bool))
    resp_hz: float = 0.25
    scale_x: float = 1.0
    """顔の左半分（対象者の左）だけ横に引き伸ばす倍率。左右を取り違えていないかの試験に使う。"""

    @property
    def t(self) -> np.ndarray:
        return np.arange(round(self.duration * self.fps)) / self.fps


BLINK_TIMES = (2.0, 5.0, 9.5, 15.0, 18.0)
SPEECH_START = 15.0


def default_scenario(jaw_open: np.ndarray | None = None) -> Scenario:
    """既定の台本（20 秒）。

    0〜8 秒は正面で静止、8〜11 秒は画面の右へ 30 度まで向いて戻る、11〜14 秒は左へ 30 度、
    15 秒から発話（口の開閉）、19〜20 秒は顔が映っていない。瞬目は 2.0・5.0・9.5・15.0・18.0 秒。
    """
    scenario = Scenario()
    t = scenario.t
    yaw = np.zeros_like(t)
    right = (t >= 8) & (t < 11)
    left = (t >= 11) & (t < 14)
    yaw[right] = 30.0 * np.sin(np.pi * (t[right] - 8) / 3.0)
    yaw[left] = -30.0 * np.sin(np.pi * (t[left] - 11) / 3.0)
    blink = np.zeros_like(t)
    for start in BLINK_TIMES:
        phase = (t - start) / 0.2
        inside = (phase >= 0) & (phase <= 1)
        blink[inside] = np.sin(np.pi * phase[inside])
    scenario.yaw = yaw
    scenario.pitch = np.zeros_like(t)
    scenario.roll = np.zeros_like(t)
    scenario.jaw_open = np.zeros_like(t) if jaw_open is None else jaw_open
    scenario.blink = blink
    scenario.present = t < 19.0
    return scenario


def _posed_points(scenario: Scenario, index: int) -> np.ndarray:
    points = canonical_points().copy()
    if scenario.scale_x != 1.0:
        points[points[:, 0] > 0, 0] *= scenario.scale_x
    # 口の開き: 唇の合わせ目より下の点を、あごを中心に下げる。
    stomion_y = named_points(points)["stomion"][1]
    weight = np.clip((stomion_y - points[:, 1]) / 10.0, 0.0, 1.0)
    points[:, 1] -= weight * scenario.jaw_open[index] * 12.0
    return points


def build_facetrack(scenario: Scenario) -> dict[str, np.ndarray]:
    """台本から facetrack.npz の配列を作る（契約 §5）。"""
    t = scenario.t
    count = t.shape[0]
    nan = np.float32(np.nan)
    landmarks = np.full((count, 478, 3), nan, dtype=np.float32)
    blendshapes = np.full((count, len(BLENDSHAPE_NAMES)), nan, dtype=np.float32)
    head_matrix = np.full((count, 4, 4), nan, dtype=np.float32)
    head_euler = np.full((count, 3), nan, dtype=np.float32)
    box = np.full((count, 4), nan, dtype=np.float32)
    shoulders = np.zeros((count, 2, 3), dtype=np.float32)
    names = list(BLENDSHAPE_NAMES)
    cx, cy = scenario.center[0] * scenario.width, scenario.center[1] * scenario.height
    for index in range(count):
        breath = 0.004 * np.sin(2 * np.pi * scenario.resp_hz * t[index])
        # 左肩（対象者の左）は画面の右側。
        shoulders[index] = [[0.72, 0.92 - breath, 0.99], [0.28, 0.92 - breath, 0.99]]
        if not scenario.present[index]:
            continue
        matrix = rotation(scenario.yaw[index], scenario.pitch[index], scenario.roll[index])
        rotated = _posed_points(scenario, index) @ matrix.T
        px = cx + rotated[:, 0] * scenario.px_per_mm
        py = cy - rotated[:, 1] * scenario.px_per_mm
        landmarks[index, :, 0] = px / scenario.width
        landmarks[index, :, 1] = py / scenario.height
        landmarks[index, :, 2] = -rotated[:, 2] * scenario.px_per_mm / scenario.width
        row = np.zeros(len(names), dtype=np.float32)
        row[names.index("eyeBlinkLeft")] = row[names.index("eyeBlinkRight")] = scenario.blink[index]
        row[names.index("jawOpen")] = scenario.jaw_open[index]
        row[names.index("_neutral")] = max(0.0, 1.0 - scenario.blink[index] - scenario.jaw_open[index])
        blendshapes[index] = row
        transform = np.eye(4)
        transform[:3, :3] = matrix
        transform[:3, 3] = [0.0, 0.0, -500.0]
        head_matrix[index] = transform
        head_euler[index] = [scenario.yaw[index], scenario.pitch[index], scenario.roll[index]]
        box[index] = [
            px.min() / scenario.width,
            py.min() / scenario.height,
            px.max() / scenario.width,
            py.max() / scenario.height,
        ]
    return {
        "t": t.astype(np.float64),
        "present": scenario.present.astype(bool),
        "landmarks": landmarks,
        "blendshapes": blendshapes,
        "blendshape_names": np.asarray(names),
        "head_matrix": head_matrix,
        "head_euler": head_euler,
        "box": box,
        "shoulders": shoulders,
    }


def build_quality(scenario: Scenario) -> dict[str, Any]:
    t = scenario.t
    segments = []
    eye_distance = float(np.linalg.norm(_pupil_distance_mm()) * scenario.px_per_mm)
    for second in range(int(np.ceil(scenario.duration))):
        inside = (t >= second) & (t < second + 1)
        visible = bool(scenario.present[inside].all())
        segments.append(
            {
                "t0": float(second),
                "t1": float(second + 1),
                "usable": visible,
                "eyeDistancePx": eye_distance if visible else None,
                "brightness": 150.0 if visible else None,
                "motion": 0.0 if visible else None,
                "reasons": [] if visible else ["no_face"],
            }
        )
    return {"version": 1, "segments": segments}


def _pupil_distance_mm() -> np.ndarray:
    points = named_points(canonical_points())
    return points["pupil_l"] - points["pupil_r"]


def build_meta(scenario: Scenario, has_audio: bool) -> dict[str, Any]:
    count = scenario.t.shape[0]
    return {
        "version": 1,
        "durationSec": scenario.duration,
        "frameCount": count,
        "fps": scenario.fps,
        "width": scenario.width,
        "height": scenario.height,
        "hasAudio": has_audio,
        "videoCodec": "h264",
        "bitrateKbps": None,
        "subjectPresentRatio": float(scenario.present.mean()),
        "faceCountMax": 1,
    }


def expected_measurements() -> dict[str, Any]:
    """標準の顔の形そのものから求めた正解（mm、度、比）。顔パーツの計測の受け入れ試験が使う。"""
    points = canonical_points()
    key = named_points(points)
    aux = named_points(points, AUX_LANDMARKS)
    return {
        "irisDiameterMm": IRIS_DIAMETER_MM,
        "keypoints": {name: [round(float(value), 3) for value in point] for name, point in key.items()},
        "measurements": {name: round(value, 4) for name, value in measure_keypoints(key, aux).items()},
    }


# 動画と音声


def face_region(scenario: Scenario) -> tuple[int, int, int, int]:
    """合成動画で「肌」として塗る矩形（x0, y0, x1, y1。画素）。正面の顔の点をすべて含む。"""
    arrays = build_facetrack(Scenario(**{**scenario.__dict__, "yaw": scenario.yaw * 0}))
    visible = arrays["present"]
    x = arrays["landmarks"][visible, :, 0] * scenario.width
    y = arrays["landmarks"][visible, :, 1] * scenario.height
    return int(x.min()) - 4, int(y.min()) - 4, int(x.max()) + 4, int(y.max()) + 4


def write_pulse_video(path: Path, scenario: Scenario, pulse_hz: float = 1.2) -> None:
    """肌色の矩形の色が pulse_hz で微小に変わり、下部の帯が呼吸の周期で上下する動画を書く。"""
    x0, y0, x1, y1 = face_region(scenario)
    path.parent.mkdir(parents=True, exist_ok=True)
    with av.open(str(path), "w") as container:
        stream = container.add_stream("libx264", rate=round(scenario.fps))
        stream.width, stream.height = scenario.width, scenario.height
        stream.pix_fmt = "yuv444p"
        stream.options = {"crf": "12", "preset": "medium"}
        for index, t in enumerate(scenario.t):
            image = np.full((scenario.height, scenario.width, 3), 96, dtype=np.float32)
            wave_value = np.sin(2 * np.pi * pulse_hz * t)
            # 血液の量の変化は緑で最も大きく、赤と青では小さい。
            image[y0:y1, x0:x1] = [
                200.0 + 0.6 * wave_value,
                150.0 + 1.5 * wave_value,
                125.0 + 0.4 * wave_value,
            ]
            top = round(float((0.92 - 0.004 * np.sin(2 * np.pi * scenario.resp_hz * t)) * scenario.height))
            image[top:, :] = [60.0, 70.0, 110.0]
            # 1 未満の変化を残すため、位置で決まる固定の誤差拡散を使って丸める。
            dither = ((np.indices(image.shape[:2]).sum(axis=0) * 0.6180339887) % 1.0)[..., None]
            frame = av.VideoFrame.from_ndarray(
                np.clip(np.floor(image + dither), 0, 255).astype(np.uint8), "rgb24"
            )
            frame.pts = index
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)


def read_wav(path: Path) -> np.ndarray:
    """16kHz・モノラル・16bit の WAV を −1〜1 の配列で読む。"""
    with wave.open(str(path), "rb") as handle:
        if handle.getframerate() != SAMPLE_RATE or handle.getnchannels() != 1 or handle.getsampwidth() != 2:
            raise ValueError(f"{path} must be 16 kHz mono 16-bit PCM")
        raw = handle.readframes(handle.getnframes())
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def write_wav(path: Path, samples: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = (np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(SAMPLE_RATE)
        handle.writeframes(pcm.tobytes())


def place_speech(speech: np.ndarray, duration: float, start: float = SPEECH_START) -> np.ndarray:
    """無音の中の start 秒の位置に発話を置く（収まらない分は切る）。"""
    track = np.zeros(round(duration * SAMPLE_RATE), dtype=np.float32)
    offset = round(start * SAMPLE_RATE)
    length = max(0, min(speech.shape[0], track.shape[0] - offset))
    track[offset : offset + length] = speech[:length]
    return track


def jaw_from_audio(track: np.ndarray, scenario: Scenario) -> np.ndarray:
    """音声の大きさの包絡から、口の開き（0〜0.6）をフレームごとに作る。音と口が同時に動く。"""
    hop = round(SAMPLE_RATE / scenario.fps)
    count = scenario.t.shape[0]
    padded = np.pad(track, (0, max(0, count * hop - track.shape[0])))
    energy = np.sqrt((padded[: count * hop].reshape(count, hop) ** 2).mean(axis=1))
    smooth = np.convolve(energy, np.ones(3) / 3.0, mode="same")
    peak = float(smooth.max())
    return (smooth / peak * 0.6 if peak > 0 else smooth).astype(np.float64)


def write_prepare(prepare_dir: Path, scenario: Scenario, audio: np.ndarray | None = None) -> None:
    """前処理の出力一式（meta.json、quality.json、facetrack.npz、あれば audio.wav、result.json）を書く。"""
    prepare_dir.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(prepare_dir / "facetrack.npz", **build_facetrack(scenario))
    (prepare_dir / "meta.json").write_text(
        json.dumps(build_meta(scenario, audio is not None)), encoding="utf-8"
    )
    (prepare_dir / "quality.json").write_text(json.dumps(build_quality(scenario)), encoding="utf-8")
    if audio is not None:
        write_wav(prepare_dir / "audio.wav", audio)
    unusable = [segment for segment in build_quality(scenario)["segments"] if not segment["usable"]]
    result = {
        "schemaVersion": 1,
        "stage": "prepare",
        "status": "ok",
        "reason": None,
        "message": None,
        "startedAt": "2026-12-16T00:00:00.000Z",
        "finishedAt": "2026-12-16T00:00:05.000Z",
        "models": [],
        "metrics": [],
        "segments": [
            {
                "kind": "prepare.unusable",
                "t0": segment["t0"],
                "t1": segment["t1"],
                "label": segment["reasons"][0],
                "confidence": None,
                "data": {},
            }
            for segment in unusable
        ],
        "artifacts": [
            {
                "kind": "json",
                "name": "prepare.quality",
                "path": "quality.json",
                "mediaType": "application/json",
                "description": "1秒ごとの品質判定",
            }
        ],
    }
    (prepare_dir / "result.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")


def write_manifest(
    job_dir: Path, video_path: Path, scopes: list[str], stages: list[str], language: str = "auto"
) -> None:
    job_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "version": 1,
        "jobId": "22222222-2222-4222-8222-222222222222",
        "videoId": "11111111-1111-4111-8111-111111111111",
        "videoPath": str(video_path),
        "jobDir": str(job_dir),
        "dataDir": str(job_dir.parent),
        "modelsDir": str(job_dir.parent / "models"),
        "scopes": scopes,
        "stages": stages,
        "subjectHint": None,
        "language": language,
    }
    (job_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")


__all__ = [
    "BLINK_TIMES",
    "KEYPOINT_LANDMARKS",
    "SAMPLE_RATE",
    "SPEECH_START",
    "Scenario",
    "build_facetrack",
    "build_meta",
    "build_quality",
    "default_scenario",
    "expected_measurements",
    "face_region",
    "jaw_from_audio",
    "place_speech",
    "read_wav",
    "rotation",
    "write_manifest",
    "write_prepare",
    "write_pulse_video",
    "write_wav",
]
