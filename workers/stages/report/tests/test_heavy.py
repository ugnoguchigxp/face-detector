"""モデルを実際に動かす試験（`--heavy`）。合成の事実の一覧から説明文を作り、検査を通るか拒否されるかを確かめる。

Mac のモデルを集めた API を `FD_MODEL_API_URL` と `FD_VLM_MODEL` で指定したときだけ動く（未設定ならスキップ）。
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from fd_common.heavy import heavy_lock
from fd_common.local_api import ModelApiUnavailableError

from fd_report.describe import describe_scene, narrate
from fd_report.guard import NARRATIVE_MAX_CHARS, check_text
from fd_report.vlm_api import load_vlm

pytestmark = pytest.mark.heavy

FACTS = [
    "心拍は 72 回/分前後で、安静時の一般的な範囲（60〜100 回/分）の中にあります（参考値）。",
    "呼吸数の推定値は 15 回/分でした。",
    "瞬目は 15.8 回/分でした。",
    "目を閉じている時間の割合は 3% でした。",
]


def local_vlm():
    try:
        return load_vlm(Path())
    except ModelApiUnavailableError as error:
        pytest.skip(f"model API not configured: {error}")


def test_narrative_from_synthetic_facts_is_checked() -> None:
    with heavy_lock():
        vlm = local_vlm()
        adopted = narrate(vlm, FACTS)
    assert adopted
    assert check_text(adopted, FACTS, NARRATIVE_MAX_CHARS) is None
    assert any(fact in adopted for fact in FACTS)


def test_scene_from_a_synthetic_image_is_checked(tmp_path: Path) -> None:
    from PIL import Image

    pixels = np.zeros((224, 224, 3), dtype=np.uint8)
    pixels[:, :, 0] = np.linspace(40, 200, 224, dtype=np.uint8)[None, :]
    pixels[:, :, 2] = 120
    path = tmp_path / "kf_00.jpg"
    Image.fromarray(pixels).save(path)
    with heavy_lock():
        vlm = local_vlm()
        scene = describe_scene(vlm, [path])
    print(f"scene adopted: {scene is not None}")
    assert scene is None or set(scene) == {"clothing", "environment", "lighting", "camera"}
