"""確認用画像と参照画像を作り、段階の成果物として登録する。"""

from __future__ import annotations

import numpy as np
from fd_common import StageContext
from fd_common.prepare import PrepareData, subject_image

from fd_faceparts.frames import FrameSelection, expression_score
from fd_faceparts.images import (
    crop_side,
    draw_overlay,
    encode_jpeg,
    frame_pixels,
    read_frames,
    reference_image,
    reference_transform,
)

IMAGES = {
    "overlay": ("faceparts.overlay", "overlay.jpg", "計測した特徴点と主な寸法の線を重ねた確認用画像"),
    "front": (
        "faceparts.reference_front",
        "reference-front.jpg",
        "正面・無表情の顔の参照画像（両瞳孔を水平にそろえた 512px）",
    ),
    "side": (
        "faceparts.reference_side",
        "reference-side.jpg",
        "横向きの顔の参照画像（両瞳孔を水平にそろえた 512px）",
    ),
}


def pose_size(prep: PrepareData, rows: np.ndarray) -> np.ndarray:
    """頭の向きの大きさ（|yaw| + |pitch| + |roll|。正面に近いほど小さい）。"""
    return np.abs(prep.head_euler[rows]).sum(axis=1)


def choose_frames(prep: PrepareData, selection: FrameSelection) -> dict[str, int]:
    """画像に使うフレームの番号。overlay は最も正面に近いもの、front は最も無表情なもの、
    side は |yaw| が最大のもの（横向きが無ければ含めない）。"""
    frontal = selection.frontal
    chosen = {
        "overlay": int(frontal[np.argmin(pose_size(prep, frontal))]),
        "front": int(
            frontal[np.lexsort((pose_size(prep, frontal), np.round(expression_score(prep)[frontal], 6)))[0]]
        ),
    }
    if selection.side.size:
        chosen["side"] = int(selection.side[np.argmax(np.abs(prep.head_euler[selection.side, 0]))])
    return chosen


def write_images(
    ctx: StageContext, prep: PrepareData, selection: FrameSelection, lengths: dict[str, float | None]
) -> list[tuple[str, str]]:
    """画像を書いて登録し、（ファイル名, 説明）の一覧を返す。動画から読めなかった画像は作らない。

    lengths は寸法の項目名 → mm の値（overlay に書く）。
    """
    chosen = choose_frames(prep, selection)
    frames = read_frames(str(ctx.manifest.video_path), chosen.values())
    written: list[tuple[str, str]] = []
    for key, index in chosen.items():
        if index not in frames:
            continue
        rgb = subject_image(frames[index], prep.box[index])
        height, width = rgb.shape[:2]
        pixels = frame_pixels(prep.landmarks[index], width, height)
        if key == "overlay":
            image = draw_overlay(rgb, pixels, lengths)
        else:
            box = prep.box[index] * np.array([width, height, width, height])
            side = crop_side(pixels, box, int(prep.meta["faceCountMax"]))
            image = reference_image(rgb, reference_transform(pixels, side, center_on_pupils=key == "front"))
        name, path, description = IMAGES[key]
        (ctx.stage_dir / path).write_bytes(encode_jpeg(image))
        ctx.artifact("image", name, path, "image/jpeg", description)
        written.append((path, description))
    return written
