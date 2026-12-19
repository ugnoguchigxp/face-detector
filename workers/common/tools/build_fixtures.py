"""fixtures/ の合成データを作る（契約 §12）。`bun scripts/fixtures-build.ts` から呼ばれる。

使い方: uv run --project workers/common python workers/common/tools/build_fixtures.py <fixtures のパス>
先に fixtures/audio/say-en.wav があること（scripts/fixtures-build.ts が作る）。
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path
from typing import Any

import av
import numpy as np

from fd_common import StageContext
from fd_common.contract import validation_errors
from fd_common.facemesh import AUX_LANDMARKS, canonical_points, measure_keypoints, named_points
from fd_common.synthetic import (
    BLINK_TIMES,
    SAMPLE_RATE,
    SPEECH_START,
    Scenario,
    default_scenario,
    expected_measurements,
    jaw_from_audio,
    place_speech,
    read_wav,
    write_manifest,
    write_prepare,
    write_pulse_video,
)
from fd_common.testing import plan_stages, run_main

SCOPES = ["vitals", "appearance", "expression", "speech", "faceparts"]
STARTED = "2026-12-16T00:00:00.000Z"
FINISHED = "2026-12-16T00:00:05.000Z"
PULSE_HZ = 1.2
DISCLAIMER = "この結果は動画から推定した参考値です。医療上の診断や、人の内面の判定ではありません。"


def write_jpeg(path: Path, image: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with av.open(str(path), "w", format="mjpeg") as container:
        stream = container.add_stream("mjpeg", rate=1)
        stream.height, stream.width = image.shape[:2]
        stream.pix_fmt = "yuvj420p"
        frame = av.VideoFrame.from_ndarray(image, "rgb24").reformat(format="yuvj420p")
        for packet in stream.encode(frame):
            container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)


def card(color: tuple[int, int, int], size: tuple[int, int] = (96, 128)) -> np.ndarray:
    """単色の画像（確認用画像の代わり。人物は映っていない）。"""
    return np.full((*size, 3), color, dtype=np.uint8)


def speech_words(text: str, start: float, end: float) -> list[tuple[str, float, float]]:
    words = text.split()
    step = (end - start) / len(words)
    return [(word, start + index * step, start + (index + 1) * step) for index, word in enumerate(words)]


def measure(
    value: float | None, unit: str, confidence: float = 0.9, sd: float | None = 0.2
) -> dict[str, Any]:
    return {
        "value": None if value is None else round(value, 3),
        "unit": unit,
        "confidence": confidence,
        "sd": sd,
    }


def build_spec(scenario: Scenario) -> dict[str, Any]:
    points = canonical_points()
    key = named_points(points)
    values = measure_keypoints(key, named_points(points, AUX_LANDMARKS))

    def mm(name: str, confidence: float = 0.9) -> dict[str, Any]:
        return measure(values[name], "mm", confidence)

    def deg(name: str) -> dict[str, Any]:
        return measure(values[name], "deg", 0.9, 0.3)

    def ratio(name: str) -> dict[str, Any]:
        return measure(values[name], "ratio", 0.9, 0.005)

    def eye(side: str) -> dict[str, Any]:
        return {
            "width": mm(f"eyes.{side}.width"),
            "openHeight": mm(f"eyes.{side}.openHeight"),
            "tiltDeg": deg(f"eyes.{side}.tiltDeg"),
            "irisVisibleRatio": ratio(f"eyes.{side}.irisVisibleRatio"),
        }

    def brow(side: str) -> dict[str, Any]:
        return {
            "length": mm(f"brows.{side}.length"),
            "archHeight": mm(f"brows.{side}.archHeight"),
            "tiltDeg": deg(f"brows.{side}.tiltDeg"),
            "toEyeDistance": mm(f"brows.{side}.toEyeDistance"),
        }

    return {
        "version": 1,
        "coordinateSystem": "origin=pupil_midpoint; +x=subject_left; +y=up; +z=forward; unit=mm",
        "scale": {
            "method": "iris_diameter",
            "irisDiameterMm": 11.7,
            "mmPerPixel": round(1.0 / scenario.px_per_mm, 4),
            "confidence": 0.9,
        },
        "frames": {"used": 30, "yawRangeDeg": [-30.0, 30.0], "pitchRangeDeg": [0.0, 0.0]},
        "keypoints": {name: [round(float(v), 2) for v in point] for name, point in key.items()},
        "face": {
            "height": mm("face.height"),
            "width": mm("face.width"),
            "jawWidth": mm("face.jawWidth"),
            "chinWidth": mm("face.chinWidth"),
            "widthToHeight": ratio("face.widthToHeight"),
            "thirds": {name: ratio(f"face.thirds.{name}") for name in ("upper", "middle", "lower")},
            "shape": "oval",
        },
        "eyes": {
            "interpupillary": mm("eyes.interpupillary"),
            "innerDistance": mm("eyes.innerDistance"),
            "outerDistance": mm("eyes.outerDistance"),
            "left": eye("left"),
            "right": eye("right"),
        },
        "brows": {"left": brow("left"), "right": brow("right")},
        "nose": {
            "length": mm("nose.length"),
            "width": mm("nose.width"),
            "bridgeWidth": mm("nose.bridgeWidth"),
            "tipProjection": mm("nose.tipProjection", 0.4),
        },
        "mouth": {
            "width": mm("mouth.width"),
            "upperLipHeight": mm("mouth.upperLipHeight"),
            "lowerLipHeight": mm("mouth.lowerLipHeight"),
            "philtrum": mm("mouth.philtrum"),
            "cornerTiltDeg": deg("mouth.cornerTiltDeg"),
        },
        "jaw": {
            "angleDeg": deg("jaw.angleDeg"),
            "chinHeight": mm("jaw.chinHeight"),
            "chinProjection": mm("jaw.chinProjection", 0.4),
        },
        "asymmetry": {
            "eyeHeightDiff": mm("asymmetry.eyeHeightDiff"),
            "browHeightDiff": mm("asymmetry.browHeightDiff"),
            "mouthCornerDiff": mm("asymmetry.mouthCornerDiff"),
            "noseDeviation": mm("asymmetry.noseDeviation"),
        },
        "colors": {"skin": "#C8967D", "hair": "#1E1A18", "iris": "#5A3A22", "lip": "#B4645A"},
        "notes": [
            "縮尺は虹彩の直径を 11.7mm とみなして決めています（誤差 約 ±5%）。",
            "奥行きの寸法（鼻の高さ、あごの突出）は単眼の映像からの推定で、信頼度が低い値です。",
        ],
    }


def build_brief(spec: dict[str, Any]) -> str:
    rows = "\n".join(f"| {name} | {x} | {y} | {z} |" for name, (x, y, z) in sorted(spec["keypoints"].items()))
    face = spec["face"]
    return f"""# 顔パーツの計測結果（モデリング用）

