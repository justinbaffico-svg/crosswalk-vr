# Crosswalk VR • Android build analysis

**Best capture route** — Start → Exam → Level 4 for the timed head check, then Level 5 for traffic, failure and retry. The button labeled **Exam** actually opens the five-level selector. The analysis is based on packaged code and scene data, cross-checked against existing captures 01–05. I did not operate the device or verify trigger delivery, audio playback or completion.

**Capture check.** Existing screenshots show Start, the mode menu with Exam at 56%, the Android link chooser after Safety Training, and stereo reticles aimed straight down at pavement after Arcade. Hold the phone upright in landscape and frame the horizon before starting a take. A flat phone may give you a sidewalk-only shot.

## What the player can select

Unity 2017.1.1f1 lists 28 scenes under `Assets/_Scenes/`. The table uses zero-based build indices. Each range below includes every integer suffix from 1 through 5.

| Index | Scene | Serialized UI and behavior |
|---|---|---|
| 0 | MainMenu | Crosswalk VR, training disclaimer, Start → StartGame. Options and Quit button objects are inactive. QuitApplication.Quit is empty. |
| 1 | StartGame | Exam, Arcade Mode, Safety Training, Back → MainMenu. See wiring below. |
| 2 | TutorialMenu | Five selectable levels, saved percentages, Back → StartGame. Each level starts at its first variant. |
| 3–7 | Level01_1 … Level01_5 | Find Crosswalk |
| 8–12 | Level02_1 … Level02_5 | Press Button |
| 13–17 | Level03_1 … Level03_5 | Wait For Cross Light |
| 18–22 | Level04_1 … Level04_5 | Look Left, Right, & Left |
| 23–27 | Level05_1 … Level05_5 | Avoid Cars |

**Why the labels matter.** I matched each StartGame button to its child Text and serialized UnityEvent, then traced the handler in IL.

| Onscreen label | GameObject → handler | Result |
|---|---|---|
| Exam | Tutorial → tutorialClicked | Loads TutorialMenu. The five skill buttons call level1Clicked through level5Clicked. No score prerequisite here. |
| Arcade Mode | Arcade Mode → arcadeClicked | Activates ArcadeMode, chooses a random scenario and tracks visited build indices 3–27. No unlock check. |
| Safety Training | Exam → OpenUrlTraining.urlLinkOrWeb | Calls Application.OpenURL on `https://goo.gl/forms/EncWrsPQL1unPOmc2`. The lock child starts inactive. Destination untested. |

A separate **ExamMode** exists in code. `examClicked` requires a tutorial average **greater than 80** and `StartExam` would load Level01_1, proceed in order through Level05_5 and return to StartGame. No serialized button calls it and I found no other call site. Avoid advertising a playable 25-stage sequential exam.

## Controls and head tracking

- **Menus** use Unity UI clicks. EventSystemChecker creates a standalone input module if needed. Submit maps to Return, Enter, Space or joystick 0. Cancel maps to Escape or joystick 1. Pause.Update toggles time scale 0/1 and the pause panel outside the main menu. Options include music and effects mixer controls. The pause quit handler loads StartGame.
- **VR rig** in the 25 scenarios uses VrMain → GvrMain → Head → Main Camera → GvrReticle, stereo eyes, CardboardReticle, PhysicsRaycaster and GazeInputModule. VRSwitch loads `cardboard`, yields a frame and enables Unity VR. The legacy Cardboard component's first VR mode flag differs in Level05_5 (off), so check its actual presentation separately.
- **Pose** flows from BaseCardboardDevice.GetHeadPose through MutablePose3D.SetRightHanded and Cardboard.SDK.HeadPose. CardboardHead.Update resets a per-frame guard. LateUpdate calls UpdateHead, which updates the SDK and applies quaternion orientation and position locally with the serialized null target. Both tracking flags are enabled. This does not establish physical room-scale tracking.
- **Aim** uses the assigned fpsCam, viewport center (0.5, 0.5, 0) and transform.forward. Pitch and yaw change what the physics ray hits. There is no game-specific degree threshold, eye tracking, raw Input.gyro or GvrHead polling. The UI module separately converts HeadPose.Orientation × forward to spherical coordinates for pointer movement and raycasts at screen center.
- **Activation** uses Unity `Fire1` bound to mouse 0, left Ctrl or joystick button 0. A screen tap that Unity delivers as mouse 0 should work. Tap location does not aim the gameplay ray. Cardboard.DispatchEvents combines native trigger and mouse-down for SDK events. GazeInputModule handles trigger/mouse clicks with a 0.1 s click interval, **no dwell-to-select timer**. Gameplay scripts read Fire1 directly, so a native trigger alone is unproven. Android's explicit injectSingleTap branch runs only when TapIsTrigger is false, while the scene data sets it true.
- **Fallbacks** — no dedicated Daydream controller logic, drag or keyboard head steering, free walking, cheat menu or level-skip binding found. An unused CrossingSignals script checks Space to change lights. It is absent from the 28 scene component lists. The keyboard bindings above do not simulate a head turn.

## What advances each scenario

| Level | Required action and result |
|---|---|
| 1 | Raycast.Update checks Fire1 **down** and a 100-unit center ray hitting tag `crosswalk`. A hit scores once and starts automatic movement toward Player Path. Within 2 units it queues advancement. Misses allow retry. |
| 2 | checkButton.Update requires a fresh Fire1 press aimed at tag `crossButton` (Cube or Sphere), same 100-unit range. Scores once and advances without walking. |
| 3 | CrossLightIntervals starts with group1 lit, group2 off and toggles every 5 s until walking. CrossStreet2 accepts Fire1 in either phase, locks the phase and walks. Within 1 unit, only switcher=true (group2 lit) earns credit. **Both phases advance.** No aim check. |
| 4 | NewCheckClear continuously casts 200 units at tag `checkStreet`. LeftRightLeft enables colliders in order **left1 → right → left2**. A hit sets isChecked.Checked immediately. The first left starts a **3 s** window for the remaining two hits. Timeout resets all flags and restores left1. Success scores and advances automatically. No press or walking required. |
| 5 | CrossStreet accepts Fire1 to commit to walking. Reach within 1 unit without failure to score. RaycastCheckClear contains an older Left/right counter, but none of these five scenes has a checkStreet target and movement never reads the counter. **The scan is not enforced here.** |

