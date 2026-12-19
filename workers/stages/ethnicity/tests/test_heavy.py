"""実際のモデルを動かす試験。`bun scripts/wp-check.ts P9 --heavy` で、排他ロックの中で実行する。

重みは data/models/ethnicity に無ければダウンロードされる（初回は約 120MB）。
"""

import numpy as np
import pytest
from fd_common.contract import repo_root
from fd_common.heavy import heavy_lock

from fd_ethnicity.frames import INPUT_SIZE, crop_face, to_model_input
from fd_ethnicity.model_classifier import load_classifier
from fd_ethnicity.weights import ensure_weights

pytestmark = pytest.mark.heavy

MODELS = repo_root() / "data" / "models" / "ethnicity"


def test_real_model_returns_probabilities_for_a_grey_image() -> None:
    grey = np.full((240, 320, 3), 128, dtype=np.uint8)
    crop = crop_face(grey, np.array([0.3, 0.2, 0.7, 0.8], dtype=np.float32))
    assert crop.shape == (INPUT_SIZE, INPUT_SIZE, 3)
    weights = ensure_weights(MODELS)
    with heavy_lock():
        probabilities = load_classifier(weights).predict(to_model_input([crop, crop]))
    assert probabilities.shape == (2, 7)
    assert np.isfinite(probabilities).all()
    assert (probabilities >= 0).all()
    assert probabilities.sum(axis=1) == pytest.approx([1.0, 1.0], abs=1e-4)
    assert probabilities[0] == pytest.approx(probabilities[1], abs=1e-5)