## この資料について
動画から推定した参考値です。縮尺は虹彩の直径を 11.7mm とみなして決めています。正面のフレーム {spec["frames"]["used"]} 枚を使いました。

## 座標系
原点は両瞳孔の中点。+x は対象者自身の左、+y は上、+z は顔の前方。単位は mm。web-blender の原稿の座標系とは別なので、対応づけが必要です。

## 全体
| 項目 | 値 | 単位 | 信頼度 |
| --- | --- | --- | --- |
| 顔の高さ（額の上端の点〜あご先） | {face["height"]["value"]} | mm | {face["height"]["confidence"]} |
| 顔の幅 | {face["width"]["value"]} | mm | {face["width"]["confidence"]} |
| 顔の形 | {face["shape"]} | | |

## 特徴点の座標
| 名前 | x | y | z |
| --- | --- | --- | --- |
{rows}

## 信頼度が低い項目
- 鼻の高さ（nose.tipProjection）、あごの突出（jaw.chinProjection）: 奥行きの推定のため

## 測っていないもの
耳、頭の後ろ、髪型、まぶたの細部、歯

## 添付
spec.json、reference-front.jpg、overlay.jpg

## web-blender での使い方
1. `bun run wb scene` で現在の原稿と版を確認する
2. 寸法と特徴点に合わせて原稿を編集する
3. `bun run wb propose` で提案し、確認して `bun run wb apply` で反映する
4. `bun run wb export` で書き出す
"""


def build_job(job_dir: Path, video_path: Path, speech: np.ndarray, expected_text: str) -> None:
    track = place_speech(speech, 20.0)
    scenario = default_scenario()
    scenario = default_scenario(jaw_from_audio(track, scenario))
    if job_dir.exists():
        shutil.rmtree(job_dir)
    write_manifest(job_dir, video_path, SCOPES, plan_stages(SCOPES), "en")
    write_prepare(job_dir / "stages" / "prepare", scenario, track)
    write_jpeg(job_dir / "stages" / "prepare" / "debug" / "track_overlay.jpg", card((96, 96, 96)))
    prepare_result_path = job_dir / "stages" / "prepare" / "result.json"
    prepare_result = json.loads(prepare_result_path.read_text(encoding="utf-8"))
    prepare_result["artifacts"].append(
        {
            "kind": "image",
            "name": "prepare.track_overlay",
            "path": "debug/track_overlay.jpg",
            "mediaType": "image/jpeg",
            "description": "追跡結果を重ねた確認用の画像",
        }
    )
    prepare_result_path.write_text(json.dumps(prepare_result, ensure_ascii=False), encoding="utf-8")

    t = scenario.t
    speech_end = min(19.0, SPEECH_START + speech.shape[0] / SAMPLE_RATE)
    words = speech_words(expected_text, SPEECH_START, speech_end)

    def speech_stage(ctx: StageContext) -> None:
        ctx.model("fixture", "1", license="n/a", source="workers/common/tools/build_fixtures.py")
        ctx.metric(
            "speech.language",
            "en",
            unit="category",
            confidence=0.98,
            method="fixture",
            detail={"probability": 0.98},
        )
        ctx.metric(
            "speech.speech_ratio",
            (speech_end - SPEECH_START) / 20.0,
            unit="ratio",
            confidence=0.9,
            method="fixture",
        )
        ctx.metric("speech.word_count", len(words), unit="count", confidence=0.9, method="fixture")
        ctx.metric(
            "speech.speech_rate",
            len(words) / (speech_end - SPEECH_START) * 60.0,
            unit="words_per_min",
            confidence=0.8,
            method="fixture",
        )
        ctx.segment(
            "speech.utterance",
            SPEECH_START,
            speech_end,
            expected_text,
            confidence=0.95,
            data={"language": "en", "words": len(words)},
        )
        for word, t0, t1 in words:
            ctx.segment("speech.word", t0, t1, word, confidence=0.95, data={"probability": 0.95})

    def vitals_stage(ctx: StageContext) -> None:
        window = (0.0, 19.0)
        ctx.metric(
            "vitals.heart_rate",
            72.0,
            unit="bpm",
            confidence=0.9,
            window=window,
            method="pos+welch",
            usable_ratio=0.95,
            detail={"snrDb": 12.0, "windowsUsed": 3},
        )
        ctx.metric(
            "vitals.hrv_rmssd",
            None,
            unit="ms",
            window=window,
            method="peaks",
            notes=["計測できる区間が 60 秒に満たないため、算出していません。"],
            detail={"experimental": True},
        )
        ctx.metric(
            "vitals.resp_rate",
            15.0,
            unit="breaths_per_min",
            confidence=0.7,
            window=window,
            method="shoulders",
            usable_ratio=0.95,
            detail={"sources": ["shoulders"]},
        )
        ctx.metric(
            "vitals.blink_rate",
            len(BLINK_TIMES) / 19.0 * 60.0,
            unit="per_min",
            confidence=0.9,
            window=window,
            method="blendshape",
            detail={"count": len(BLINK_TIMES)},
        )
        ctx.metric("vitals.perclos", 0.03, unit="ratio", confidence=0.9, window=window, method="blendshape")
        visible = t < 19.0
        ctx.write_timeseries(
            "vitals.pulse_wave",
            unit="a.u.",
            t=t[visible],
            series={"pulse": np.sin(2 * np.pi * PULSE_HZ * t[visible])},
            description="脈波",
        )
        ctx.write_timeseries(
            "vitals.heart_rate",
            unit="bpm",
            t=[5.0, 10.0, 15.0],
            series={"bpm": [72.0, 72.0, 72.0], "snrDb": [12.0, 11.5, 12.4]},
            description="心拍の推移",
        )
        ctx.write_timeseries(
            "vitals.resp_wave",
            unit="a.u.",
            t=t[visible][::3],
            series={"resp": np.sin(2 * np.pi * 0.25 * t[visible][::3])},
            description="呼吸の波形",
        )
        write_jpeg(ctx.stage_dir / "debug" / "roi.jpg", card((200, 150, 125)))
        ctx.artifact("image", "vitals.roi_overlay", "debug/roi.jpg", "image/jpeg", "使った領域")

    def appearance_stage(ctx: StageContext) -> None:
        ctx.metric(
            "appearance.eye_color",
            "brown",
            unit="category",
            confidence=0.7,
            method="iris-lab",
            detail={"hex": "#5A3A22", "lab": [29.0, 11.0, 19.0]},
        )
        ctx.metric(
            "appearance.hair_color",
            "black",
            unit="category",
            confidence=0.8,
            method="hair-lab",
            detail={"hex": "#1E1A18", "lab": [10.0, 1.5, 2.0], "grayRatio": 0.02},
        )
        ctx.metric(
            "appearance.skin_tone",
            4,
            unit="monk_scale",
            confidence=0.6,
            method="ita",
            notes=["照明の色の補正をしていないため、目安です。"],
            detail={"hex": "#C8967D", "lab": [66.0, 15.0, 19.0], "itaDeg": 40.1},
        )
        ctx.metric(
            "appearance.dark_circle",
            3.2,
            unit="delta_l",
            confidence=0.5,
            method="under-eye-vs-cheek",
            detail={"deltaA": 0.8, "deltaB": -1.1, "type": "vascular", "left": 3.0, "right": 3.4},
        )
        ctx.metric(
            "appearance.complexion_redness",
            15.0,
            unit="lab_a",
            confidence=0.5,
            method="cheek-lab",
            detail={
                "cheekLab": [66.0, 15.0, 19.0],
                "lipLab": [52.0, 30.0, 18.0],
                "hemoglobinIndex": 0.42,
                "melaninIndex": 0.31,
                "calibrated": False,
            },
        )
        write_jpeg(ctx.stage_dir / "debug" / "roi.jpg", card((200, 150, 125)))
        write_jpeg(ctx.stage_dir / "swatches.jpg", card((90, 58, 34), (32, 128)))
        ctx.artifact("image", "appearance.roi_overlay", "debug/roi.jpg", "image/jpeg", "使った領域")
        ctx.artifact("image", "appearance.swatches", "swatches.jpg", "image/jpeg", "抽出した色の見本")

    def expression_stage(ctx: StageContext) -> None:
        distribution = {"neutral": 0.82, "happy": 0.1, "surprise": 0.05, "sad": 0.03}
        ctx.metric(
            "expression.dominant",
            "neutral",
            unit="category",
            confidence=0.8,
            method="fixture",
            detail={"distribution": distribution},
        )
        ctx.metric("expression.valence", 0.05, unit="score", confidence=0.6, method="fixture")
        ctx.metric("expression.arousal", 0.1, unit="score", confidence=0.6, method="fixture")
        ctx.segment(
            "expression.episode",
            0.0,
            15.0,
            "neutral",
            confidence=0.8,
            data={"valence": 0.0, "arousal": 0.05, "topAus": []},
        )
        ctx.segment(
            "expression.episode",
            15.0,
            19.0,
            "neutral",
            confidence=0.6,
            data={"valence": 0.1, "arousal": 0.3, "topAus": ["AU25", "AU26"]},
        )
        sampled = t[t < 19.0][::3]
        jaw = scenario.jaw_open[t < 19.0][::3]
        blink = scenario.blink[t < 19.0][::3]
        ctx.write_timeseries(
            "expression.au",
            unit="intensity",
            t=sampled,
            series={"AU25": jaw, "AU26": jaw * 0.8, "AU45": blink},
            description="顔の筋肉の動き（AU）",
        )
        ctx.write_timeseries(
            "expression.valence_arousal",
            unit="score",
            t=sampled,
            series={"valence": np.full_like(sampled, 0.05), "arousal": 0.1 + jaw * 0.3},
            description="快・不快と覚醒の推移",
        )

    def voice_stage(ctx: StageContext) -> None:
        ctx.metric(
            "voice.pitch_mean",
            180.0,
            unit="hz",
            confidence=0.7,
            method="pyin",
            window=(SPEECH_START, speech_end),
            detail={"sdSemitones": 2.1},
        )
        ctx.metric("voice.pause_ratio", 0.15, unit="ratio", confidence=0.7, method="vad")
        ctx.metric(
            "voice.emotion_dominant",
            "neutral",
            unit="category",
            confidence=0.5,
            method="fixture",
            detail={"distribution": {"neutral": 0.7, "happy": 0.2, "sad": 0.1}},
        )
        ctx.segment(
            "voice.emotion",
            SPEECH_START,
            speech_end,
            "neutral",
            confidence=0.5,
            data={"distribution": {"neutral": 0.7, "happy": 0.2, "sad": 0.1}},
        )
        voiced = np.arange(SPEECH_START, speech_end, 0.05)
        ctx.write_timeseries(
            "voice.pitch",
            unit="hz",
            t=voiced,
            series={"f0Hz": 180.0 + 10.0 * np.sin(voiced * 3.0), "energyDb": np.full_like(voiced, -22.0)},
            description="声の高さと大きさ",
        )

    def lipsync_stage(ctx: StageContext) -> None:
        ctx.metric("lipsync.av_offset", 0.0, unit="ms", confidence=0.8, method="xcorr")
        ctx.metric("lipsync.sync_confidence", 0.8, unit="score", confidence=0.8, method="xcorr")
        ctx.metric(
            "lipsync.subject_speaking_ratio",
            0.97,
            unit="ratio",
            confidence=0.7,
            method="mouth-activity",
        )
        ctx.metric(
            "lipsync.vsr_state",
            "model_unavailable",
            unit="category",
            method="vsr",
            notes=["読唇のモデルが入手できないため、実行していません。"],
            detail={"werVsAsr": None},
        )
        ctx.segment(
            "lipsync.speaking",
            SPEECH_START,
            speech_end,
            "speaking",
            confidence=0.8,
            data={"mouthActivity": 0.4},
        )
        visible = t < 19.0
        ctx.write_timeseries(
            "lipsync.mouth_audio",
            unit="a.u.",
            t=t[visible],
            series={"mouth": scenario.jaw_open[visible], "audio": scenario.jaw_open[visible] / 0.6},
            description="口の開きと音声の大きさ",
        )

    def faceparts_stage(ctx: StageContext) -> None:
        spec = build_spec(scenario)
        ctx.metric(
            "faceparts.face_shape",
            spec["face"]["shape"],
            unit="category",
            confidence=0.7,
            method="ratios",
            detail={"ratios": {"widthToHeight": 0.868, "jawToCheek": 0.775, "foreheadToCheek": 0.819}},
        )
        ctx.metric(
            "faceparts.frames_used",
            30,
            unit="count",
            method="frontal-neutral",
            detail={"yawRangeDeg": [-30.0, 30.0]},
        )
        ctx.write_json("json", "faceparts.spec", "spec.json", spec, "顔パーツの計測結果", schema="faceparts")
        ctx.write_text(
            "text",
            "faceparts.brief",
            "modeling-brief.md",
            build_brief(spec),
            "text/markdown",
            "モデリング用の説明書",
        )
        write_jpeg(ctx.stage_dir / "overlay.jpg", card((128, 128, 128), (256, 256)))
        write_jpeg(ctx.stage_dir / "reference-front.jpg", card((200, 150, 125), (256, 256)))
        ctx.artifact("image", "faceparts.overlay", "overlay.jpg", "image/jpeg", "計測した線と点")
        ctx.artifact(
            "image", "faceparts.reference_front", "reference-front.jpg", "image/jpeg", "正面の参照画像"
        )

    def report_stage(ctx: StageContext) -> None:
        report = {
            "version": 1,
            "generatedAt": FINISHED,
            "findings": [
                {
                    "id": "resting_heart_rate",
                    "title": "心拍は安静時の範囲",
                    "statement": "計測した区間の心拍は 72bpm 前後で、安静時によく見られる範囲でした。",
                    "confidence": 0.8,
                    "evidence": [
                        {
                            "source": "vitals.heart_rate",
                            "text": "平均 72bpm（0.0〜19.0 秒）",
                            "t0": 0.0,
                            "t1": 19.0,
                        }
                    ],
                },
                {
                    "id": "speech_activity",
                    "title": "後半に発話",
                    "statement": "15 秒以降に発話があり、口の動きと音声の時刻は揃っていました。",
                    "confidence": 0.7,
                    "evidence": [
                        {
                            "source": "speech.utterance",
                            "text": expected_text,
                            "t0": SPEECH_START,
                            "t1": speech_end,
                        },
                        {
                            "source": "lipsync.av_offset",
                            "text": "音声と口の動きのずれ 0ms",
                            "t0": None,
                            "t1": None,
                        },
                    ],
                },
            ],
            "scene": None,
            "narrative": "心拍と呼吸は落ち着いており、後半に短い発話がありました。",
            "disclaimer": DISCLAIMER,
        }
        ctx.metric("report.finding_count", len(report["findings"]), unit="count", method="rules")
        ctx.write_json("report", "report.report", "report.json", report, "所見レポート", schema="report")

    stages = {
        "speech": speech_stage,
        "vitals": vitals_stage,
        "appearance": appearance_stage,
        "expression": expression_stage,
        "voice": voice_stage,
        "lipsync": lipsync_stage,
        "faceparts": faceparts_stage,
        "report": report_stage,
    }
    for stage, main in stages.items():
        result = run_main(stage, main, job_dir)
        if result["status"] != "ok":
            raise SystemExit(f"{stage}: {result['reason']} {result['message']}")
        result["startedAt"], result["finishedAt"] = STARTED, FINISHED
        errors = validation_errors("stage-result", result)
        if errors:
            raise SystemExit(f"{stage}: {errors}")
        path = job_dir / "stages" / stage / "result.json"
        path.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")

    # 置き場所に依存しない形にする（試験では fd_common.testing.fixture_job が実際のパスに直す）。
    manifest_path = job_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest.update(
        jobDir="/fixtures/job-synthetic",
        dataDir="/fixtures",
        modelsDir="/fixtures/models",
        videoPath="/fixtures/video/pulse-72bpm-20s.mp4",
    )
    manifest_path.write_text(json.dumps(manifest, indent=1), encoding="utf-8")

    expected = expected_measurements()
    expected["speech"] = {
        "text": expected_text,
        "start": SPEECH_START,
        "end": round(speech_end, 3),
        "language": "en",
    }
    expected["vitals"] = {"heartRateBpm": 72.0, "respRatePerMin": 15.0, "blinkTimes": list(BLINK_TIMES)}
    expected["lipsync"] = {"avOffsetMs": 0.0}
    (job_dir / "expected.json").write_text(
        json.dumps(expected, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    rows = "\n".join(f"| `{name}` | {value} |" for name, value in expected["measurements"].items())
    (job_dir / "EXPECTED.md").write_text(
        f"""# fixtures/job-synthetic の正解

