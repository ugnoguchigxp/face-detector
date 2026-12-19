"""前処理（prepare）の出力を読む（契約 §5）。"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from fd_common.contract import validation_errors

FACETRACK_SHAPES: dict[str, tuple[int, ...]] = {
    "t": (),
    "present": (),
    "landmarks": (478, 3),
    "blendshapes": (52,),
    "blendshape_names": (),
    "head_matrix": (4, 4),
    "head_euler": (3,),
    "box": (4,),
    "shoulders": (2, 3),
}


def subject_image(rgb: np.ndarray, box: np.ndarray) -> np.ndarray:
    """保存用の画素を対象者の顔枠内に限定。未検出のフレームでは元画像を残さない。"""
    image = np.zeros_like(rgb)
    if not np.isfinite(box).all():
        return image
    height, width = image.shape[:2]
    x0, y0, x1, y1 = np.clip(box, 0, 1) * np.array([width, height, width, height])
    rows = slice(int(np.ceil(y0)), int(y1))
    columns = slice(int(np.ceil(x0)), int(x1))
    image[rows, columns] = rgb[rows, columns]
    return image


@dataclass(frozen=True)
class PrepareData:
    """前処理の出力。配列の添字は `fd_common.video.iter_frames` のフレーム番号。"""

    dir: Path
    meta: dict[str, Any]
    quality: dict[str, Any]
    t: np.ndarray
    present: np.ndarray
    landmarks: np.ndarray
    blendshapes: np.ndarray
    blendshape_names: list[str]
    head_matrix: np.ndarray
    head_euler: np.ndarray
    box: np.ndarray
    shoulders: np.ndarray
    audio_path: Path | None

    def bs(self, name: str) -> np.ndarray:
        """表情係数の列を名前で取る（例: `jawOpen`、`eyeBlinkLeft`）。左右は対象者自身から見た左右。"""
        try:
            index = self.blendshape_names.index(name)
        except ValueError:
            raise KeyError(f"unknown blendshape: {name}") from None
        return self.blendshapes[:, index]

    @property
    def frame_count(self) -> int:
        return int(self.t.shape[0])

    def usable_mask(self) -> np.ndarray:
        """フレームごとに、対象者が映っていて品質判定が usable かどうか。"""
        mask = self.present.copy()
        for segment in self.quality["segments"]:
            if not segment["usable"]:
                mask &= ~((self.t >= segment["t0"]) & (self.t < segment["t1"]))
        return mask


def check_facetrack(arrays: dict[str, np.ndarray]) -> list[str]:
    """facetrack.npz の配列が契約どおりの名前と形かを調べる。問題の一覧を返す。"""
    problems = [f"missing array: {name}" for name in FACETRACK_SHAPES if name not in arrays]
    if problems:
        return problems
    count = arrays["t"].shape[0]
    for name, tail in FACETRACK_SHAPES.items():
        expected = (52,) if name == "blendshape_names" else (count, *tail)
        if tuple(arrays[name].shape) != expected:
            problems.append(f"{name}: shape {tuple(arrays[name].shape)} != {expected}")
    return problems


def load_prepare(prepare_dir: Path) -> PrepareData:
    meta = json.loads((prepare_dir / "meta.json").read_text(encoding="utf-8"))
    quality = json.loads((prepare_dir / "quality.json").read_text(encoding="utf-8"))
    problems = [
        *(f"meta.json {error}" for error in validation_errors("prepare-meta", meta)),
        *(f"quality.json {error}" for error in validation_errors("quality", quality)),
    ]
    with np.load(prepare_dir / "facetrack.npz", allow_pickle=False) as archive:
        arrays = {name: archive[name] for name in archive.files}
    problems += [f"facetrack.npz {problem}" for problem in check_facetrack(arrays)]
    if not problems and arrays["t"].shape[0] != meta["frameCount"]:
        problems.append("facetrack.npz length differs from meta.frameCount")
    if problems:
        raise ValueError("prepare output violates the contract: " + "; ".join(problems))
    audio = prepare_dir / "audio.wav"
    return PrepareData(
        dir=prepare_dir,
        meta=meta,
        quality=quality,
        t=arrays["t"],
        present=arrays["present"].astype(bool),
        landmarks=arrays["landmarks"],
        blendshapes=arrays["blendshapes"],
        blendshape_names=[str(name) for name in arrays["blendshape_names"]],
        head_matrix=arrays["head_matrix"],
        head_euler=arrays["head_euler"],
        box=arrays["box"],
        shoulders=arrays["shoulders"],
        audio_path=audio if audio.exists() else None,
    )