Levels 3 and 5 use GetButton with a one-time latch while timeScale > 0.5. A held input can initiate walking. Releasing does not stop it. Levels 1, 3 and 5 use Vector3.MoveTowards at 0.1 Unity units **per Update**, so crossing time depends on frame rate. Normal advancement calls levelComplete.nextLevel after a 2 s wait.

**Traffic and failure.** Each Level 5 variant has five active followPath2 vehicles (FreeCar, small car, two sports cars and a semi). They face and follow MovementPath waypoints. CarInVicinity.OnTriggerStay with tag `car` stops movement, sets failed, slows time to 0.0001 and displays “Stepped in front of vehicle”. The exclamation animates independently of scaled time. A 0.0004 scaled-second wait corresponds to about 4 real seconds, then time returns to 1 and the same scene reloads. No points deduction found.

**Progress.** Each credited variant adds 20 percentage points in TutorialLevels or 4 in ArcadeMode/ExamMode. levelComplete transfers the rounded bar value via keepScore to the next scene. After variant 5 the skill route returns to TutorialMenu. updateScore saves only improvements in PlayerPrefs under level1…level5, arcade or exam. The selector displays best percentages and StartGame averages the five skill bests using integer division. Green begins at 80%, distinct from the unused exam gate. Completion is based on scene order, so missed signal credit can leave a skill below 100%.

**Capture caveats.** At 100%, ProgressBarBehaviour.complete also schedules nextLevel after 2 s, potentially duplicating the scenario callback. randomLevel.randomizer marks scenarios visited even on a missed signal. When all 25 are marked it schedules BackToStart but immediately keeps sampling until it finds an unused slot. This looks like a final-round hang in IL. Neither issue was reproduced on device. Capture early Arcade rounds and avoid promising an ending.

## Sound and bundled video

- Menu Music uses RadioKid (189.85 s). MainMenu also has intro_music_gjt (8.00 s) on UI. introMusic removes duplicate menu music objects and destroys its object beyond build index 2.
- Level 5 and menu vehicle sources reference lambo (14.03 s), Cartoon Car Sound Effects (1) (7.03 s) and Cartoon Motor Sound Effects (16.04 s). Another Cartoon Car Sound Effects clip (5.04 s) is packaged. Each skill loads Audio/Success (2.04 s) and plays it once at volume 0.3 for credit. No distinct failure sound or instructional voiceover identified in the cue wiring.
- All eight MP4s are H.264 with AAC. FFmpeg measured −91 dB maximum on each decoded audio stream, effectively silent. Frames sampled at 3 s show white placeholder titles on black. No gameplay footage was identified. TutorialButtons.StartVid1…5 wait 0.1 s and call the level coroutines, which wait another 0.1 s before loading. The unused playVideo.StartVid only yields a frame.

| File under assets/ | Container duration | Picture |
|---|---:|---|
| Placeholder.mp4 | 30.093 s | 480×360, 30 fps, “Video Placeholder” |
| arcademodeplaceholder.mp4, examplaceholder.mp4 | 9.977 s each | 1280×720, 29.97 fps, mode instruction title |
| leveloneplaceholder.mp4, leveltwoplaceholder.mp4, levelthreeplaceholder.mp4, levelfourplaceholder.mp4, levelfiveplaceholder.mp4 | 9.977 s each | 1280×720, 29.97 fps, level instruction title |

## Suggested 45-second portfolio cut

| Time | Picture | Caption |
|---|---|---|
| 0–5 s | Open at the curb in Level05_1 as the semi or sports car passes. Briefly show both eyes, then crop one eye for readability. | Crosswalk VR • Unity for Android |
| 5–10 s | Start → Exam → five skill choices. Hold long enough to read. | Five skills across 25 scenarios |
| 10–18 s | Level01_1 crosswalk acquisition and forward motion, then Level02_1 button hit. Keep the success cue. | Aim with your head. Press to act. |
| 18–24 s | Level03_1 signal change and crossing. | Time the crossing |
| 24–32 s | Level04_1 uninterrupted scan. Synchronize three editorial markers to the turns. Keep the actual sequence at real speed. | Left → right → left in 3 seconds |
| 32–42 s | Level05_1 failed attempt, cut through reset, then wait for a gap and cross. | Immediate feedback and retry |
| 42–45 s | Land on the rising percentage or saved skill score. | Progress saved by skill |

For a 30 s cut, keep the traffic opener, timed scan, retry and progress. For 60 s, add a headset shot synchronized with the scan and a short Arcade shuffle. Use actual device capture. Check that a tap registers in Level 2 before recording the longer sequence.

## Evidence and scope

Read-only inspection of `apk/unpacked/` using dnfile/dncil for CLI metadata and IL including iterator MoveNext bodies, UnityPy for BuildSettings, InputManager, TagManager, scene components, serialized fields, UI event names and AudioSources, binary XML decoding for the manifest, and ffprobe/FFmpeg for media. Two null script references were observed in the menus. Their former behavior cannot be inferred. The unpacked manifest, Assembly-CSharp.dll, data.unity3d and all eight MP4s matched the base.apk entries byte for byte. No APK edits or external form submission.

Package `com.JustinBaffico.CrosswalkVR`, version code 1, UnityPlayerActivity, landscape, min SDK 23, target 26, GLES 2.0, optional touchscreen and Vulkan, native libraries only under armeabi-v7a. Use a device with 32-bit ARM app support. Local base.apk SHA-256 `13a55b88b05fc51c404de917c16d68d987a92d1309b2ac2b5b3112459c1d3dad`.

## C# inventory

The first appendix covers game, menu, support and progress types. Counts reflect serialized scene components, including disabled instances. Zero means no direct scene attachment, which is normal for helper types. Authorship cannot be inferred from the assembly. The second appendix preserves all remaining metadata names for reference.

<details>
<summary>Game and support types with method names</summary>