`workers/common/tools/build_fixtures.py` が生成する。人物は映っていない（顔の点は MediaPipe の標準の顔の形を投影したもの）。
機械が読む版は `expected.json`。

## 台本（20 秒、30fps、640×480）

| 時刻 | 内容 |
| --- | --- |
| 0〜8 秒 | 正面で静止（yaw・pitch・roll は 0） |
| 8〜11 秒 | 画面の右へ 30 度まで向いて戻る（yaw が正） |
| 11〜14 秒 | 画面の左へ 30 度まで向いて戻る（yaw が負） |
| 15 秒〜 | 発話（`fixtures/audio/say-en.wav`）。口の開き（`jawOpen` とあごの点）は音声の大きさに同期 |
| 19〜20 秒 | 顔が映っていない（`present` が False、点は NaN） |
| 2.0・5.0・9.5・15.0・18.0 秒 | 瞬目（0.2 秒。`eyeBlinkLeft` / `eyeBlinkRight` が 1 まで上がる） |

肩は 0.25Hz（15 回/分）で上下する。動画 `fixtures/video/pulse-72bpm-20s.mp4` は、顔の位置の矩形の色が 1.2Hz（72bpm）で変わる。

## 期待値

| 項目 | 値 |
| --- | --- |
| 心拍 | 72 bpm |
| 呼吸 | 15 回/分 |
| 瞬目 | 5 回（19 秒間） |
| 発話 | `{expected_text}`（15.0〜{expected["speech"]["end"]} 秒、英語） |
| 音声と口の動きのずれ | 0 ms |
| 縮尺 | {1.0 / scenario.px_per_mm} mm/画素（虹彩の直径 {11.7 * scenario.px_per_mm} 画素） |

