# fixtures/job-synthetic の正解

`workers/common/tools/build_fixtures.py` が生成する。人物は映っていない（顔の点は MediaPipe の標準の顔の形を投影したもの）。
機械が読む版は `expected.json`。

## 台本（20 秒、30fps、640×480）

| 時刻 | 内容 |
| --- | --- |
| 0〜8 秒 | 正面で静止（yaw・pitch・roll は 0） |
| 8〜11 秒 | 画面の右へ 30 度まで向いて戻る（yaw が正） |
| 11〜14 秒 | 画面の左へ 30 度まで向いて戻る（yaw が負） |
| 15 秒〜 | 発話（`fixtures/audio/say-en.wav`）。口の開き（`jawOpen` とあごの点）は音声の大きさに同期 |
| 19〜20 秒 | 顔が映っていない（`present` が False、点は NaN） |
| 2.0・5.0・9.5・15.0・18.0 秒 | 瞬目（0.2 秒。`eyeBlinkLeft` / `eyeBlinkRight` が 1 まで上がる） |

肩は 0.25Hz（15 回/分）で上下する。動画 `fixtures/video/pulse-72bpm-20s.mp4` は、顔の位置の矩形の色が 1.2Hz（72bpm）で変わる。

## 期待値

| 項目 | 値 |
| --- | --- |
| 心拍 | 72 bpm |
| 呼吸 | 15 回/分 |
| 瞬目 | 5 回（19 秒間） |
| 発話 | `The quick brown fox jumps over the lazy dog near the river bank`（15.0〜18.931 秒、英語） |
| 音声と口の動きのずれ | 0 ms |
| 縮尺 | 0.5 mm/画素（虹彩の直径 23.4 画素） |

## 顔パーツの寸法（mm、度、比）

定義は `fd_common.facemesh.measure_keypoints`、点の番号は `fd_common.facemesh.KEYPOINT_LANDMARKS` / `AUX_LANDMARKS`。
特徴点の座標は `expected.json` の `keypoints`。

| 項目 | 値 |
| --- | --- |
| `face.height` | 176.6516 |
| `face.width` | 153.2836 |
| `face.jawWidth` | 118.8105 |
| `face.chinWidth` | 46.1795 |
| `eyes.interpupillary` | 63.0229 |
| `eyes.innerDistance` | 37.1286 |
| `eyes.outerDistance` | 88.9172 |
| `nose.length` | 53.6005 |
| `nose.width` | 35.7159 |
| `nose.bridgeWidth` | 18.0289 |
| `nose.tipProjection` | 15.2831 |
| `mouth.width` | 49.1241 |
| `mouth.upperLipHeight` | 8.6201 |
| `mouth.lowerLipHeight` | 10.9671 |
| `mouth.philtrum` | 13.1738 |
| `jaw.chinHeight` | 40.3826 |
| `jaw.chinProjection` | -17.9378 |
| `asymmetry.eyeHeightDiff` | 0.0 |
| `asymmetry.browHeightDiff` | 0.0 |
| `asymmetry.mouthCornerDiff` | 0.0 |
| `asymmetry.noseDeviation` | 0.0 |
| `face.widthToHeight` | 0.8677 |
| `face.thirds.upper` | 0.184 |
| `face.thirds.middle` | 0.402 |
| `face.thirds.lower` | 0.4141 |
| `eyes.left.width` | 25.9062 |
| `eyes.left.openHeight` | 6.6987 |
| `eyes.left.tiltDeg` | 1.7419 |
| `eyes.left.irisVisibleRatio` | 0.5725 |
| `brows.left.length` | 43.9114 |
| `brows.left.archHeight` | 5.4294 |
| `brows.left.tiltDeg` | -9.932 |
| `brows.left.toEyeDistance` | 21.4535 |
| `eyes.right.width` | 25.9062 |
| `eyes.right.openHeight` | 6.6987 |
| `eyes.right.tiltDeg` | 1.7419 |
| `eyes.right.irisVisibleRatio` | 0.5725 |
| `brows.right.length` | 43.9114 |
| `brows.right.archHeight` | 5.4294 |
| `brows.right.tiltDeg` | -9.932 |
| `brows.right.toEyeDistance` | 21.4535 |
| `mouth.cornerTiltDeg` | -1.7304 |
| `jaw.angleDeg` | 155.1547 |

各段階の `result.json` は、画面と所見レポートの試験のための見本の値（契約どおりの形）で、実際の推定結果ではない。