- `introMusic` (3)  `.ctor`, `Start`, `Update`
- `DontDestroy` (7)  `.ctor`, `Start`
- `EventSystemChecker` (1)  `.ctor`, `InitSceneCallback`, `SceneWasLoaded`
- `Pause` (1)  `.ctor`, `Awake`, `Update`, `DoPause`, `UnPause`
- `PlayMusic` (1)  `.ctor`, `Awake`, `PlayLevelMusic`, `PlaySelectedMusic`, `FadeUp`, `FadeDown`
- `QuitApplication` (1)  `.ctor`, `Quit`
- `SetAudioLevels` (2)  `.ctor`, `SetMusicLevel`, `SetSfxLevel`
- `ShowPanels` (1)  `.ctor`, `ShowOptionsPanel`, `HideOptionsPanel`, `ShowMenu`, `HideMenu`, `ShowPausePanel`, `HidePausePanel`
- `StartOptions` (1)  `.ctor`, `Awake`, `StartButtonClicked`, `StartGame`, `OnEnable`, `OnDisable`, `SceneWasLoaded`, `LoadDelayed`, `HideDelayed`, `StartGameInScene`, `PlayNewMusic`
- `urlhome` (0)  `.ctor`, `Start`, `Update`
- `ProgressBarBehaviour` (25)  `.ctor`, `get_FillerInfo`, `get_Value`, `set_Value`, `get_TransitoryValue`, `set_TransitoryValue`, `get_isDone`, `get_isPaused`, `get_XOffset`, `OnEnable`, `complete`, `Start`, `Update`, `SetFillerSize`, `SetFillerSizeAsPercentage`, `OnComplete`, `IncrementValue`, `DecrementValue`
- `ProgressRadialBehaviour` (0)  `.ctor`, `get_Value`, `set_Value`, `get_TransitoryValue`, `set_TransitoryValue`, `get_isDone`, `get_isPaused`, `Start`, `Update`, `SetFillerSize`, `SetFillerSizeAsPercentage`, `OnComplete`, `IncrementValue`, `DecrementValue`
- `IIncrementable` (0)  `IncrementValue`
- `IDecrementable` (0)  `DecrementValue`
- `OnCompleteEvent` (0)  `.ctor`
- `FillerProperty` (0)  `.ctor`
- `ProgressValue` (0)  `.ctor`, `Set`, `get_AsFloat`, `get_AsInt`, `get_Normalized`, `get_PercentAsFloat`, `get_PercentAsInt`
- `CarInVicinity` (5)  `.ctor`, `Start`, `OnTriggerStay`, `OnTriggerExit`, `restartLevel`
- `checkButton` (5)  `.ctor`, `Start`, `Update`, `nextLevel`
- `cloudMovement` (2100)  `.ctor`, `Update`
- `cloudSpawner` (28)  `.ctor`, `Start`, `Update`
- `CrossingSignals` (0)  `.ctor`, `Start`, `Update`, `Switchlights`
- `CrossLightIntervals` (5)  `.ctor`, `Start`, `Update`, `changeLight`
- `CrossmanFacePlayer` (0)  `.ctor`, `Start`, `Update`
- `CrossStreet` (5)  `.ctor`, `Start`, `Update`, `nextLevel`
- `CrossStreet2` (5)  `.ctor`, `Start`, `Update`, `nextLevel`
- `crossSuccess` (0)  `.ctor`, `Start`, `Update`, `OnTriggerEnter`
- `crosswalkCollider` (0)  `.ctor`, `Start`, `Update`, `OnTriggerEnter`
- `findPlayer` (0)  `.ctor`, `Start`, `Update`
- `FollowPath` (0)  `.ctor`, `Start`, `Update`
- `FollowPath.MovementType` (0)  No declared methods
- `followPath2` (41)  `.ctor`, `Start`, `Update`
- `followPath2.MovementType` (0)  No declared methods
- `FollowPlayer` (0)  `.ctor`, `Start`, `Update`
- `getProgress` (6)  `.ctor`, `Update`, `Awake`
- `guideText` (0)  `.ctor`, `Start`, `Update`
- `ignoreTime` (5)  `.ctor`, `Start`, `Update`
- `isChecked` (15)  `.ctor`, `Start`, `Update`
- `keepScore` (3)  `.ctor`, `Start`, `Update`, `updateScore`
- `LeftRightLeft` (5)  `.ctor`, `Start`, `Update`, `StartSequence`, `nextLevel`
- `level5Success` (0)  `.ctor`, `Start`, `Update`, `OnTriggerEnter`
- `levelComplete` (25)  `.ctor`, `Start`, `nextLevel`, `BackToMenu`, `BackToStart`
- `Mission2` (0)  `.ctor`, `Start`, `Update`
- `Mission3` (0)  `.ctor`, `Start`, `Update`
- `Mission4` (0)  `.ctor`, `Start`, `Update`
- `Mission5` (0)  `.ctor`, `Start`, `Update`
- `MovementPath` (59)  `.ctor`, `Update`, `OnDrawGizmos`, `GetNextPathPoint`
- `MovementPath.PathTypes` (0)  No declared methods
- `NewCheckClear` (5)  `.ctor`, `Start`, `Update`
- `OpenUrlTraining` (1)  `.ctor`, `urlLinkOrWeb`
- `PauseOptions` (1)  `.ctor`, `quitClick`, `resumeGame`
- `playVideo` (0)  `.ctor`, `Start`, `StartVid`, `Update`
- `randomLevel` (1)  `.ctor`, `Start`, `Update`, `randomizer`, `BackToStart`
- `Raycast` (25)  `.ctor`, `Start`, `Update`, `nextLevel`
- `RaycastCheckClear` (10)  `.ctor`, `Start`, `Update`
- `RotateToPath` (0)  `.ctor`, `Start`, `Update`
- `StartGameButtons` (1)  `.ctor`, `Start`, `Update`, `tutorialClicked`, `backClicked`, `examClicked`, `arcadeClicked`, `StartGame`, `goBack`, `StartExam`, `StartArcade`
- `textInFront` (0)  `.ctor`, `Start`
- `TutorialButtons` (1)  `.ctor`, `Start`, `level1Clicked`, `level2Clicked`, `level3Clicked`, `level4Clicked`, `level5Clicked`, `goBack`, `level1`, `level2`, `level3`, `level4`, `level5`, `backButton`, `StartVid1`, `StartVid2`, `StartVid3`, `StartVid4`, `StartVid5`
- `tutorialComplete` (1)  `.ctor`, `Start`, `Update`
- `VRSwitch` (25)  `.ctor`, `Start`, `SwitchToVR`

