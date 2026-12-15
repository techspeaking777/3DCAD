# CLAUDE.md

Guidance for Claude Code in this repo. Rules and gotchas only — history lives in git (`git log -S <name>` finds when/why something changed).

## Commands

```bash
npm run dev       # Vite dev server
npm run build     # production build
npm run lint      # ESLint over src/ — must stay at 0 errors (warnings are intentional hook-dependency notes)
```

No test suite. `eslint.config.js` documents every rule override. Regression testing = the replay harness (below).

## Architecture

React + Vite. `src/main.jsx` → `src/AppShell.jsx`, two apps behind a top-bar tab switch (both stay mounted; the hidden one is `display:none`):

- **`src/App3D.jsx`** — "3D MODEL": Three.js viewport, work planes, feature tree (`FeatureTree` inline), solid tools, and the 2D sketch tools used inside a sketch.
- **`src/App.jsx`** — "DRAWING": standalone 2D drawing app (DXF/PDF). Carries its OWN copy of the sketch engine (`handleMouseMove`, `computeEnd`, `resetDrawState`…). **A sketch-tool fix usually goes in both files**, including the ribbon row (App3D `sketchToolRibbon`, App `drawingToolRibbon`).

Rendering (App3D): `src/Viewport3D.jsx` WebGL (solids, plane grids, committed sketch geometry) + a transparent overlay canvas (`viewport3dRef.getOverlayCtx(activePlane)`) for tool overlays, redrawn when `viewTransform` changes.

Solid modelling runs in a worker: `src/cadEngine.js` (singleton promise API; App3D starts it on mount — OCC takes 3–5 s) → `src/cadWorker.js` (replicad/OpenCascade WASM; built shapes kept in `shapeStore` by solidId; calls without `solidId` are previews and store nothing) → `src/cadMesh.js` (mesh → BufferGeometry). **cadEngine whitelists worker result fields — pass any new one through its onmessage.**

Coordinates: sketch space = px, y-down, `SCALE = 2` (1 mm = 2 px; `pxToMm`/`mmToPx` in `constants.js`). `zoomRef.scale` = camera zoom (snap thresholds divide by it). Three.js world is y-up: `w2t` / `t2w`. `SketchPlane.js` (XY/XZ/YZ, `sketchToWorld`), `FacePlane.js` (sketching on faces), `WorkPlanes.js` (clickable planes).

State: sketch state is `useState` for rendering, but handlers read `useRef` mirrors (`linesRef`, `circlesRef`…) to avoid stale closures. `features` = ordered list `{type, id, name, …}`; `lines`/`circles`/`arcs`/`splines` = the active sketch buffer.

Tool modules (pure JS) in `src/tools/`: history, saveLoad (save/load, DXF), extrudeMath (profile detection), trimDelete, extendMath, offsetMath, filletMath, mirror/moveCopy/rotateCopy/scaleMath, splineMath/Edit/Fit, selectMath, patternMath, sweepProject, springMath (shared with worker), smoothMesh + smoothClient (+ `src/smoothWorker.js`), orthoViewsMath, strokeFont, dimGeometry, sketchDims, featureDeps, textGlyphs, traceImage, shapeMath, cloudSave. `src/geometry/` snap + intersections; `src/draw/` canvas helpers + `ToolIcons.jsx`; `src/ui/StepRibbon.jsx` (`SmartStepBar`, `STEP_TIPS`, shared by both apps).

## Hard rules