## 顔パーツの寸法（mm、度、比）

定義は `fd_common.facemesh.measure_keypoints`、点の番号は `fd_common.facemesh.KEYPOINT_LANDMARKS` / `AUX_LANDMARKS`。
特徴点の座標は `expected.json` の `keypoints`。

| 項目 | 値 |
| --- | --- |
{rows}

各段階の `result.json` は、画面と所見レポートの試験のための見本の値（契約どおりの形）で、実際の推定結果ではない。
""",
        encoding="utf-8",
    )


def check_pulse(video_path: Path, scenario: Scenario) -> float:
    """書いた動画の肌の領域の緑の平均に、脈の周波数の山があることを確かめる。"""
    from fd_common.synthetic import face_region
    from fd_common.video import iter_frames

    x0, y0, x1, y1 = face_region(scenario)
    green = np.array([frame.rgb[y0:y1, x0:x1, 1].mean() for frame in iter_frames(video_path)])
    spectrum = np.abs(np.fft.rfft(green - green.mean()))
    frequency = np.fft.rfftfreq(green.shape[0], 1.0 / scenario.fps)
    peak = float(frequency[int(np.argmax(spectrum))])
    if abs(peak - PULSE_HZ) > 0.05:
        raise SystemExit(f"pulse video lost its signal: peak at {peak} Hz")
    return peak


def main() -> None:
    fixtures = Path(sys.argv[1]).resolve()
    speech = read_wav(fixtures / "audio" / "say-en.wav")
    expected_text = json.loads((fixtures / "audio" / "expected.json").read_text(encoding="utf-8"))[
        "say-en.wav"
    ]["text"]
    video_path = fixtures / "video" / "pulse-72bpm-20s.mp4"
    scenario = default_scenario()
    write_pulse_video(video_path, scenario, PULSE_HZ)
    print(f"pulse video: peak {check_pulse(video_path, scenario):.2f} Hz, {video_path.stat().st_size} bytes")
    build_job(fixtures / "job-synthetic", video_path, speech, expected_text)
    print("job-synthetic: ok")


if __name__ == "__main__":
    main()
