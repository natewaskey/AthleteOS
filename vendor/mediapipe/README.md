# MediaPipe (vendored)

Files here are bundled so pose detection runs fully on-device and offline.

- `vision_bundle.mjs`, `wasm/vision_wasm_internal.{js,wasm}`: from npm `@mediapipe/tasks-vision@1.0.1`
- `pose_landmarker_full.task`: MediaPipe Pose Landmarker (full, float16) model
- `pose_landmarker_heavy.task`: MediaPipe Pose Landmarker (heavy, float16) model, used for saved clips when "Most accurate" is on

Copyright Google LLC. Licensed under the Apache License, Version 2.0
(https://www.apache.org/licenses/LICENSE-2.0). See https://github.com/google-ai-edge/mediapipe.
