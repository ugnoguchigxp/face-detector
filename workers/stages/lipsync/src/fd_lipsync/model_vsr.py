"""Auto-AVSR（視覚のみ）の読み込みと推論の呼び出しだけ。前処理は crop.py、後処理は tokens.py。"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import numpy as np
import torch

from fd_lipsync.tokens import decode, load_token_list
from fd_lipsync.weights import ensure_weights

VENDOR = Path(__file__).resolve().parents[2] / "vendor" / "auto_avsr"
BEAM_SIZE = 40
CTC_WEIGHT = 0.1


class AutoAvsr:
    model_info = (
        (
            "auto-avsr-vsr",
            "vsr_trlrs2lrs3vox2avsp_base (2023)",
            "code: Apache-2.0。重み: 学習データ（LRS3 ほか）由来の条件あり。研究・非商用を想定",
            "https://github.com/mpc001/auto_avsr",
        ),
    )

    def __init__(self, models_dir: Path) -> None:
        weights = ensure_weights(models_dir)
        sys.path.insert(0, str(VENDOR))
        from espnet.nets.batch_beam_search import BatchBeamSearch
        from espnet.nets.pytorch_backend.e2e_asr_conformer import E2E
        from espnet.nets.scorers.length_bonus import LengthBonus

        self.token_list = load_token_list(VENDOR / "spm" / "unigram" / "unigram5000_units.txt")
        self.model = E2E(len(self.token_list), "video", ctc_weight=CTC_WEIGHT)
        self.model.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True))
        self.model.eval()
        scorers = self.model.scorers()
        scorers["lm"] = None
        scorers["length_bonus"] = LengthBonus(len(self.token_list))
        self.search = BatchBeamSearch(
            beam_size=BEAM_SIZE,
            vocab_size=len(self.token_list),
            weights={"decoder": 1.0 - CTC_WEIGHT, "ctc": CTC_WEIGHT, "lm": 0.0, "length_bonus": 0.0},
            scorers=scorers,
            sos=self.model.odim - 1,
            eos=self.model.odim - 1,
            token_list=self.token_list,
            pre_beam_score_key="decoder",
        )

    def recognize(self, frames: np.ndarray) -> tuple[str, float | None]:
        """frames: 正規化済みの [T, 1, 88, 88]。文と、トークンあたりの確率の幾何平均を返す。"""
        with torch.no_grad():
            features = self.model.encoder(
                self.model.proj_encoder(self.model.frontend(torch.from_numpy(frames).unsqueeze(0))), None
            )[0].squeeze(0)
            best = self.search(features)[0]
        ids = [int(i) for i in best.yseq[1:]]
        confidence = math.exp(float(best.score) / max(1, len(ids)))
        return decode(ids, self.token_list), min(1.0, confidence)