- **replicad transforms free their input** — `mirror`/`translate`/`rotate`/`scale` delete the shape they're called on. **Never call one on a `shapeStore` shape without `.clone()`** (else the body is freed, and a reload replays the same step so the file looks permanently broken).
- **Never put shapeStore shapes in a compound** — that deletes them.
- **Never change how a saved recipe builds without a way for old files to keep the old result.** Bump `SNAPSHOT_FORMAT_VERSION` (saveLoad.js) whenever the worker builds a saved recipe differently, and add a replay-set file that exercises it. Precedents: `markLegacySplines` / `legacy:true` (pre-`SPLINE_CUTOVER_MS` splines), lofts without `curved` build pairwise, springs without `springAxis` use `buildSpringHelixFirst`, old ▲ point tips, old through-all cuts.
- **Recipe is the source of truth; snapshots are a throwaway cache** — any mismatch/failure falls back to full replay, never an error. Any new way to change a body must produce a new `solid.group` (go through `replicadMeshToThree`) or the snapshot cache goes stale.
- **Add a `diag()` call to any new worker fallback path** (the replay harness reports them).
- **Any loop driven by view bounds must COUNT, not step to a bound** (an edge-on plane gives infinite bounds and froze the page).
- **No floating pop-ups**: tool options live in the step ribbon (user preference). `SmartStepBar` hints are short verb-first sentences.
- Editing `cadWorker.js` reloads the whole page in dev (worker restarts).
- Worker errors: raw OCC failures go through `friendlyCadMessage`; callers prefix ("Cutout failed: …").
- `replay-projects/` holds student work — git-ignored, never commit it.

## UI conventions

