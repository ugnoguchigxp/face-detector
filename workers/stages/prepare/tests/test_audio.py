import subprocess
from pathlib import Path

import numpy as np
import pytest
from fd_common.contract import repo_root
from fd_common.synthetic import SAMPLE_RATE, read_wav
from fd_common.video import read_meta

from fd_prepare import audio
from fd_prepare.audio import build_args, extract_audio, filter_chain, probe_lead

BEEP_AT = 1.0
FIXTURE = repo_root() / "fixtures" / "video" / "testsrc-2s.mp4"


def make_video(
    path: Path, *, video_delay: float = 0.0, audio_delay: float = 0.0, audio_sec: float = 3.0
) -> Path:
    """3 秒の映像と、自身の 1.0 秒に 0.1 秒の 1kHz の音がある音声。開始時刻をずらせる。"""
    beep = "aevalsrc=if(between(t\\,1\\,1.1)\\,0.8*sin(2*PI*1000*t)\\,0):s=16000:d=" + str(audio_sec)
    args = [
        audio.ffmpeg_path(), "-v", "error", "-y",
        "-itsoffset", str(video_delay), "-f", "lavfi", "-i", "testsrc=size=160x120:rate=30:duration=3",
        "-itsoffset", str(audio_delay), "-f", "lavfi", "-i", beep,
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", str(path),
    ]  # fmt: skip
    subprocess.run(args, check=True, capture_output=True)
    return path


def beep_time(wav: Path) -> float:
    samples = read_wav(wav)
    return float(np.flatnonzero(np.abs(samples) > 0.1)[0] / SAMPLE_RATE)


def extract(source: Path, tmp_path: Path) -> tuple[Path, dict]:
    meta = read_meta(source)
    destination = tmp_path / "out" / "audio.wav"
    extract_audio(source, destination, duration_sec=meta["durationSec"], lead_sec=probe_lead(source).lead_sec)
    return destination, meta


def test_fixture_audio_length_matches_the_video(tmp_path: Path) -> None:
    wav, meta = extract(FIXTURE, tmp_path)
    assert abs(len(read_wav(wav)) / SAMPLE_RATE - meta["durationSec"]) <= 0.1


def test_aligned_streams_keep_the_timeline(tmp_path: Path) -> None:
    wav, meta = extract(make_video(tmp_path / "a.mkv"), tmp_path)
    assert beep_time(wav) == pytest.approx(BEEP_AT, abs=0.03)
    assert abs(len(read_wav(wav)) / SAMPLE_RATE - meta["durationSec"]) <= 0.1


def test_audio_starting_later_than_the_video_is_padded_with_silence(tmp_path: Path) -> None:
    wav, meta = extract(make_video(tmp_path / "a.mkv", audio_delay=0.5, audio_sec=2.5), tmp_path)
    assert beep_time(wav) == pytest.approx(BEEP_AT + 0.5, abs=0.03)
    assert abs(len(read_wav(wav)) / SAMPLE_RATE - meta["durationSec"]) <= 0.1


def test_video_starting_later_than_the_audio_trims_the_audio_start(tmp_path: Path) -> None:
    source = make_video(tmp_path / "a.mkv", video_delay=0.5)
    assert probe_lead(source).lead_sec == pytest.approx(0.5, abs=0.01)
    wav, meta = extract(source, tmp_path)
    assert beep_time(wav) == pytest.approx(BEEP_AT - 0.5, abs=0.03)
    assert abs(len(read_wav(wav)) / SAMPLE_RATE - meta["durationSec"]) <= 0.1


def test_audio_shorter_than_the_video_is_padded_to_its_length(tmp_path: Path) -> None:
    wav, meta = extract(make_video(tmp_path / "a.mkv", audio_sec=1.5), tmp_path)
    assert abs(len(read_wav(wav)) / SAMPLE_RATE - meta["durationSec"]) <= 0.1
    assert beep_time(wav) == pytest.approx(BEEP_AT, abs=0.03)


def test_filter_chain_and_arguments() -> None:
    assert filter_chain(0.0) == "aresample=async=1:first_pts=0,apad"
    assert filter_chain(0.5) == "aresample=async=1:first_pts=0,atrim=start=0.500000,asetpts=PTS-STARTPTS,apad"
    args = build_args("ffmpeg", Path("in.mp4"), lead_sec=0.0, duration_sec=2.0)
    assert args[args.index("-ar") + 1] == "16000" and args[args.index("-ac") + 1] == "1"
    assert args[args.index("-c:a") + 1] == "pcm_s16le" and "-vn" in args
    assert args[args.index("-t") + 1] == "2.000000" and args[-3:] == ["-f", "s16le", "pipe:1"]


def test_ffmpeg_path_comes_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("FFMPEG_PATH", raising=False)
    assert audio.ffmpeg_path() == "ffmpeg"
    monkeypatch.setenv("FFMPEG_PATH", "/opt/ffmpeg")
    assert audio.ffmpeg_path() == "/opt/ffmpeg"


def test_a_failing_ffmpeg_raises_and_leaves_no_file(tmp_path: Path) -> None:
    destination = tmp_path / "audio.wav"

    def failing(args: list[str], **_kwargs: object) -> subprocess.CompletedProcess[bytes]:
        destination.write_bytes(b"partial")
        return subprocess.CompletedProcess(args, 1, b"", b"no such stream")

    with pytest.raises(RuntimeError, match="no such stream"):
        extract_audio(tmp_path / "in.mp4", destination, duration_sec=1.0, lead_sec=0.0, run=failing)
    assert not destination.exists()


def test_probe_lead_is_zero_for_a_stream_without_timestamps(tmp_path: Path) -> None:
    assert probe_lead(FIXTURE).lead_sec == 0.0
    raw = tmp_path / "raw.h264"
    subprocess.run(
        [
            audio.ffmpeg_path(),
            "-v",
            "error",
            "-y",
            "-i",
            str(FIXTURE),
            "-an",
            "-c:v",
            "copy",
            "-f",
            "h264",
            str(raw),
        ],
        check=True,
        capture_output=True,
    )
    assert probe_lead(raw).lead_sec == 0.0


def test_interrupted_wav_write_discards_partial_audio(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    destination = tmp_path / "audio.wav"
    write = audio.wave.Wave_write.writeframes

    def interrupt(stream, samples):
        write(stream, samples[:1024])
        raise SystemExit(143)

    monkeypatch.setattr(audio.wave.Wave_write, "writeframes", interrupt)
    with pytest.raises(SystemExit, match="143"):
        extract_audio(FIXTURE, destination, duration_sec=2.0, lead_sec=0.0)
    assert not destination.exists()
