"""段階 `appearance` の入口。`python -m fd_appearance --job-dir <jobDir>`。"""

from fd_common import StageContext, run_stage
from fd_common.video import iter_frames

from fd_appearance.model_segment import open_segmenter
from fd_appearance.pipeline import Deps, run


def main(ctx: StageContext) -> None:
    run(ctx, Deps(frames=iter_frames, open_segmenter=open_segmenter))


if __name__ == "__main__":
    run_stage("appearance", main)
