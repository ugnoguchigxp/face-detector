import json
from pathlib import Path

import pytest
from fd_common.testing import fixture_job

from fd_faceparts.colors import colors_from_appearance, lab_to_hex


def appearance(tmp_path: Path) -> dict:
    job = fixture_job(tmp_path)
    return json.loads((job / "stages" / "appearance" / "result.json").read_text(encoding="utf-8"))


def test_colors_are_copied_from_the_appearance_result(tmp_path: Path) -> None:
    colors = colors_from_appearance(appearance(tmp_path))
    assert colors["skin"] == "#C8967D"
    assert colors["hair"] == "#1E1A18"
    assert colors["iris"] == "#5A3A22"
    assert colors["lip"] == lab_to_hex([52.0, 30.0, 18.0])
    assert colors["lip"].startswith("#") and len(colors["lip"]) == 7


def test_missing_appearance_gives_null() -> None:
    assert colors_from_appearance(None) == {"skin": None, "hair": None, "iris": None, "lip": None}


def test_malformed_values_are_ignored(tmp_path: Path) -> None:
    result = appearance(tmp_path)
    for metric in result["metrics"]:
        if metric["key"] == "appearance.skin_tone":
            metric["detail"]["hex"] = "red"
        if metric["key"] == "appearance.hair_color":
            metric["detail"]["hex"] = "#abcdef"
        if metric["key"] == "appearance.complexion_redness":
            metric["detail"]["lipLab"] = [1, 2]
    result["metrics"] = [m for m in result["metrics"] if m["key"] != "appearance.eye_color"]
    assert colors_from_appearance(result) == {"skin": None, "hair": "#ABCDEF", "iris": None, "lip": None}


@pytest.mark.parametrize(
    ("lab", "expected"),
    [([0, 0, 0], "#000000"), ([100, 0, 0], "#FFFFFF"), ([53.2408, 80.092, 67.203], "#FF0000")],
)
def test_lab_to_hex(lab: list[float], expected: str) -> None:
    result = lab_to_hex(lab)
    assert all(abs(int(result[i : i + 2], 16) - int(expected[i : i + 2], 16)) <= 1 for i in (1, 3, 5))