- **Step ribbon** (`SmartStepBar`) across the top of the view: one colour family — finished steps = faded tool colour with ✓ + name (click to go back, `onStepBack`), current step solid tool colour with its actions after it, later steps hollow outlines; green is kept for Finish/Apply buttons (label starting ✓ = filled, `active:true` tinted, `danger` red, `success` green; an action may be `{node}` for a field). Hover tips from `STEP_TIPS` or the step's `tip`. Publishes `--ribbon-h`; the `compact` second ribbon (`sketchToolRibbon()`, every sketch tool) sits under it and publishes `--tool-ribbon-h`; the ViewCube clears both. While a feature tool is sketching, `sketchFinishActions()` adds ✕ Cancel (`cancelFeature`) / ✓ Finish sketch (`handleFinishSketch`).
- **Bolt the helper** (`ui/HelperBot.jsx`, 3D tab, HELPER toggle, `localStorage['retrocad.helper']`, on by default): the main `SmartStepBar` publishes `{op, step, stepLabel, hint, color, el}` to `ui/helperBus.js`; Bolt says the hint (or his own short `boltLine`), stands where `placeFor` says and jumps when `features.length` grows. Pointing targets are ribbon markers: `data-help="field"` (node actions) and `data-help="commit"` (enabled ✓ / success buttons). Every 3D tool is covered: Extrude/Cutout/Revolve have hand-written steps (`WALKED`); the rest are read from the ribbon hint (`PLANE_PICK` "Click … plane" → the planes, `MODEL_PICK` "Click … body/face/edge" → the model via `visibleBodiesScreenBox`, else the field / ✓ button), so keep hints verb-first. `NEEDS_BODY` tools with no body say Extrude first; `AXIS_TOOLS` point at REV AXIS (`data-help="tool-<t>"`) until `info.hasAxis`. Loft step 2 has its own lines (`info.sketching` → Finish sketch; 2+ shapes → Finish loft; else the distance box). Ribbon warnings matching "crosses" win over Bolt's lines. **Inside a sketch** he picks ONE focus (`sketchFocus`): a problem ring (`info.problem`/`problemPt`, from `sketchCrossPt`/`sketchOpenPts`) → the drawing tool in use (compact bar, published on helperBus's tool channel; stands under its `data-help="current"` step, or its typing box when the hint says type) → shape closed (`info.closed`) → "✓ Finish sketch, or pick another drawing tool". The LAST thing done decides (`last`): picking a tool → help with it even on a closed shape; the sketch changing (`info.sketchRev`, new object per change) → back to Finish. Cheers per op in `CHEERS`. Wrapped in an error guard so a helper bug never breaks the tab.
- **Lessons ("Build it with Bolt")**: LEARN (Monkey bar, `data-help="learn"`) opens a picker in Bolt's bubble (`lessonMenu`) listing `LESSONS` from `src/lessons/index.js` (add new lessons there); finished ones get ✓ (`localStorage['retrocad.lessonsDone']`); STOP ends the running one. Steps `{say, point, done(s, s0), sketch?, final?}`; `useLesson` (HelperBot) moves on when `done` passes (absolute index, never `i => i + 1`), Back/Skip/✓ Finish in Bolt's bubble, his ✕ quits. `s` = App3D's `info.lesson` snapshot; `point` = a `data-help` name (`ftool-<id>` Feature tools, `tool-<t>` Drawing/Edit/Modify tools, `fly-<id>` + / − flyout buttons, `export-stl`), `planes`/`model`/`field`/`commit`/`tfield`, `{tbtn|btn: text}` or `{at:[mm,mm]}` (sketch spot; Bolt stands under it). `say`/`point` may be functions of `s`. Face sketches have their own frame (it turns with the edge nearest the click), so face steps never check positions; for "which part" choices let the student click it in 3D and use `s.facePick` / `s.faceOrigin` (origin axis on the face) / `s.faceHeight` (kept through the depth step). A sketch step with no sketch says to click the lesson's last `ftool-` again. With work on screen LEARN reloads into a new file (`sessionStorage['retrocad.lesson']`). Bolt never stands or talks under the steps bars. Near the bottom his bubble rises from his feet (`low`). Face steps: pick faces the home view shows, so students don't have to orbit; give them `glow: {at:[x,y,z] mm inside the face (or a list of candidates — only points within 3 mm of a face light it, each face once; Pen pot quarters), edge?:[[x,y,z],[x,y,z]]}` (Viewport3D `setLessonGlow`: nearest face lit pale green, pulsing, edge orange, drawn after the bodies (renderOrder 10 > their 3); hidden in a sketch and while that face is hovered; world is z-up, base positions from the lesson's own sizes). `click: [x,y,z]` mm (or fn of `s`) = a bouncing orange arrow over the exact spot (Viewport3D `setLessonArrow`, HTML over the view, hides when the cursor is on the spot); world spots, so it works inside face sketches too; a sketch `point:{at}` gets the arrow as well. `{at, facing:true}` hides it while that face points away (bottom faces); `{any:[[x,y,z] | {at, not}]}` = first spot on a real face, skipping one while its `not` spot is a face (Pen pot: next quarter going round, unpocketed tops). Bolt pointing UP at a spot never puts his bubble above himself (it would cover the spot). Sizes in `say` are exact; checks stay loose.
- **Every sketch tool's options are in its ribbon row**, both apps (Line/Rect/Circle/Arc with picture mode buttons, Spline, Select size boxes, Modify tools, Trim/Extend/Corner/Join, Fillet, Offset, Dimension, Text, Trace, Include Edge). The old *Panel.jsx flyouts are unused by App3D; App.jsx still uses CopyModePanel etc. where noted in code. `setFlyoutAnchor` is a kept no-op.
- **Keys when focus falls to body**: a document `keydown` listener hands keys aimed at `body`/`documentElement` to `handleKeyDownRef`, only while that app is visible (`rootDivRef.current.offsetParent !== null`). Inputs never reach it.
- **Sidebar**: one `ORDER` list, filtered for Simple mode (hides `ADVANCED_SOLID_TOOL_IDS`; opens in Simple unless the browser chose Complex, `localStorage['cad3d.simpleModeV2']`) then packed two per row. Extrude|Cutout and Revolve|Revolve Cut are plain pairs; Loft/Sweep/Spring/Join open a `+ add / − cut` flyout (`SHAPE_OPS`). `activateSolidTool(id)` maps ids. Smooth is last (Complex only).
- **Names (student-facing, use in UI text)**: top row = **Monkey bar** (outside a sketch: FIT, SIMPLE/COMPLEX, MEASURE, FACE DXF, EXPORT STL, EXPORT STEP, COLOR, X-RAY, HELPER); bottom row = **File bar** (no status prompt — the steps bars carry hints); `SmartStepBar` = **Feature steps bar**, compact row = **Drawing tool steps bar**; left column = **Feature tools** / **Drawing tools**; work planes = **sketch planes**.
- **Sketch tool icons** (`ToolIcons.jsx`, both apps): vector, standard CAD pictures, one colour per group (`SK`).
- Text inputs in the ribbon: Enter still reaches `handleKeyDown` (confirms); fields that follow the mouse until typed use a `…Locked` flag.
- **All extrude-state button writes go through `updateExtrudeState`** (sets `extrudeStateRef` synchronously — Enter right after a click must not read stale state).