</details>

<details>
<summary>SDK, samples, libraries and compiler-generated types with method names</summary>

- `<Module>`  No declared methods
- `FPS`  `.ctor`, `Awake`, `LateUpdate`
- `Teleport`  `.ctor`, `Start`, `LateUpdate`, `SetGazedAt`, `Reset`, `ToggleVRMode`, `TeleportRandomly`
- `TeleportLegacyUI`  `.ctor`, `Awake`, `Update`, `OnGUI`, `OnDestroy`
- `CardboardOnGUI`  `.ctor`, `add_onGUICallback`, `remove_onGUICallback`, `OKToDraw`, `get_IsGUIVisible`, `set_IsGUIVisible`, `get_Triggered`, `Awake`, `Start`, `Create`, `LateUpdate`, `OnGUI`
- `CardboardOnGUI.OnGUICallback`  `.ctor`, `Invoke`, `BeginInvoke`, `EndInvoke`
- `CardboardOnGUIMouse`  `.ctor`, `LateUpdate`, `DrawPointerImage`
- `CardboardOnGUIWindow`  `.ctor`, `Awake`, `Reset`, `Create`, `OnDisable`, `LateUpdate`
- `SkyboxMesh`  `.ctor`, `Awake`, `LateUpdate`, `_CreateMesh`, `_CreatePlane`, `_CreateSkyboxMesh`
- `SkyboxMesh.Shape`  No declared methods
- `StereoLensFlare`  `.ctor`, `OnWillRenderObject`
- `CardboardAudio`  `get_SampleRate`, `get_NumChannels`, `get_FramesPerBuffer`, `Initialize`, `Shutdown`, `ProcessAudioListener`, `UpdateAudioListener`, `CreateAudioSource`, `DestroyAudioSource`, `UpdateAudioSource`, `CreateAudioRoom`, `DestroyAudioRoom`, `UpdateAudioRoom`, `ComputeOcclusion`, `Generate2dPolarPattern`, `ConvertAmplitudeFromDb`, `ConvertAudioTransformFromUnity`, `ProcessListener`, `SetListenerGain`, `SetListenerTransform`, `CreateSource`, `DestroySource`, `SetSourceDirectivity`, `SetSourceDistanceAttenuationMethod`, `SetSourceGain`, `SetSourceOcclusionIntensity`, `SetSourceTransform`, `CreateRoom`, `DestroyRoom`, `SetRoomProperties`, `Initialize`, `Shutdown`, `.cctor`
- `CardboardAudio.Quality`  No declared methods
- `CardboardAudioListener`  `.ctor`, `Awake`, `OnEnable`, `OnDestroy`, `Update`, `OnAudioFilterRead`
- `CardboardAudioRoom`  `.ctor`, `Awake`, `OnEnable`, `Start`, `OnDisable`, `Update`, `GetSurfaceMaterials`, `InitializeRoom`, `ShutdownRoom`, `OnDrawGizmosSelected`
- `CardboardAudioRoom.SurfaceMaterial`  No declared methods
- `CardboardAudioSource`  `.ctor`, `get_clip`, `set_clip`, `get_isPlaying`, `get_loop`, `set_loop`, `get_mute`, `set_mute`, `get_pitch`, `set_pitch`, `get_volume`, `set_volume`, `get_maxDistance`, `set_maxDistance`, `get_minDistance`, `set_minDistance`, `Awake`, `OnEnable`, `Start`, `OnDisable`, `OnDestroy`, `Update`, `Pause`, `Play`, `PlayDelayed`, `PlayOneShot`, `PlayOneShot`, `Stop`, `UnPause`, `InitializeSource`, `ShutdownSource`, `OnValidate`, `OnDrawGizmosSelected`, `DrawDirectivityGizmo`
- `Cardboard`  `.ctor`, `get_SDK`, `Create`, `get_Controller`, `get_UILayerEnabled`, `set_UILayerEnabled`, `get_VRModeEnabled`, `set_VRModeEnabled`, `get_DistortionCorrection`, `set_DistortionCorrection`, `get_EnableAlignmentMarker`, `set_EnableAlignmentMarker`, `get_EnableSettingsButton`, `set_EnableSettingsButton`, `get_BackButtonMode`, `set_BackButtonMode`, `get_TapIsTrigger`, `set_TapIsTrigger`, `get_NeckModelScale`, `set_NeckModelScale`, `get_AutoDriftCorrection`, `set_AutoDriftCorrection`, `get_ElectronicDisplayStabilization`, `set_ElectronicDisplayStabilization`, `get_NativeDistortionCorrectionSupported`, `set_NativeDistortionCorrectionSupported`, `get_NativeUILayerSupported`, `set_NativeUILayerSupported`, `get_StereoScreenScale`, `set_StereoScreenScale`, `get_StereoScreen`, `set_StereoScreen`, `add_OnStereoScreenChanged`, `remove_OnStereoScreenChanged`, `get_Profile`, `get_HeadPose`, `EyePose`, `Projection`, `Viewport`, `get_ComfortableViewingRange`, `InitDevice`, `Awake`, `Start`, `AddCardboardCamera`, `add_OnTrigger`, `remove_OnTrigger`, `add_OnTilt`, `remove_OnTilt`, `add_OnProfileChange`, `remove_OnProfileChange`, `add_OnBackButton`, `remove_OnBackButton`, `get_Triggered`, `set_Triggered`, `get_Tilted`, `set_Tilted`, `get_ProfileChanged`, `set_ProfileChanged`, `get_BackButtonPressed`, `set_BackButtonPressed`, `UpdateState`, `DispatchEvents`, `PostRender`, `Recenter`, `SetTouchCoordinates`, `ShowSettingsDialog`, `OnEnable`, `OnDisable`, `OnApplicationPause`, `OnApplicationFocus`, `OnLevelWasLoaded`, `OnApplicationQuit`, `OnDestroy`, `get_nativeDistortionCorrection`, `set_nativeDistortionCorrection`, `get_InCardboard`, `get_CardboardTriggered`, `get_HeadView`, `get_HeadRotation`, `get_HeadPosition`, `EyeView`, `EyeOffset`, `UndistortedProjection`, `EyeRect`, `get_MinimumComfortDistance`, `get_MaximumComfortDistance`, `.cctor`
- `Cardboard.DistortionCorrectionMethod`  No declared methods
- `Cardboard.BackButtonModes`  No declared methods
- `Cardboard.StereoScreenChangeDelegate`  `.ctor`, `Invoke`, `BeginInvoke`, `EndInvoke`
- `Cardboard.Eye`  No declared methods
- `Cardboard.Distortion`  No declared methods
- `CardboardEye`  `.ctor`, `get_Controller`, `get_Head`, `get_cam`, `set_cam`, `Awake`, `Start`, `FixProjection`, `FixViewport`, `UpdateStereoValues`, `SetupStereo`, `OnPreCull`, `CopyCameraAndMakeSideBySide`
- `CardboardHead`  `.ctor`, `get_Gaze`, `add_OnHeadUpdated`, `remove_OnHeadUpdated`, `Awake`, `Update`, `LateUpdate`, `UpdateHead`
- `CardboardHead.HeadUpdatedDelegate`  `.ctor`, `Invoke`, `BeginInvoke`, `EndInvoke`
- `CardboardPostRender`  `.ctor`, `get_cam`, `set_cam`, `Reset`, `Awake`, `OnRenderObject`, `RebuildDistortionMesh`, `ComputeMeshPoints`, `ComputeMeshColors`, `ComputeMeshIndices`, `DrawUILayer`, `ComputeUIMatrix`, `DrawSettingsButton`, `DrawAlignmentMarker`, `DrawVRBackButton`, `.cctor`
- `CardboardPreRender`  `.ctor`, `get_cam`, `set_cam`, `Awake`, `Reset`, `OnPreCull`, `SetShaderGlobals`
- `CardboardProfile`  `.ctor`, `Clone`, `get_VerticalLensOffset`, `GetKnownProfile`, `GetLeftEyeVisibleTanAngles`, `GetLeftEyeNoLensTanAngles`, `GetLeftEyeVisibleScreenRect`, `GetMaxRadius`, `solveLeastSquares`, `ApproximateInverse`, `ApproximateInverse`, `.cctor`
- `CardboardProfile.Screen`  No declared methods
- `CardboardProfile.Lenses`  No declared methods
- `CardboardProfile.MaxFOV`  No declared methods
- `CardboardProfile.Distortion`  `distort`, `distortInv`
- `CardboardProfile.Device`  No declared methods
- `CardboardProfile.ScreenSizes`  No declared methods
- `CardboardProfile.DeviceTypes`  No declared methods
- `GazeInputModule`  `.ctor`, `ShouldActivateModule`, `DeactivateModule`, `IsPointerOverGameObject`, `Process`, `CastRayFromGaze`, `UpdateCurrentObject`, `UpdateReticle`, `HandleDrag`, `HandlePendingClick`, `HandleTrigger`, `NormalizedCartesianToSpherical`, `GetCurrentGameObject`, `GetIntersectionPosition`, `DisableGazePointer`
- `Pose3D`  `.ctor`, `.ctor`, `.ctor`, `get_Position`, `set_Position`, `get_Orientation`, `set_Orientation`, `get_Matrix`, `set_Matrix`, `get_RightHandedMatrix`, `Set`, `Set`, `.cctor`
- `MutablePose3D`  `.ctor`, `Set`, `Set`, `SetRightHanded`
- `StereoController`  `.ctor`, `get_Eyes`, `get_Head`, `InvalidateEyes`, `UpdateStereoValues`, `get_cam`, `set_cam`, `Awake`, `AddStereoRig`, `CreateEye`, `ComputeStereoEyePosition`, `OnEnable`, `OnDisable`, `OnPreCull`, `EndOfFrame`, `<get_Eyes>m__0`, `<get_Head>m__1`, `<AddStereoRig>m__2`
- `StereoRenderEffect`  `.ctor`, `Start`, `OnRenderImage`
- `CardboardReticle`  `.ctor`, `Start`, `OnEnable`, `OnDisable`, `Update`, `OnGazeEnabled`, `OnGazeDisabled`, `OnGazeStart`, `OnGazeStay`, `OnGazeExit`, `OnGazeTriggerStart`, `OnGazeTriggerEnd`, `CreateReticleVertices`, `UpdateDiameters`, `SetGazeTarget`
- `ICardboardPointer`  `OnGazeEnabled`, `OnGazeDisabled`, `OnGazeStart`, `OnGazeStay`, `OnGazeExit`, `OnGazeTriggerStart`, `OnGazeTriggerEnd`
- `BaseAndroidDevice`  `.ctor`, `SupportsNativeDistortionCorrection`, `Destroy`, `ConnectToActivity`, `GetClass`, `Create`, `CallStaticMethod`, `CallObjectMethod`, `CallStaticMethod`, `CallObjectMethod`
- `BaseCardboardDevice`  `.ctor`, `SupportsNativeDistortionCorrection`, `SetDistortionCorrectionEnabled`, `SetNeckModelScale`, `SetAutoDriftCorrectionEnabled`, `SetElectronicDisplayStabilizationEnabled`, `SetDefaultDeviceProfile`, `Init`, `SetStereoScreen`, `UpdateState`, `UpdateScreenData`, `Recenter`, `PostRender`, `OnPause`, `OnApplicationQuit`, `UpdateView`, `UpdateProfile`, `ExtractMatrix`, `ProcessEvents`, `OnVREvent`, `Start`, `SetEventCallback`, `SetTextureId`, `SetDefaultProfile`, `SetUnityVersion`, `EnableDistortionCorrection`, `EnableAutoDriftCorrection`, `EnableElectronicDisplayStabilization`, `SetNeckModelFactor`, `ResetHeadTracker`, `GetProfile`, `GetHeadPose`, `GetViewParameters`, `Pause`, `Resume`, `Stop`
- `BaseCardboardDevice.VREventCallback`  `.ctor`, `Invoke`, `BeginInvoke`, `EndInvoke`
- `BaseVRDevice`  `.ctor`, `get_Profile`, `set_Profile`, `Init`, `SetUILayerEnabled`, `SetVRModeEnabled`, `SetDistortionCorrectionEnabled`, `SetStereoScreen`, `SetSettingsButtonEnabled`, `SetAlignmentMarkerEnabled`, `SetVRBackButtonEnabled`, `SetShowVrBackButtonOnlyInVR`, `SetTapIsTrigger`, `SetNeckModelScale`, `SetAutoDriftCorrectionEnabled`, `SetElectronicDisplayStabilizationEnabled`, `GetDisplayMetrics`, `SupportsNativeDistortionCorrection`, `SupportsNativeUILayer`, `SupportsUnityRenderEvent`, `CreateStereoScreen`, `SetDefaultDeviceProfile`, `ShowSettingsDialog`, `GetHeadPose`, `GetEyePose`, `GetProjection`, `GetViewport`, `UpdateState`, `UpdateScreenData`, `Recenter`, `PostRender`, `SetTouchCoordinates`, `OnPause`, `OnFocus`, `OnLevelLoaded`, `OnApplicationQuit`, `Destroy`, `ComputeEyesFromProfile`, `MakeProjection`, `GetDevice`, `.cctor`
- `BaseVRDevice.DisplayMetrics`  No declared methods
- `CardboardAndroidDevice`  `.ctor`, `Init`, `ConnectToActivity`, `GetDisplayMetrics`, `SetUILayerEnabled`, `SetVRModeEnabled`, `SetSettingsButtonEnabled`, `SetAlignmentMarkerEnabled`, `SetVRBackButtonEnabled`, `SetShowVrBackButtonOnlyInVR`, `SetTapIsTrigger`, `SetTouchCoordinates`, `ShowSettingsDialog`, `ProcessEvents`, `OnPause`, `SetApplicationState`
- `StartAndStopTween`  `.ctor`, `OnGUI`
- `EventParamMappings`  `.cctor`, `.ctor`
- `Vector3OrTransform`  `.ctor`, `.cctor`
- `Vector3OrTransformArray`  `.ctor`, `.cctor`
- `iTween`  `.ctor`, `Init`, `CameraFadeFrom`, `CameraFadeFrom`, `CameraFadeTo`, `CameraFadeTo`, `ValueTo`, `FadeFrom`, `FadeFrom`, `FadeTo`, `FadeTo`, `ColorFrom`, `ColorFrom`, `ColorTo`, `ColorTo`, `AudioFrom`, `AudioFrom`, `AudioTo`, `AudioTo`, `Stab`, `Stab`, `LookFrom`, `LookFrom`, `LookTo`, `LookTo`, `MoveTo`, `MoveTo`, `MoveFrom`, `MoveFrom`, `MoveAdd`, `MoveAdd`, `MoveBy`, `MoveBy`, `ScaleTo`, `ScaleTo`, `ScaleFrom`, `ScaleFrom`, `ScaleAdd`, `ScaleAdd`, `ScaleBy`, `ScaleBy`, `RotateTo`, `RotateTo`, `RotateFrom`, `RotateFrom`, `RotateAdd`, `RotateAdd`, `RotateBy`, `RotateBy`, `ShakePosition`, `ShakePosition`, `ShakeScale`, `ShakeScale`, `ShakeRotation`, `ShakeRotation`, `PunchPosition`, `PunchPosition`, `PunchRotation`, `PunchRotation`, `PunchScale`, `PunchScale`, `GenerateTargets`, `GenerateRectTargets`, `GenerateColorTargets`, `GenerateVector3Targets`, `GenerateVector2Targets`, `GenerateFloatTargets`, `GenerateColorToTargets`, `GenerateAudioToTargets`, `GenerateStabTargets`, `GenerateLookToTargets`, `GenerateMoveToPathTargets`, `GenerateMoveToTargets`, `GenerateMoveByTargets`, `GenerateScaleToTargets`, `GenerateScaleByTargets`, `GenerateScaleAddTargets`, `GenerateRotateToTargets`, `GenerateRotateAddTargets`, `GenerateRotateByTargets`, `GenerateShakePositionTargets`, `GenerateShakeScaleTargets`, `GenerateShakeRotationTargets`, `GeneratePunchPositionTargets`, `GeneratePunchRotationTargets`, `GeneratePunchScaleTargets`, `ApplyRectTargets`, `ApplyColorTargets`, `ApplyVector3Targets`, `ApplyVector2Targets`, `ApplyFloatTargets`, `ApplyColorToTargets`, `ApplyAudioToTargets`, `ApplyStabTargets`, `ApplyMoveToPathTargets`, `ApplyMoveToTargets`, `ApplyMoveByTargets`, `ApplyScaleToTargets`, `ApplyLookToTargets`, `ApplyRotateToTargets`, `ApplyRotateAddTargets`, `ApplyShakePositionTargets`, `ApplyShakeScaleTargets`, `ApplyShakeRotationTargets`, `ApplyPunchPositionTargets`, `ApplyPunchRotationTargets`, `ApplyPunchScaleTargets`, `TweenDelay`, `TweenStart`, `TweenRestart`, `TweenUpdate`, `TweenComplete`, `TweenLoop`, `RectUpdate`, `Vector3Update`, `Vector2Update`, `FloatUpdate`, `FadeUpdate`, `FadeUpdate`, `ColorUpdate`, `ColorUpdate`, `AudioUpdate`, `AudioUpdate`, `RotateUpdate`, `RotateUpdate`, `ScaleUpdate`, `ScaleUpdate`, `MoveUpdate`, `MoveUpdate`, `LookUpdate`, `LookUpdate`, `PathLength`, `PathLength`, `CameraTexture`, `PutOnPath`, `PutOnPath`, `PutOnPath`, `PutOnPath`, `PointOnPath`, `DrawLine`, `DrawLine`, `DrawLine`, `DrawLine`, `DrawLineGizmos`, `DrawLineGizmos`, `DrawLineGizmos`, `DrawLineGizmos`, `DrawLineHandles`, `DrawLineHandles`, `DrawLineHandles`, `DrawLineHandles`, `PointOnPath`, `DrawPath`, `DrawPath`, `DrawPath`, `DrawPath`, `DrawPathGizmos`, `DrawPathGizmos`, `DrawPathGizmos`, `DrawPathGizmos`, `DrawPathHandles`, `DrawPathHandles`, `DrawPathHandles`, `DrawPathHandles`, `CameraFadeDepth`, `CameraFadeDestroy`, `CameraFadeSwap`, `CameraFadeAdd`, `CameraFadeAdd`, `CameraFadeAdd`, `Resume`, `Resume`, `Resume`, `Resume`, `Resume`, `Resume`, `Pause`, `Pause`, `Pause`, `Pause`, `Pause`, `Pause`, `Count`, `Count`, `Count`, `Count`, `Stop`, `Stop`, `StopByName`, `Stop`, `Stop`, `Stop`, `StopByName`, `Stop`, `StopByName`, `Hash`, `Awake`, `Start`, `Update`, `FixedUpdate`, `LateUpdate`, `OnEnable`, `OnDisable`, `DrawLineHelper`, `DrawPathHelper`, `PathControlPointGenerator`, `Interp`, `Launch`, `CleanArgs`, `GenerateID`, `RetrieveArgs`, `GetEasingFunction`, `UpdatePercentage`, `CallBack`, `Dispose`, `ConflictCheck`, `EnableKinematic`, `DisableKinematic`, `ResumeDelay`, `linear`, `clerp`, `spring`, `easeInQuad`, `easeOutQuad`, `easeInOutQuad`, `easeInCubic`, `easeOutCubic`, `easeInOutCubic`, `easeInQuart`, `easeOutQuart`, `easeInOutQuart`, `easeInQuint`, `easeOutQuint`, `easeInOutQuint`, `easeInSine`, `easeOutSine`, `easeInOutSine`, `easeInExpo`, `easeOutExpo`, `easeInOutExpo`, `easeInCirc`, `easeOutCirc`, `easeInOutCirc`, `easeInBounce`, `easeOutBounce`, `easeInOutBounce`, `easeInBack`, `easeOutBack`, `easeInOutBack`, `punch`, `easeInElastic`, `easeOutElastic`, `easeInOutElastic`, `.cctor`
- `iTween.EasingFunction`  `.ctor`, `Invoke`, `BeginInvoke`, `EndInvoke`
- `iTween.ApplyTween`  `.ctor`, `Invoke`, `BeginInvoke`, `EndInvoke`
- `iTween.EaseType`  No declared methods
- `iTween.LoopType`  No declared methods
- `iTween.NamedValueColor`  No declared methods
- `iTween.Defaults`  `.cctor`
- `iTween.CRSpline`  `.ctor`, `Interp`
- `ArrayIndexes`  `.ctor`
- `iTweenEvent`  `.ctor`, `GetEvent`, `get_Values`, `set_Values`, `Start`, `Play`, `Stop`, `OnDrawGizmos`, `StartEvent`, `SerializeValues`, `AddToList`, `AddToList`, `AddToList`, `AddToList`, `DeserializeValues`
- `iTweenEvent.TweenType`  No declared methods
- `iTweenPath`  `.ctor`, `OnEnable`, `OnDrawGizmosSelected`, `GetPath`, `.cctor`
- `MB2_UpdateSkinnedMeshBoundsFromBones`  `.ctor`, `Start`, `Update`
- `MB2_UpdateSkinnedMeshBoundsFromBounds`  `.ctor`, `Start`, `Update`
- `MB3_BatchPrefabBaker`  `.ctor`
- `MB3_BatchPrefabBaker.MB3_PrefabBakerRow`  `.ctor`
- `MB3_BoneWeightCopier`  `.ctor`
- `MB3_DisableHiddenAnimations`  `.ctor`, `Start`, `OnBecameVisible`, `OnBecameInvisible`
- `MBVersionConcrete`  `.ctor`, `version`, `GetMajorVersion`, `GetMinorVersion`, `GetActive`, `SetActive`, `SetActiveRecursively`, `FindSceneObjectsOfType`, `OptimizeMesh`, `IsRunningAndMeshNotReadWriteable`, `GetMeshUV1s`, `GetMeshUV3orUV4`, `MeshClear`, `MeshAssignUV3`, `MeshAssignUV4`, `GetLightmapTilingOffset`, `GetBones`, `GetBlendShapeFrameCount`, `GetBlendShapeFrameWeight`, `GetBlendShapeFrameVertices`, `ClearBlendShapes`, `AddBlendShapeFrame`
- `MB3_MeshBaker`  `.ctor`, `get_meshCombiner`, `BuildSceneMeshObject`, `ShowHide`, `ApplyShowHide`, `AddDeleteGameObjects`, `AddDeleteGameObjectsByID`
- `MB3_MeshBakerCommon`  `.ctor`, `get_meshCombiner`, `get_textureBakeResults`, `set_textureBakeResults`, `GetObjectsToCombine`, `EnableDisableSourceObjectRenderers`, `ClearMesh`, `DestroyMesh`, `DestroyMeshEditor`, `GetNumObjectsInCombined`, `GetNumVerticesFor`, `GetTextureBaker`, `AddDeleteGameObjects`, `AddDeleteGameObjectsByID`, `Apply`, `Apply`, `CombinedMeshContains`, `UpdateGameObjects`, `UpdateSkinnedMeshApproximateBounds`, `UpdateSkinnedMeshApproximateBoundsFromBones`, `UpdateSkinnedMeshApproximateBoundsFromBounds`, `_ValidateForUpdateSkinnedMeshBounds`
- `MB3_MeshBakerGrouper`  `.ctor`, `OnDrawGizmosSelected`, `CreateGrouper`
- `MB3_MeshBakerGrouper.ClusterType`  No declared methods
- `GrouperData`  `.ctor`
- `MB3_MeshBakerGrouperCore`  `.ctor`, `FilterIntoGroups`, `DrawGizmos`, `DoClustering`, `GroupByLightmapIndex`, `AddMeshBaker`
- `MB3_MeshBakerGrouperNone`  `.ctor`, `FilterIntoGroups`, `DrawGizmos`
- `MB3_MeshBakerGrouperGrid`  `.ctor`, `FilterIntoGroups`, `DrawGizmos`
- `MB3_MeshBakerGrouperPie`  `.ctor`, `FilterIntoGroups`, `DrawGizmos`, `DrawCircle`
- `MB3_MeshBakerGrouperKMeans`  `.ctor`, `FilterIntoGroups`, `DrawGizmos`
- `MB3_MeshBakerGrouperCluster`  `.ctor`, `FilterIntoGroups`, `BuildClusters`, `_BuildListOfClustersToDraw`, `DrawGizmos`
- `MB3_MeshBakerRoot`  `.ctor`, `get_textureBakeResults`, `set_textureBakeResults`, `GetObjectsToCombine`, `DoCombinedValidate`
- `MB3_MeshBakerRoot.ZSortObjects`  `.ctor`, `SortByDistanceAlongAxis`
- `ZSortObjects.Item`  `.ctor`
- `ZSortObjects.ItemComparer`  `.ctor`, `Compare`
- `MB3_MultiMeshBaker`  `.ctor`, `get_meshCombiner`, `AddDeleteGameObjects`, `AddDeleteGameObjectsByID`
- `MB3_TextureBaker`  `.ctor`, `get_textureBakeResults`, `set_textureBakeResults`, `get_atlasPadding`, `set_atlasPadding`, `get_maxAtlasSize`, `set_maxAtlasSize`, `get_resizePowerOfTwoTextures`, `set_resizePowerOfTwoTextures`, `get_fixOutOfBoundsUVs`, `set_fixOutOfBoundsUVs`, `get_maxTilingBakeSize`, `set_maxTilingBakeSize`, `get_packingAlgorithm`, `set_packingAlgorithm`, `get_meshBakerTexturePackerForcePowerOfTwo`, `set_meshBakerTexturePackerForcePowerOfTwo`, `get_customShaderProperties`, `set_customShaderProperties`, `get_customShaderPropNames`, `set_customShaderPropNames`, `get_doMultiMaterial`, `set_doMultiMaterial`, `get_doMultiMaterialSplitAtlasesIfTooBig`, `set_doMultiMaterialSplitAtlasesIfTooBig`, `get_doMultiMaterialSplitAtlasesIfOBUVs`, `set_doMultiMaterialSplitAtlasesIfOBUVs`, `get_resultMaterial`, `set_resultMaterial`, `get_considerNonTextureProperties`, `set_considerNonTextureProperties`, `get_doSuggestTreatment`, `set_doSuggestTreatment`, `GetObjectsToCombine`, `CreateAtlases`, `CreateAtlasesCoroutine`, `CreateAtlases`, `unpackMat2RectMap`, `CreateAndConfigureTextureCombiner`, `ConfigureNewMaterialToMatchOld`, `PrintSet`, `_ValidateResultMaterials`
- `MB3_TextureBaker.OnCombinedTexturesCoroutineSuccess`  `.ctor`, `Invoke`, `BeginInvoke`, `EndInvoke`
- `MB3_TextureBaker.OnCombinedTexturesCoroutineFail`  `.ctor`, `Invoke`, `BeginInvoke`, `EndInvoke`
- `MB3_TextureBaker.CreateAtlasesCoroutineResult`  `.ctor`
- `<PrivateImplementationDetails>`  No declared methods
- `<PrivateImplementationDetails>.$ArrayType=20`  No declared methods
- `StereoController.<EndOfFrame>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `iTween.<TweenDelay>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `iTween.<TweenRestart>c__Iterator1`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `iTween.<Start>c__Iterator2`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `<PrivateImplementationDetails>.$ArrayType=124`  No declared methods
- `iTweenEvent.<GetEvent>c__AnonStorey1`  `.ctor`, `<>m__0`
- `iTweenEvent.<StartEvent>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `StartOptions.<StartGame>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `MB3_MeshBakerGrouperCore.<DoClustering>c__AnonStorey0`  `.ctor`, `<>m__0`
- `MB3_MeshBakerGrouperCluster.<BuildClusters>c__AnonStorey0`  `.ctor`
- `MB3_MeshBakerGrouperCluster.<BuildClusters>c__AnonStorey1`  `.ctor`, `<>m__0`
- `MB3_TextureBaker.<CreateAtlasesCoroutine>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `ProgressBarBehaviour.<complete>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `CarInVicinity.<restartLevel>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `checkButton.<nextLevel>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `CrossingSignals.<Switchlights>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `CrossLightIntervals.<changeLight>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `CrossStreet.<nextLevel>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `CrossStreet2.<nextLevel>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `LeftRightLeft.<StartSequence>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `LeftRightLeft.<nextLevel>c__Iterator1`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `levelComplete.<BackToMenu>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `levelComplete.<BackToStart>c__Iterator1`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `MovementPath.<GetNextPathPoint>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<UnityEngine.Transform>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `playVideo.<StartVid>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `randomLevel.<BackToStart>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `Raycast.<nextLevel>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `StartGameButtons.<StartGame>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `StartGameButtons.<goBack>c__Iterator1`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `StartGameButtons.<StartExam>c__Iterator2`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `StartGameButtons.<StartArcade>c__Iterator3`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<level1>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<level2>c__Iterator1`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<level3>c__Iterator2`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<level4>c__Iterator3`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<level5>c__Iterator4`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<backButton>c__Iterator5`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<StartVid1>c__Iterator6`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<StartVid2>c__Iterator7`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<StartVid3>c__Iterator8`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<StartVid4>c__Iterator9`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `TutorialButtons.<StartVid5>c__IteratorA`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`
- `VRSwitch.<SwitchToVR>c__Iterator0`  `.ctor`, `MoveNext`, `System.Collections.Generic.IEnumerator<object>.get_Current`, `System.Collections.IEnumerator.get_Current`, `Dispose`, `Reset`

</details>

