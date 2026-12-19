"""段階 `prepare` の入口。`python -m fd_prepare --job-dir <jobDir>`。"""

from fd_common import StageContext, run_stage

from fd_prepare.model_loader import open_detectors
from fd_prepare.pipeline import run


def main(ctx: StageContext) -> None:
    run(ctx, open_detectors)


if __name__ == "__main__":
    run_stage("prepare", main)