## Viewport behaviour

- **Work plane labels** (WorkPlanes.js) are hidden except on the hovered plane (`setPlaneHover`), half-size sprites.
- **Face vs plane picking**: a body face under the cursor beats a work plane (`faceWins`); Mirror's plane pick keeps nearest-wins (`mirrorPlanePickArmedRef`).
- **No clicks while the camera tweens** (`cameraMoving()`, 420 ms); mouse-up still passes.
- **Fit** (F, `zoomToFit`): camera-space fit of visible vertices, resets `camera.zoom`. In a sketch use `fitSketch` → `zoomToWorldPoints` (sketch lines are on the overlay, not in the scene).
- **Face hover for sketching**: hovered face lit pale green fill + 3 px green outline (`facePickBoundaryLoops`); frame from `faceHitToPlane(hit, overrideEdge, {frameOnly:true})` so preview = click; bottom edge + arrow ORANGE (#FF9800) with a dark edge; Tab cycles the bottom edge. Keep `FacePlane.viewCenter` when copying/offsetting a FacePlane.
- **Shared live preview**: Extrude/Revolve/Loft/Sweep/Spring all use ONE slot (`showExtrudeSolidPreview`, outside `solidsGroup`). An effect may only hide it when it owns the session. Cut variants are red and glow targets red (`highlightJoinMembers`).
- **Move gizmo** is a fixed world size; handles are click-then-move. **Snap Move / Set Pivot**: a circle/arc centre snap also outlines that edge in orange (`ring` on the `getEdgeSnapCandidates` candidate, drawn by `drawSnapMoveOverlay`; P1's ring stays lit in step 2).
- **X-ray** (X): view-only, never saved. **Model health** (Ctrl+Shift+H, `ModelHealthPanel`, worker `shapeHealth`): dev view of faces/edges/validity — use it when a simple part has too many faces.

## Sketch

- **Rectangle / 3-point arc** are modes of Line / Circle (`lineMode` line|rect|rectc, `circleMode` circle|arc3; keys R, A). Geometry in `shapeMath.js` (rect = four exact H/V lines). A typed size applies to ONE shape. After the first corner WIDTH gets the cursor (`rectWRef`), Tab swaps WIDTH/HEIGHT, Enter with both typed places it (`placeTypedRect`, mouse picks the direction).
- **Select keeps outlines joined** (both apps): corners (`findCorner`, `CORNER_JOIN_TOL` 1 mm) are draggable; handle drags run `carrySelectionJoins` → `spreadCornerMove`. **Follow the corner** (`resizeLineFollowingCorners`): one end stays (`defaultFixedEnd` = nearest origin), H/V lines (`lineHV`) slide instead of tilting, arcs translate, splines move only their joined end; refused (`FOLLOW_REFUSED_MSG`) if the move reaches the fixed end. Arcs are never stretched.
- **Spline editing** (both apps): Select + one spline → drag/add/delete points; `isEditableSpline` excludes polyline and ghost splines.
- **2D fillet/chamfer/trim corner**: `computeFilletOp(sel, lines, arcs, r, mode)` is the one entry point (`applyFillet` applies). Each pick loses only the bit between its tangent point and where the picks cross. Double-click a line = round every line–line corner of its shape. Trim Corner = tool id `corner` running Fillet's code (`fMode`).
- **Offset CHAIN / ONE** (both apps, `offsetChain`, CHAIN default): `findOffsetChain` walks joined lines/arcs (stops where 3+ meet; a lone piece, circle, spline, or a spline touching the chain → one piece), `computeChainOffset` joins corners (line/arc intersections, nearest to the old corner) and returns `{error:'fold'}` when a piece flips — refused with a message.
- **Offset spline** offsets the true curve (`offsetSplinePoints`, loops removed), commit refits (`finalOffsetSpline`).
- **Trim** treats an entity that only ENDS on the trimmed one as a cut point (T-junctions). **Extend** also extends arcs round their circle.
- **Profiles**: `detectProfiles` joins by endpoints only (never splits at crossings; `joinSegmentEnds`, shared with `detectPath`: ends that meet exactly join first; only a LOOSE end bridges a gap up to CLOSE_TOL 4 px (so a 1–2 mm offset outline never welds onto its parent), shrunk to a third of any nearby line under 12 px so short lines don't vanish), so Finish runs `profileCrossing` / `holeTouching` (`blockCrossingProfile`) and rings the spot; no closed outline → `openEnds` (same joining) rings loose ends. Don't tell users to press Esc in the depth step (discards the sketch).
- **Perpendicular (P)** mid-line (both apps, `togglePerp`): squares the NEXT segment off the last one (`perpSourceAt` = newest line ending at the start point, else the line it lies on), then the chain carries on with P off (`perpChainRef`). P before starting = the old one-line "square off a line".
- **Shift guide-lock** (`alignLock`, honoured in `computeEnd`). **Finish line/spline**: Enter, double-click or right-click (a right-DRAG >5 px orbits instead, `rightDownRef`).
- **Tracking points** clear when `sketchMode` ends.
- **Face reference outline** (dashed, snappable, `segmentLoopIntoPrimitives` in FacePlane.js): a loop is a whole circle only if no turn exceeds the mesh's 30° (`fitCircleIfRound`; regular polygons stay lines); a > 25° turn always ends an arc, and the first/last runs never merge when the walk starts at a corner (overlapping-circle faces made phantom arcs).
- **Include Edge**: curved edges go through worker `edgeChain` (whole smooth chain sampled on the TRUE curve, then fitted once — per-piece fitting left kinks OCC can't fillet). Clicks ignored while busy.
- **IMPORT** (File bar): STEP, or a `.trc` project — its visible top-level bodies come in as STEP bodies made from the file's snapshots (worker `snapshotsToStep`); no usable snapshot → "open and save it once". No feature tree comes along.
- **DXF import** (both apps): centred on the origin (`centreDxfResult`), units from `$INSUNITS`, bulges → true arcs, SPLINE via de Boor, ELLIPSE sampled. In a 3D sketch imported entities get `planeTag()`.
- **Curves become single edges**: a drawn spline is ONE B-spline edge (`bezierChainAsBSplineEdge`, fallback one Bezier per span); closed splines build closed (`closed:true`, `isClosedSplineSeg`); polyline splines are split at > 30° corners into curve runs (`polylineCurveRuns`); text letters use exact font curves (`glyphCurveSegments` → `bezchain`). Face DXF samples non-line/arc edges at ~0.5 mm.
- **Driving dimensions** (3D sketch only, `tools/sketchDims.js`): entities carry stable `id`s (`ensureIds`); dims link to them (`len`, `dist` with ends 1/2/'c'/'line', `dia`, `rad`; `orient:'h'|'v'`; origin = `{id:'origin', end:'o'|'x'|'y'}`), resolved each render (`viewDims`). Editing a number → `applyDimEdit` → `applyDimValue` (nearest-origin end stays, flip retry if it clashes) → `dimClash` refuses changes to other locked dims. Padlock UI: locked = driving (blue), unlocked = reference (grey); `toggleDimLock`. Lines with a locked length slide rigidly. Dims are saved per sketch (`sketchDims` / `dims`), not in `featuresFingerprint`.
- Dimension to origin axes uses `originAxisSnap`.

## Solid tools

- **Extrude/Cutout**: depth options in the ribbon (`extrudeDepthActions`). DEPTH / revolve ANGLE / loft DISTANCE boxes work like line LENGTH: the mouse value shows grey (placeholder) until typed, typing replaces it (`depthTyped`, `distanceTyped`; clearing hands back to the mouse). No Flip button — mouse side picks the side, a negative depth flips and pins (`directionLocked`). New cutouts are finite (`defaultCutDepth`). **To face** lights the target face in the sketch-hover green (`raycastSolidFace(x, y, true)` → loops, drawn by `drawExtrudeSnapDot`). **Up to a body** (`toBodyId`, worker `extrudeToBody`): a featureDep; `rebuildDependentMirrors(body)` re-trims them.
- **Holes in a profile** are built into the face (CompoundSketch) for extrude AND cut; only drafted extrudes cut holes afterwards. Worker `holesInFace` and App3D `holesCutSeparately` must agree.
- **Cuts**: target every *visible* body the swept box touches (`cutTargetSolids`). Multi-shape cutouts are ONE boolean (`cutTolerant(a, array)`, falls back to one-at-a-time); grouped cutouts replay together. Plain circle cuts that break OCC are re-cut as arcs then a 96-gon, accepted only when two forms agree on volume. Cuts removing < 2 % re-measure the overlap (fuzzy 0.5 then exact) and retry — **don't raise the normal 0.05 mm fuzzy**. Overlap measurements are expensive; keep the skip rules. `cutWithFuzzy` refuses a multi-solid result only if it removed nothing AND came back with more solids (or volume) than the target had — imported STEP assemblies are several solids already.
- **Offset planes**: a `FacePlane` with `free = true` cuts like a work plane (`freePlane:true` to the worker); a real face cut is forced into the body. Shared helpers `resolveOffsetBasis`, `offsetFacePlane`, `dragOffsetDistance`; ribbon field `OffsetDistanceField`. `dragOffsetDistance` clamps ±5000 mm.
- **Revolve**: editing a revolve CUT (or cutout) must never hide the body — the cut doesn't own it (`handleEditSketch`). new ones need a drawn axis line (Finish switches to REV AXIS). Mouse sets the angle (`handleRevolveDragMove`, snapped 10°). Direction only via `revolveReverse` → `revolveRangeDeg` / `revolveWorkerDir`.
- **Loft**: ribbon `loftRibbonActions`. `curved:true` (new) = one `loftWith`; `ruled` / old = pairwise. Point tip = `loftTipPt` → `tip` (true apex). **Every loft call sends `viewNormal`** (face loft cuts negate `normal`). `commitLoft(stOverride)` — never pass it straight as `onClick`.
- **Sweep**: Check step in the ribbon; projected paths are `pathPts3d` (+`projDir`) — handle both; ray-cast points need `smoothPoints3d`.
- **Spring**: needs a drawn axis line; `springWorkerParams(src)` is the ONE place that builds worker params; a spring cut is detected by `pitchMm !== undefined` and uses `springAxis` (not `axis`). Sweep/Spring Esc checks run before other Esc branches.
- **Fillet**: worker `roundEdges` walks `FILLET_TRIES` (OCC defaults FIRST so saved files build identically). New fillets send `partial:true` (`roundEdgesPartial`); only `ok` points are saved, failed edges re-open in red. `filletMaxRadius` pre-fills the largest radius. Marker effect depends on `viewTransform`.
- **Shell**, **Measure**, **Pattern**, **Fillet** options are ribbon items.
- **Smooth**: mesh-only (`smoothMesh.js`, grid opening), always the body's LAST step, changes only what's shown (B-rep, replays, snapshots never see it); smoothed faces can't be picked; STL export uses the shown mesh. **Soften** is retired from the UI (code kept; it saved ordinary fillet features, incl. `taper`).
- **Join / Subtract**: Subtract is a Join with `booleanOp:'subtract'` (target first). Members are built in dependency order (`memberDeps`/`memberDepth`); a **Pattern record is never a member**. An invalid fused result is kept but reported (`joinFlawed`). `fuseTolerant` retries a throwing fuse without `SimplifyResult`, then exactly (OCC's simplify can throw on good fuses, e.g. a boss whose hole lines up with a hole in the face under it). Bodies inside a Join are editable (`joinRebuild` effect); moved bodies keep their move through edits (`keepMoveAfterEdit`).
- **Mirror**: new mirrors are independent bodies — they keep the source as it was (`frozenSourceStep`, STEP text via worker `shapeToStep`; `frozenMirrorParams`), so later source moves/edits/deletes never touch them (`featureNeeds` skips the source). Old mirrors (no `frozenSourceStep`) keep following the source's CURRENT move (`mirrorSourceTransform`, `rebuildDependentMirrors`, `useStoredSource`).
- **Pattern**: one `{type:'pattern'}` feature record (builds nothing; skipped by rebuild/snapshots) + copies carrying `patternId`/`patternOf`/`patternStep` (body) or `patternXform` (cut). Body copies rebuild from the original's FINISHED shape (`buildPatternCopyBase`); edits of the original update copies; cut copies re-sync (`syncCutPatterns`). Copies share a groupId, so "edit this group" lookups must exclude `f.patternStep`. Old projects get records via `migratePatternRecords`.

## Edit history (docs/plan-edit-history.md — shipped)

- **Broken features**: un-replayable steps are skipped and marked (`setBrokenEntry`, reasons via `brokenStepReason`; `featureNeeds`/`dependentsOf` in `featureDeps.js`). `brokenFeatures` is never saved.
- **Follow the face**: a body recipe edit runs `followBodyEdit` → worker `relocatePoints`, moving stored points (fillet edges, shell faces, face sketches, bodies sketched on it) to the matching new faces. Face planes save `solidId`, `point`, `viewCenter`.

## Saving

- **Autosave** only once a file handle or cloud id exists (never opens a picker); manual saves call `markSaved(kind)`.
- **Snapshots** (`snapshots:{version, fingerprint, shapes}`): accepted only if `featuresFingerprint` matches; `collectShapeSnapshots` returns null while the engine is busy; `saveProjectFileAs` awaits snapshots AFTER the picker (needs the click's activation); cloud capped at `CLOUD_SNAPSHOT_BUDGET`.

## Classroom website (stem4schools.net)

- Every push to `main` builds and syncs into the website repo (`technically-speaking-website`, `/tools/3d-cad/`) in about a minute (workflow secret `WEBSITE_REPO_TOKEN`). Classes, student pages and `/api` live in that repo.
- **Manual** button (AppShell top strip) opens `public/manual/Retro-CAD-Student-Guide.pdf`. Source is `docs/manual/manual.html` (print to PDF with headless Edge; screenshots in git-ignored `docs/manual/img/`, emails covered by `.hide` patches) — after rebuilding the PDF, copy it to `public/manual/` too.
- Login prompt (AppShell): student log in / guest (`sessionStorage['retrocad-guest']`); `?loadProjectId=` skips it.
- Cloud save: one class → always that class; several → dropdown incl. Personal. Every cloud write attaches a `captureThumbnail()` (null on failure, never blocks; skipping it wipes the stored one).
- Teacher opening student work → feedback mode (`feedbackRef`): saves go to a NEW copy in the student's folder; the original is never overwritten.
- `assertSameCloudAccount()` guards against another tab logging in as someone else.

## Replay harness

Open the 3D tab with `?replay` (`ReplayPanel.jsx`): rebuilds .trc projects from their RECIPES (snapshots ignored) via `replayForTest`, reporting failures, timings, worker fallbacks (`diag`) and body health; `replay-projects/baseline.json` makes it a regression test (failure, > 0.5 % volume change, solids change, invalid shape). Dev exposes `window.__cadEngine`, `__replayResults`, `__setReplayBaseline`.

## Drawing tab

- Ortho views: worker `computeOrthoViews` (HLR, all bodies one run; hidden = dashed; centre lines from `roundAxes`) → `tidyView` → `layoutOnSheet` (`autoScale`). Styles: solid / `dashed` / `center` (canvas, PDF, DXF).
- Dimensions (`dimMode` kinds: hv, aligned, circle, angle, chain, baseline, hole, note): **all drawing goes through `dimPrimitives(dim, dimStyle)`** (canvas, PDF, DXF share it); text = `pxToMm(len) / (dim.scale || 1)` so views read true size. `dimStyle {decimals, units, textMm}` is per sheet. Auto sizes need the `view` tag from `layoutViews`.
