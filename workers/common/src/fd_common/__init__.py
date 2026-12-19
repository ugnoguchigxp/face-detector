"""face-detector の解析段階が共通で使う部分（契約 §11）。"""

from fd_common.prepare import PrepareData
from fd_common.stage import StageContext, StageSkip, run_stage

__all__ = ["PrepareData", "StageContext", "StageSkip", "run_stage"]
