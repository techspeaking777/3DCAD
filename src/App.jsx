import { useState, useRef, useEffect, useMemo, useCallback, forwardRef, useImperativeHandle } from 'react'
import { sketchSideFit } from './ui/sideFit.js'
import { pxToMm, mmToPx, ALIGN_SNAP_DIST, ACQUIRE_DIST, SELECT_DIST, LINE_SNAP_DIST, SNAP_DIST, norm2pi, zoomRef, trackingDist } from './constants.js'
import { angleOnArc, computeAllIntersections, circleCircleIntersect } from './geometry/intersections.js'
import { getGeoSnap, getAllSnapPoints, checkAngle, checkAngleTight, getAngleSnap, applyTracking, computeLiveAngle, getTanPtsOnCircle, getExternalTangentPairs, nearestPt, nearestOnSegment } from './geometry/snap.js'
import { computeTrimPreview, performTrim, computeDeletePreview, distToSeg } from './tools/trimDelete.js'
import { nearestOffsetEntity, computeOffsetPreview, finalOffsetSpline, distToEntity, findOffsetChain, computeChainOffset, distToChain } from './tools/offsetMath.js'
import { nearestMirrorEntity, buildMirror } from './tools/mirrorMath.js'
import { nearestMoveCopyEntity, buildCopies, removeSelected } from './tools/moveCopyMath.js'
import { nearestRotateCopyEntity, rotatePoint, buildRotatedCopies } from './tools/rotateCopyMath.js'
import { nearestScaleEntity, buildScaled } from './tools/scaleMath.js'
import { nearestFilletEntity, computeFilletOp } from './tools/filletMath.js'
import { computeExtendPreview } from './tools/extendMath.js'
import { sampleSpline, nearestSpline, computeSplineTrimPreview, performSplineTrim, distToSpline } from './tools/splineMath.js'
import { selectionBBox, entityBBox, getBBoxHandles, hitTestHandles, computeHandleTransform, applySelectionTransform, findCorner, moveCorner, carrySelectionJoins, resizeLineFollowingCorners, fixedEndForAnchor, followCornerMarks, FOLLOW_REFUSED_MSG } from './tools/selectMath.js'
import { isEditableSpline, hitSplineNode, moveSplineNode, insertSplineNode, deleteSplineNode } from './tools/splineEdit.js'
import { drawLineIndicator, drawHVIndicator, drawTracks, drawLabel, drawPreviewLine, perpLabelOffset, drawFollowCornerMarks } from './draw/drawHelpers.js'
import { useHistory } from './tools/history.js'
import { rectCorners, rectLines, rectSize, threePointArc, arcMidPoint } from './tools/shapeMath.js'
import { ShapeModeIcon } from './tools/ShapeModePanels.jsx'
import { SmartStepBar } from './ui/StepRibbon.jsx'
import { loadJSON, exportDXF, parseDXF, centreDxfResult, saveProjectAs, canPickSaveLocation } from './tools/saveLoad.js'
import { traceContours, loadImageToCanvas, contoursToLines } from './tools/traceImage.js'
import { PRESET_FONTS, loadFontFromUrl, loadFontFromFile, textToSplines, textOverlapsText, TEXT_ON_TEXT_MSG } from './tools/textGlyphs.js'
import PageSetupPanel from './tools/PageSetupPanel.jsx'
import OrthoViewsPanel from './tools/OrthoViewsPanel.jsx'
import { pageAreaMm } from './tools/orthoViewsMath.js'
import { DEFAULT_DIM_STYLE, dimPrimitives, distToDim, angleDimFromLines, orthoDimFromPoints, overallDimsForViews } from './tools/dimGeometry.js'
import { DIM_MODES, DimModeIcon } from './tools/DimPanel.jsx'
import SaveAsPanel from './tools/SaveAsPanel.jsx'
import {
  IconLine, IconRect, IconRectCentre, IconArc3, IconCircle, IconTrim, IconDelete, IconExtend, IconCorner, IconOffset,
  IconMirror, IconMoveCopy, IconRotateCopy, IconResize, IconFillet, IconTrace,
  IconUndo, IconRedo, IconFitView, IconSave, IconLoad, IconDXF, IconSpline, IconText, IconSelect, IconJoin, IconDim
} from './draw/ToolIcons.jsx'  // retro sprites 28×36

const DrawingApp = forwardRef(function DrawingApp({ getSolidIds }, ref) {
  const canvasRef=useRef(null)
  const [tool,setTool]=useState('line')
  const [lines,setLines]=useState([])
  const [circles,setCircles]=useState([])
  const [arcs,setArcs]=useState([])
  const [splines,setSplines]=useState([])
  const [dims,setDims]=useState([])  // dimension annotations

  // Spline in-progress state
  const [splinePoints,setSplinePoints]=useState([])   // [{x,y},...] being placed
  const [splineClosed,setSplineClosed]=useState(false) // C key toggles
  const [startPoint,setStartPoint]=useState(null)
  const [circleCenter,setCircleCenter]=useState(null)
  const [circleTanA,setCircleTanA]=useState(null)
  const [circleTanB,setCircleTanB]=useState(null)
  const [mousePos,setMousePos]=useState(null)
  const [dimInput,setDimInput]=useState('')
  const [dimLocked,setDimLocked]=useState(false)
  const [angleInput,setAngleInput]=useState('')
  const [angleLocked,setAngleLocked]=useState(false)
  // Hold Shift while an alignment guide shows → the end point stays ON that
  // guide however the mouse wanders. {axis:'x'|'y', value, from, angleSnap}:
  // x = vertical guide at that x, y = horizontal; `from` is the tracked point
  // the guide hangs off (null when it's the line's own start H/V).
  const [alignLock,setAlignLock]=useState(null)
  const [focusField,setFocusField]=useState('dim')
  const [trackedPts,setTrackedPts]=useState([])
  const [deferredTangent,setDeferredTangent]=useState(null)
  const [trimPreview,setTrimPreview]=useState(null)
  const [deletePreview,setDeletePreview]=useState(null)
  const [offsetEntity,setOffsetEntity]=useState(null)    // locked entity after click
  const [offsetDistInput,setOffsetDistInput]=useState('')   // non-empty = locked/fixed distance, empty = live mouse-follow
  const [offsetPreview,setOffsetPreview]=useState(null)
  // Offset: CHAIN (default) copies the whole joined outline, ONE just the clicked piece.
  const [offsetChain,setOffsetChain]=useState(true)
  const [offsetHover,setOffsetHover]=useState(null)
  const [mirrorSel,setMirrorSel]=useState([])
  const [mirrorAccepted,setMirrorAccepted]=useState(false)
  const [mirrorHover,setMirrorHover]=useState(null)
  const [mirrorP1,setMirrorP1]=useState(null)
  const [mirrorPreview,setMirrorPreview]=useState(null)

  // Move/Copy tool state
  const [moveCopySel,setMoveCopySel]=useState([])
  const [moveCopyAccepted,setMoveCopyAccepted]=useState(false)
  const [moveCopyMode,setMoveCopyMode]=useState('move')
  const [moveCopyCountInput,setMoveCopyCountInput]=useState('1')
  const [moveCopyHover,setMoveCopyHover]=useState(null)

  // Rotate/Copy tool state
  const [rotateCopySel,setRotateCopySel]=useState([])
  const [rotateCopyAccepted,setRotateCopyAccepted]=useState(false)
  const [rotateCopyMode,setRotateCopyMode]=useState('rotate')
  const [rotateCopyCountInput,setRotateCopyCountInput]=useState('1')
  const [rotateCopyHover,setRotateCopyHover]=useState(null)

  // Resize tool state
  const [resizeSel,setResizeSel]=useState([])
  const [resizeAccepted,setResizeAccepted]=useState(false)
  const [resizeScaleInput,setResizeScaleInput]=useState('')
  const [resizeHover,setResizeHover]=useState(null)

  // Fillet tool state
  // [{kind:'line'|'arc',idx,clickPt}] up to 2, or [{kind:'chain',idx}] = every corner of that line's shape
  const [filletMode,setFilletMode]=useState('fillet')   // 'fillet' | 'chamfer' (kept between uses)
  // Trim Corner is its own button but runs the Fillet tool's picking and
  // preview in 'corner' mode (computeFilletOp); fMode is the mode in use.
  const fMode=tool==='corner'?'corner':filletMode
  const [filletSel,setFilletSel]=useState([])   // up to 2 {kind:'line',idx,clickPt}
  const [filletAccepted,setFilletAccepted]=useState(false)
  const [filletRadiusInput,setFilletRadiusInput]=useState('')
  const [filletHover,setFilletHover]=useState(null)
  const [filletPreview,setFilletPreview]=useState(null)

  // Extend tool state
  const [extendPreview,setExtendPreview]=useState(null)

  // T key toggles tangent snap mode; resets to false after each line is placed or Esc
  const [tKeyDown,setTKeyDown]=useState(false)
  const [pKeyDown,setPKeyDown]=useState(false)
  const [drawStyle,setDrawStyle]=useState(null) // null|'dashed'|'construction'
  const [perpSourceLineIdx,setPerpSourceLineIdx]=useState(null)
  // P pressed while a line chain is in progress: the next segment comes out
  // square to the last one, then the chain carries on with P off.
  const perpChainRef=useRef(false)
  // Trace tool (2026-11-22, as in the 3D sketch): picture + settings in the
  // ribbon; the traced outline (picture faint behind it) follows the mouse and
  // a click places it. The picture stays loaded between uses.
  const [traceImg,setTraceImg]=useState(null)          // {img, canvas, w, h, name}
  const [traceThreshold,setTraceThreshold]=useState(128)
  const [traceSimplify,setTraceSimplify]=useState(1.5)
  const [traceInvert,setTraceInvert]=useState(false)
  const [traceWidthMm,setTraceWidthMm]=useState('100')
  const [traceOutlines,setTraceOutlines]=useState([])  // contours in the picture's own pixels
  const [traceMsg,setTraceMsg]=useState(null)
  const traceFileRef=useRef(null)

  // Text tool (2026-11-22, as in the 3D sketch): WORDS / SIZE / ANGLE / FONT in
  // the ribbon, a faint copy of the words follows the mouse, a click places them.
  const [textWords,setTextWords]=useState('RETRO CAD')
  const [textSizeMm,setTextSizeMm]=useState('20')
  const [textAngleDeg,setTextAngleDeg]=useState('0')
  const [textFont,setTextFont]=useState(null)          // opentype.js font
  const [textFontLabel,setTextFontLabel]=useState('')
  const [textFontMsg,setTextFontMsg]=useState(null)
  const textFileRef=useRef(null)
  const [pageSetupOpen,setPageSetupOpen]=useState(false)
  const [orthoWizardOpen,setOrthoWizardOpen]=useState(false)
  const [saveAsOpen,setSaveAsOpen]=useState(false)
  const [pageConfig,setPageConfig]=useState({size:'A4',orientation:'landscape',margin:10,showPage:false})
  // How every dimension's number is written — saved with the sheet.
  const [dimStyle,setDimStyle]=useState(DEFAULT_DIM_STYLE)

  // Minimal surface exposed to AppShell so the 3D tab's Save/Open can fold
  // this sheet's contents into the same .trc as the 3D feature tree —
  // mirrors App3D.jsx's getSolidIds handle (same additive, no-state-lifting
  // pattern). Plain data in, plain data out; App.jsx keeps owning this state.
  useImperativeHandle(ref, () => ({
    getSheetData() {
      return { lines, circles, arcs, splines, dims, pageConfig, dimStyle }
    },
    restoreSheetData(sheet) {
      if (!sheet) return
      setLines(sheet.lines || [])
      setCircles(sheet.circles || [])
      setArcs(sheet.arcs || [])
      setSplines(sheet.splines || [])
      setDims(sheet.dims || [])
      if (sheet.pageConfig) setPageConfig(sheet.pageConfig)
      // Sheets saved before dimension styles keep the look they were made
      // with (2 decimals + "mm"); new sheets use DEFAULT_DIM_STYLE.
      setDimStyle(sheet.dimStyle || (sheet.dims?.length ? { ...DEFAULT_DIM_STYLE, decimals: 2, units: true } : DEFAULT_DIM_STYLE))
    },
  }), [lines, circles, arcs, splines, dims, pageConfig, dimStyle])
  const [gridVisible,setGridVisible]=useState(false)
  const [gridSnap,setGridSnap]=useState(false)
  const [gridSizeMm,setGridSizeMm]=useState(5)

  const [intersectionPts,setIntersectionPts]=useState([])

  // Dimension tool state
  const [dimToolStep,setDimToolStep]=useState(0)    // 0=idle, 1=got p1, 2=got p2
  const [dimToolPts,setDimToolPts]=useState([])     // clicked points so far
  const [dimToolPreview,setDimToolPreview]=useState(null)  // live preview
  // Which dimension the flyout is set to: 'hv' horizontal/vertical, 'aligned',
  // 'circle' diameter/radius, 'angle' between two lines.
  const [dimMode,setDimMode]=useState('hv')
  const [dimOrientLock,setDimOrientLock]=useState(null)      // null (follow the mouse) | 'h' | 'v'
  const [dimCircleKind,setDimCircleKind]=useState('auto')    // 'auto' (⌀ circle, R arc) | 'diameter' | 'radius'
  const [dimAngleLines,setDimAngleLines]=useState([])        // line indices picked for an angle dim
  const [dimLineHover,setDimLineHover]=useState(null)        // line index under the mouse (angle mode)
  // Chain / Baseline run after its first dimension: {orient, pos, base, last, dir, count, scale}
  const [dimChain,setDimChain]=useState(null)
  const [dimNoteText,setDimNoteText]=useState('')            // Note mode: the text to place

  // Join tool state
  const [joinFirstPt,setJoinFirstPt]=useState(null)   // {lineIdx, end:'x1y1'|'x2y2', x, y} or spline equiv
  const [joinHover,setJoinHover]=useState(null)        // same structure, for hover highlight

  // Select tool state — full multi-select with bounding box handles
  const [selection,setSelection]=useState([])           // [{kind,idx},...]
  const [selectHover,setSelectHover]=useState(null)     // entity hovered but not selected
  const selectDragHandleRef=useRef(null)                // handle being dragged: null|string
  const selectDragStartRef=useRef(null)                 // world pos where handle drag started
  const selectDragStartScreenRef=useRef(null)           // screen pos where handle drag started (for click detection)
  const selectSnapshotRef=useRef(null)                  // entity snapshot at drag start
  const selectBBoxRef=useRef(null)                      // bbox at drag start
  const [selectLiveGeom,setSelectLiveGeom]=useState(null) // live-transformed geometry during drag
  // Spline point editing (Select tool, one hand-drawn spline selected): its
  // points show as dots you can drag; double-click the curve adds one; a
  // selected point + Delete removes it. Mirrors App3D.jsx — see tools/splineEdit.js.
  const [splineNodeSel,setSplineNodeSel]=useState(null)     // {idx,node} — the point Delete would remove
  const [splineNodeHover,setSplineNodeHover]=useState(null) // {idx,node} under the cursor
  const [splineNodeDragging,setSplineNodeDragging]=useState(false)
  const splineNodeDragRef=useRef(null)                      // {idx,node,startScreen,moved} while a point is held
  // Select tool: a corner (every line / open-spline end at one point) held for
  // dragging — {members, startScreen, moved}. See findCorner in selectMath.js.
  const cornerDragRef=useRef(null)
  // Dimension editing state
  const [selectDimField,setSelectDimField]=useState(null)   // currently focused field
  const [selectDimInput,setSelectDimInput]=useState('')      // value being typed in current field
  const [selectDimPending,setSelectDimPending]=useState({}) // {width:'',height:'',length:'',angle:'',radius:''}
  const [selectDimAnchor,setSelectDimAnchor]=useState('mc') // handle id that stays fixed
  // Line / Circle tool modes (ShapeModePanels.jsx, tools/shapeMath.js):
  // 'line' | 'rect' (corner to corner) | 'rectc' (centre to corner), and
  // 'circle' | 'arc3' (3-point arc). shapePts = the points clicked so far.
  const [lineMode,setLineMode]=useState('line')
  const [circleMode,setCircleMode]=useState('circle')
  const [shapePts,setShapePts]=useState([])
  const [rectW,setRectW]=useState(''), [rectH,setRectH]=useState(''), [arcR,setArcR]=useState('')
  // Rectangle size boxes: WIDTH gets the cursor once the first corner is down, Tab → HEIGHT.
  const rectWRef=useRef(null), rectHRef=useRef(null)

  // Drag window select — tracks an active selection rectangle
  const [dragSelectRect,setDragSelectRect]=useState(null)
  const dragStartRef=useRef(null)   // screen coords {x,y} where left-button pressed
  const dragRectRef=useRef(null)    // world coords {x1,y1,x2,y2} of current drag rect
  const wasDragRef=useRef(false)    // suppress click event after a completed drag-select

  // ── VIEWPORT ──
  const [viewTransform,setViewTransform]=useState({x:0,y:0,scale:1})
  const [canvasSize,setCanvasSize]=useState({w:window.innerWidth-56,h:window.innerHeight-52})
  const rootDivRef=useRef(null)
  const viewTransformRef=useRef({x:0,y:0,scale:1})
  const isPanningRef=useRef(false)
  const lastPanPosRef=useRef({x:0,y:0})
  // Pan / Zoom buttons (top right of the page): while one is on, a cover over
  // the canvas takes the left-drag, so no drawing tool sees it. Esc or a second
  // click turns it off.
  const [navMode,setNavMode]=useState(null)
  const navDragRef=useRef(null)
  useEffect(()=>{
    if (!navMode) return
    const onKey=e=>{ if (e.key==='Escape') setNavMode(null) }
    window.addEventListener('keydown',onKey)
    return ()=>window.removeEventListener('keydown',onKey)
  },[navMode])
  function navPointerDown(e){
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId)
    const rect=canvasRef.current.getBoundingClientRect()
    navDragRef.current={x:e.clientX,y:e.clientY,ax:e.clientX-rect.left,ay:e.clientY-rect.top}
  }
  function navPointerMove(e){
    const d=navDragRef.current; if (!d) return
    const {x:tx,y:ty,scale}=viewTransformRef.current
    let vt
    if (navMode==='pan') vt={x:tx+e.clientX-d.x,y:ty+e.clientY-d.y,scale}
    else {
      // drag up = zoom in, about the spot the drag started on
      const newScale=Math.max(0.05,Math.min(200,scale*Math.pow(1.01,d.y-e.clientY)))
      const wx=(d.ax-tx)/scale,wy=(d.ay-ty)/scale
      vt={x:d.ax-wx*newScale,y:d.ay-wy*newScale,scale:newScale}
    }
    d.x=e.clientX; d.y=e.clientY
    viewTransformRef.current=vt;zoomRef.scale=vt.scale;setViewTransform(vt)
  }
  function navPointerUp(){ navDragRef.current=null }

  useEffect(()=>{
    viewTransformRef.current=viewTransform
    zoomRef.scale=viewTransform.scale
  },[viewTransform])

  useEffect(()=>{
    const canvas=canvasRef.current;if(!canvas)return
    const onWheel=e=>{
      e.preventDefault()
      const {x:tx,y:ty,scale}=viewTransformRef.current
      const rect=canvas.getBoundingClientRect()
      const sx=e.clientX-rect.left,sy=e.clientY-rect.top
      const factor=e.deltaY<0?1.1:1/1.1
      const newScale=Math.max(0.05,Math.min(200,scale*factor))
      const wx=(sx-tx)/scale,wy=(sy-ty)/scale
      const vt={x:sx-wx*newScale,y:sy-wy*newScale,scale:newScale}
      viewTransformRef.current=vt;zoomRef.scale=newScale;setViewTransform(vt)
    }
    canvas.addEventListener('wheel',onWheel,{passive:false})
    return ()=>canvas.removeEventListener('wheel',onWheel)
  },[])

  // Two-finger touch = pan + pinch-zoom, combined in one gesture (same anchor
  // math as the wheel handler above, just re-derived every touchmove from the
  // previous frame's midpoint/distance instead of a single wheel tick). One
  // finger is deliberately left alone here — it already reaches the existing
  // mouse handlers via the browser's native touch-to-mouse-event simulation,
  // which is what drives drawing/selecting on a touchscreen today.
  useEffect(()=>{
    const canvas=canvasRef.current;if(!canvas)return
    const pinch={active:false,midX:0,midY:0,dist:0}
    const touchInfo=touches=>{
      const rect=canvas.getBoundingClientRect()
      const pts=Array.from(touches).map(t=>({x:t.clientX-rect.left,y:t.clientY-rect.top}))
      return {
        midX:(pts[0].x+pts[1].x)/2, midY:(pts[0].y+pts[1].y)/2,
        dist:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y),
      }
    }
    const onTouchStart=e=>{
      if (e.touches.length!==2) return
      e.preventDefault()
      const info=touchInfo(e.touches)
      pinch.active=true;pinch.midX=info.midX;pinch.midY=info.midY;pinch.dist=info.dist
    }
    const onTouchMove=e=>{
      if (!pinch.active||e.touches.length!==2) return
      e.preventDefault()
      const info=touchInfo(e.touches)
      const {x:tx,y:ty,scale}=viewTransformRef.current
      const factor=pinch.dist>0?info.dist/pinch.dist:1
      const newScale=Math.max(0.05,Math.min(200,scale*factor))
      const wx=(pinch.midX-tx)/scale,wy=(pinch.midY-ty)/scale
      const vt={x:info.midX-wx*newScale,y:info.midY-wy*newScale,scale:newScale}
      viewTransformRef.current=vt;zoomRef.scale=newScale;setViewTransform(vt)
      pinch.midX=info.midX;pinch.midY=info.midY;pinch.dist=info.dist
    }
    const onTouchEnd=e=>{ if (e.touches.length<2) pinch.active=false }
    canvas.addEventListener('touchstart',onTouchStart,{passive:false})
    canvas.addEventListener('touchmove',onTouchMove,{passive:false})
    canvas.addEventListener('touchend',onTouchEnd,{passive:false})
    canvas.addEventListener('touchcancel',onTouchEnd,{passive:false})
    return ()=>{
      canvas.removeEventListener('touchstart',onTouchStart)
      canvas.removeEventListener('touchmove',onTouchMove)
      canvas.removeEventListener('touchend',onTouchEnd)
      canvas.removeEventListener('touchcancel',onTouchEnd)
    }
  },[])

  // Measures the root div itself (via ResizeObserver) rather than
  // window.innerWidth/innerHeight — mounted inside AppShell's tab layout,
  // the available area is smaller than the full window (a tab bar sits
  // above it), so reading the window directly would overshoot.
  useEffect(()=>{
    // The canvas fills its own box (the steps bar floats over it), so measure
    // that box — the tools column's width changes with the window height.
    const el=canvasBoxRef.current
    if(!el) return
    const update=()=>setCanvasSize({w:el.clientWidth,h:el.clientHeight})
    update()
    const ro=new ResizeObserver(update)
    ro.observe(el)
    return ()=>ro.disconnect()
  },[])

  // Tools column fits the window height (ui/sideFit.js, shared with App3D).
  const canvasBoxRef=useRef(null)
  const sidebarRef=useRef(null)
  const [sideH,setSideH]=useState(800)
  useEffect(()=>{
    const el=sidebarRef.current
    if(!el) return
    const update=()=>setSideH(el.clientHeight)
    update()
    const ro=new ResizeObserver(update)
    ro.observe(el)
    return ()=>ro.disconnect()
  },[])

  function screenToWorld(sx,sy){
    const {x:tx,y:ty,scale}=viewTransformRef.current
    return {x:(sx-tx)/scale,y:(sy-ty)/scale}
  }

  function zoomToFit(){
    const canvas=canvasRef.current;if(!canvas)return
    if (!linesRef.current.length&&!circlesRef.current.length&&!arcsRef.current.length) return
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity
    linesRef.current.forEach(l=>{
      minX=Math.min(minX,l.x1,l.x2);maxX=Math.max(maxX,l.x1,l.x2)
      minY=Math.min(minY,l.y1,l.y2);maxY=Math.max(maxY,l.y1,l.y2)
    })
    circlesRef.current.forEach(c=>{
      minX=Math.min(minX,c.cx-c.r);maxX=Math.max(maxX,c.cx+c.r)
      minY=Math.min(minY,c.cy-c.r);maxY=Math.max(maxY,c.cy+c.r)
    })
    arcsRef.current.forEach(a=>{
      minX=Math.min(minX,a.cx-a.r);maxX=Math.max(maxX,a.cx+a.r)
      minY=Math.min(minY,a.cy-a.r);maxY=Math.max(maxY,a.cy+a.r)
    })
    zoomToBox(minX,maxX,minY,maxY)
  }

  // Frames the view on a world-px box.
  function zoomToBox(minX,maxX,minY,maxY){
    const canvas=canvasRef.current;if(!canvas)return
    const pad=60,w=canvas.width,h=canvas.height
    const gw=maxX-minX||100,gh=maxY-minY||100
    const sc=Math.min((w-pad*2)/gw,(h-pad*2)/gh,20)
    const vt={x:w/2-(minX+gw/2)*sc,y:h/2-(minY+gh/2)*sc,scale:sc}
    viewTransformRef.current=vt;zoomRef.scale=sc;setViewTransform(vt)
  }

  // Save button / Ctrl+S: Chromium browsers get a native folder+filename dialog;
  // others fall back to a small filename prompt (still downloads to Downloads).
  async function handleSave(){
    if (canPickSaveLocation()) {
      const status = await saveProjectAs(lines,circles,arcs,splines)
      if (status==='saved'||status==='downloaded') flashSaved()
    }
    else setSaveAsOpen(true)
  }

  const { commit, undo, redo, canUndo, canRedo } = useHistory()
  const snapshot = () => ({ lines, circles, arcs, splines, dims })
  const restore = (snap) => { setLines(snap.lines); setCircles(snap.circles); setArcs(snap.arcs); setSplines(snap.splines||[]); setDims(snap.dims||[]) }
  // Ctrl+Z / Ctrl+Y while a line chain is going: the chain steps back to the
  // undone segment's start (or on to a redone one's end) — it used to carry on
  // from the end of a line that was no longer there. (Same as App3D.)
  const restoreSketch = (snap) => {
    const sp = startPoint, before = linesRef.current
    restore(snap)
    if (tool !== 'line' || !sp) return
    const at = (x, y) => Math.hypot(x - sp.x, y - sp.y) < 1e-6
    const key = l => `${l.x1},${l.y1},${l.x2},${l.y2}`
    const was = new Set(before.map(key)), now = new Set((snap.lines || []).map(key))
    const gone = before.find(l => !now.has(key(l)) && at(l.x2, l.y2))
    const back = (snap.lines || []).find(l => !was.has(key(l)) && at(l.x1, l.y1))
    const next = gone ? { x: gone.x1, y: gone.y1 } : back ? { x: back.x2, y: back.y2 } : null
    if (!next) return
    setStartPoint(next)
    setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
    setTrackedPts([{ ...next, sticky: true }]); trackedPtsRef.current = [{ ...next, sticky: true }]
  }

  const trackedPtsRef=useRef([])
  const splinePointsRef=useRef([])
  // Chain-line tracking — see the matching comment in App3D.jsx.
  const chainOriginRef=useRef(null)
  const chainStartLenRef=useRef(0)
  const linesRef=useRef([])
  const circlesRef=useRef([])
  const arcsRef=useRef([])
  const splinesRef=useRef([])
  const loadFileRef=useRef(null)
  const [loadError,setLoadError]=useState(null)
  const [saveToast,setSaveToast]=useState(null)
  const [followMsg,setFollowMsg]=useState(null)   // Select panel: 'That would move the fixed corner…'
  function flashSaved(){ setSaveToast('Saved'); setTimeout(() => setSaveToast(null), 2000) }
  useEffect(()=>{trackedPtsRef.current=trackedPts},[trackedPts])
  useEffect(()=>{splinePointsRef.current=splinePoints},[splinePoints])
  useEffect(()=>{linesRef.current=lines},[lines])
  useEffect(()=>{circlesRef.current=circles},[circles])
  useEffect(()=>{arcsRef.current=arcs},[arcs])
  useEffect(()=>{splinesRef.current=splines},[splines])

  // Picking a sketch tool (toolbar button, or the R / A keys) — clears every tool's half-done state.
  function pickSketchTool(t){setTool(t);resetDrawState();resetOffset();resetMirror();resetMoveCopy();resetRotateCopy();resetResize();resetFillet();resetTrace();resetSpline();resetText();resetSelection();resetJoin();resetDim()}
  // ── Rectangle / 3-point arc (Line / Circle tool modes) ──
  const shapeModeOn=(tool==='line'&&lineMode!=='line')||(tool==='circle'&&circleMode==='arc3')
  function shapeRectNow(a,b){
    const wv=parseFloat(rectW),hv=parseFloat(rectH)
    return rectCorners(a,b,lineMode,wv>0?mmToPx(wv):null,hv>0?mmToPx(hv):null)
  }
  function shapeArcNow(p1,p2,p3){
    const rv=parseFloat(arcR)
    return threePointArc(p1,p2,p3,lines,arcs,rv>0?mmToPx(rv):null)
  }
  function handleShapeClick(raw){
    const geo=getGeoSnap(raw,lines,circles,arcs,null,false,splines,intersectionPts)
    const pt=geo?{x:geo.x,y:geo.y}:raw
    if (tool==='line'){
      if (!shapePts.length){setShapePts([pt]);return}
      const corners=shapeRectNow(shapePts[0],pt)
      if (!corners) return
      commit(snapshot())
      const tag={...(drawStyle?{style:drawStyle}:{})}
      setLines(p=>[...p,...rectLines(corners).map(l=>({...l,...tag}))]);setRectW('');setRectH('')   // a typed size is for one shape
      setShapePts([])
    } else {
      if (shapePts.length<2){
        if (shapePts.length===1&&Math.hypot(pt.x-shapePts[0].x,pt.y-shapePts[0].y)<1e-6) return
        setShapePts(p=>[...p,pt]);return
      }
      const res=shapeArcNow(shapePts[0],shapePts[1],pt)
      if (!res) return
      commit(snapshot())
      setArcs(p=>[...p,{...res.arc,...(drawStyle?{style:drawStyle}:{})}]);setArcR('')
      setShapePts([])
    }
  }
  useEffect(()=>{
    if (tool==='line'&&lineMode!=='line'&&shapePts.length===1){const el=rectWRef.current;if(el){el.focus();el.select()}}
  },[tool,lineMode,shapePts.length])
  function chooseLineMode(m){resetDrawState();setLineMode(m)}
  function chooseCircleMode(m){resetDrawState();setCircleMode(m)}
  function resetDrawState(){
    setShapePts([])
    setStartPoint(null);setCircleCenter(null)
    setCircleTanA(null);setCircleTanB(null)
    setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
    setTrackedPts([]);trackedPtsRef.current=[];setDeferredTangent(null);setTKeyDown(false);setPKeyDown(false);setPerpSourceLineIdx(null);perpChainRef.current=false
  }
  // Typing a length/distance and/or angle only locks that value in — placing
  // the actual line or move/copy still requires a canvas click (see
  // LineSnapPanel.jsx and CopyModePanel.jsx's Move distance+direction box,
  // which share this same dimInput/angleInput state). The existing Tab-key
  // single-field lock (below, in handleKeyDown) keeps working as a fallback;
  // this is the visible Lock-It-In button's handler.
  function applyDimAngleLock(){
    if (dimInput&&parseFloat(dimInput)>0) setDimLocked(true)
    if (angleInput&&parseFloat(angleInput)>=0) setAngleLocked(true)
  }
  // Circle tool: typing a radius only locks that value in — placing the
  // actual circle still requires a canvas click (see CircleSnapPanel.jsx).
  // Harmless no-op for the tangent-to-2-circles case, which already treats
  // any non-empty dimInput as an override regardless of this flag.
  function applyCircleRadius(){
    if (dimInput&&parseFloat(dimInput)>0) setDimLocked(true)
  }
  function resetSelection(){
    setSelection([]);setSelectHover(null);setSelectLiveGeom(null)
    setSelectDimField(null);setSelectDimPending({});setSelectDimAnchor('mc')
    selectDragHandleRef.current=null;selectDragStartRef.current=null
    selectSnapshotRef.current=null;selectBBoxRef.current=null
  }
  // Style of the current Select-tool selection, for highlighting which
  // FIRM/DASH/CONST button is active in SelectDimPanel — just the first
  // selected entity's style (mixed-style selections show whichever comes
  // first, same convention the H/D-key toggles below already relied on).
  function getSelectionStyle(sel){
    for (const s of sel){
      if (s.kind==='line') return lines[s.idx]?.style ?? null
      if (s.kind==='circle') return circles[s.idx]?.style ?? null
      if (s.kind==='arc') return arcs[s.idx]?.style ?? null
      if (s.kind==='spline') return splines[s.idx]?.style ?? null
    }
    return null
  }
  // Shared by the H/D-key shortcuts and SelectDimPanel's FIRM/DASH/CONST
  // buttons — sets (not toggles) every selected entity to the given style.
  function applySelectionStyle(newStyle){
    if (!(tool==='select'&&selection.length>0)) return
    commit(snapshot())
    setLines(p=>p.map((l,i)=>selection.some(s=>s.kind==='line'&&s.idx===i)?{...l,style:newStyle||undefined}:l))
    setCircles(p=>p.map((c,i)=>selection.some(s=>s.kind==='circle'&&s.idx===i)?{...c,style:newStyle||undefined}:c))
    setArcs(p=>p.map((a,i)=>selection.some(s=>s.kind==='arc'&&s.idx===i)?{...a,style:newStyle||undefined}:a))
    setSplines(p=>p.map((sp,i)=>selection.some(s=>s.kind==='spline'&&s.idx===i)?{...sp,style:newStyle||undefined}:sp))
  }
  // Shared by the blind Tab/Enter flow and the visible SelectDimPanel's Apply button.
  function applySelectDims(finalPending){
    commit(snapshot())
    if (selection.length===1){
      const ent=selection[0]
      if (ent.kind==='line'){
        const l=lines[ent.idx]
        const dx=l.x2-l.x1,dy=l.y2-l.y1
        const oldLen=Math.hypot(dx,dy)
        let newLen=oldLen,newAngleRad=Math.atan2(dy,dx)
        if (finalPending.length&&parseFloat(finalPending.length)>0)
          newLen=mmToPx(parseFloat(finalPending.length))
        if (finalPending.angle&&parseFloat(finalPending.angle)>=0)
          newAngleRad=(360-parseFloat(finalPending.angle))*Math.PI/180
        // Follow the corner (docs/plan-edit-history.md, Session 4): one end stays
        // put (the end nearest the origin, or the anchor dot's end); the rest of
        // the shape follows corner by corner, so a rectangle stays a rectangle
        // (it used to keep the middle fixed and tip the sides into a trapezoid).
        const bbox2=selectionBBox(selection,lines,circles,arcs,splines)
        const handles2=bbox2?getBBoxHandles(bbox2):null
        const fixedEnd=fixedEndForAnchor(l,selectDimAnchor,handles2)
        const res=resizeLineFollowingCorners(lines,arcs,splines,ent.idx,fixedEnd,newLen,newAngleRad)
        if (res.refused){
          setFollowMsg(FOLLOW_REFUSED_MSG); setTimeout(() => setFollowMsg(null), 6000)
          return
        }
        setLines(res.lines)
        if (res.arcs.some((a,i)=>a.cx!==arcs[i].cx||a.cy!==arcs[i].cy)) setArcs(res.arcs)
        if (res.splines.some((sp,i)=>sp!==splines[i]&&sp.points?.some((q,k)=>q.x!==splines[i].points[k].x||q.y!==splines[i].points[k].y))) setSplines(res.splines)
      } else if (ent.kind==='circle'&&finalPending.radius&&parseFloat(finalPending.radius)>0){
        const c=circles[ent.idx]
        const newR=mmToPx(parseFloat(finalPending.radius))
        const bbox2=selectionBBox(selection,lines,circles,arcs,splines)
        const handles2=bbox2?getBBoxHandles(bbox2):null
        const anchorPt=handles2?handles2[selectDimAnchor]||handles2['mc']:null
        if (!anchorPt||selectDimAnchor==='mc'){
          // Centre stays fixed
          setCircles(p=>p.map((ci,i)=>i===ent.idx?{...ci,r:newR}:ci))
        } else {
          // Anchor point stays fixed — shift centre
          // The anchor handle is on the circle's bbox edge
          // New centre = anchor + offset scaled to new radius
          const ocx=c.cx,ocy=c.cy
          const fromAnchorX=ocx-anchorPt.x,fromAnchorY=ocy-anchorPt.y
          const dist=Math.hypot(fromAnchorX,fromAnchorY)||1
          const newCx=anchorPt.x+(fromAnchorX/dist)*newR
          const newCy=anchorPt.y+(fromAnchorY/dist)*newR
          setCircles(p=>p.map((ci,i)=>i===ent.idx?{...ci,cx:newCx,cy:newCy,r:newR}:ci))
        }
      } else if (ent.kind==='arc'&&(finalPending.radius||finalPending.angle)){
        const a=arcs[ent.idx]
        let r=a.r,span=norm2pi(a.endAngle-a.startAngle)
        if (finalPending.radius&&parseFloat(finalPending.radius)>0) r=mmToPx(parseFloat(finalPending.radius))
        if (finalPending.angle&&parseFloat(finalPending.angle)>0) span=parseFloat(finalPending.angle)*Math.PI/180
        if (finalPending.radius&&parseFloat(finalPending.radius)>0){
          const bbox2=selectionBBox(selection,lines,circles,arcs,splines)
          const handles2=bbox2?getBBoxHandles(bbox2):null
          const anchorPt=handles2?handles2[selectDimAnchor]||handles2['mc']:null
          if (anchorPt&&selectDimAnchor!=='mc'){
            const fromAnchorX=a.cx-anchorPt.x,fromAnchorY=a.cy-anchorPt.y
            const dist=Math.hypot(fromAnchorX,fromAnchorY)||1
            const newCx=anchorPt.x+(fromAnchorX/dist)*r
            const newCy=anchorPt.y+(fromAnchorY/dist)*r
            const mid=(a.startAngle+a.endAngle)/2
            setArcs(p=>p.map((ar,i)=>i===ent.idx?{...ar,cx:newCx,cy:newCy,r,startAngle:mid-span/2,endAngle:mid+span/2}:ar))
          } else {
            const mid=(a.startAngle+a.endAngle)/2
            setArcs(p=>p.map((ar,i)=>i===ent.idx?{...ar,r,startAngle:mid-span/2,endAngle:mid+span/2}:ar))
          }
        } else {
          const mid=(a.startAngle+a.endAngle)/2
          setArcs(p=>p.map((ar,i)=>i===ent.idx?{...ar,r,startAngle:mid-span/2,endAngle:mid+span/2}:ar))
        }
      }
    } else {
      // Multi-select: apply W and/or H independently
      const bbox2=selectionBBox(selection,lines,circles,arcs,splines)
      if (bbox2){
        // Determine anchor world point from anchor handle id
        const handles=getBBoxHandles(bbox2)
        const anchorH=handles[selectDimAnchor]||handles['mc']
        let sx=1,sy=1
        if (finalPending.width&&parseFloat(finalPending.width)>0)
          sx=mmToPx(parseFloat(finalPending.width))/bbox2.w
        if (finalPending.height&&parseFloat(finalPending.height)>0)
          sy=mmToPx(parseFloat(finalPending.height))/bbox2.h
        const result=applySelectionTransform(selection,lines,circles,arcs,splines,{x:anchorH.x,y:anchorH.y},sx,sy,0,0)
        setLines(result.lines);setCircles(result.circles);setArcs(result.arcs);setSplines(result.splines)
      }
    }
    setSelectDimField(null);setSelectDimPending({});setSelectDimAnchor('mc')
    setSelectDimInput('')
  }
  function resetSpline(){
    setSplinePoints([]);setSplineClosed(false)
  }
  function resetOffset(){
    setOffsetEntity(null)
    setOffsetDistInput('')
    setOffsetPreview(null);setOffsetHover(null)
  }
  // The joined outline an Offset pick belongs to (CHAIN mode), or null = one piece.
  function offsetChainOf(ent){ return offsetChain&&ent?findOffsetChain(ent,lines,arcs,splines):null }
  // Live offset distance: mouse to the picked piece, or to the nearest piece of its chain.
  function offsetLiveDistPx(mouse){
    if (!offsetEntity) return 0
    const ch=offsetChainOf(offsetEntity); if (ch) return distToChain(mouse,ch,lines,arcs)
    const e=offsetEntity.kind==='line'?lines[offsetEntity.idx]:offsetEntity.kind==='circle'?circles[offsetEntity.idx]:offsetEntity.kind==='arc'?arcs[offsetEntity.idx]:splines[offsetEntity.idx]
    return e?distToEntity(mouse,e,offsetEntity.kind):0
  }
  function resetMirror(){
    setMirrorSel([]);setMirrorAccepted(false)
    setMirrorHover(null);setMirrorP1(null);setMirrorPreview(null)
  }
  function resetMoveCopy(){
    setMoveCopySel([]);setMoveCopyAccepted(false)
    setMoveCopyMode('move');setMoveCopyCountInput('1')
    setMoveCopyHover(null)
  }
  function resetRotateCopy(){
    setRotateCopySel([]);setRotateCopyAccepted(false)
    setRotateCopyMode('rotate');setRotateCopyCountInput('1')
    setRotateCopyHover(null)
  }
  function resetResize(){
    setResizeSel([]);setResizeAccepted(false)
    setResizeScaleInput('');setResizeHover(null)
  }
  function resetFillet(){
    setFilletSel([]);setFilletAccepted(false)
    setFilletRadiusInput('');setFilletHover(null);setFilletPreview(null)
  }
  // Shared by the click-to-apply path, Enter, and FilletRadiusPanel's Apply button.
  // Applies a computeFilletOp result: trimmed lines/arcs keep their own style
  // (and plane); the new rounding arcs / chamfer lines take the style of what
  // they join.
  // Shared by Enter, the panel's Apply and a click.
  function applyFillet(override){
    const res=override||filletPreview
    if (!res||res.tooLarge||res.needLines||res.parallel||!res.count) return
    commit(snapshot())
    const tag={}
    const lu=new Map(res.lineUpdates.map(u=>[u.idx,u.geom]))
    const au=new Map(res.arcUpdates.map(u=>[u.idx,u.geom]))
    const style=lines[res.lineUpdates[0]?.idx]?.style
    setLines(p=>[...p.map((l,i)=>lu.has(i)?{...l,...lu.get(i)}:l),
      ...res.newLines.map(l=>({...l,...(style?{style}:{}),...tag}))])
    setArcs(p=>[...p.map((a,i)=>au.has(i)?{...a,...au.get(i)}:a),
      ...res.newArcs.map(a=>({...a,...(style?{style}:{}),...tag}))])
    resetFillet()
  }
  function resetTrace(){}   // (the picture stays loaded between uses)
  // The traced outline as lines centred on pt (null when nothing to place).
  function traceLinesAt(pt){
    const wmm=parseFloat(traceWidthMm)
    if (!traceImg||!traceOutlines.length||!(wmm>0)) return null
    return contoursToLines(traceOutlines,traceImg.w,traceImg.h,mmToPx(wmm),pt)
  }
  function pickTraceImage(file){
    if (!file) return
    setTraceMsg('Loading the picture…')
    loadImageToCanvas(file).then(r=>{setTraceImg(r);setTraceMsg(null)}).catch(e=>setTraceMsg(e.message))
  }
  useEffect(()=>{
    if (!traceImg){setTraceOutlines([]);return}
    const t=setTimeout(()=>setTraceOutlines(traceContours(traceImg.canvas,traceThreshold,traceInvert,traceSimplify)),120)
    return ()=>clearTimeout(t)
  },[traceImg,traceThreshold,traceInvert,traceSimplify])
  function resetDim(){
    setDimToolStep(0);setDimToolPts([]);setDimToolPreview(null);setDimAngleLines([]);setDimLineHover(null);setDimChain(null)
  }
  function resetJoin(){
    setJoinFirstPt(null);setJoinHover(null)
  }
  function resetText(){}   // (kept for the shared reset lists)
  function pickTextFont(preset){
    setTextFontMsg('Loading font…')
    loadFontFromUrl(preset.url)
      .then(f=>{setTextFont(f);setTextFontLabel(preset.label);setTextFontMsg(null)})
      .catch(e=>setTextFontMsg('Could not load the font: '+e.message))
  }
  // The words as splines at pt, with the ribbon's size / angle.
  function textSplinesAt(pt){
    const size=parseFloat(textSizeMm),ang=parseFloat(textAngleDeg)||0
    if (!textFont||!textWords.trim()||!(size>0)) return null
    return textToSplines(textFont,textWords,mmToPx(size),ang,pt)
  }
  // The first font loads as soon as the tool is picked.
  useEffect(()=>{
    if (tool==='text'&&!textFont&&!textFontMsg) pickTextFont(PRESET_FONTS[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[tool,textFont])

  // Returns true when we're in a selection phase that supports drag-window select
  function inSelPhase(){
    return (tool==='mirror'&&!mirrorAccepted)||
           (tool==='movecopy'&&!moveCopyAccepted)||
           (tool==='rotatecopy'&&!rotateCopyAccepted)||
           (tool==='resize'&&!resizeAccepted)||
           ((tool==='fillet'||tool==='corner')&&!filletAccepted)
  }

  // Execute a drag-window select: add entities fully enclosed by rect to current
  // tool's selection — a window select shouldn't pick up geometry the box
  // merely crosses. Compares each entity's own bounding box (entityBBox)
  // against the rect rather than testing individual points.
  function executeDragSelect(rect){
    const minX=Math.min(rect.x1,rect.x2),maxX=Math.max(rect.x1,rect.x2)
    const minY=Math.min(rect.y1,rect.y2),maxY=Math.max(rect.y1,rect.y2)
    const fullyIn=(kind,entity)=>{
      const b=entityBBox(kind,entity)
      return b.x1>=minX&&b.x2<=maxX&&b.y1>=minY&&b.y2<=maxY
    }
    const hits=[]
    linesRef.current.forEach((l,idx)=>{
      if(fullyIn('line',l)) hits.push({kind:'line',idx})
    })
    circlesRef.current.forEach((c,idx)=>{
      if(fullyIn('circle',c)) hits.push({kind:'circle',idx})
    })
    arcsRef.current.forEach((arc,idx)=>{
      if(fullyIn('arc',arc)) hits.push({kind:'arc',idx})
    })
    splinesRef.current.forEach((sp,idx)=>{
      if(fullyIn('spline',sp)) hits.push({kind:'spline',idx})
    })
    const merge=(prev)=>{
      const m=[...prev]
      hits.forEach(h=>{if(!m.some(p=>p.kind===h.kind&&p.idx===h.idx))m.push(h)})
      return m
    }
    if(tool==='mirror')      setMirrorSel(merge)
    if(tool==='movecopy')    setMoveCopySel(merge)
    if(tool==='rotatecopy')  setRotateCopySel(merge)
    if(tool==='resize')      setResizeSel(merge)
    if((tool==='fillet'||tool==='corner')){
      // fillet only uses lines, max 2
      const lineHits=hits.filter(h=>h.kind==='line')
      setFilletSel(prev=>{
        const m=[...prev]
        lineHits.forEach(h=>{
          if(!m.some(p=>p.kind===h.kind&&p.idx===h.idx)&&m.length<2)
            m.push({...h,clickPt:{x:(lines[h.idx].x1+lines[h.idx].x2)/2,y:(lines[h.idx].y1+lines[h.idx].y2)/2}})
        })
        return m
      })
    }
  }

  // When a VERT/HORIZ alignment guide is active near a line, find exactly
  // where that guide crosses the line — otherwise the endpoint just floats
  // along the raw cursor position past the edge once tracking engages,
  // which reads as the line having "desnapped": you can drag straight
  // through the target edge without the endpoint ever landing on it.
  function intersectTrackWithLine(tp,isVertical,raw,candidateLines){
    const ld=LINE_SNAP_DIST/zoomRef.scale
    let best=null,bestDist=ld+1
    for (const l of candidateLines){
      const n=nearestOnSegment(raw.x,raw.y,l.x1,l.y1,l.x2,l.y2)
      if (n.dist<bestDist){bestDist=n.dist;best=l}
    }
    if (!best) return null
    const{x1,y1,x2,y2}=best
    if (isVertical){
      const dx=x2-x1
      if (Math.abs(dx)<1e-9) return null
      const t=(tp.x-x1)/dx
      if (t<-0.02||t>1.02) return null
      return{x:tp.x,y:y1+t*(y2-y1)}
    } else {
      const dy=y2-y1
      if (Math.abs(dy)<1e-9) return null
      const t=(tp.y-y1)/dy
      if (t<-0.02||t>1.02) return null
      return{x:x1+t*(x2-x1),y:tp.y}
    }
  }

  // Reads whichever guide computeEnd is showing right now (the line's own
  // H/V first, else the first alignment track) as a lock for the Shift key.
  function captureAlignLock(start,raw,tracked){
    const res=computeEnd(start,raw,tracked)
    if (res.angleSnap==='vertical') return{axis:'x',value:start.x,from:null,angleSnap:'vertical'}
    if (res.angleSnap==='horizontal') return{axis:'y',value:start.y,from:null,angleSnap:'horizontal'}
    const t=res.tracks?.[0]
    if (!t){
      // No guide showing: Shift squares the line up to whichever of
      // horizontal / vertical the cursor is closer to.
      if (Math.abs(raw.x-start.x)>=Math.abs(raw.y-start.y)) return{axis:'y',value:start.y,from:null,angleSnap:'horizontal'}
      return{axis:'x',value:start.x,from:null,angleSnap:'vertical'}
    }
    const from={x:t.fromX,y:t.fromY}
    if (t.toX===t.fromX&&t.toY!==t.fromY) return{axis:'x',value:t.fromX,from,angleSnap:null}
    return{axis:'y',value:t.fromY,from,angleSnap:null}
  }

  function computeEnd(start,raw,tracked){
    if (alignLock&&!dimLocked&&!angleLocked){
      let ex=alignLock.axis==='x'?alignLock.value:raw.x
      let ey=alignLock.axis==='y'?alignLock.value:raw.y
      let lockAngle=alignLock.angleSnap
      // The guide fixes one axis; the free axis still squares up to
      // horizontal / vertical from the start point when it is close.
      if (alignLock.axis==='x'&&checkAngle(start,{x:ex,y:ey})==='horizontal'){ey=start.y;lockAngle='horizontal'}
      else if (alignLock.axis==='y'&&checkAngle(start,{x:ex,y:ey})==='vertical'){ex=start.x;lockAngle='vertical'}
      return{x:ex,y:ey,snapType:null,angleSnap:lockAngle,
        tracks:alignLock.from?[{fromX:alignLock.from.x,fromY:alignLock.from.y,toX:ex,toY:ey}]:[]}
    }
    if (!dimLocked&&!angleLocked){
      const geo=getGeoSnap(raw,lines,circles,arcs,start,false,splines,intersectionPts)
      // 'online' is the weakest geo-snap tier (any point along an edge, not a
      // specific feature) — when an alignment track is actively engaged, let
      // it win instead, otherwise it could never apply near an edge: the
      // cursor is within LINE_SNAP_DIST of the edge (triggering online) well
      // before it's off the tracked vertical/horizontal line, so online
      // would always fire first and VERT/HORIZ would show but never snap.
      const ad=trackingDist(ALIGN_SNAP_DIST,zoomRef.scale)
      const activeTp=tracked.find(tp=>Math.abs(raw.y-tp.y)<ad||Math.abs(raw.x-tp.x)<ad)
      if (geo&&geo.type==='online'){
        // checkAngle uses an ANGLE tolerance (SNAP_ANGLE, widens in pixels the
        // farther geo is from start) to decide the HORIZ/VERT indicator label,
        // but activeTp above uses a small fixed-pixel DISTANCE tolerance
        // (ALIGN_SNAP_DIST) to decide whether the cursor is actually riding a
        // guide line closely enough to force the snap. A far-away online
        // point can pass the angle check (indicator shows HORIZ/VERT) while
        // failing the distance check (activeTp is null) — the label lies and
        // the endpoint never actually lands on the H/V line. `start` is
        // checked BEFORE activeTp (not as its fallback) — `tracked` can hold
        // some unrelated point the cursor merely brushed past earlier
        // (updateTracking auto-acquires anything within ACQUIRE_DIST), which
        // lingers as "active" for as long as the cursor's x OR y keeps
        // matching it (e.g. dragging straight down a vertical edge keeps any
        // earlier point at that same x "active" indefinitely). If that stale
        // point were preferred, it can hijack the wrong axis — a vertical
        // guide against a vertical edge has no crossing, silently falling
        // back to the unforced raw point while still claiming the label.
        // `start` is always the actually-relevant reference for this line, so
        // its own H/V reading against geo wins whenever it applies.
        const angleFromStart=checkAngleTight(start,geo)
        const guideTp=(angleFromStart?start:null)||activeTp
        if (guideTp){
          const isVertical=guideTp===start?angleFromStart==='vertical':Math.abs(raw.x-guideTp.x)<ad
          const hit=intersectTrackWithLine(guideTp,isVertical,raw,lines)
          // Snap exactly onto where the guide crosses the edge. If there's no
          // valid crossing (parallel, or the guide misses the segment), fall
          // through to plain tracking below rather than reusing the raw
          // online point — that's what caused the desnap symptom originally.
          if (hit) return{x:hit.x,y:hit.y,snapType:'online',angleSnap:checkAngle(start,hit),tracks:[]}
        }
        return{x:geo.x,y:geo.y,snapType:geo.type,angleSnap:angleFromStart,tracks:[]}
      } else if (geo&&geo.type!=='tan'){
        // Point-type snaps (endpoint/midpoint/center/quadrant) can't slide
        // like 'online' can — it's one fixed point. So "close enough to call
        // it horizontal" can't just be a label with no effect (that's the
        // exact bug above, in point form): if checkAngleTight says it's
        // genuinely close, actually snap that one axis onto start's line —
        // trading a few px of point precision for an honest indicator,
        // consistent with how the online branch above behaves. If it's not
        // close, don't show the indicator at all (no partial promises).
        const angleTight=checkAngleTight(start,geo)
        if (angleTight==='horizontal') return{x:geo.x,y:start.y,snapType:geo.type,angleSnap:angleTight,tracks:[]}
        if (angleTight==='vertical') return{x:start.x,y:geo.y,snapType:geo.type,angleSnap:angleTight,tracks:[]}
        return{x:geo.x,y:geo.y,snapType:geo.type,angleSnap:null,tracks:[]}
      }
    }
    const{snapped,tracks}=applyTracking(raw,tracked)
    let endX=snapped.x,endY=snapped.y,angleSnap=null
    if (angleLocked){
      const θ=parseFloat(angleInput)*Math.PI/180,dir={x:Math.cos(θ),y:-Math.sin(θ)}
      const dx=snapped.x-start.x,dy=snapped.y-start.y
      const t=Math.max(5,dx*dir.x+dy*dir.y)
      endX=start.x+t*dir.x;endY=start.y+t*dir.y
    } else {
      const a=getAngleSnap(start,snapped);endX=a.x;endY=a.y;angleSnap=a.angleSnap
    }
    if (dimLocked){
      const px=mmToPx(parseFloat(dimInput)||0)
      const dx=endX-start.x,dy=endY-start.y,len=Math.hypot(dx,dy)
      if (len>0) return{x:start.x+(dx/len)*px,y:start.y+(dy/len)*px,snapType:null,angleSnap:angleLocked?null:angleSnap,tracks}
    }
    return{x:endX,y:endY,snapType:null,angleSnap:angleLocked?null:angleSnap,tracks}
  }

  const updateTracking=useCallback((pos)=>{
    const sc=viewTransformRef.current.scale
    const allPts=getAllSnapPoints(linesRef.current,circlesRef.current,arcsRef.current,splinesRef.current)
    const current=trackedPtsRef.current
    for (const p of allPts){
      if (Math.hypot(pos.x-p.x,pos.y-p.y)<trackingDist(ACQUIRE_DIST,sc)){
        const already=current.some(tp=>Math.hypot(tp.x-p.x,tp.y-p.y)<2/sc)
        if (!already){const next=[...current,p];trackedPtsRef.current=next;setTrackedPts(next)}
        return
      }
    }
    const decayD=trackingDist(ALIGN_SNAP_DIST,sc)
    const onAnyTrack=current.some(tp=>Math.abs(pos.y-tp.y)<decayD||Math.abs(pos.x-tp.x)<decayD)
    if (!onAnyTrack&&current.length>0){trackedPtsRef.current=[];setTrackedPts([])}
  },[])

  // The Shift guide-lock belongs to one segment: a new start point (or none)
  // drops it, as does letting go of Shift or the window losing focus.
  useEffect(()=>{setAlignLock(null)},[startPoint,tool])
  useEffect(()=>{
    const up=e=>{if(e.key==='Shift')setAlignLock(null)}
    const blur=()=>setAlignLock(null)
    window.addEventListener('keyup',up)
    window.addEventListener('blur',blur)
    return()=>{window.removeEventListener('keyup',up);window.removeEventListener('blur',blur)}
  },[])

  useEffect(()=>{
    if (tool==='trim'&&mousePos){
      const prev=computeTrimPreview(mousePos,lines,circles,arcs,splines)
      if (prev){setTrimPreview(prev);return}
      // Check if mouse is near a spline — compute trim region
      const nearest=nearestSpline(mousePos,splines)
      if (nearest){
        const sp=splines[nearest.idx]
        const spPrev=computeSplineTrimPreview(mousePos,nearest.idx,sp,lines,circles,arcs,splines)
        setTrimPreview(spPrev||{kind:'spline',idx:nearest.idx,highlightPts:null})
        return
      }
      // No intersections — fallback to deletewhole if mouse is near any entity
      const delPrev=computeDeletePreview(mousePos,lines,circles,arcs,splines)
      if (delPrev) setTrimPreview({...delPrev,deletewhole:true})
      else setTrimPreview(null)
    } else setTrimPreview(null)
  },[tool,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool==='delete'&&mousePos){
      const prev=computeDeletePreview(mousePos,lines,circles,arcs)
      if (prev){setDeletePreview(prev);return}
      const sp=nearestSpline(mousePos,splines)
      if (sp){setDeletePreview(sp);return}
      // Hit-test dimensions
      const sd=(SELECT_DIST*1.5)/zoomRef.scale
      let bestDim=null,bestDist=sd+1
      dims.forEach((dim,idx)=>{
        const d=distToDim(mousePos.x,mousePos.y,dim,dimStyle)
        if (d<bestDist){bestDist=d;bestDim={kind:'dim',idx}}
      })
      setDeletePreview(bestDim||null)
    } else setDeletePreview(null)
  },[tool,mousePos,lines,circles,arcs,splines,dims,dimStyle])

  useEffect(()=>{
    if (tool==='extend'&&mousePos) setExtendPreview(computeExtendPreview(mousePos,lines,circles,arcs,splines))
    else setExtendPreview(null)
  },[tool,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='offset'||!mousePos||!offsetEntity){setOffsetPreview(null);return}
    let entity
    if (offsetEntity.kind==='line')   entity=lines[offsetEntity.idx]
    if (offsetEntity.kind==='circle') entity=circles[offsetEntity.idx]
    if (offsetEntity.kind==='arc')    entity=arcs[offsetEntity.idx]
    if (offsetEntity.kind==='spline') entity=splines[offsetEntity.idx]
    if (!entity){setOffsetPreview(null);return}
    const distPx=offsetDistInput ? mmToPx(parseFloat(offsetDistInput)||1) : offsetLiveDistPx(mousePos)
    const chain=offsetChainOf(offsetEntity)
    setOffsetPreview(chain?computeChainOffset(chain,lines,arcs,distPx,mousePos):computeOffsetPreview(entity,offsetEntity.kind,distPx,mousePos))
  },[tool,mousePos,offsetEntity,offsetDistInput,offsetChain,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='offset'||!mousePos){setOffsetHover(null);return}
    setOffsetHover(nearestOffsetEntity(mousePos,lines,circles,arcs,splines))
  },[tool,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='mirror'||mirrorAccepted||!mousePos){setMirrorHover(null);return}
    setMirrorHover(nearestMirrorEntity(mousePos,lines,circles,arcs,splines))
  },[tool,mirrorAccepted,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='mirror'||!mirrorAccepted||!mirrorP1||!mousePos||!mirrorSel.length){setMirrorPreview(null);return}
    const hSnap=getGeoSnap(mousePos,lines,circles,arcs,mirrorP1,false,splines,intersectionPts)
    let endPt
    if (hSnap&&hSnap.type!=='tan'){endPt={x:hSnap.x,y:hSnap.y}}
    else{const{snapped}=applyTracking(mousePos,trackedPts);const angled=getAngleSnap(mirrorP1,snapped);endPt={x:angled.x,y:angled.y}}
    setMirrorPreview(buildMirror(mirrorSel,lines,circles,arcs,splines,mirrorP1.x,mirrorP1.y,endPt.x,endPt.y))
  },[tool,mirrorAccepted,mirrorP1,mousePos,mirrorSel,lines,circles,arcs,trackedPts])

  useEffect(()=>{
    if (tool!=='movecopy'||moveCopyAccepted||!mousePos){setMoveCopyHover(null);return}
    setMoveCopyHover(nearestMoveCopyEntity(mousePos,lines,circles,arcs,splines))
  },[tool,moveCopyAccepted,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='rotatecopy'||rotateCopyAccepted||!mousePos){setRotateCopyHover(null);return}
    setRotateCopyHover(nearestRotateCopyEntity(mousePos,lines,circles,arcs,splines))
  },[tool,rotateCopyAccepted,mousePos,lines,circles,arcs,splines])

  useEffect(()=>{
    if (tool!=='resize'||resizeAccepted||!mousePos){setResizeHover(null);return}
    setResizeHover(nearestScaleEntity(mousePos,lines,circles,arcs,splines))
  },[tool,resizeAccepted,mousePos,lines,circles,arcs,splines])

  // Drawing scale of the generated orthographic view (if any) whose geometry
  // passes through `pt` — those entities carry viewScale (2 = drawn at 2:1),
  // so a dimension on them shows the real part size, not the paper size.
  function viewScaleNear(pt){
    if (!pt) return null
    const tol=SELECT_DIST/zoomRef.scale
    for (const l of lines){
      if (!l.viewScale) continue
      const dx=l.x2-l.x1,dy=l.y2-l.y1,L2=dx*dx+dy*dy||1
      const t=Math.max(0,Math.min(1,((pt.x-l.x1)*dx+(pt.y-l.y1)*dy)/L2))
      if (Math.hypot(pt.x-(l.x1+dx*t),pt.y-(l.y1+dy*t))<tol) return l.viewScale
    }
    for (const c of [...circles,...arcs]){
      if (!c.viewScale) continue
      const d=Math.hypot(pt.x-c.cx,pt.y-c.cy)
      if (Math.abs(d-c.r)<tol||d<tol) return c.viewScale
    }
    return null
  }

  // Nearest straight line to pt (angle dimensions pick lines), or null.
  function nearestLineIdx(pt){
    let best=null,bestD=SELECT_DIST*1.5/zoomRef.scale
    lines.forEach((l,i)=>{
      if (l.text) return
      const d=distToSeg(pt.x,pt.y,l.x1,l.y1,l.x2,l.y2)
      if (d<bestD){bestD=d;best=i}
    })
    return best
  }

  // Auto sizes: overall width/height/depth on the generated views, once each.
  // Returns how many were added (0 = no generated views on the sheet).
  function addAutoSizes(){
    const nd=overallDimsForViews({lines,circles,arcs,splines})
    if (!nd.length) return 0
    commit(snapshot())
    setDims(d=>[...d,...nd.map(x=>({...x,text:''}))])
    return nd.length
  }

  // How many holes of this size the callout stands for: circles of the same
  // radius in the same generated view (or, outside a view, the same scale).
  function holeCount(c){
    return circles.filter(o=>Math.abs(o.r-c.r)<0.5&&(c.view?o.view===c.view:(o.viewScale||1)===(c.viewScale||1))).length
  }

  // Chain: the next dimension runs on from the last point along the same line.
  // Baseline: every dimension starts at the first point, each a step further out.
  function nextRunDim(run,cur){
    const from=dimMode==='baseline'?run.base:run.last
    const pos=dimMode==='baseline'?run.pos+run.dir*mmToPx(dimStyle.textMm*2+1)*run.count:run.pos
    return {kind:'ortho',orient:run.orient,x1:from.x,y1:from.y,x2:cur.x,y2:cur.y,pos,...(run.scale?{scale:run.scale}:{})}
  }

  // Dim tool — live preview while placing, per flyout mode
  useEffect(()=>{
    if (tool!=='dim'||!mousePos){setDimToolPreview(null);setDimLineHover(null);return}
    const withScale=(d,s)=>s?{...d,scale:s}:d
    if (dimMode==='circle'){
      // Hover a circle or arc: one click places it, the mouse side sets the leader.
      let best=null,bestDist=SELECT_DIST*2/zoomRef.scale
      circles.forEach(c=>{
        const d=Math.abs(Math.hypot(mousePos.x-c.cx,mousePos.y-c.cy)-c.r)
        if(d<bestDist){bestDist=d;best={e:c,arc:false}}
      })
      arcs.forEach(a=>{
        const angle=norm2pi(Math.atan2(mousePos.y-a.cy,mousePos.x-a.cx))
        if(!angleOnArc(angle,a.startAngle,a.endAngle)) return
        const d=Math.abs(Math.hypot(mousePos.x-a.cx,mousePos.y-a.cy)-a.r)
        if(d<bestDist){bestDist=d;best={e:a,arc:true}}
      })
      if (!best){setDimToolPreview(null);return}
      const e=best.e
      const kind=dimCircleKind==='auto'?(best.arc?'radius':'diameter'):dimCircleKind
      setDimToolPreview(withScale({kind,cx:e.cx,cy:e.cy,r:e.r,angle:Math.atan2(mousePos.y-e.cy,mousePos.x-e.cx)},e.viewScale))
      return
    }
    if (dimMode==='angle'){
      if (dimAngleLines.length<2){
        setDimLineHover(nearestLineIdx(mousePos))
        setDimToolPreview(null)
        return
      }
      setDimLineHover(null)
      const d=angleDimFromLines(lines[dimAngleLines[0]],lines[dimAngleLines[1]],mousePos)
      setDimToolPreview(d)
      return
    }
    if (dimMode==='hole'){
      // Hover a circle: one click places "N× ⌀D" on a leader
      let best=null,bestDist=SELECT_DIST*2/zoomRef.scale
      circles.forEach(c=>{
        const d=Math.abs(Math.hypot(mousePos.x-c.cx,mousePos.y-c.cy)-c.r)
        if(d<bestDist){bestDist=d;best=c}
      })
      if (!best){setDimToolPreview(null);return}
      setDimToolPreview(withScale({kind:'hole',cx:best.cx,cy:best.cy,r:best.r,angle:Math.atan2(mousePos.y-best.cy,mousePos.x-best.cx),count:holeCount(best)},best.viewScale))
      return
    }
    if (dimMode==='note'){
      // Click the arrow tip, then where the text goes
      if (dimToolStep===0){setDimToolPreview(null);return}
      const tip=dimToolPts[0]
      setDimToolPreview({kind:'leader',x1:tip.x,y1:tip.y,x2:mousePos.x,y2:mousePos.y,text:(dimNoteText.trim()||'NOTE').toUpperCase()})
      return
    }
    // Horizontal/vertical, aligned, chain, baseline: two points, then where the line sits.
    if (dimToolStep===0){setDimToolPreview(null);return}
    const snap=getGeoSnap(mousePos,lines,circles,arcs,null,false,splines,intersectionPts)
    const cur=snap?{x:snap.x,y:snap.y}:mousePos
    const ortho=dimMode!=='aligned'
    if (dimChain){
      // Chain / Baseline run: the next dimension to the point under the mouse
      if (Math.hypot(cur.x-dimChain.last.x,cur.y-dimChain.last.y)<=1){setDimToolPreview(null);return}
      setDimToolPreview(nextRunDim(dimChain,cur))
      return
    }
    if (dimToolStep===1){
      const p1=dimToolPts[0]
      if (Math.hypot(cur.x-p1.x,cur.y-p1.y)<=1){setDimToolPreview(null);return}
      const s=viewScaleNear(p1)||viewScaleNear(cur)
      const d=ortho
        ? orthoDimFromPoints(p1,cur,{x:cur.x,y:cur.y},dimOrientLock||(Math.abs(cur.x-p1.x)>=Math.abs(cur.y-p1.y)?'h':'v'))
        : {kind:'linear',x1:p1.x,y1:p1.y,x2:cur.x,y2:cur.y,offset:0}
      setDimToolPreview(withScale(d,s))
    } else if (dimToolStep===2){
      const [p1,p2]=dimToolPts
      const s=viewScaleNear(p1)||viewScaleNear(p2)
      if (ortho){
        setDimToolPreview(withScale(orthoDimFromPoints(p1,p2,mousePos,dimOrientLock),s))
        return
      }
      const dx=p2.x-p1.x,dy=p2.y-p1.y,len=Math.hypot(dx,dy)
      if(len<1) return
      // Perpendicular offset = signed distance from mouse to line p1-p2
      const nx=-dy/len,ny=dx/len
      const offset=(mousePos.x-p1.x)*nx+(mousePos.y-p1.y)*ny
      setDimToolPreview(withScale({kind:'linear',x1:p1.x,y1:p1.y,x2:p2.x,y2:p2.y,offset},s))
    }
  },[tool,mousePos,dimToolStep,dimToolPts,dimMode,dimOrientLock,dimCircleKind,dimAngleLines,dimChain,dimNoteText,circles,arcs,lines,splines,intersectionPts])

  // Join tool hover — find nearest line/spline endpoint within snap distance
  useEffect(()=>{
    if (tool!=='join'||!mousePos){setJoinHover(null);return}
    const sd=SELECT_DIST*1.5/zoomRef.scale
    let best=null,bestDist=sd+1
    lines.forEach((l,lineIdx)=>{
      [{end:'x1y1',x:l.x1,y:l.y1},{end:'x2y2',x:l.x2,y:l.y2}].forEach(p=>{
        const d=Math.hypot(mousePos.x-p.x,mousePos.y-p.y)
        if(d<bestDist){bestDist=d;best={kind:'line',lineIdx,end:p.end,x:p.x,y:p.y}}
      })
    })
    splines.forEach((sp,splineIdx)=>{
      if(sp.points.length<2||sp.closed) return
      [{end:'first',x:sp.points[0].x,y:sp.points[0].y},
       {end:'last', x:sp.points[sp.points.length-1].x,y:sp.points[sp.points.length-1].y}
      ].forEach(p=>{
        const d=Math.hypot(mousePos.x-p.x,mousePos.y-p.y)
        if(d<bestDist){bestDist=d;best={kind:'spline',splineIdx,end:p.end,x:p.x,y:p.y}}
      })
    })
    setJoinHover(best)
  },[tool,mousePos,lines,splines])

  useEffect(()=>{
    if (tool!=='select'||!mousePos){setSelectHover(null);return}
    if (selectDragHandleRef.current) return
    // Skip hover when over a handle of the current selection
    const curLines   = selectLiveGeom?.lines   || lines
    const curCircles = selectLiveGeom?.circles || circles
    const curArcs    = selectLiveGeom?.arcs    || arcs
    const curSplines = selectLiveGeom?.splines || splines
    const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)
    if (bbox){
      const handles=getBBoxHandles(bbox)
      if (hitTestHandles(mousePos,handles,12/viewTransform.scale)){setSelectHover(null);return}
    }
    const sd=SELECT_DIST/zoomRef.scale
    let best=null,bestDist=sd+1
    lines.forEach((l,idx)=>{const d=distToSeg(mousePos.x,mousePos.y,l.x1,l.y1,l.x2,l.y2);if(d<bestDist){bestDist=d;best={kind:'line',idx}}})
    circles.forEach((c,idx)=>{const d=Math.abs(Math.hypot(mousePos.x-c.cx,mousePos.y-c.cy)-c.r);if(d<bestDist){bestDist=d;best={kind:'circle',idx}}})
    arcs.forEach((arc,idx)=>{
      const angle=norm2pi(Math.atan2(mousePos.y-arc.cy,mousePos.x-arc.cx))
      if (!angleOnArc(angle,arc.startAngle,arc.endAngle)) return
      const d=Math.abs(Math.hypot(mousePos.x-arc.cx,mousePos.y-arc.cy)-arc.r)
      if (d<bestDist){bestDist=d;best={kind:'arc',idx}}
    })
    splines.forEach((sp,idx)=>{
      if (sp.points.length<2) return
      const d=distToSpline(mousePos.x,mousePos.y,sp.points,sp.closed)
      if (d<bestDist){bestDist=d;best={kind:'spline',idx}}
    })
    // Hit-test dimensions — check proximity to dim line and extension lines
    dims.forEach((dim,idx)=>{
      const d=distToDim(mousePos.x,mousePos.y,dim,dimStyle)
      if (d<bestDist){bestDist=d;best={kind:'dim',idx}}
    })
    setSelectHover(best)
  },[tool,mousePos,lines,circles,arcs,splines,dims,dimStyle,selection,selectLiveGeom,viewTransform.scale])

  // Select tool: the corner under the cursor that a press-and-drag would move
  // (small white square). Not offered where an arc ends.
  const cornerHover=useMemo(()=>{
    if (tool!=='select'||!mousePos) return null
    const c=findCorner(mousePos,lines,arcs,splines,8/viewTransform.scale)
    return c&&!c.hasArc&&c.members.length?c:null
  },[tool,mousePos,lines,arcs,splines,viewTransform.scale])

  // The one spline (if any) whose points can be edited right now: Select tool,
  // exactly one entity selected, and it's a hand-drawn spline. Reads the live
  // (mid-drag) geometry so the dots follow the cursor.
  function soleEditableSpline(){
    if (tool!=='select'||selection.length!==1||selection[0].kind!=='spline') return null
    const sp=(selectLiveGeom?.splines||splines)[selection[0].idx]
    return isEditableSpline(sp)?{idx:selection[0].idx,sp}:null
  }

  // Point under the cursor → hover highlight; a changed selection forgets the picked point.
  useEffect(()=>{
    const ed=soleEditableSpline()
    const i=ed&&mousePos?hitSplineNode(ed.sp,mousePos,12/viewTransform.scale):-1
    setSplineNodeHover(i>=0?{idx:ed.idx,node:i}:null)
  },[tool,mousePos,selection,splines,selectLiveGeom,viewTransform.scale])
  useEffect(()=>{ setSplineNodeSel(null) },[selection,tool])

  useEffect(()=>{
    setIntersectionPts(computeAllIntersections(lines,circles,arcs,splines))
  },[lines,circles,arcs,splines])

  useEffect(()=>{
    if ((tool!=='fillet'&&tool!=='corner')||filletAccepted||!mousePos){setFilletHover(null);return}
    setFilletHover(nearestFilletEntity(mousePos,lines,arcs))
  },[tool,filletAccepted,mousePos,lines,arcs])

  useEffect(()=>{
    const ready=filletSel[0]?.kind==='chain'||filletSel.length===2
    if ((tool!=='fillet'&&tool!=='corner')||!filletAccepted||!ready){setFilletPreview(null);return}
    const r=mmToPx(parseFloat(filletRadiusInput)||0)
    if (r<=0&&fMode!=='corner'){setFilletPreview(null);return}
    setFilletPreview(computeFilletOp(filletSel,lines,arcs,r,fMode))
  },[tool,filletAccepted,filletSel,filletRadiusInput,fMode,lines,arcs])


  // ── PERP SNAP — completely separate algorithm, no tangent code ──────────────
  // Foot of perpendicular from point (px,py) onto infinite line through (x1,y1)→(x2,y2)
  function calcPerpFoot(px, py, x1, y1, x2, y2, clamp=false) {
    const dx=x2-x1, dy=y2-y1, len2=dx*dx+dy*dy
    if (len2<1e-10) return {x:x1, y:y1}
    let t=((px-x1)*dx+(py-y1)*dy)/len2
    if (clamp) t=Math.max(0,Math.min(1,t))
    return {x:x1+t*dx, y:y1+t*dy}
  }
  // Distance from point to infinite line
  function distToInfiniteLine(px, py, x1, y1, x2, y2) {
    const dx=x2-x1, dy=y2-y1, len=Math.hypot(dx,dy)
    if (len<1e-10) return Math.hypot(px-x1,py-y1)
    return Math.abs((py-y1)*dx-(px-x1)*dy)/len
  }
  // The line to square off when P is pressed mid-line: the newest line that
  // ends at the start point (the segment just drawn), else a line the start
  // point lies on (a line started on an edge).
  function perpSourceAt(pt){
    const ls=linesRef.current
    for (let i=ls.length-1;i>=0;i--){const l=ls[i]
      if (Math.hypot(l.x2-pt.x,l.y2-pt.y)<1e-6||Math.hypot(l.x1-pt.x,l.y1-pt.y)<1e-6) return i}
    for (let i=ls.length-1;i>=0;i--){const l=ls[i]
      const f=calcPerpFoot(pt.x,pt.y,l.x1,l.y1,l.x2,l.y2,true)
      if (Math.hypot(f.x-pt.x,f.y-pt.y)<0.5) return i}
    return null
  }
  // P (key or ribbon button). Mid-line it squares the NEXT segment off the last one.
  function togglePerp(){
    const next=!pKeyDown
    setPKeyDown(next)
    if (startPoint&&!deferredTangent){
      perpChainRef.current=next
      setPerpSourceLineIdx(next?perpSourceAt(startPoint):null)
    }
  }
  // Find nearest line to cursor within threshold (pixels).
  // Uses SELECT_DIST (generous) so user doesn't need pixel-perfect aim.
  function findNearestLineForPerp(mouse, lines, excludeIdx=null) {
    const threshold = SELECT_DIST * 3 / zoomRef.scale
    let best=null, bestIdx=-1, bestDist=threshold+1
    lines.forEach((l,idx)=>{
      if (idx===excludeIdx) return   // skip source line
      const d=distToInfiniteLine(mouse.x,mouse.y,l.x1,l.y1,l.x2,l.y2)
      if (d<bestDist) { bestDist=d; best=l; bestIdx=idx }
    })
    if (!best) return null
    // Foot clamped to segment so indicator stays on the visible line
    return { line:best, idx:bestIdx, foot:calcPerpFoot(mouse.x,mouse.y,best.x1,best.y1,best.x2,best.y2,true) }
  }
  // Draw the perp indicator — right-angle square + PERP label (no circles, no arc symbols)
  function drawPerpIndicator(ctx, x, y, sc) {
    ctx.save()
    ctx.translate(x,y); ctx.scale(1/sc,1/sc)
    ctx.strokeStyle='#00BCD4'; ctx.lineWidth=2.5; ctx.lineCap='round'
    const s=10
    ctx.beginPath()
    ctx.moveTo(-s, s); ctx.lineTo(-s,-s); ctx.lineTo(s,-s)
    ctx.stroke()
    // Corner square
    ctx.beginPath()
    ctx.moveTo(-s, s-6); ctx.lineTo(-s+6, s-6); ctx.lineTo(-s+6, s)
    ctx.stroke()
    ctx.fillStyle='#00BCD4'; ctx.font='bold 11px monospace'
    ctx.fillText('PERP', s+4, -s+8)
    ctx.restore()
  }

  // Solve for a circle of radius r externally tangent to both circleTanA and circleTanB.
  // Returns {best,candidates} (best = candidate nearest ref) or null if no fit / no radius yet.
  function tanCircleSolution(r, ref) {
    if (!circleTanA||!circleTanB||!(r>0)||!ref) return null
    const candidates=circleCircleIntersect(circleTanA.cx,circleTanA.cy,circleTanA.r+r,circleTanB.cx,circleTanB.cy,circleTanB.r+r)
    if (!candidates.length) return null
    return { best:nearestPt(candidates,ref), candidates }
  }

  // Approximate "what radius does the cursor imply" for the 2-tangent-circle construction.
  // There's no simple closed form (the centre depends on r too), so this averages the radius
  // each target circle would imply if the cursor were the new circle's centre — good enough
  // for a natural grow/shrink feel while the mouse moves, before an exact number is typed.
  function tanCircleGuessRadius(ref) {
    if (!circleTanA||!circleTanB||!ref) return 1
    const rA=Math.hypot(ref.x-circleTanA.cx,ref.y-circleTanA.cy)-circleTanA.r
    const rB=Math.hypot(ref.x-circleTanB.cx,ref.y-circleTanB.cy)-circleTanB.r
    return Math.max(1,(rA+rB)/2)
  }

  // Current radius for the 2-tangent-circle construction: typed value if present, else live mouse guess.
  function tanCircleCurrentRadius(ref) {
    return dimInput ? mmToPx(parseFloat(dimInput)||0) : tanCircleGuessRadius(ref)
  }

  // Apply entity style to canvas context
  function applyEntityStyle(ctx, entity, sc, baseColor, baseLineWidth) {
    const s = entity?.style
    if (s==='construction') {
      ctx.strokeStyle = '#ff9800'
      ctx.lineWidth = Math.min(baseLineWidth, 0.8/sc)
      ctx.setLineDash([])
    } else if (s==='dashed') {
      ctx.strokeStyle = baseColor
      ctx.lineWidth = baseLineWidth
      ctx.setLineDash([8/sc, 4/sc])
    } else if (s==='center') {
      // Chain line for centre lines: long dash, gap, short dash, gap — thin
      ctx.strokeStyle = baseColor
      ctx.lineWidth = Math.min(baseLineWidth, 0.9/sc)
      ctx.setLineDash([14/sc, 3/sc, 3/sc, 3/sc])
    } else {
      ctx.strokeStyle = baseColor
      ctx.lineWidth = baseLineWidth
      ctx.setLineDash([])
    }
  }

  // ── MAIN DRAW ──
  useEffect(()=>{
    const canvas=canvasRef.current;if(!canvas)return
    const ctx=canvas.getContext('2d')
    const {x:vtx,y:vty,scale:sc}=viewTransform

    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,canvas.width,canvas.height)
    ctx.setTransform(sc,0,0,sc,vtx,vty)

    // Page border
    if (pageConfig.showPage){
      const PAPER={A4:[210,297],A3:[297,420],A2:[420,594],A1:[594,841],A0:[841,1189]}
      let [pw,ph]=PAPER[pageConfig.size]||[210,297]
      if (pageConfig.orientation==='landscape')[pw,ph]=[ph,pw]
      const m=pageConfig.margin
      const pwPx=mmToPx(pw),phPx=mmToPx(ph)
      // Page centred on origin
      const px0=-pwPx/2,py0=-phPx/2
      ctx.save()
      ctx.fillStyle='rgba(255,255,255,0.03)'
      ctx.fillRect(px0,py0,pwPx,phPx)
      ctx.strokeStyle='rgba(100,149,237,0.4)';ctx.lineWidth=1/sc;ctx.setLineDash([4/sc,2/sc])
      ctx.strokeRect(px0,py0,pwPx,phPx)
      ctx.setLineDash([])
      // Margin box
      ctx.strokeStyle='rgba(100,149,237,0.2)';ctx.lineWidth=0.5/sc;ctx.setLineDash([2/sc,2/sc])
      ctx.strokeRect(px0+mmToPx(m),py0+mmToPx(m),mmToPx(pw-m*2),mmToPx(ph-m*2))
      ctx.setLineDash([])
      // Size label
      ctx.save();ctx.scale(1/sc,1/sc);ctx.fillStyle='rgba(100,149,237,0.5)';ctx.font='11px monospace'
      ctx.fillText(`${pageConfig.size} ${pageConfig.orientation==='landscape'?'⟵':'↑'}  ${pw}×${ph}mm`,
        (px0+4/sc)*sc/1,(py0+14/sc)*sc/1)
      ctx.restore()
      ctx.restore()
    }

    // Grid dots — drawn in world space, no transform switching
    if (gridVisible){
      const gPx=mmToPx(gridSizeMm)
      const screenGap=gPx*sc
      let drawGPx=gPx
      if (screenGap<8) drawGPx=gPx*Math.ceil(8/screenGap)
      const wx0=(-vtx)/sc, wy0=(-vty)/sc
      const wx1=wx0+canvasSize.w/sc, wy1=wy0+canvasSize.h/sc
      const startX=Math.floor(wx0/drawGPx)*drawGPx
      const startY=Math.floor(wy0/drawGPx)*drawGPx
      const dotHalf=0.6/sc  // smaller, subtle dots
      ctx.fillStyle='rgba(60,100,220,0.35)'
      for (let gx=startX;gx<=wx1+drawGPx;gx+=drawGPx){
        for (let gy=startY;gy<=wy1+drawGPx;gy+=drawGPx){
          ctx.fillRect(gx-dotHalf,gy-dotHalf,dotHalf*2,dotHalf*2)
        }
      }
    }

    // Use live-transformed geometry during select handle drag
    // Offset CHAIN: light up every piece of the outline under the mouse / picked.
    const offChainSel=tool==='offset'?offsetChainOf(offsetEntity):null
    const offChainHov=tool==='offset'&&!offsetEntity?offsetChainOf(offsetHover):null
    const inOffChain=(ch,kind,idx)=>!!ch&&ch.items.some(p=>p.kind===kind&&p.idx===idx)
    const drawLines   = selectLiveGeom?.lines   || lines
    const drawCircles = selectLiveGeom?.circles || circles
    const drawArcs    = selectLiveGeom?.arcs    || arcs
    const drawSplines = selectLiveGeom?.splines || splines

    drawLines.forEach((line,idx)=>{
      const isDelTarget=deletePreview?.kind==='line'&&deletePreview.idx===idx
      const isOffSel=(offsetEntity?.kind==='line'&&offsetEntity.idx===idx)||inOffChain(offChainSel,'line',idx)
      const isOffHov=((offsetHover?.kind==='line'&&offsetHover.idx===idx)||inOffChain(offChainHov,'line',idx))&&!isOffSel
      const isMirSel=mirrorSel.some(e=>e.kind==='line'&&e.idx===idx)
      const isMirHov=mirrorHover?.kind==='line'&&mirrorHover.idx===idx&&!isMirSel
      const isMCSel=moveCopySel.some(e=>e.kind==='line'&&e.idx===idx)
      const isMCHov=moveCopyHover?.kind==='line'&&moveCopyHover.idx===idx&&!isMCSel
      const isRCSel=rotateCopySel.some(e=>e.kind==='line'&&e.idx===idx)
      const isRCHov=rotateCopyHover?.kind==='line'&&rotateCopyHover.idx===idx&&!isRCSel
      const isRzSel=resizeSel.some(e=>e.kind==='line'&&e.idx===idx)
      const isRzHov=resizeHover?.kind==='line'&&resizeHover.idx===idx&&!isRzSel
      const isFiSel=filletSel.some(e=>(e.kind==='line'||e.kind==='chain')&&e.idx===idx)
      const isFiHov=filletHover?.kind==='line'&&filletHover.idx===idx&&!isFiSel
      const color=isDelTarget?'#F44336':isOffSel||isMirSel||isMCSel||isRCSel||isRzSel||isFiSel?'#FF9800':isOffHov||isMirHov||isMCHov||isRCHov||isRzHov||isFiHov?'#FFD600':'#222'
      const baseLW=(isDelTarget||isOffSel||isMirSel||isMCSel||isRCSel||isRzSel||isFiSel?3:isOffHov||isMirHov||isMCHov||isRCHov||isRzHov||isFiHov?2:1.5)/sc
      applyEntityStyle(ctx,line,sc,color,baseLW)
      ctx.beginPath();ctx.moveTo(line.x1,line.y1);ctx.lineTo(line.x2,line.y2);ctx.stroke();ctx.setLineDash([])
      // No end dots on lettering (strokeFont text) or centre lines — they'd blot them out
      if (!line.text&&line.style!=='center') [{x:line.x1,y:line.y1},{x:line.x2,y:line.y2}].forEach(p=>{
        ctx.beginPath();ctx.arc(p.x,p.y,2/sc,0,Math.PI*2);ctx.fillStyle=color;ctx.fill()
      })
    })

    drawCircles.forEach((c,idx)=>{
      const isDelTarget=deletePreview?.kind==='circle'&&deletePreview.idx===idx
      const isMirSel=mirrorSel.some(e=>e.kind==='circle'&&e.idx===idx)
      const isMirHov=mirrorHover?.kind==='circle'&&mirrorHover.idx===idx&&!isMirSel
      const isMCSel=moveCopySel.some(e=>e.kind==='circle'&&e.idx===idx)
      const isMCHov=moveCopyHover?.kind==='circle'&&moveCopyHover.idx===idx&&!isMCSel
      const isRCSel=rotateCopySel.some(e=>e.kind==='circle'&&e.idx===idx)
      const isRCHov=rotateCopyHover?.kind==='circle'&&rotateCopyHover.idx===idx&&!isRCSel
      const isRzSel=resizeSel.some(e=>e.kind==='circle'&&e.idx===idx)
      const isRzHov=resizeHover?.kind==='circle'&&resizeHover.idx===idx&&!isRzSel
      const isTanSel=(circleTanA&&circleTanA.circleIdx===idx)||(circleTanB&&circleTanB.circleIdx===idx)
      ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2)
      const cColor=isDelTarget?'#F44336':isMirSel||isMCSel||isRCSel||isRzSel||isTanSel?'#FF9800':isMirHov||isMCHov||isRCHov||isRzHov?'#FFD600':'#222'
      const cLW=(isDelTarget||isMirSel||isMCSel||isRCSel||isRzSel||isTanSel?3:isMirHov||isMCHov||isRCHov||isRzHov?2:1.5)/sc
      applyEntityStyle(ctx,c,sc,cColor,cLW);ctx.stroke();ctx.setLineDash([])
      ctx.beginPath();ctx.arc(c.cx,c.cy,2/sc,0,Math.PI*2)
      ctx.fillStyle=isDelTarget?'#F44336':isMirSel||isMCSel||isRCSel||isRzSel||isTanSel?'#FF9800':isMirHov||isMCHov||isRCHov||isRzHov?'#FFD600':'#222';ctx.fill()
    })

    drawArcs.forEach((arc,idx)=>{
      const isDelTarget=deletePreview?.kind==='arc'&&deletePreview.idx===idx
      const isOffSel=(offsetEntity?.kind==='arc'&&offsetEntity.idx===idx)||inOffChain(offChainSel,'arc',idx)
      const isOffHov=((offsetHover?.kind==='arc'&&offsetHover.idx===idx)||inOffChain(offChainHov,'arc',idx))&&!isOffSel
      const isMirSel=mirrorSel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isMirHov=mirrorHover?.kind==='arc'&&mirrorHover.idx===idx&&!isMirSel
      const isMCSel=moveCopySel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isMCHov=moveCopyHover?.kind==='arc'&&moveCopyHover.idx===idx&&!isMCSel
      const isRCSel=rotateCopySel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isRCHov=rotateCopyHover?.kind==='arc'&&rotateCopyHover.idx===idx&&!isRCSel
      const isRzSel=resizeSel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isRzHov=resizeHover?.kind==='arc'&&resizeHover.idx===idx&&!isRzSel
      const isFiSel=filletSel.some(e=>e.kind==='arc'&&e.idx===idx)
      const isFiHov=(tool==='fillet'||tool==='corner')&&filletHover?.kind==='arc'&&filletHover.idx===idx&&!isFiSel
      const color=isDelTarget?'#F44336':isOffSel||isMirSel||isMCSel||isRCSel||isRzSel||isFiSel?'#FF9800':isOffHov||isMirHov||isMCHov||isRCHov||isRzHov||isFiHov?'#FFD600':'#222'
      // End = start + sweep within (0, 2π]: an angle stored a turn off would otherwise draw a full circle
      ctx.beginPath();ctx.arc(arc.cx,arc.cy,arc.r,arc.startAngle,arc.startAngle+(norm2pi(arc.endAngle-arc.startAngle)||2*Math.PI),false)
      const aLW=(isDelTarget||isOffSel||isMirSel||isMCSel||isRCSel||isRzSel?3:isOffHov||isMirHov||isMCHov||isRCHov||isRzHov?2:1.5)/sc
      applyEntityStyle(ctx,arc,sc,color,aLW);ctx.stroke();ctx.setLineDash([])
      ;[arc.startAngle,arc.endAngle].forEach(a=>{
        ctx.beginPath();ctx.arc(arc.cx+arc.r*Math.cos(a),arc.cy+arc.r*Math.sin(a),3/sc,0,Math.PI*2)
        ctx.fillStyle=color;ctx.fill()
      })
    })

    // Draw committed splines
    drawSplines.forEach((sp,idx)=>{
      if (sp.points.length<2) return
      const isDelTarget=deletePreview?.kind==='spline'&&deletePreview.idx===idx
      const isMirSel=mirrorSel.some(e=>e.kind==='spline'&&e.idx===idx)
      const isMirHov=mirrorHover?.kind==='spline'&&mirrorHover.idx===idx&&!isMirSel
      const isMCSel=moveCopySel.some(e=>e.kind==='spline'&&e.idx===idx)
      const isMCHov=moveCopyHover?.kind==='spline'&&moveCopyHover.idx===idx&&!isMCSel
      const isRCSel=rotateCopySel.some(e=>e.kind==='spline'&&e.idx===idx)
      const isRCHov=rotateCopyHover?.kind==='spline'&&rotateCopyHover.idx===idx&&!isRCSel
      const isRzSel=resizeSel.some(e=>e.kind==='spline'&&e.idx===idx)
      const isRzHov=resizeHover?.kind==='spline'&&resizeHover.idx===idx&&!isRzSel
      const isOffSel=offsetEntity?.kind==='spline'&&offsetEntity.idx===idx
      const isOffHov=offsetHover?.kind==='spline'&&offsetHover.idx===idx&&!isOffSel
      const color=isDelTarget?'#F44336':isMirSel||isMCSel||isRCSel||isRzSel||isOffSel?'#FF9800':isMirHov||isMCHov||isRCHov||isRzHov||isOffHov?'#FFD600':'#222'
      const lw=(isDelTarget||isMirSel||isMCSel||isRCSel||isRzSel||isOffSel?3:isMirHov||isMCHov||isRCHov||isRzHov||isOffHov?2:1.5)/sc
      // Polyline (text/trimmed) splines use points directly — no Catmull-Rom resampling
      const sampled=sp.polyline ? sp.points : sampleSpline(sp.points,sp.closed,16)
      ctx.beginPath()
      ctx.moveTo(sampled[0].x,sampled[0].y)
      sampled.slice(1).forEach(p=>ctx.lineTo(p.x,p.y))
      applyEntityStyle(ctx,sp,sc,color,lw);ctx.stroke();ctx.setLineDash([])
      // Polyline splines (text): no dots — they have hundreds of points
      // Smooth splines: show control point dots
      if (!sp.polyline){
        sp.points.forEach(p=>{
          ctx.beginPath();ctx.arc(p.x,p.y,2/sc,0,Math.PI*2)
          ctx.fillStyle=color==='#222'?'#888':color;ctx.fill()
        })
      }
    })

    // Draw in-progress spline
    if (tool==='spline'&&splinePoints.length>0&&mousePos){
      const previewPts=[...splinePoints,mousePos]
      const showClosed=splineClosed&&previewPts.length>=3
      const sampled=previewPts.length>=2?sampleSpline(previewPts,showClosed,16):previewPts
      ctx.save()
      ctx.strokeStyle='#ff9800';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      ctx.beginPath()
      ctx.moveTo(sampled[0].x,sampled[0].y)
      sampled.slice(1).forEach(p=>ctx.lineTo(p.x,p.y))
      ctx.stroke();ctx.setLineDash([])
      // Placed control points
      splinePoints.forEach((p,i)=>{
        ctx.save();ctx.translate(p.x,p.y);ctx.scale(1/sc,1/sc)
        ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2)
        ctx.fillStyle=i===0?'#f97316':'#ff9800';ctx.fill()
        ctx.restore()
      })
      // Snap indicator for current mouse — include splines so we snap to existing curves
      const geo=getGeoSnap(mousePos,lines,circles,arcs,splinePoints[splinePoints.length-1],false,splines,intersectionPts)
      if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
      // Closed badge
      if (showClosed){
        ctx.save();ctx.translate(splinePoints[0].x,splinePoints[0].y);ctx.scale(1/sc,1/sc)
        ctx.beginPath();ctx.arc(0,0,6,0,Math.PI*2)
        ctx.strokeStyle='#ff9800';ctx.lineWidth=2;ctx.stroke()
        ctx.restore()
      }
      ctx.restore()
    } else if (tool==='spline'&&splinePoints.length>0){
      // No mouse pos yet — draw placed points
      splinePoints.forEach((p,i)=>{
        ctx.save();ctx.translate(p.x,p.y);ctx.scale(1/sc,1/sc)
        ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2)
        ctx.fillStyle=i===0?'#f97316':'#ff9800';ctx.fill()
        ctx.restore()
      })
    }

    // Trim highlight
    if (tool==='trim'&&trimPreview){
      ctx.save()
      if (trimPreview.deletewhole){
        // Full entity — highlight red, signal delete
        ctx.strokeStyle='#F44336';ctx.lineWidth=3/sc
        if (trimPreview.kind==='line'){const l=lines[trimPreview.idx];if(l){ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()}}
        else if (trimPreview.kind==='circle'){const c=circles[trimPreview.idx];if(c){ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2);ctx.stroke()}}
        else if (trimPreview.kind==='arc'){const a=arcs[trimPreview.idx];if(a){ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke()}}
        else if (trimPreview.kind==='spline'){const sp=splines[trimPreview.idx];if(sp?.points.length>=2){const s2=sp.polyline?sp.points:sampleSpline(sp.points,sp.closed,16);ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y);s2.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()}}
        drawLabel(ctx,'click to delete',mousePos.x,mousePos.y-20/sc,'#F44336',sc)
      } else {
        ctx.strokeStyle='#FF5722';ctx.lineWidth=5/sc
        if (trimPreview.kind==='line'){
          ctx.beginPath();ctx.moveTo(trimPreview.hx1,trimPreview.hy1);ctx.lineTo(trimPreview.hx2,trimPreview.hy2);ctx.stroke()
        } else if (trimPreview.kind==='spline'){
          if (trimPreview.highlightPts&&trimPreview.highlightPts.length>=2){
            ctx.beginPath();ctx.moveTo(trimPreview.highlightPts[0].x,trimPreview.highlightPts[0].y)
            trimPreview.highlightPts.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()
          } else {
            const sp=splines[trimPreview.idx]
            if (sp?.points.length>=2){
              const s2=sp.polyline?sp.points:sampleSpline(sp.points,sp.closed,16)
              ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y);s2.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()
            }
          }
        } else {
          ctx.setLineDash([5/sc,3/sc]);ctx.beginPath();ctx.arc(trimPreview.cx,trimPreview.cy,trimPreview.r,trimPreview.arcStart,trimPreview.arcEnd,false);ctx.stroke();ctx.setLineDash([])
        }
      }
      ctx.restore()
    }

    // Extend preview — dashed extension line in cyan, endpoint dot at boundary
    if (tool==='extend'&&extendPreview){
      ctx.save()
      ctx.strokeStyle='#00BCD4';ctx.lineWidth=2/sc;ctx.setLineDash([6/sc,3/sc])
      ctx.beginPath()
      if (extendPreview.extArc){ const xa=extendPreview.extArc; ctx.arc(xa.cx,xa.cy,xa.r,xa.startAngle,xa.startAngle+norm2pi(xa.endAngle-xa.startAngle),false) }
      else { ctx.moveTo(extendPreview.extStart.x,extendPreview.extStart.y);ctx.lineTo(extendPreview.extEnd.x,extendPreview.extEnd.y) }
      ctx.stroke()
      ctx.setLineDash([])
      ctx.translate(extendPreview.extEnd.x,extendPreview.extEnd.y);ctx.scale(1/sc,1/sc)
      ctx.beginPath();ctx.arc(0,0,5,0,Math.PI*2);ctx.fillStyle='#00BCD4';ctx.fill()
      ctx.restore()
    }

    // Offset preview
    if (tool==='offset'&&offsetPreview&&mousePos){
      ctx.save();ctx.strokeStyle='#4CAF50';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      const p=offsetPreview
      if (p.kind==='line'){ctx.beginPath();ctx.moveTo(p.x1,p.y1);ctx.lineTo(p.x2,p.y2);ctx.stroke()}
      else if (p.kind==='circle'){ctx.beginPath();ctx.arc(p.cx,p.cy,p.r,0,Math.PI*2);ctx.stroke()}
      else if (p.kind==='arc'){ctx.beginPath();ctx.arc(p.cx,p.cy,p.r,p.startAngle,p.endAngle,false);ctx.stroke()}
      else if (p.kind==='spline'&&p.points?.length>=2){
        const s2=p.polyline?p.points:sampleSpline(p.points,p.closed,16)
        ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y);s2.slice(1).forEach(pt=>ctx.lineTo(pt.x,pt.y));ctx.stroke()
      }
      else if (p.kind==='chain'&&!p.error){p.lines.forEach(l=>{ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()});p.arcs.forEach(a=>{ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke()})}
      ctx.setLineDash([]);ctx.restore()
      const distMm=offsetDistInput?parseFloat(offsetDistInput)||0:(offsetEntity&&mousePos?pxToMm(offsetLiveDistPx(mousePos)):0)
      drawLabel(ctx,(p.error?'Too far — the shape folds over':(offsetDistInput?'🔒 ':'')+distMm.toFixed(1)+' mm · click to place'),mousePos.x,mousePos.y-24/sc,'#4CAF50',sc)
    }

    // Mirror axis + preview
    if (tool==='mirror'&&mirrorAccepted&&mirrorP1&&mousePos){
      ctx.save()
      const hSnap=getGeoSnap(mousePos,lines,circles,arcs,mirrorP1,false,splines,intersectionPts)
      let endPt,snapType=null,angleSnap=null,tracks=[]
      if (hSnap&&hSnap.type!=='tan'&&hSnap.type!=='oncircle'){
        endPt={x:hSnap.x,y:hSnap.y};snapType=hSnap.type;angleSnap=checkAngle(mirrorP1,hSnap)
      } else {
        const{snapped,tracks:tr}=applyTracking(mousePos,trackedPts)
        tracks=tr
        const angled=getAngleSnap(mirrorP1,snapped)
        endPt={x:angled.x,y:angled.y};angleSnap=angled.angleSnap
      }
      if (tracks.length) drawTracks(ctx,tracks,trackedPts,sc)
      ctx.strokeStyle='#9C27B0';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      ctx.beginPath();ctx.moveTo(mirrorP1.x,mirrorP1.y);ctx.lineTo(endPt.x,endPt.y);ctx.stroke()
      ctx.setLineDash([])
      ctx.save();ctx.translate(mirrorP1.x,mirrorP1.y);ctx.scale(1/sc,1/sc)
      ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#9C27B0';ctx.fill()
      ctx.restore()
      if (angleSnap&&!snapType) drawHVIndicator(ctx,endPt.x,endPt.y,angleSnap,false,sc)
      if (angleSnap&&snapType)  drawHVIndicator(ctx,endPt.x,endPt.y,angleSnap,true,sc)
      if (snapType) drawLineIndicator(ctx,endPt.x,endPt.y,snapType,sc)
      ctx.restore()
      if (mirrorPreview){
        ctx.save();ctx.strokeStyle='#CE93D8';ctx.lineWidth=1.5/sc;ctx.setLineDash([4/sc,3/sc])
        mirrorPreview.newLines.forEach(l=>{if(l.style==='dashed')ctx.setLineDash([8/sc,4/sc]);ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke();ctx.setLineDash([])})
        mirrorPreview.newCircles.forEach(c=>{if(c.style==='dashed')ctx.setLineDash([8/sc,4/sc]);ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2);ctx.stroke();ctx.setLineDash([])})
        mirrorPreview.newArcs.forEach(a=>{if(a.style==='dashed')ctx.setLineDash([8/sc,4/sc]);ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke();ctx.setLineDash([])})
        ;(mirrorPreview.newSplines||[]).forEach(sp=>{
          if(sp.points.length<2)return
          const s2=sp.polyline?sp.points:sampleSpline(sp.points,sp.closed,16)
          ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y)
          s2.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()
        })
        ctx.setLineDash([]);ctx.restore()
      }
    }

    // Mirror first-point snap indicator (before mirrorP1 is set)
    if (tool==='mirror'&&mirrorAccepted&&!mirrorP1&&mousePos){
      const geo=getGeoSnap(mousePos,lines,circles,arcs,null,false,splines,intersectionPts)
      const{tracks}=applyTracking(mousePos,trackedPts)
      if (tracks.length) drawTracks(ctx,tracks,trackedPts,sc)
      if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
    }

    // Move/Copy preview
    if (tool==='movecopy'&&moveCopyAccepted&&startPoint&&mousePos){
      const end=computeEnd(startPoint,mousePos,trackedPts)
      const dx=end.x-startPoint.x,dy=end.y-startPoint.y
      const dist=Math.hypot(dx,dy)
      const count=Math.max(1,parseInt(moveCopyCountInput)||1)
      const previewColor=moveCopyMode==='copy'?'#2196F3':'#4CAF50'
      ctx.save()
      ctx.strokeStyle='#88888866';ctx.lineWidth=1/sc;ctx.setLineDash([4/sc,4/sc])
      ctx.beginPath();ctx.moveTo(startPoint.x,startPoint.y);ctx.lineTo(end.x,end.y);ctx.stroke()
      ctx.setLineDash([])
      ctx.translate(startPoint.x,startPoint.y);ctx.scale(1/sc,1/sc)
      ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#888';ctx.fill()
      ctx.restore()
      if (end.tracks?.length) drawTracks(ctx,end.tracks,trackedPts,sc)
      if (end.angleSnap&&!end.snapType) drawHVIndicator(ctx,end.x,end.y,end.angleSnap,false,sc)
      if (end.angleSnap&&end.snapType)  drawHVIndicator(ctx,end.x,end.y,end.angleSnap,true,sc)
      if (end.snapType) drawLineIndicator(ctx,end.x,end.y,end.snapType,sc)
      const midX=(startPoint.x+end.x)/2,midY=(startPoint.y+end.y)/2
      drawLabel(ctx,(dimLocked?'🔒 ':'')+(dimInput||pxToMm(dist).toFixed(1))+' mm',midX,midY-2/sc,dimLocked?'#FF9800':focusField==='dim'?'#1565C0':'#2196F3',sc)
      drawLabel(ctx,(angleLocked?'🔒 ':'')+(angleInput||computeLiveAngle(startPoint,end).toFixed(1))+'°',midX,midY+22/sc,angleLocked?'#FF9800':focusField==='angle'?'#6A1B9A':'#9C27B0',sc)
      ctx.save()
      ctx.strokeStyle=previewColor;ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      for (let i=1;i<=count;i++){
        const tdx=dx*i,tdy=dy*i
        moveCopySel.forEach(e=>{
          if (e.kind==='line'){const l=lines[e.idx];if(l.style==='dashed')ctx.setLineDash([8/sc,4/sc]);ctx.beginPath();ctx.moveTo(l.x1+tdx,l.y1+tdy);ctx.lineTo(l.x2+tdx,l.y2+tdy);ctx.stroke();ctx.setLineDash([])}
          if (e.kind==='circle'){const c=circles[e.idx];if(c.style==='dashed')ctx.setLineDash([8/sc,4/sc]);ctx.beginPath();ctx.arc(c.cx+tdx,c.cy+tdy,c.r,0,Math.PI*2);ctx.stroke();ctx.setLineDash([])}
          if (e.kind==='arc'){const a=arcs[e.idx];if(a.style==='dashed')ctx.setLineDash([8/sc,4/sc]);ctx.beginPath();ctx.arc(a.cx+tdx,a.cy+tdy,a.r,a.startAngle,a.endAngle,false);ctx.stroke();ctx.setLineDash([])}
          if (e.kind==='spline'){
            const sp=splines[e.idx];if(!sp)return
            const pts=sp.points.map(p=>({x:p.x+tdx,y:p.y+tdy}))
            const s2=sp.polyline?pts:sampleSpline(pts,sp.closed,16)
            ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y)
            s2.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()
          }
        })
      }
      ctx.setLineDash([]);ctx.restore()
    }

    // Rotate/Copy preview
    if (tool==='rotatecopy'&&rotateCopyAccepted&&startPoint&&mousePos){
      const dx=mousePos.x-startPoint.x,dy=mousePos.y-startPoint.y
      let displayDeg=angleLocked?(parseFloat(angleInput)||0):(Math.atan2(dy,dx)*180/Math.PI)
      if (!angleLocked&&displayDeg<0) displayDeg+=360
      const rotRad=displayDeg*Math.PI/180
      const count=Math.max(1,parseInt(rotateCopyCountInput)||1)
      const previewColor=rotateCopyMode==='copy'?'#2196F3':'#4CAF50'
      ctx.save()
      ctx.translate(startPoint.x,startPoint.y);ctx.scale(1/sc,1/sc)
      ctx.strokeStyle='#888';ctx.lineWidth=1.5
      ctx.beginPath();ctx.arc(0,0,7,0,Math.PI*2);ctx.stroke()
      ctx.beginPath();ctx.moveTo(-10,0);ctx.lineTo(10,0);ctx.moveTo(0,-10);ctx.lineTo(0,10);ctx.stroke()
      ctx.restore()
      ctx.save()
      ctx.strokeStyle='#88888866';ctx.lineWidth=1/sc;ctx.setLineDash([4/sc,4/sc])
      ctx.beginPath();ctx.moveTo(startPoint.x,startPoint.y);ctx.lineTo(mousePos.x,mousePos.y);ctx.stroke()
      ctx.setLineDash([]);ctx.restore()
      drawLabel(ctx,(angleLocked?'🔒 ':'')+(angleInput||displayDeg.toFixed(1))+'°',mousePos.x,mousePos.y-14/sc,angleLocked?'#FF9800':'#9C27B0',sc)
      ctx.save()
      ctx.strokeStyle=previewColor;ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
      for (let i=1;i<=count;i++){
        const rad=rotRad*i
        rotateCopySel.forEach(e=>{
          if (e.kind==='line'){const l=lines[e.idx];const p1=rotatePoint(l.x1,l.y1,startPoint.x,startPoint.y,rad);const p2=rotatePoint(l.x2,l.y2,startPoint.x,startPoint.y,rad);ctx.beginPath();ctx.moveTo(p1.x,p1.y);ctx.lineTo(p2.x,p2.y);ctx.stroke()}
          if (e.kind==='circle'){const c=circles[e.idx];const cp=rotatePoint(c.cx,c.cy,startPoint.x,startPoint.y,rad);ctx.beginPath();ctx.arc(cp.x,cp.y,c.r,0,Math.PI*2);ctx.stroke()}
          if (e.kind==='arc'){const a=arcs[e.idx];const cp=rotatePoint(a.cx,a.cy,startPoint.x,startPoint.y,rad);ctx.beginPath();ctx.arc(cp.x,cp.y,a.r,a.startAngle+rad,a.endAngle+rad,false);ctx.stroke()}
          if (e.kind==='spline'){
            const sp=splines[e.idx];if(!sp)return
            const pts=sp.points.map(p=>rotatePoint(p.x,p.y,startPoint.x,startPoint.y,rad))
            const s2=sp.polyline?pts:sampleSpline(pts,sp.closed,16)
            ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y)
            s2.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()
          }
        })
      }
      ctx.setLineDash([]);ctx.restore()
    }

    // Resize preview — ghost geometry scaled around mouse as potential anchor
    if (tool==='resize'&&resizeAccepted&&mousePos&&resizeSel.length){
      const s=parseFloat(resizeScaleInput)
      if (s>0){
        const geo=getGeoSnap(mousePos,lines,circles,arcs,null,false,splines,intersectionPts)
        const{snapped,tracks}=applyTracking(mousePos,trackedPts)
        if (!geo&&tracks.length) drawTracks(ctx,tracks,trackedPts,sc)
        const anchor=geo?{x:geo.x,y:geo.y}:snapped
        const preview=buildScaled(resizeSel,lines,circles,arcs,splines,anchor.x,anchor.y,s)
        ctx.save();ctx.strokeStyle='#FF9800';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc])
        preview.newLines.forEach(l=>{if(l.style==='dashed')ctx.setLineDash([8/sc,4/sc]);ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke();ctx.setLineDash([])})
        preview.newCircles.forEach(c=>{if(c.style==='dashed')ctx.setLineDash([8/sc,4/sc]);ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2);ctx.stroke();ctx.setLineDash([])})
        preview.newArcs.forEach(a=>{if(a.style==='dashed')ctx.setLineDash([8/sc,4/sc]);ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke();ctx.setLineDash([])})
        ;(preview.newSplines||[]).forEach(sp=>{if(sp.points.length<2)return;const s2=sp.polyline?sp.points:sampleSpline(sp.points,sp.closed,16);ctx.beginPath();ctx.moveTo(s2[0].x,s2[0].y);s2.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.stroke()})
        ctx.setLineDash([]);ctx.restore()
        // Anchor marker
        ctx.save();ctx.translate(anchor.x,anchor.y);ctx.scale(1/sc,1/sc)
        ctx.strokeStyle='#FF9800';ctx.lineWidth=1.5
        ctx.beginPath();ctx.arc(0,0,5,0,Math.PI*2);ctx.stroke()
        ctx.beginPath();ctx.moveTo(-8,0);ctx.lineTo(8,0);ctx.moveTo(0,-8);ctx.lineTo(0,8);ctx.stroke()
        ctx.restore()
        if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
        drawLabel(ctx,(resizeScaleInput||'—')+'×',anchor.x,anchor.y-18/sc,'#FF9800',sc)
      }
    }

    // Draw committed dimensions — the shared primitives (dimGeometry.js), the
    // same ones the PDF and DXF exports draw.
    const drawDimPrims=(pr,color,lw)=>{
      ctx.save();ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=lw;ctx.setLineDash([])
      ctx.beginPath()
      pr.lines.forEach(l=>{ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2)})
      pr.arcs.forEach(a=>{ctx.moveTo(a.cx+a.r*Math.cos(a.start),a.cy+a.r*Math.sin(a.start));ctx.arc(a.cx,a.cy,a.r,a.start,a.end,false)})
      ctx.stroke()
      pr.arrows.forEach(t=>{ctx.beginPath();ctx.moveTo(t[0][0],t[0][1]);ctx.lineTo(t[1][0],t[1][1]);ctx.lineTo(t[2][0],t[2][1]);ctx.closePath();ctx.fill()})
      ctx.restore()
    }
    dims.forEach((dim,di)=>{
      const isDelTarget=deletePreview?.kind==='dim'&&deletePreview.idx===di
      const isSel=selection.some(s=>s.kind==='dim'&&s.idx===di)
      const isHov=tool==='select'&&selectHover?.kind==='dim'&&selectHover.idx===di
      const color=isDelTarget?'#F44336':isSel?'#1E88E5':isHov?'#64B5F6':'#222'
      drawDimPrims(dimPrimitives(dim,dimStyle),color,(isDelTarget||isSel?1.6:0.8)/sc)
    })

    // Dim tool: highlight the line(s) picked / hovered for an angle dimension
    if (tool==='dim'&&dimMode==='angle'){
      ctx.save();ctx.strokeStyle='#E91E63';ctx.lineWidth=3/sc;ctx.setLineDash([])
      ;[...dimAngleLines,...(dimLineHover!=null&&!dimAngleLines.includes(dimLineHover)?[dimLineHover]:[])].forEach(i=>{
        const l=lines[i];if(!l)return
        ctx.globalAlpha=dimAngleLines.includes(i)?0.9:0.45
        ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()
      })
      ctx.restore()
    }

    // Trace tool: the picture (faint) and its traced outline where a click would put them.
    if (tool==='trace'&&mousePos&&traceImg){
      const wpx=mmToPx(parseFloat(traceWidthMm)||0)
      if (wpx>0){
        const hpx=wpx*traceImg.h/traceImg.w
        ctx.save();ctx.globalAlpha=0.22
        ctx.drawImage(traceImg.img,mousePos.x-wpx/2,mousePos.y-hpx/2,wpx,hpx)
        ctx.restore()
        const ls=traceLinesAt(mousePos)
        if (ls){
          ctx.save();ctx.strokeStyle='rgba(34,197,94,0.9)';ctx.lineWidth=1.2/sc;ctx.beginPath()
          for (const l of ls){ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2)}
          ctx.stroke();ctx.restore()
        }
      }
    }
    // Text tool: a faint copy of the words where a click would put them.
    if (tool==='text'&&mousePos){
      const sp=textSplinesAt(mousePos)
      if (sp){
        ctx.save()
        ctx.strokeStyle='rgba(255,152,0,0.75)';ctx.fillStyle='rgba(255,152,0,0.12)';ctx.lineWidth=1.2/sc
        ctx.beginPath()
        for (const c of sp){c.points.forEach((q,i)=>i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y));if(c.closed)ctx.closePath()}
        ctx.fill('evenodd');ctx.stroke()
        ctx.restore()
      }
    }
    // Draw dim tool preview
    if (tool==='dim'&&dimToolPreview&&mousePos){
      drawDimPrims(dimPrimitives(dimToolPreview,dimStyle),'#E91E63',1/sc)
      ctx.save();ctx.fillStyle='#E91E63'
      dimToolPts.forEach(p=>{ctx.beginPath();ctx.arc(p.x,p.y,4/sc,0,Math.PI*2);ctx.fill()})
      ctx.restore()
    }

    // Join tool draw
    if (tool==='join'&&mousePos){
      ctx.save()
      // Draw hover endpoint highlight
      const hov=joinFirstPt||joinHover
      if (hov){
        const isFirst=!!joinFirstPt
        ctx.beginPath();ctx.arc(hov.x,hov.y,8/sc,0,Math.PI*2)
        ctx.strokeStyle=isFirst?'#FF9800':'#26C6DA';ctx.lineWidth=2/sc;ctx.stroke()
        ctx.beginPath();ctx.arc(hov.x,hov.y,3/sc,0,Math.PI*2)
        ctx.fillStyle=isFirst?'#FF9800':'#26C6DA';ctx.fill()
      }
      // Draw rubber-band line from first point to mouse
      if (joinFirstPt){
        const snap=getGeoSnap(mousePos,lines,circles,arcs,{x:joinFirstPt.x,y:joinFirstPt.y},false,splines,intersectionPts)
        const snapPt=snap||mousePos
        ctx.beginPath();ctx.moveTo(joinFirstPt.x,joinFirstPt.y)
        ctx.lineTo(snapPt.x,snapPt.y)
        ctx.strokeStyle='#FF980066';ctx.lineWidth=1/sc;ctx.setLineDash([6/sc,3/sc]);ctx.stroke()
        ctx.setLineDash([])
        if (snap) drawLineIndicator(ctx,snap.x,snap.y,snap.type,sc)
        // Also highlight hover endpoint on second click target
        if (joinHover&&joinHover!==joinFirstPt){
          ctx.beginPath();ctx.arc(joinHover.x,joinHover.y,8/sc,0,Math.PI*2)
          ctx.strokeStyle='#26C6DA';ctx.lineWidth=2/sc;ctx.stroke()
        }
      }
      ctx.restore()
    }

    // Select tool — bounding box, handles, hover highlight, dimension info
    if (tool==='select'){
      const curLines   = selectLiveGeom?.lines   || lines
      const curCircles = selectLiveGeom?.circles || circles
      const curArcs    = selectLiveGeom?.arcs    || arcs
      const curSplines = selectLiveGeom?.splines || splines

      // Draggable corner under the cursor (white square)
      if (cornerHover&&!cornerDragRef.current?.moved){
        const q=6/sc
        ctx.save()
        ctx.fillStyle='#ffffff';ctx.strokeStyle='#1565C0';ctx.lineWidth=2/sc
        ctx.fillRect(cornerHover.pt.x-q/2,cornerHover.pt.y-q/2,q,q)
        ctx.strokeRect(cornerHover.pt.x-q/2,cornerHover.pt.y-q/2,q,q)
        ctx.restore()
      }

      // Highlight hovered entity
      if (selectHover&&!selection.some(s=>s.kind===selectHover.kind&&s.idx===selectHover.idx)){
        ctx.save();ctx.strokeStyle='#64B5F6';ctx.lineWidth=2/sc
        if (selectHover.kind==='line'){const l=lines[selectHover.idx];if(l){ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()}}
        if (selectHover.kind==='circle'){const c=circles[selectHover.idx];if(c){ctx.beginPath();ctx.arc(c.cx,c.cy,c.r,0,Math.PI*2);ctx.stroke()}}
        if (selectHover.kind==='arc'){const a=arcs[selectHover.idx];if(a){ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false);ctx.stroke()}}
        ctx.restore()
      }

      // Bounding box and handles for selection
      if (selection.length>0){
        const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)
        if (bbox){
          ctx.save()
          // Dashed bounding box
          ctx.strokeStyle='#2196F3';ctx.lineWidth=1/sc;ctx.setLineDash([6/sc,3/sc])
          ctx.strokeRect(bbox.x1,bbox.y1,bbox.w,bbox.h)
          ctx.setLineDash([])
          // Handles
          const handles=getBBoxHandles(bbox)
          const hovHandle=mousePos?hitTestHandles(mousePos,handles,12/sc):null
          Object.values(handles).forEach(h=>{
            ctx.save();ctx.translate(h.x,h.y);ctx.scale(1/sc,1/sc)
            const isHov=hovHandle===h.id
            if (h.id==='mc'){
              ctx.beginPath();ctx.arc(0,0,7,0,Math.PI*2)
              ctx.fillStyle=isHov?'#2196F3':'#fff';ctx.fill()
              ctx.strokeStyle='#2196F3';ctx.lineWidth=2;ctx.stroke()
            } else {
              ctx.fillStyle=isHov?'#2196F3':'#fff'
              ctx.fillRect(-5,-5,10,10)
              ctx.strokeStyle='#2196F3';ctx.lineWidth=1.5;ctx.strokeRect(-5,-5,10,10)
            }
            ctx.restore()
          })

          // Dimension info — interactive editing labels
          const activeColor='#FF9800'
          if (selection.length===1){
            const e0=selection[0]
            const activeColor='#FF9800'
            const inactiveColor='#2196F3'
            if (e0.kind==='line'){
              const l=curLines[e0.idx];if(l){
                const len=pxToMm(Math.hypot(l.x2-l.x1,l.y2-l.y1))
                let ang=Math.atan2(-(l.y2-l.y1),l.x2-l.x1)*180/Math.PI;if(ang<0)ang+=360
                const lenActive=selectDimField==='length'
                const angActive=selectDimField==='angle'
                const lenText=(lenActive&&selectDimPending.length?selectDimPending.length:len.toFixed(2))+' mm'
                const angText=(angActive&&selectDimPending.angle?selectDimPending.angle:ang.toFixed(1))+'°'
                const bx=(bbox.x1+bbox.x2)/2
                drawLabel(ctx,(lenActive?'✏ ':'')+lenText,bx,bbox.y1-36/sc,lenActive?activeColor:inactiveColor,sc)
                drawLabel(ctx,(angActive?'✏ ':'')+angText,bx,bbox.y1-18/sc,angActive?activeColor:inactiveColor,sc)
                if (!selectDimField) drawLabel(ctx,'Tab to edit',bx,bbox.y1-54/sc,'#444',sc)
              // 3x3 anchor grid — above bbox, centred
              {
                const gx=(bbox.x1+bbox.x2)/2,gy=bbox.y1-80/sc
                const gridIds=[['tl','tc','tr'],['ml','mc','mr'],['bl','bc','br']]
                const cell=14/sc
                ctx.save()
                // Background pill
                const pw=cell*4,ph=cell*4
                ctx.fillStyle='rgba(0,0,0,0.55)'
                ctx.beginPath();ctx.roundRect(gx-pw/2-2/sc,gy-ph/2-2/sc,pw+4/sc,ph+4/sc,4/sc)
                ctx.fill()
                gridIds.forEach((row,ri)=>row.forEach((id,ci)=>{
                  const px=gx+(ci-1)*cell*1.6,py=gy+(ri-1)*cell*1.6
                  const isAnchor=id===selectDimAnchor
                  const r=isAnchor?6/sc:3.5/sc
                  ctx.beginPath();ctx.arc(px,py,r,0,Math.PI*2)
                  ctx.fillStyle=isAnchor?'#FFD600':'#90CAF9';ctx.fill()
                  if(isAnchor){ctx.strokeStyle='#fff';ctx.lineWidth=1.5/sc;ctx.stroke()}
                }))
                ctx.restore()
              }
              // The end that stays put + H/V marks on this line's shape (Session 4).
              {
                const fm=followCornerMarks(curLines,curArcs,e0.idx,selectDimAnchor,getBBoxHandles(bbox))
                drawFollowCornerMarks(ctx,fm.hvLines,fm.pin,sc)
              }
              }
            } else if (e0.kind==='circle'){
              const c=curCircles[e0.idx];if(c){
                const r=pxToMm(c.r)
                const radActive=selectDimField==='radius'
                const rText='R '+(radActive&&selectDimInput?selectDimInput:r.toFixed(2))+' mm'
                drawLabel(ctx,(radActive?'✏ ':'')+rText,(bbox.x1+bbox.x2)/2,bbox.y1-18/sc,radActive?activeColor:inactiveColor,sc)
                if (!selectDimField) drawLabel(ctx,'Tab to edit',(bbox.x1+bbox.x2)/2,bbox.y1-36/sc,'#444',sc)
                else drawLabel(ctx,'click dot=anchor',(bbox.x1+bbox.x2)/2,bbox.y1-36/sc,'#FFD600',sc)
                // 3x3 anchor grid — above bbox, centred
                {
                  const gx=(bbox.x1+bbox.x2)/2,gy=bbox.y1-80/sc
                  const gridIds=[['tl','tc','tr'],['ml','mc','mr'],['bl','bc','br']]
                  const cell=14/sc
                  ctx.save()
                  ctx.fillStyle='rgba(0,0,0,0.55)'
                  ctx.beginPath();ctx.roundRect(gx-cell*2.4-2/sc,gy-cell*2.4-2/sc,cell*4.8+4/sc,cell*4.8+4/sc,4/sc)
                  ctx.fill()
                  gridIds.forEach((row,ri)=>row.forEach((id,ci)=>{
                    const px=gx+(ci-1)*cell*1.6,py=gy+(ri-1)*cell*1.6
                    const isAnchor=id===selectDimAnchor
                    ctx.beginPath();ctx.arc(px,py,isAnchor?6/sc:3.5/sc,0,Math.PI*2)
                    ctx.fillStyle=isAnchor?'#FFD600':'#90CAF9';ctx.fill()
                    if(isAnchor){ctx.strokeStyle='#fff';ctx.lineWidth=1.5/sc;ctx.stroke()}
                  }))
                  ctx.restore()
                }
              }
            } else if (e0.kind==='spline'){
              if (isEditableSpline(curSplines[e0.idx])) drawLabel(ctx,'Drag a point · double-click to add one · Delete removes',(bbox.x1+bbox.x2)/2,bbox.y1-18/sc,inactiveColor,sc)
            } else if (e0.kind==='arc'){
              const a=curArcs[e0.idx];if(a){
                const r=pxToMm(a.r)
                const span=norm2pi(a.endAngle-a.startAngle)*180/Math.PI
                const radActive=selectDimField==='radius'
                const angActive=selectDimField==='angle'
                const rText='R '+(radActive&&selectDimPending.radius?selectDimPending.radius:r.toFixed(2))+' mm'
                const aText=(angActive&&selectDimPending.angle?selectDimPending.angle:span.toFixed(1))+'°'
                const bx=(bbox.x1+bbox.x2)/2
                drawLabel(ctx,(radActive?'✏ ':'')+rText,bx,bbox.y1-36/sc,radActive?activeColor:inactiveColor,sc)
                drawLabel(ctx,(angActive?'✏ ':'')+aText,bx,bbox.y1-18/sc,angActive?activeColor:inactiveColor,sc)
                if (!selectDimField) drawLabel(ctx,'Tab to edit',bx,bbox.y1-54/sc,'#444',sc)
              // 3x3 anchor grid — above bbox, centred
              {
                const gx=(bbox.x1+bbox.x2)/2,gy=bbox.y1-80/sc
                const gridIds=[['tl','tc','tr'],['ml','mc','mr'],['bl','bc','br']]
                const cell=14/sc
                ctx.save()
                // Background pill
                const pw=cell*4,ph=cell*4
                ctx.fillStyle='rgba(0,0,0,0.55)'
                ctx.beginPath();ctx.roundRect(gx-pw/2-2/sc,gy-ph/2-2/sc,pw+4/sc,ph+4/sc,4/sc)
                ctx.fill()
                gridIds.forEach((row,ri)=>row.forEach((id,ci)=>{
                  const px=gx+(ci-1)*cell*1.6,py=gy+(ri-1)*cell*1.6
                  const isAnchor=id===selectDimAnchor
                  const r=isAnchor?6/sc:3.5/sc
                  ctx.beginPath();ctx.arc(px,py,r,0,Math.PI*2)
                  ctx.fillStyle=isAnchor?'#FFD600':'#90CAF9';ctx.fill()
                  if(isAnchor){ctx.strokeStyle='#fff';ctx.lineWidth=1.5/sc;ctx.stroke()}
                }))
                ctx.restore()
              }
              }
            } else {
              drawLabel(ctx,`${selection.length} selected`,(bbox.x1+bbox.x2)/2,bbox.y1-18/sc,'#64B5F6',sc)
            }
          } else if (selection.length>1){
            const wActive=selectDimField==='width'
            const hActive=selectDimField==='height'
            const wText='W '+(wActive&&selectDimPending.width?selectDimPending.width:pxToMm(bbox.w).toFixed(2))+' mm'
            const hText='H '+(hActive&&selectDimPending.height?selectDimPending.height:pxToMm(bbox.h).toFixed(2))+' mm'
            const bx=(bbox.x1+bbox.x2)/2
            drawLabel(ctx,(wActive?'✏ ':'')+wText,bx,bbox.y1-36/sc,wActive?activeColor:'#64B5F6',sc)
            drawLabel(ctx,(hActive?'✏ ':'')+hText,bx,bbox.y1-18/sc,hActive?activeColor:'#64B5F6',sc)
            if (!selectDimField) drawLabel(ctx,`${selection.length} entities · Tab to edit`,bx,bbox.y1-54/sc,'#444',sc)
            // 3x3 anchor grid — above bbox
            {
              const gx=(bbox.x1+bbox.x2)/2,gy=bbox.y1-80/sc
              const gridIds=[['tl','tc','tr'],['ml','mc','mr'],['bl','bc','br']]
              const cell=14/sc
              ctx.save()
              ctx.fillStyle='rgba(0,0,0,0.55)'
              ctx.beginPath();ctx.roundRect(gx-cell*2.4-2/sc,gy-cell*2.4-2/sc,cell*4.8+4/sc,cell*4.8+4/sc,4/sc)
              ctx.fill()
              gridIds.forEach((row,ri)=>row.forEach((id,ci)=>{
                const px=gx+(ci-1)*cell*1.6,py=gy+(ri-1)*cell*1.6
                const isAnchor=id===selectDimAnchor
                ctx.beginPath();ctx.arc(px,py,isAnchor?6/sc:3.5/sc,0,Math.PI*2)
                ctx.fillStyle=isAnchor?'#FFD600':'#90CAF9';ctx.fill()
                if(isAnchor){ctx.strokeStyle='#fff';ctx.lineWidth=1.5/sc;ctx.stroke()}
              }))
              ctx.restore()
            }
          }
          ctx.restore()
        }
      }
    }

    // Spline points (Select tool, one hand-drawn spline selected): start =
    // green, end = red, in-between = orange; hovered/picked ones grow.
    if (tool==='select'&&selection.length===1&&selection[0].kind==='spline'){
      const eSp=(selectLiveGeom?.splines||splines)[selection[0].idx]
      if (isEditableSpline(eSp)){
        eSp.points.forEach((pt,i)=>{
          const isStart=!eSp.closed&&i===0, isEnd=!eSp.closed&&i===eSp.points.length-1
          const isSel=splineNodeSel?.idx===selection[0].idx&&splineNodeSel.node===i
          const isHov=splineNodeHover?.idx===selection[0].idx&&splineNodeHover.node===i
          ctx.save();ctx.translate(pt.x,pt.y);ctx.scale(1/sc,1/sc)
          ctx.beginPath();ctx.arc(0,0,(isSel||isHov)?7.5:5.5,0,Math.PI*2)
          ctx.fillStyle=isSel?'#FFD600':isStart?'#4CAF50':isEnd?'#F44336':'#FF9800'
          ctx.fill();ctx.strokeStyle=isSel?'#fff':'#222';ctx.lineWidth=1.5;ctx.stroke()
          ctx.restore()
        })
      }
    }

    // Drag window select rectangle
    if (dragSelectRect){
      const {x1,y1,x2,y2}=dragSelectRect
      const rx=Math.min(x1,x2),ry=Math.min(y1,y2),rw=Math.abs(x2-x1),rh=Math.abs(y2-y1)
      ctx.save()
      ctx.fillStyle='rgba(33,150,243,0.06)';ctx.fillRect(rx,ry,rw,rh)
      ctx.strokeStyle='#2196F3';ctx.lineWidth=1/sc;ctx.setLineDash([4/sc,4/sc])
      ctx.strokeRect(rx,ry,rw,rh)
      ctx.setLineDash([]);ctx.restore()
    }

    // Fillet preview
    if ((tool==='fillet'||tool==='corner')&&filletAccepted&&filletPreview){
      const fp=filletPreview
      if (fp.tooLarge||fp.needLines||fp.parallel){
        const msg=fp.parallel?'These lines never meet':fp.needLines?(fMode==='corner'?'Corner':'Chamfer')+' needs two straight lines':(fMode==='chamfer'?'Distance':'Radius')+' too large'
        if (mousePos) drawLabel(ctx,msg,mousePos.x,mousePos.y-20/sc,'#F44336',sc)
      } else if (fp.count){
        ctx.save();ctx.setLineDash([6/sc,3/sc])
        ctx.strokeStyle='#4CAF50';ctx.lineWidth=2/sc
        const arcPath=a=>{ctx.beginPath();ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.startAngle+(norm2pi(a.endAngle-a.startAngle)||2*Math.PI),false);ctx.stroke()}
        fp.lineUpdates.forEach(({geom:l})=>{ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()})
        fp.arcUpdates.forEach(({geom})=>arcPath(geom))
        fp.newArcs.forEach(arcPath)
        fp.newLines.forEach(l=>{ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke()})
        ctx.setLineDash([])
        fp.marks.forEach(t=>{ctx.save();ctx.translate(t.x,t.y);ctx.scale(1/sc,1/sc);ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#4CAF50';ctx.fill();ctx.restore()})
        const at=fp.marks[0]
        const what=fMode==='corner'?'Corner':(fMode==='chamfer'?'Chamfer ':'R ')+(parseFloat(filletRadiusInput)||0)+' mm'+(fp.count>1?' · '+fp.count+' corners':'')
        drawLabel(ctx,what+' · Enter or click to apply',at.x,at.y-24/sc,'#4CAF50',sc)
        ctx.restore()
      }
    }

    // Tangent-to-2-circles preview — live radius from cursor until an exact number is typed
    if (tool==='circle'&&circleTanA&&circleTanB&&mousePos){
      const r=tanCircleCurrentRadius(mousePos)
      const sol=tanCircleSolution(r,mousePos)
      if (!sol){
        drawLabel(ctx,'No fit — try a different radius',mousePos.x,mousePos.y-20/sc,'#F44336',sc)
      } else {
        const{best,candidates}=sol
        candidates.forEach(cand=>{
          if (cand===best) return
          ctx.beginPath();ctx.arc(cand.x,cand.y,r,0,Math.PI*2)
          ctx.strokeStyle='#4CAF5055';ctx.lineWidth=1/sc;ctx.setLineDash([4/sc,3/sc]);ctx.stroke();ctx.setLineDash([])
        })
        ctx.beginPath();ctx.arc(best.x,best.y,r,0,Math.PI*2)
        ctx.strokeStyle='#4CAF50';ctx.lineWidth=2/sc;ctx.setLineDash([6/sc,3/sc]);ctx.stroke();ctx.setLineDash([])
        // Tangent point markers — on the line from each target's centre to the new centre, at the target's radius
        ;[circleTanA,circleTanB].forEach(tc=>{
          const d=Math.hypot(best.x-tc.cx,best.y-tc.cy)||1
          const t={x:tc.cx+(best.x-tc.cx)*tc.r/d,y:tc.cy+(best.y-tc.cy)*tc.r/d}
          ctx.save();ctx.translate(t.x,t.y);ctx.scale(1/sc,1/sc)
          ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#4CAF50';ctx.fill()
          ctx.restore()
        })
        drawLabel(ctx,(dimInput?'R ':'R ~')+pxToMm(r).toFixed(1)+' mm · Enter or click to apply',best.x,best.y-r/sc-14/sc,'#4CAF50',sc)
      }
    }

    if (!mousePos) return

    // ── Rectangle / 3-point arc preview (Line / Circle tool modes) ──
    if (shapeModeOn&&mousePos){
      const P=shapePts
      const ghost=path=>{
        ctx.save();ctx.beginPath();path()
        ctx.strokeStyle='#ffffff';ctx.lineWidth=4/sc;ctx.setLineDash([6/sc,3/sc]);ctx.stroke()
        ctx.strokeStyle='#2196F3';ctx.lineWidth=1.5/sc;ctx.stroke();ctx.setLineDash([]);ctx.restore()
      }
      if (tool==='line'&&P.length===1){
        const cs=shapeRectNow(P[0],mousePos)
        if (cs){
          ghost(()=>{ctx.moveTo(cs[0].x,cs[0].y);for(const q of cs.slice(1))ctx.lineTo(q.x,q.y);ctx.closePath()})
          const sz=rectSize(cs),locked=parseFloat(rectW)>0||parseFloat(rectH)>0
          drawLabel(ctx,(locked?'🔒 ':'')+pxToMm(sz.w).toFixed(1)+' × '+pxToMm(sz.h).toFixed(1)+' mm',(cs[0].x+cs[2].x)/2,Math.min(cs[0].y,cs[2].y)-14/sc,locked?'#FF9800':'#2196F3',sc)
        }
        if (lineMode==='rectc') drawLineIndicator(ctx,P[0].x,P[0].y,'center',sc)
      } else if (tool==='circle'&&P.length===1){
        ghost(()=>{ctx.moveTo(P[0].x,P[0].y);ctx.lineTo(mousePos.x,mousePos.y)})
      } else if (tool==='circle'&&P.length===2){
        const res=shapeArcNow(P[0],P[1],mousePos)
        if (res){
          const a=res.arc
          ghost(()=>ctx.arc(a.cx,a.cy,a.r,a.startAngle,a.endAngle,false))
          const m=arcMidPoint(a),locked=parseFloat(arcR)>0
          drawLabel(ctx,(locked?'🔒 R ':'R ')+pxToMm(a.r).toFixed(1)+' mm'+(res.tangent?' · TANGENT':''),m.x,m.y-14/sc,res.tangent?'#4CAF50':locked?'#FF9800':'#2196F3',sc)
        } else {
          drawLabel(ctx,parseFloat(arcR)>0?'Radius too small for that gap':'Move off the line to bend it',mousePos.x,mousePos.y-20/sc,'#F44336',sc)
        }
      }
      ctx.save();ctx.fillStyle='#FF9800'
      for (const q of P){ctx.beginPath();ctx.arc(q.x,q.y,4/sc,0,Math.PI*2);ctx.fill()}
      ctx.restore()
    }

    if (tool==='line'&&deferredTangent){
      const dc=deferredTangent
      const hSnap=getGeoSnap(mousePos,lines,circles,arcs,null,tKeyDown,splines,intersectionPts)
      if (hSnap?.type==='tan'&&hSnap.circleIdx!==undefined&&dc.circleIdx!==undefined&&hSnap.circleIdx!==dc.circleIdx){
        const c2=circles[hSnap.circleIdx],pairs=getExternalTangentPairs(dc,c2)
        pairs.forEach(p=>drawPreviewLine(ctx,p.t1.x,p.t1.y,p.t2.x,p.t2.y,'#2196F3',0.25,sc))
        const best=pairs.length?pairs.reduce((a,b)=>Math.hypot(a.t1.x-startPoint.x,a.t1.y-startPoint.y)<Math.hypot(b.t1.x-startPoint.x,b.t1.y-startPoint.y)?a:b):null
        if (best){drawPreviewLine(ctx,best.t1.x,best.t1.y,best.t2.x,best.t2.y,'#2196F3',1,sc);drawLineIndicator(ctx,best.t1.x,best.t1.y,'tan',sc);drawLineIndicator(ctx,best.t2.x,best.t2.y,'tan',sc)}
      } else {
        const endPt=(hSnap&&hSnap.type!=='tan')?{x:hSnap.x,y:hSnap.y}:mousePos
        const tanPts=getTanPtsOnCircle(endPt.x,endPt.y,dc.cx,dc.cy,dc.r)
        tanPts.forEach(tp=>drawPreviewLine(ctx,tp.x,tp.y,endPt.x,endPt.y,'#2196F3',0.25,sc))
        const best=nearestPt(tanPts,startPoint)
        if (best){drawPreviewLine(ctx,best.x,best.y,endPt.x,endPt.y,'#2196F3',1,sc);drawLineIndicator(ctx,best.x,best.y,'tan',sc);if(hSnap&&hSnap.type!=='tan')drawLineIndicator(ctx,endPt.x,endPt.y,hSnap.type,sc)}
      }
    } else if (tool==='line'&&startPoint){
      // PERP mode: completely bypass tangent/snap system
      if (pKeyDown) {
        let endPt
        if (perpSourceLineIdx!==null && lines[perpSourceLineIdx]) {
          // FROM mode: direction is locked perpendicular to source line
          // Project mouse onto the perpendicular ray from startPoint
          const sl=lines[perpSourceLineIdx]
          const dx=sl.x2-sl.x1, dy=sl.y2-sl.y1, len=Math.hypot(dx,dy)
          if (len>1e-10) {
            // Perpendicular direction to source line
            const px=-dy/len, py=dx/len
            // Project mouse onto this ray from startPoint
            const t=(mousePos.x-startPoint.x)*px+(mousePos.y-startPoint.y)*py
            endPt={x:startPoint.x+t*px, y:startPoint.y+t*py}
          } else {
            endPt=mousePos
          }
          drawPreviewLine(ctx,startPoint.x,startPoint.y,endPt.x,endPt.y,'#00BCD4',1,sc)
          ctx.save();ctx.translate(startPoint.x,startPoint.y);ctx.scale(1/sc,1/sc)
          ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#00BCD4';ctx.fill()
          ctx.restore()
          drawPerpIndicator(ctx,endPt.x,endPt.y,sc)
        } else {
          // TO mode: snap end to perp foot on nearest target line
          const hit=findNearestLineForPerp(mousePos,lines,perpSourceLineIdx)
          endPt=hit
            ? calcPerpFoot(startPoint.x,startPoint.y,hit.line.x1,hit.line.y1,hit.line.x2,hit.line.y2,true)
            : mousePos
          drawPreviewLine(ctx,startPoint.x,startPoint.y,endPt.x,endPt.y,'#00BCD4',1,sc)
          ctx.save();ctx.translate(startPoint.x,startPoint.y);ctx.scale(1/sc,1/sc)
          ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#00BCD4';ctx.fill()
          ctx.restore()
          if (hit) drawPerpIndicator(ctx,endPt.x,endPt.y,sc)
        }
        const lenMm=pxToMm(Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y))
        const midX=(startPoint.x+endPt.x)/2,midY=(startPoint.y+endPt.y)/2
        const dimOff=perpLabelOffset(endPt.x-startPoint.x,endPt.y-startPoint.y,16/sc)
        drawLabel(ctx,lenMm.toFixed(1)+' mm',midX+dimOff.x,midY+dimOff.y,'#00BCD4',sc)
      } else {
      const hSnap=getGeoSnap(mousePos,lines,circles,arcs,startPoint,tKeyDown,splines,intersectionPts)
      let endPt,isTanEnd=false
      if (hSnap?.type==='tan'&&!alignLock){
        const c=hSnap.circleIdx!==undefined?circles[hSnap.circleIdx]:{cx:hSnap.cx,cy:hSnap.cy,r:hSnap.r}
        const tanPts=getTanPtsOnCircle(startPoint.x,startPoint.y,c.cx,c.cy,c.r)
        tanPts.forEach(tp=>drawPreviewLine(ctx,startPoint.x,startPoint.y,tp.x,tp.y,'#2196F3',0.25,sc))
        endPt=nearestPt(tanPts,mousePos)||hSnap;isTanEnd=true
      } else {
        const comp=computeEnd(startPoint,mousePos,trackedPts);endPt=comp
        if (comp.tracks?.length) drawTracks(ctx,comp.tracks,trackedPts,sc)
        if (comp.angleSnap&&!comp.snapType) drawHVIndicator(ctx,endPt.x,endPt.y,comp.angleSnap,false,sc)
        if (comp.angleSnap&&comp.snapType)  drawHVIndicator(ctx,endPt.x,endPt.y,comp.angleSnap,true,sc)
        if (comp.snapType) drawLineIndicator(ctx,endPt.x,endPt.y,comp.snapType,sc)
      }
      const lenMm=pxToMm(Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y))
      const midX=(startPoint.x+endPt.x)/2,midY=(startPoint.y+endPt.y)/2
      drawPreviewLine(ctx,startPoint.x,startPoint.y,endPt.x,endPt.y,'#2196F3',1,sc)
      ctx.save();ctx.translate(startPoint.x,startPoint.y);ctx.scale(1/sc,1/sc)
      ctx.beginPath();ctx.arc(0,0,4,0,Math.PI*2);ctx.fillStyle='#2196F3';ctx.fill()
      ctx.restore()
      const dimOff=perpLabelOffset(endPt.x-startPoint.x,endPt.y-startPoint.y,16/sc)
      // Angle label stacks a fixed screen-vertical gap above the dim label
      // rather than further out along the same perpendicular — for a
      // near-vertical line the perpendicular is nearly horizontal, and
      // pushing the angle label further along it just placed both pill
      // labels side by side with barely a gap between them. A plain vertical
      // offset keeps them stacked (never side-by-side) at any line angle.
      const angOff={x:dimOff.x,y:dimOff.y-24/sc}
      drawLabel(ctx,(dimLocked?'🔒 ':'')+(dimInput||lenMm.toFixed(1))+' mm',midX+dimOff.x,midY+dimOff.y,dimLocked?'#FF9800':focusField==='dim'?'#1565C0':'#2196F3',sc)
      if (!isTanEnd) drawLabel(ctx,(angleLocked||alignLock?'🔒 ':'')+(angleInput||computeLiveAngle(startPoint,endPt).toFixed(1))+'°',midX+angOff.x,midY+angOff.y,angleLocked||alignLock?'#FF9800':focusField==='angle'?'#6A1B9A':'#9C27B0',sc)
      if (isTanEnd) drawLineIndicator(ctx,endPt.x,endPt.y,'tan',sc)
      } // end !pKeyDown

    } else if (tool==='circle'&&circleCenter){
      const geo=!dimLocked?getGeoSnap(mousePos,lines,circles,arcs,circleCenter,tKeyDown,splines,intersectionPts):null
      const {tracks}=applyTracking(mousePos,trackedPts)
      if (tracks.length) drawTracks(ctx,tracks,trackedPts,sc)

      let r, tanTarget=null, lineTanPt=null

      if (dimLocked){
        r=mmToPx(parseFloat(dimInput)||1)
      } else if (tKeyDown&&geo?.type==='tan'){
        // Tangent to circle/arc: radius = distance between centres minus target radius
        const tc=geo.circleIdx!==undefined?circles[geo.circleIdx]:{cx:geo.cx,cy:geo.cy,r:geo.r}
        const d=Math.hypot(circleCenter.x-tc.cx,circleCenter.y-tc.cy)
        r=Math.max(1,Math.abs(d-tc.r))
        tanTarget=geo
      } else if (tKeyDown){
        // Tangent to nearest line: radius = perpendicular distance from centre to line
        const ld=12/sc
        let bestLineDist=ld+1, bestLine=null
        lines.forEach(l=>{
          const dx=l.x2-l.x1,dy=l.y2-l.y1,len=Math.hypot(dx,dy)
          if(len<1e-10)return
          const d=Math.abs((mousePos.x-l.x1)*dy-(mousePos.y-l.y1)*dx)/len
          if(d<bestLineDist){bestLineDist=d;bestLine=l}
        })
        if(bestLine){
          const{x1,y1,x2,y2}=bestLine
          const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy)
          // Perp distance from circle CENTRE to the line
          r=Math.max(1,Math.abs((circleCenter.x-x1)*dy-(circleCenter.y-y1)*dx)/len)
          // Foot of perpendicular from centre to line (the tangent point)
          const t=((circleCenter.x-x1)*dx+(circleCenter.y-y1)*dy)/(len*len)
          lineTanPt={x:x1+t*dx,y:y1+t*dy}
        } else {
          const edgePt=geo&&geo.type!=='tan'?{x:geo.x,y:geo.y}:mousePos
          r=Math.max(1,Math.hypot(edgePt.x-circleCenter.x,edgePt.y-circleCenter.y))
        }
      } else {
        const edgePt=geo&&geo.type!=='tan'?{x:geo.x,y:geo.y}:mousePos
        r=Math.max(1,Math.hypot(edgePt.x-circleCenter.x,edgePt.y-circleCenter.y))
      }

      ctx.beginPath();ctx.arc(circleCenter.x,circleCenter.y,r,0,Math.PI*2)
      ctx.strokeStyle='#2196F3';ctx.lineWidth=1.5/sc;ctx.setLineDash([6/sc,3/sc]);ctx.stroke();ctx.setLineDash([])
      ctx.beginPath();ctx.moveTo(circleCenter.x,circleCenter.y);ctx.lineTo(circleCenter.x+r,circleCenter.y)
      ctx.strokeStyle='#2196F355';ctx.lineWidth=1/sc;ctx.setLineDash([3/sc,3/sc]);ctx.stroke();ctx.setLineDash([])
      drawLineIndicator(ctx,circleCenter.x,circleCenter.y,'center',sc)
      drawLabel(ctx,(dimLocked?'🔒 R ':'R ')+(dimInput||pxToMm(r).toFixed(1))+' mm',circleCenter.x+r/2,circleCenter.y-14/sc,dimLocked?'#FF9800':'#2196F3',sc)
      if (tanTarget) drawLineIndicator(ctx,tanTarget.x,tanTarget.y,'tan',sc)
      else if (lineTanPt) drawLineIndicator(ctx,lineTanPt.x,lineTanPt.y,'tan',sc)
      else if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)

    } else if (tool!=='trim'&&tool!=='delete'&&tool!=='offset'&&tool!=='mirror'&&tool!=='movecopy'&&tool!=='rotatecopy'&&tool!=='resize'&&tool!=='trace'){
      if (tool==='line'&&pKeyDown){
        // PERP mode idle — show perp foot on nearest line
        const hit=findNearestLineForPerp(mousePos,lines,null)
        if (hit) drawPerpIndicator(ctx,hit.foot.x,hit.foot.y,sc)
        // No normal snap indicators — perp only
      } else {
        const{tracks}=applyTracking(mousePos,trackedPts)
        if (tracks.length) drawTracks(ctx,tracks,trackedPts,sc)
        const geo=getGeoSnap(mousePos,lines,circles,arcs,null,tKeyDown,splines,intersectionPts)
        if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
      }
    }

    // Snap indicator when movecopy/rotatecopy accepted but base/centre not yet clicked
    if ((tool==='movecopy'&&moveCopyAccepted||tool==='rotatecopy'&&rotateCopyAccepted)&&!startPoint){
      const geo=getGeoSnap(mousePos,lines,circles,arcs,null,false,splines,intersectionPts)
      if (geo) drawLineIndicator(ctx,geo.x,geo.y,geo.type,sc)
    }

  },[lines,circles,arcs,splines,cornerHover,selection,selectHover,selectLiveGeom,splineNodeSel,splineNodeHover,selectDimField,selectDimPending,selectDimAnchor,splinePoints,splineClosed,startPoint,circleCenter,circleTanA,circleTanB,mousePos,dimInput,dimLocked,angleInput,angleLocked,focusField,trackedPts,tool,textWords,textSizeMm,textAngleDeg,textFont,traceImg,traceOutlines,traceWidthMm,deferredTangent,trimPreview,deletePreview,extendPreview,offsetEntity,offsetPreview,offsetDistInput,offsetHover,mirrorSel,mirrorAccepted,mirrorPreview,mirrorP1,mirrorHover,moveCopySel,moveCopyAccepted,moveCopyMode,moveCopyCountInput,moveCopyHover,rotateCopySel,rotateCopyAccepted,rotateCopyMode,rotateCopyCountInput,rotateCopyHover,resizeSel,resizeAccepted,resizeScaleInput,resizeHover,filletSel,filletAccepted,filletRadiusInput,filletHover,filletPreview,fMode,dragSelectRect,viewTransform,canvasSize,tKeyDown,pKeyDown,perpSourceLineIdx,drawStyle,intersectionPts,joinHover,joinFirstPt,pageConfig,dims,dimToolPreview,dimToolPts,dimStyle,dimMode,dimAngleLines,dimLineHover,gridVisible,gridSizeMm,lineMode,circleMode,shapePts,rectW,rectH,arcR])

  function handleMouseDown(e){
    if (e.button===1){e.preventDefault();isPanningRef.current=true;lastPanPosRef.current={x:e.clientX,y:e.clientY}}
    if (e.button===0){
      const rect=canvasRef.current.getBoundingClientRect()
      const sx=e.clientX-rect.left,sy=e.clientY-rect.top
      const worldPos=screenToWorld(sx,sy)

      // Select tool: check handle hit first, then start drag-window
      if (tool==='select'){
        const curLines   = selectLiveGeom?.lines   || lines
        const curCircles = selectLiveGeom?.circles || circles
        const curArcs    = selectLiveGeom?.arcs    || arcs
        const curSplines = selectLiveGeom?.splines || splines
        // A point of the selected spline wins over the bounding-box handles.
        const edSpl=soleEditableSpline()
        if (edSpl){
          const ni=hitSplineNode(edSpl.sp,worldPos,12/viewTransform.scale)
          if (ni>=0){
            splineNodeDragRef.current={idx:edSpl.idx,node:ni,startScreen:{x:sx,y:sy},moved:false}
            setSplineNodeSel({idx:edSpl.idx,node:ni})
            return
          }
        }
        const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)
        if (bbox&&selection.length>0){
          const handles=getBBoxHandles(bbox)
          const hit=hitTestHandles(worldPos,handles,12/viewTransform.scale)
          if (hit){
            // Drag always starts on handle hit — anchor set by 3x3 grid widget separately
            selectDragHandleRef.current=hit
            selectDragStartRef.current=worldPos
            selectDragStartScreenRef.current={x:sx,y:sy}
            // Auto-set anchor to opposite of dragged handle
            const oppositeMap={tl:'br',tc:'bc',tr:'bl',ml:'mr',mc:'mc',mr:'ml',bl:'tr',bc:'tc',br:'tl'}
            setSelectDimAnchor(oppositeMap[hit]||'mc')
            selectBBoxRef.current=bbox
            selectSnapshotRef.current={lines,circles,arcs,splines}
            return
          }
        }
        // A line corner under the cursor: press-and-drag moves it, with every
        // line joined there (a plain click still selects as before).
        const corner=findCorner(worldPos,lines,arcs,splines,8/viewTransform.scale)
        if (corner&&!corner.hasArc&&corner.members.length){
          cornerDragRef.current={members:corner.members,startScreen:{x:sx,y:sy},moved:false}
          return
        }
        // Start drag-window for select tool too
        dragStartRef.current={x:sx,y:sy}
        return
      }

      if (inSelPhase()){
        dragStartRef.current={x:sx,y:sy}
      }
    }
  }

  function handleMouseUp(e){
    if (e.button===1) isPanningRef.current=false
    if (e.button===0){
      // Let go of a spline point: a real drag commits the new curve (undoable),
      // a plain click just leaves the point picked. Either way the click that
      // follows must not toggle the spline's own selection.
      if (splineNodeDragRef.current){
        const d=splineNodeDragRef.current
        splineNodeDragRef.current=null
        if (d.moved&&selectLiveGeom){
          commit(snapshot())
          setSplines(selectLiveGeom.splines)
          setSelectLiveGeom(null)
        }
        setSplineNodeDragging(false)
        wasDragRef.current=true
        return
      }
      // Let go of a corner: a real drag commits (undoable); a plain click
      // falls through to the normal click-to-select.
      if (cornerDragRef.current){
        const d=cornerDragRef.current
        cornerDragRef.current=null
        if (d.moved&&selectLiveGeom){
          commit(snapshot())
          setLines(selectLiveGeom.lines)
          setSplines(selectLiveGeom.splines)
          setSelectLiveGeom(null)
          wasDragRef.current=true
        }
        return
      }
      // Commit handle drag
      if (tool==='select'&&selectDragHandleRef.current){
        if (!selectLiveGeom){
          selectDragHandleRef.current=null
          selectDragStartRef.current=null
          selectDragStartScreenRef.current=null
          return
        }
        commit(snapshot())
        setLines(selectLiveGeom.lines)
        setCircles(selectLiveGeom.circles)
        setArcs(selectLiveGeom.arcs)
        setSplines(selectLiveGeom.splines)
        setSelectLiveGeom(null)
        selectDragHandleRef.current=null
        selectDragStartRef.current=null
        selectDragStartScreenRef.current=null
        selectSnapshotRef.current=null
        selectBBoxRef.current=null
        wasDragRef.current=true
        return
      }
      if (dragStartRef.current){
        if (dragRectRef.current){
          if (tool==='select'){
            // Select tool drag window — builds selection. Only entities fully
            // enclosed by the rect count (entityBBox comparison), matching
            // executeDragSelect's convention for the Move/Rotate/Scale tools —
            // a window select shouldn't pick up geometry the box merely crosses.
            const rect=dragRectRef.current
            const minX=Math.min(rect.x1,rect.x2),maxX=Math.max(rect.x1,rect.x2)
            const minY=Math.min(rect.y1,rect.y2),maxY=Math.max(rect.y1,rect.y2)
            const fullyIn=(kind,entity)=>{
              const b=entityBBox(kind,entity)
              return b.x1>=minX&&b.x2<=maxX&&b.y1>=minY&&b.y2<=maxY
            }
            const hits=[]
            linesRef.current.forEach((l,idx)=>{if(fullyIn('line',l))hits.push({kind:'line',idx})})
            circlesRef.current.forEach((c,idx)=>{if(fullyIn('circle',c))hits.push({kind:'circle',idx})})
            arcsRef.current.forEach((arc,idx)=>{if(fullyIn('arc',arc))hits.push({kind:'arc',idx})})
            splinesRef.current.forEach((sp,idx)=>{if(fullyIn('spline',sp))hits.push({kind:'spline',idx})})
            setSelection(hits)
            wasDragRef.current=true
          } else {
            executeDragSelect(dragRectRef.current)
            wasDragRef.current=true
          }
        }
        dragStartRef.current=null
        dragRectRef.current=null
        setDragSelectRect(null)
      }
    }
  }

  function snapToGrid(pt){
    if (!gridSnap) return pt
    const gPx=mmToPx(gridSizeMm)
    const snapped={x:Math.round(pt.x/gPx)*gPx, y:Math.round(pt.y/gPx)*gPx}
    // Unlike every other snap type, grid snap had no distance cutoff — it
    // always rounded to the nearest grid line, however far away that was.
    // Harmless at a grid size much smaller than what you're drawing, but a
    // grid size at or above the part's own size (e.g. the 10mm default on a
    // 10mm part) meant the ENTIRE part sat inside one grid cell, so every
    // point in it rounded to the same corner regardless of where the cursor
    // actually was. Same SNAP_DIST tolerance every geometric snap already uses.
    return Math.hypot(pt.x-snapped.x,pt.y-snapped.y)<SNAP_DIST/zoomRef.scale ? snapped : pt
  }

  function handleClick(e){
    // Suppress click if this mouseup followed a drag-select
    if (wasDragRef.current){wasDragRef.current=false;return}

    const rect=canvasRef.current.getBoundingClientRect()
    const rawWorld=screenToWorld(e.clientX-rect.left,e.clientY-rect.top)
    const raw=gridSnap?snapToGrid(rawWorld):rawWorld

    if (tool==='trace'){
      // Places the traced outline centred here (the tool stays on).
      const ls=traceLinesAt(raw)
      if (!ls){if(!traceImg)traceFileRef.current?.click();return}
      commit(snapshot());setLines(p=>[...p,...ls])
      return
    }
    if (tool==='text'){
      // Places the words with their baseline starting here (the tool stays on).
      const sp=textSplinesAt(raw)
      if (!sp) return
      if (textOverlapsText(sp, splinesRef.current)) { setFollowMsg(TEXT_ON_TEXT_MSG); setTimeout(() => setFollowMsg(null), 5000); return }
      commit(snapshot());setSplines(p=>[...p,...sp])
      return
    }

    if (tool==='select'){
      // The 2nd click of a double-click would toggle the entity straight back
      // off; the double-click itself (handleDoubleClick) does the real work.
      if (e.detail>1) return
      const curLines   = selectLiveGeom?.lines   || lines
      const curCircles = selectLiveGeom?.circles || circles
      const curArcs    = selectLiveGeom?.arcs    || arcs
      const curSplines = selectLiveGeom?.splines || splines
      const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)

      // Hit-test 3x3 anchor grid widget — must match draw code exactly (cell=14/sc, spacing=cell*1.6)
      if (bbox&&selection.length>0){
        const sc=viewTransform.scale
        const gx=(bbox.x1+bbox.x2)/2
        const gy=bbox.y1-80/sc
        const cell=14/sc
        const hitR=cell*1.0   // generous hit radius around each dot
        const gridIds=[['tl','tc','tr'],['ml','mc','mr'],['bl','bc','br']]
        for (let ri=0;ri<3;ri++) for (let ci=0;ci<3;ci++){
          const px=gx+(ci-1)*cell*1.6,py=gy+(ri-1)*cell*1.6
          if (Math.hypot(raw.x-px,raw.y-py)<hitR){
            setSelectDimAnchor(gridIds[ri][ci])
            return
          }
        }
      }

      if (bbox){
        const handles=getBBoxHandles(bbox)
        if (hitTestHandles(raw,handles,12/viewTransform.scale)) return
      }
      if (selectHover){
        if (e.shiftKey){
          const already=selection.findIndex(s=>s.kind===selectHover.kind&&s.idx===selectHover.idx)
          if (already>=0) setSelection(p=>p.filter((_,i)=>i!==already))
          else setSelection(p=>[...p,selectHover])
        } else {
          const sole=selection.length===1&&selection[0].kind===selectHover.kind&&selection[0].idx===selectHover.idx
          // Clicking the already-selected shape deselects it — except a hand-drawn
          // spline, whose curve is what you double-click to add a point (the
          // first click of that double-click must not drop the selection).
          const keepSpline=sole&&selectHover.kind==='spline'&&isEditableSpline(curSplines[selectHover.idx])
          setSelection(sole&&!keepSpline?[]:[selectHover])
          setSelectDimField(null);setSelectDimPending({});setSelectDimAnchor('mc')
        }
      } else if (!e.shiftKey){
        setSelection([])
      }
      return
    }

    if (tool==='dim'){
      const snap=getGeoSnap(raw,lines,circles,arcs,null,false,splines,intersectionPts)
      const pt=snap?{x:snap.x,y:snap.y}:raw

      // Circle / hole-callout mode: one click places the hovered one
      if (dimMode==='circle'||dimMode==='hole'){
        if (dimToolPreview){commit(snapshot());setDims(d=>[...d,{...dimToolPreview,text:''}])}
        resetDim();return
      }
      // Angle mode: click line 1, line 2, then where the arc goes
      if (dimMode==='angle'){
        if (dimAngleLines.length<2){
          const idx=nearestLineIdx(raw)
          if (idx==null||dimAngleLines.includes(idx)) return
          const next=[...dimAngleLines,idx]
          // Parallel lines have no angle — keep only the first pick
          if (next.length===2&&!angleDimFromLines(lines[next[0]],lines[next[1]],raw)) return
          setDimAngleLines(next)
          return
        }
        if (dimToolPreview){commit(snapshot());setDims(d=>[...d,{...dimToolPreview,text:''}])}
        resetDim();return
      }
      // Note: click the arrow tip, then where the text goes (text typed in the flyout)
      if (dimMode==='note'){
        if (dimToolStep===0){setDimToolPts([pt]);setDimToolStep(1);return}
        const note=dimNoteText.trim().toUpperCase()
        if (!note||!dimToolPreview) return
        commit(snapshot())
        setDims(d=>[...d,{...dimToolPreview,text:note}])
        resetDim();return
      }
      const run=dimMode==='chain'||dimMode==='baseline'
      // Chain / Baseline after the first dimension: each click adds the next one
      if (run&&dimChain){
        if (Math.hypot(pt.x-dimChain.last.x,pt.y-dimChain.last.y)<=1) return
        commit(snapshot())
        const d=nextRunDim(dimChain,pt)
        setDims(ds=>[...ds,{...d,text:''}])
        setDimChain(c=>({...c,last:pt,count:c.count+1}))
        return
      }
      // H/V, aligned, and a run's first dimension: click 1=p1, 2=p2, 3=where the line sits
      if (dimToolStep===0){
        setDimToolPts([pt]);setDimToolStep(1)
      } else if (dimToolStep===1){
        setDimToolPts([dimToolPts[0],pt]);setDimToolStep(2)
      } else if (dimToolStep===2&&dimToolPreview){
        commit(snapshot())
        setDims(d=>[...d,{...dimToolPreview,text:''}])
        if (run){
          const p=dimToolPreview,[p1,p2]=dimToolPts
          const dir=Math.sign(p.orient==='h'?p.pos-p1.y:p.pos-p1.x)||-1
          setDimChain({orient:p.orient,pos:p.pos,base:p1,last:p2,dir,count:1,scale:p.scale})
          setDimToolStep(3);setDimToolPts([])
        } else resetDim()
      }
      return
    }

    if (tool==='join'){
      if (!joinFirstPt){
        // First click — pick the free endpoint to move
        if (joinHover) setJoinFirstPt(joinHover)
      } else {
        // Second click — move free endpoint to snap/click position
        const snap=getGeoSnap(raw,lines,circles,arcs,{x:joinFirstPt.x,y:joinFirstPt.y},false,splines,intersectionPts)
        const targetPt=snap?{x:snap.x,y:snap.y}:raw
        commit(snapshot())
        if (joinFirstPt.kind==='line'){
          setLines(p=>p.map((l,i)=>{
            if(i!==joinFirstPt.lineIdx) return l
            if(joinFirstPt.end==='x1y1') return {...l,x1:targetPt.x,y1:targetPt.y}
            return {...l,x2:targetPt.x,y2:targetPt.y}
          }))
        } else if (joinFirstPt.kind==='spline'){
          setSplines(p=>p.map((sp,i)=>{
            if(i!==joinFirstPt.splineIdx) return sp
            const pts=[...sp.points]
            if(joinFirstPt.end==='first') pts[0]={x:targetPt.x,y:targetPt.y}
            else pts[pts.length-1]={x:targetPt.x,y:targetPt.y}
            return {...sp,points:pts}
          }))
        }
        setJoinFirstPt(null)  // ready for next join, stay in join tool
      }
      return
    }

    if (tool==='trim'){
      if (e.detail > 1) return
      // deletewhole — no intersections, delete entire entity
      if (trimPreview?.deletewhole){
        commit(snapshot())
        if (trimPreview.kind==='line')   setLines(p=>p.filter((_,i)=>i!==trimPreview.idx))
        if (trimPreview.kind==='circle') setCircles(p=>p.filter((_,i)=>i!==trimPreview.idx))
        if (trimPreview.kind==='arc')    setArcs(p=>p.filter((_,i)=>i!==trimPreview.idx))
        if (trimPreview.kind==='spline') setSplines(p=>p.filter((_,i)=>i!==trimPreview.idx))
        setTrimPreview(null);return
      }
      // Normal trim — Ignore second click of a double-click — prevents trim executing twice
      if (trimPreview){
        if (trimPreview.kind==='spline'){
          if (trimPreview.highlightPts&&trimPreview.highlightPts.length>=2){
            // Proper region trim
            commit(snapshot())
            setSplines(performSplineTrim(trimPreview,splines))
          } else {
            // No intersections — delete whole spline
            commit(snapshot());setSplines(p=>p.filter((_,i)=>i!==trimPreview.idx))
          }
        } else {
          commit(snapshot());const r=performTrim(trimPreview,lines,circles,arcs);setLines(r.lines);setCircles(r.circles);setArcs(r.arcs)
        }
      }
      return
    }
    if (tool==='delete'){
      if (deletePreview){
        commit(snapshot())
        if (deletePreview.kind==='line') setLines(p=>p.filter((_,i)=>i!==deletePreview.idx))
        if (deletePreview.kind==='circle') setCircles(p=>p.filter((_,i)=>i!==deletePreview.idx))
        if (deletePreview.kind==='arc') setArcs(p=>p.filter((_,i)=>i!==deletePreview.idx))
        if (deletePreview.kind==='spline') setSplines(p=>p.filter((_,i)=>i!==deletePreview.idx))
        if (deletePreview.kind==='dim') setDims(p=>p.filter((_,i)=>i!==deletePreview.idx))
      }
      return
    }

    if (tool==='spline'){
      if (e.detail > 1) return  // ignore second click of double-click — handled by handleDoubleClick
      const geo=getGeoSnap(raw,lines,circles,arcs,splinePoints.length?splinePoints[splinePoints.length-1]:null,false,splines,intersectionPts)
      const pt=geo&&geo.type!=='tan'&&geo.type!=='oncircle'?{x:geo.x,y:geo.y}:raw
      const newPts=[...splinePoints,pt]
      splinePointsRef.current=newPts
      setSplinePoints(newPts)
      return
    }

    if (tool==='extend'){
      if (extendPreview){
        commit(snapshot())
        if (extendPreview.kind==='arc') setArcs(p=>p.map((a,i)=>i===extendPreview.idx?extendPreview.newArc:a))
        else setLines(p=>p.map((l,i)=>i===extendPreview.idx?extendPreview.newLine:l))
      }
      return
    }

    if (tool==='offset'){
      if (!offsetEntity){
        // First click — lock the hovered entity
        const hit=nearestOffsetEntity(raw,lines,circles,arcs,splines)
        if (hit) setOffsetEntity(hit)
      } else {
        // Second click — place the offset
        if (!offsetPreview||offsetPreview.error) return
        commit(snapshot())
        if (offsetPreview.kind==='line')   setLines(p=>[...p,{x1:offsetPreview.x1,y1:offsetPreview.y1,x2:offsetPreview.x2,y2:offsetPreview.y2,...(offsetPreview.style?{style:offsetPreview.style}:{})}])
        if (offsetPreview.kind==='chain'){setLines(p=>[...p,...offsetPreview.lines.map(l=>({...l}))]);setArcs(p=>[...p,...offsetPreview.arcs.map(a=>({...a}))])}
        if (offsetPreview.kind==='circle') setCircles(p=>[...p,{cx:offsetPreview.cx,cy:offsetPreview.cy,r:offsetPreview.r,...(offsetPreview.style?{style:offsetPreview.style}:{})}])
        if (offsetPreview.kind==='arc')    setArcs(p=>[...p,{cx:offsetPreview.cx,cy:offsetPreview.cy,r:offsetPreview.r,startAngle:offsetPreview.startAngle,endAngle:offsetPreview.endAngle,...(offsetPreview.style?{style:offsetPreview.style}:{})}])
        if (offsetPreview.kind==='spline'){const sp=finalOffsetSpline(offsetPreview);setSplines(p=>[...p,{...sp}])}
        resetOffset()
      }
      return
    }

    if (tool==='mirror'){
      if (!mirrorAccepted){
        const hit=nearestMirrorEntity(raw,lines,circles,arcs,splines);if(!hit)return
        const already=mirrorSel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setMirrorSel(p=>p.filter((_,i)=>i!==already))
        else setMirrorSel(p=>[...p,hit])
      } else {
        if (!mirrorP1){
          const geo=getGeoSnap(raw,lines,circles,arcs,null,false,splines,intersectionPts)
          const pt=geo&&geo.type!=='tan'&&geo.type!=='oncircle'?{x:geo.x,y:geo.y}:raw
          setMirrorP1(pt)
          // Seed tracking from first mirror point
          setTrackedPts([]);trackedPtsRef.current=[]
        } else {
          if (!mirrorPreview) return
          const hSnap=getGeoSnap(raw,lines,circles,arcs,mirrorP1,false,splines,intersectionPts)
          let endPt
          if (hSnap&&hSnap.type!=='tan'&&hSnap.type!=='oncircle'){
            endPt={x:hSnap.x,y:hSnap.y}
          } else {
            const{snapped}=applyTracking(raw,trackedPts)
            const angled=getAngleSnap(mirrorP1,snapped)
            endPt={x:angled.x,y:angled.y}
          }
          const finalMirror=buildMirror(mirrorSel,lines,circles,arcs,splines,mirrorP1.x,mirrorP1.y,endPt.x,endPt.y)
          commit(snapshot());setLines(p=>[...p,...finalMirror.newLines]);setCircles(p=>[...p,...finalMirror.newCircles]);setArcs(p=>[...p,...finalMirror.newArcs]);setSplines(p=>[...p,...finalMirror.newSplines]);resetMirror()
        }
      }
      return
    }

    if (tool==='movecopy'){
      if (!moveCopyAccepted){
        const hit=nearestMoveCopyEntity(raw,lines,circles,arcs,splines);if(!hit)return
        const already=moveCopySel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setMoveCopySel(p=>p.filter((_,i)=>i!==already))
        else setMoveCopySel(p=>[...p,hit])
      } else if (!startPoint){
        const geo=getGeoSnap(raw,lines,circles,arcs,null,false,splines,intersectionPts)
        setStartPoint(geo?{x:geo.x,y:geo.y}:raw)
        setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
        setTrackedPts([]);trackedPtsRef.current=[]
      } else {
        const end=computeEnd(startPoint,raw,trackedPts)
        const dx=end.x-startPoint.x,dy=end.y-startPoint.y
        const count=Math.max(1,parseInt(moveCopyCountInput)||1)
        commit(snapshot())
        const copies=buildCopies(moveCopySel,lines,circles,arcs,splines,dx,dy,count)
        if (moveCopyMode==='move'){const pruned=removeSelected(moveCopySel,lines,circles,arcs,splines);setLines([...pruned.lines,...copies.newLines]);setCircles([...pruned.circles,...copies.newCircles]);setArcs([...pruned.arcs,...copies.newArcs]);setSplines([...pruned.splines,...copies.newSplines])}
        else{setLines(p=>[...p,...copies.newLines]);setCircles(p=>[...p,...copies.newCircles]);setArcs(p=>[...p,...copies.newArcs]);setSplines(p=>[...p,...copies.newSplines])}
        resetMoveCopy();resetDrawState()
      }
      return
    }

    if (tool==='rotatecopy'){
      if (!rotateCopyAccepted){
        const hit=nearestRotateCopyEntity(raw,lines,circles,arcs,splines);if(!hit)return
        const already=rotateCopySel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setRotateCopySel(p=>p.filter((_,i)=>i!==already))
        else setRotateCopySel(p=>[...p,hit])
      } else if (!startPoint){
        const geo=getGeoSnap(raw,lines,circles,arcs,null,false,splines,intersectionPts)
        setStartPoint(geo?{x:geo.x,y:geo.y}:raw)
        setAngleInput('');setAngleLocked(false);setTrackedPts([]);trackedPtsRef.current=[]
      } else {
        const dx=raw.x-startPoint.x,dy=raw.y-startPoint.y
        let angleDeg=angleLocked?(parseFloat(angleInput)||0):(Math.atan2(dy,dx)*180/Math.PI)
        if (!angleLocked&&angleDeg<0) angleDeg+=360
        const count=Math.max(1,parseInt(rotateCopyCountInput)||1)
        commit(snapshot())
        const copies=buildRotatedCopies(rotateCopySel,lines,circles,arcs,splines,startPoint.x,startPoint.y,angleDeg,count)
        if (rotateCopyMode==='rotate'){const pruned=removeSelected(rotateCopySel,lines,circles,arcs,splines);setLines([...pruned.lines,...copies.newLines]);setCircles([...pruned.circles,...copies.newCircles]);setArcs([...pruned.arcs,...copies.newArcs]);setSplines([...pruned.splines,...copies.newSplines])}
        else{setLines(p=>[...p,...copies.newLines]);setCircles(p=>[...p,...copies.newCircles]);setArcs(p=>[...p,...copies.newArcs]);setSplines(p=>[...p,...copies.newSplines])}
        resetRotateCopy();resetDrawState()
      }
      return
    }

    if (tool==='resize'){
      if (!resizeAccepted){
        const hit=nearestScaleEntity(raw,lines,circles,arcs,splines);if(!hit)return
        const already=resizeSel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setResizeSel(p=>p.filter((_,i)=>i!==already))
        else setResizeSel(p=>[...p,hit])
      } else {
        const s=parseFloat(resizeScaleInput);if(!s||s<=0)return
        const geo=getGeoSnap(raw,lines,circles,arcs,null,false,splines,intersectionPts)
        const anchor=geo?{x:geo.x,y:geo.y}:applyTracking(raw,trackedPtsRef.current).snapped   // same point the preview shows
        commit(snapshot())
        const scaled=buildScaled(resizeSel,lines,circles,arcs,splines,anchor.x,anchor.y,s)
        const pruned=removeSelected(resizeSel,lines,circles,arcs,splines)
        setLines([...pruned.lines,...scaled.newLines])
        setCircles([...pruned.circles,...scaled.newCircles])
        setArcs([...pruned.arcs,...scaled.newArcs])
        setSplines([...pruned.splines,...scaled.newSplines])
        resetResize()
      }
      return
    }

    if ((tool==='fillet'||tool==='corner')){
      if (e.detail>1) return   // 2nd click of a double-click — handleDoubleClick picks the whole shape
      if (!filletAccepted){
        const hit=nearestFilletEntity(raw,lines,arcs)
        if (!hit) return
        const already=filletSel.findIndex(s=>s.kind===hit.kind&&s.idx===hit.idx)
        if (already>=0) setFilletSel(p=>p.filter((_,i)=>i!==already))
        else if (filletSel.length<2){
          setFilletSel(p=>[...p,hit])
          if (filletSel.length===1){
            // Trim Corner: the second pick finishes it — no number to type
            if ((tool==='corner')){
              const res=computeFilletOp([...filletSel,hit],lines,arcs,0,'corner')
              if (res&&!res.parallel&&!res.needLines&&res.count){applyFillet(res);return}
            }
            if (tool==='corner') setFilletAccepted(true)
          }
        }
      } else if (tool==='corner'){
        // That corner couldn't be made (parallel lines / an arc) — a click starts again
        const hit=nearestFilletEntity(raw,lines,arcs)
        resetFillet()
        if (hit) setFilletSel([hit])
      } else {
        // Click applies the fillet (same as Enter / the FilletRadiusPanel's Apply button)
        applyFillet()
      }
      return
    }

    // Rectangle / 3-point arc modes of the Line / Circle tools
    if (shapeModeOn){
      if (e.detail>1) return
      handleShapeClick(raw)
      return
    }
    if (tool==='line'){
      if (e.detail > 1) return  // ignore 2nd click of a dblclick — handled by handleDoubleClick
      if (!startPoint&&!deferredTangent){
        chainOriginRef.current=null;chainStartLenRef.current=linesRef.current.length
        if (pKeyDown) {
          // PERP: start at foot on nearest line, store its index to exclude later
          const hit=findNearestLineForPerp(raw,lines,null)
          const pt=hit?hit.foot:raw
          setPerpSourceLineIdx(hit?hit.idx:null)
          setStartPoint({x:pt.x,y:pt.y})
          setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
          setTrackedPts([]);trackedPtsRef.current=[]
          return
        }
        const geo=getGeoSnap(raw,lines,circles,arcs,null,tKeyDown,splines,intersectionPts)
        let startPt
        if (geo?.type==='tan'){
          const circData=geo.circleIdx!==undefined?{...circles[geo.circleIdx],circleIdx:geo.circleIdx}:{cx:geo.cx,cy:geo.cy,r:geo.r,arcIdx:geo.arcIdx}
          startPt={x:geo.x,y:geo.y}
          setDeferredTangent(circData);setStartPoint(startPt)
        } else { startPt=geo?{x:geo.x,y:geo.y}:raw; setStartPoint(startPt) }
        chainOriginRef.current=startPt
        setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
        setTrackedPts([]);trackedPtsRef.current=[]
      } else if (deferredTangent){
        const dc=deferredTangent,geo=getGeoSnap(raw,lines,circles,arcs,null,tKeyDown,splines,intersectionPts)
        if (geo?.type==='tan'&&geo.circleIdx!==undefined&&dc.circleIdx!==undefined&&geo.circleIdx!==dc.circleIdx){
          const pairs=getExternalTangentPairs(dc,circles[geo.circleIdx])
          const best=pairs.length?pairs.reduce((a,b)=>Math.hypot(a.t1.x-startPoint.x,a.t1.y-startPoint.y)<Math.hypot(b.t1.x-startPoint.x,b.t1.y-startPoint.y)?a:b):null
          if(best){commit(snapshot());setLines(p=>[...p,{x1:best.t1.x,y1:best.t1.y,x2:best.t2.x,y2:best.t2.y,...(drawStyle?{style:drawStyle}:{})}])}
        } else {
          const endPt=(geo&&geo.type!=='tan')?{x:geo.x,y:geo.y}:raw
          const tanPts=getTanPtsOnCircle(endPt.x,endPt.y,dc.cx,dc.cy,dc.r)
          const best=nearestPt(tanPts,startPoint)
          if(best){commit(snapshot());setLines(p=>[...p,{x1:best.x,y1:best.y,x2:endPt.x,y2:endPt.y,...(drawStyle?{style:drawStyle}:{})}])}
        }
        resetDrawState()
      } else {
        if (pKeyDown) {
          let endPt
          if (perpSourceLineIdx!==null && lines[perpSourceLineIdx]) {
            // FROM mode: direction locked perpendicular to source line
            const sl=lines[perpSourceLineIdx]
            const dx=sl.x2-sl.x1, dy=sl.y2-sl.y1, len=Math.hypot(dx,dy)
            if (len>1e-10) {
              const px=-dy/len, py=dx/len
              const t=(raw.x-startPoint.x)*px+(raw.y-startPoint.y)*py
              endPt={x:startPoint.x+t*px, y:startPoint.y+t*py}
            } else { endPt=raw }
          } else {
            // TO mode: snap to perp foot on nearest line
            const hit=findNearestLineForPerp(raw,lines,perpSourceLineIdx)
            endPt=hit
              ? calcPerpFoot(startPoint.x,startPoint.y,hit.line.x1,hit.line.y1,hit.line.x2,hit.line.y2,true)
              : raw
          }
          if (Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y)<1e-6) return
          commit(snapshot());setLines(p=>[...p,{x1:startPoint.x,y1:startPoint.y,x2:endPt.x,y2:endPt.y,...(drawStyle?{style:drawStyle}:{})}])
          if (perpChainRef.current){
            // P was pressed mid-line: carry on from this square segment's end, P off.
            perpChainRef.current=false
            setPKeyDown(false);setPerpSourceLineIdx(null)
            setStartPoint(endPt)
            setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
            setTrackedPts([{...endPt,sticky:true}]);trackedPtsRef.current=[{...endPt,sticky:true}]
          } else resetDrawState()
          return
        }
        const geo=getGeoSnap(raw,lines,circles,arcs,startPoint,tKeyDown,splines,intersectionPts)
        if (geo?.type==='tan'&&!alignLock){
          const c=geo.circleIdx!==undefined?circles[geo.circleIdx]:{cx:geo.cx,cy:geo.cy,r:geo.r}
          const tanPts=getTanPtsOnCircle(startPoint.x,startPoint.y,c.cx,c.cy,c.r)
          const best=nearestPt(tanPts,raw)
          if(best){commit(snapshot());setLines(p=>[...p,{x1:startPoint.x,y1:startPoint.y,x2:best.x,y2:best.y}])}
          resetDrawState()
        } else {
          const end=computeEnd(startPoint,raw,trackedPts)
          // Chain: click back near the chain's own first point (once it's
          // at least a triangle — 2 segments already placed) to close the
          // loop instead of continuing, same convention every other
          // polyline tool uses.
          const segsSoFar=linesRef.current.length-chainStartLenRef.current
          const nearOrigin=chainOriginRef.current&&segsSoFar>=2&&
            Math.hypot(end.x-chainOriginRef.current.x,end.y-chainOriginRef.current.y)<SNAP_DIST/zoomRef.scale
          const finalEnd=nearOrigin?chainOriginRef.current:end
          // Clicking the point the segment started from would add a zero-length
          // line — invisible, but it leaves repeated points in the profile and
          // used to make OpenCascade fail the extrude. Ignore the click.
          if (Math.hypot(finalEnd.x-startPoint.x,finalEnd.y-startPoint.y)<1e-6) return
          commit(snapshot())
          setLines(p=>[...p,{x1:startPoint.x,y1:startPoint.y,x2:finalEnd.x,y2:finalEnd.y,...(drawStyle?{style:drawStyle}:{})}])
          if (nearOrigin){
            resetDrawState()
          } else {
            setStartPoint(finalEnd)
            setDimInput('');setDimLocked(false);setAngleInput('');setAngleLocked(false);setFocusField('dim')
            setTrackedPts([]);trackedPtsRef.current=[]
          }
        }
      }
    } else if (tool==='circle'){
      if (circleTanA&&!circleTanB){
        // Picking second tangent target circle
        const geo=getGeoSnap(raw,lines,circles,arcs,null,tKeyDown,splines,intersectionPts)
        if (tKeyDown&&geo?.type==='tan'&&geo.circleIdx!==undefined&&geo.circleIdx!==circleTanA.circleIdx){
          setCircleTanB({...circles[geo.circleIdx],circleIdx:geo.circleIdx})
          setDimInput('');setDimLocked(false)
        }
      } else if (circleTanA&&circleTanB){
        // Both targets locked — click commits using the typed radius, or the live cursor radius
        const r=tanCircleCurrentRadius(raw)
        const sol=tanCircleSolution(r,raw)
        if (sol){
          commit(snapshot())
          setCircles(p=>[...p,{cx:sol.best.x,cy:sol.best.y,r,...(drawStyle?{style:drawStyle}:{})}])
        }
        resetDrawState()
      } else if (!circleCenter){
        const geo=getGeoSnap(raw,lines,circles,arcs,null,tKeyDown,splines,intersectionPts)
        if (tKeyDown&&geo?.type==='tan'&&geo.circleIdx!==undefined){
          setCircleTanA({...circles[geo.circleIdx],circleIdx:geo.circleIdx})
          setDimInput('');setDimLocked(false)
        } else {
          setCircleCenter(geo?{x:geo.x,y:geo.y}:raw)
          setDimInput('');setDimLocked(false);setTrackedPts([]);trackedPtsRef.current=[]
        }
      } else {
        let r
        if (dimLocked){
          r=mmToPx(parseFloat(dimInput)||1)
        } else {
          const geo=getGeoSnap(raw,lines,circles,arcs,circleCenter,tKeyDown,splines,intersectionPts)
          if (tKeyDown&&geo?.type==='tan'){
            // Tangent to circle/arc
            const tc=geo.circleIdx!==undefined?circles[geo.circleIdx]:{cx:geo.cx,cy:geo.cy,r:geo.r}
            const d=Math.hypot(circleCenter.x-tc.cx,circleCenter.y-tc.cy)
            r=Math.max(1,Math.abs(d-tc.r))
          } else if (tKeyDown){
            // Tangent to nearest line — perp distance from centre to line
            const ld=12/zoomRef.scale
            let bestLineDist=ld+1,bestLine=null
            lines.forEach(l=>{
              const dx=l.x2-l.x1,dy=l.y2-l.y1,len=Math.hypot(dx,dy)
              if(len<1e-10)return
              const d=Math.abs((raw.x-l.x1)*dy-(raw.y-l.y1)*dx)/len
              if(d<bestLineDist){bestLineDist=d;bestLine=l}
            })
            if(bestLine){
              const{x1,y1,x2,y2}=bestLine
              const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy)
              r=Math.max(1,Math.abs((circleCenter.x-x1)*dy-(circleCenter.y-y1)*dx)/len)
            } else {
              const edgePt=geo&&geo.type!=='tan'?{x:geo.x,y:geo.y}:raw
              r=Math.max(1,Math.hypot(edgePt.x-circleCenter.x,edgePt.y-circleCenter.y))
            }
          } else {
            const edgePt=geo&&geo.type!=='tan'?{x:geo.x,y:geo.y}:raw
            r=Math.max(1,Math.hypot(edgePt.x-circleCenter.x,edgePt.y-circleCenter.y))
          }
        }
        commit(snapshot());setCircles(p=>[...p,{cx:circleCenter.x,cy:circleCenter.y,r,...(drawStyle?{style:drawStyle}:{})}]);resetDrawState()
      }
    }
  }

  function finishSpline(pts){
    if (!pts||pts.length<2) return
    commit(snapshot())
    setSplines(p=>[...p,{points:pts,closed:splineClosed,...(drawStyle?{style:drawStyle}:{})}])
    resetSpline()
  }

  function handleDoubleClick(e){
    // Fillet: double-click a line to round (or chamfer) every corner of the
    // shape it belongs to — one radius for the lot.
    if ((tool==='fillet'||tool==='corner')&&!filletAccepted){
      const hit=nearestFilletEntity(mousePos||{x:0,y:0},lines,arcs)
      if (hit?.kind==='line'&&tool==='fillet'){
        e.preventDefault()
        setFilletSel([{kind:'chain',idx:hit.idx}])
        setFilletAccepted(true)
      }
      return
    }
    // Select tool, one hand-drawn spline picked: double-click on the curve adds a
    // point there (and picks it, ready to drag or delete).
    if (tool==='select'){
      const ed=soleEditableSpline()
      if (!ed) return
      const rect=canvasRef.current.getBoundingClientRect()
      const pos=screenToWorld(e.clientX-rect.left,e.clientY-rect.top)
      if (hitSplineNode(ed.sp,pos,12/viewTransform.scale)>=0) return
      const ins=insertSplineNode(ed.sp,pos,12/viewTransform.scale)
      if (!ins) return
      e.preventDefault()
      commit(snapshot())
      setSplines(p=>p.map((s,i)=>i===ed.idx?ins.sp:s))
      setSplineNodeSel({idx:ed.idx,node:ins.index})
      return
    }
    if (tool==='line'&&startPoint){
      e.preventDefault()
      const segsSoFar=linesRef.current.length-chainStartLenRef.current
      if (segsSoFar>0){
        // The 2nd click of this dblclick already fired a normal click just
        // before this event — since the mouse hasn't moved, that committed
        // a near-zero-length segment onto the end of the chain. Undo it.
        const last=linesRef.current[linesRef.current.length-1]
        if (last&&Math.hypot(last.x2-last.x1,last.y2-last.y1)<2/zoomRef.scale) undo(snapshot(),restore)
      }
      resetDrawState()
      return
    }
    if (tool!=='spline') return
    e.preventDefault()
    // Get current points directly from ref to avoid StrictMode double-call issue
    const pts=splinePointsRef?.current||splinePoints
    const trimmed=pts.length>1?pts.slice(0,-1):pts
    if (trimmed.length>=2){
      commit(snapshot())
      setSplines(p=>[...p,{points:trimmed,closed:splineClosed,...(drawStyle?{style:drawStyle}:{})}])
    }
    resetSpline()
  }

  function handleContextMenu(e){
    e.preventDefault()
    // Right-click ends a line chain, like Enter / double-click.
    if (tool==='line'&&startPoint){resetDrawState();return}
    if (tool==='spline'&&splinePoints.length>=2){finishSpline(splinePoints);return}
    if (tool==='mirror'&&!mirrorAccepted&&mirrorSel.length>0) setMirrorAccepted(true)
    if (tool==='movecopy'&&!moveCopyAccepted&&moveCopySel.length>0) setMoveCopyAccepted(true)
    if (tool==='rotatecopy'&&!rotateCopyAccepted&&rotateCopySel.length>0) setRotateCopyAccepted(true)
    if (tool==='resize'&&!resizeAccepted&&resizeSel.length>0) setResizeAccepted(true)
    if ((tool==='fillet'||tool==='corner')&&!filletAccepted&&filletSel.length===2) setFilletAccepted(true)
  }

  function handleMouseMove(e){
    const rect=canvasRef.current.getBoundingClientRect()
    const sx=e.clientX-rect.left,sy=e.clientY-rect.top

    // Middle mouse pan
    if (isPanningRef.current){
      const dx=e.clientX-lastPanPosRef.current.x,dy=e.clientY-lastPanPosRef.current.y
      lastPanPosRef.current={x:e.clientX,y:e.clientY}
      const vt={x:viewTransformRef.current.x+dx,y:viewTransformRef.current.y+dy,scale:viewTransformRef.current.scale}
      viewTransformRef.current=vt;zoomRef.scale=vt.scale;setViewTransform(vt)
      setMousePos({x:(sx-vt.x)/vt.scale,y:(sy-vt.y)/vt.scale})
      return
    }

    const worldPos=screenToWorld(sx,sy)

    // Dragging a spline point: snaps like the drawing tools do (geometry first,
    // then the grid), ignoring the spline's own points so it can't snap to itself.
    if (splineNodeDragRef.current&&(e.buttons&1)){
      const d=splineNodeDragRef.current
      if (!d.moved&&Math.hypot(sx-d.startScreen.x,sy-d.startScreen.y)<4) return   // still a click
      d.moved=true
      const others=splines.filter((_,i)=>i!==d.idx)
      const geo=getGeoSnap(worldPos,lines,circles,arcs,null,false,others,intersectionPts)
      const pos=geo?{x:geo.x,y:geo.y}:(gridSnap?snapToGrid(worldPos):worldPos)
      setSplineNodeDragging(true)
      setSelectLiveGeom({lines,circles,arcs,splines:splines.map((sp,i)=>i===d.idx?moveSplineNode(sp,d.node,pos):sp)})
      setMousePos(pos)
      return
    }

    // Dragging a corner: snaps like the drawing tools (to geometry that isn't
    // part of the corner, then the grid); every joined end follows.
    if (cornerDragRef.current&&(e.buttons&1)){
      const d=cornerDragRef.current
      if (!d.moved&&Math.hypot(sx-d.startScreen.x,sy-d.startScreen.y)<4) return   // still a click
      d.moved=true
      const lineIdx=new Set(d.members.filter(m=>m.kind==='line').map(m=>m.idx))
      const splIdx=new Set(d.members.filter(m=>m.kind==='spline').map(m=>m.idx))
      const geo=getGeoSnap(worldPos,lines.filter((_,i)=>!lineIdx.has(i)),circles,arcs,null,false,splines.filter((_,i)=>!splIdx.has(i)),[])
      const pos=geo?{x:geo.x,y:geo.y}:(gridSnap?snapToGrid(worldPos):worldPos)
      const moved=moveCorner(lines,splines,d.members,pos)
      setSelectLiveGeom({lines:moved.lines,circles,arcs,splines:moved.splines})
      setMousePos(pos)
      return
    }

    // Handle drag for select tool
    if (tool==='select'&&selectDragHandleRef.current&&selectDragStartRef.current&&(e.buttons&1)){
      const xform=computeHandleTransform(selectDragHandleRef.current,selectBBoxRef.current,selectDragStartRef.current,worldPos)
      const snap=selectSnapshotRef.current
      const result=applySelectionTransform(selection,snap.lines,snap.circles,snap.arcs,snap.splines,xform.anchor,xform.sx,xform.sy,xform.dx,xform.dy)
      // Lines joined to the selection's ends follow live, like a corner drag.
      setSelectLiveGeom(carrySelectionJoins(snap,result,selection))
      setMousePos(worldPos)
      return
    }

    // Drag window select tracking
    if (dragStartRef.current&&(e.buttons&1)){
      const dx=sx-dragStartRef.current.x,dy=sy-dragStartRef.current.y
      if (Math.hypot(dx,dy)>8){
        const p1=screenToWorld(dragStartRef.current.x,dragStartRef.current.y)
        const p2=screenToWorld(sx,sy)
        const r={x1:p1.x,y1:p1.y,x2:p2.x,y2:p2.y}
        dragRectRef.current=r
        setDragSelectRect(r)
      }
    }

    // Apply grid snap to mouse position during drawing
    const snappedWorld=(gridSnap&&(tool==='line'||tool==='circle'||tool==='spline'||tool==='dim'))
      ? snapToGrid(worldPos)
      : worldPos
    setMousePos(snappedWorld);updateTracking(snappedWorld)
  }

  // Keys normally reach handleKeyDown only while focus is inside this app's
  // root div. Clicking a button that then disappears (a panel's Apply, Finish
  // Sketch, a popup's Done) drops focus to the page itself, and from then on
  // Ctrl+Z, Esc, Enter and every shortcut did nothing until the canvas was
  // clicked — e.g. a Sweep popup that failed to build could not be Esc'd.
  // Keys aimed at the bare page are handed to handleKeyDown (the latest one,
  // via a ref) — but only while this app is the visible tab (both apps stay
  // mounted; the hidden one is display:none, so offsetParent is null).
  const handleKeyDownRef = useRef(null)
  handleKeyDownRef.current = handleKeyDown
  useEffect(() => {
    const onKey = e => {
      if (e.target !== document.body && e.target !== document.documentElement) return
      const root = rootDivRef.current
      if (!root || root.offsetParent === null) return
      handleKeyDownRef.current?.(e)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  function handleKeyDown(e){
    // Hold Shift while an alignment guide shows → lock the line onto it.
    if (e.key==='Shift'&&!e.repeat&&!alignLock&&startPoint&&mousePos&&tool==='line'){
      setAlignLock(captureAlignLock(startPoint,mousePos,trackedPts))
      return
    }
    if ((e.key==='t'||e.key==='T')&&!e.ctrlKey&&!e.shiftKey&&(tool==='line'||tool==='circle')){setTKeyDown(p=>!p);return}
    if ((e.key==='p'||e.key==='P')&&!e.ctrlKey&&!e.shiftKey&&tool==='line'){togglePerp();return}
    // R = Rectangle (again = centre rectangle), A = 3-point arc: the Line /
    // Circle tool modes. Esc drops the points clicked so far.
    if (!e.ctrlKey&&!e.metaKey&&!e.altKey&&tool!=='rotatecopy'&&tool!=='text'){
      if (e.key==='r'||e.key==='R'){const m=tool==='line'&&lineMode==='rect'?'rectc':'rect';pickSketchTool('line');setLineMode(m);return}
      if (e.key==='a'||e.key==='A'){pickSketchTool('circle');setCircleMode('arc3');return}
    }
    if (e.key==='Escape'&&shapeModeOn&&shapePts.length){setShapePts([]);return}
    // Dimension tool, horizontal/vertical mode: H / V lock the direction
    // (press again to release) — ahead of H's dashed-line toggle below.
    if (tool==='dim'&&(dimMode==='hv'||((dimMode==='chain'||dimMode==='baseline')&&!dimChain))&&!e.ctrlKey&&!e.shiftKey&&/^[hv]$/i.test(e.key)){
      const o=e.key.toLowerCase();setDimOrientLock(p=>p===o?null:o);return
    }
    if ((e.key==='h'||e.key==='H')&&!e.ctrlKey&&!e.shiftKey){
      if (tool==='select'&&selection.length>0){
        applySelectionStyle(getSelectionStyle(selection)==='dashed'?null:'dashed')
        return
      }
      else {setDrawStyle(p=>p==='dashed'?null:'dashed');return}
      }
    if ((e.key==='d'||e.key==='D')&&!e.ctrlKey&&!e.shiftKey){
      if (tool==='select'&&selection.length>0){
        applySelectionStyle(getSelectionStyle(selection)==='construction'?null:'construction')
        return
      }
      else {setDrawStyle(p=>p==='construction'?null:'construction');return}
      }
    if (e.ctrlKey&&e.key==='z'){e.preventDefault();undo(snapshot(),restoreSketch);return}
    if (e.ctrlKey&&e.key==='y'){e.preventDefault();redo(snapshot(),restoreSketch);return}
    if (e.ctrlKey&&e.key==='s'){e.preventDefault();handleSave();return}
    if ((e.key==='f'||e.key==='F')&&!e.ctrlKey){zoomToFit();return}

    if (tool==='trim'||tool==='delete'||tool==='extend'||tool==='trace'||tool==='text'||tool==='select'||tool==='join'){if(e.key==='Escape'){resetText();resetSelection();resetJoin();resetDim();setTool('line');return}}

    if (tool==='select'&&selection.length>0){
      // A picked spline point goes first (Delete removes just that point, not
      // the whole spline).
      if ((e.key==='Delete'||e.key==='Backspace')&&splineNodeSel&&!selectDimField){
        const nsp=deleteSplineNode(splines[splineNodeSel.idx],splineNodeSel.node)
        if (nsp){
          commit(snapshot())
          setSplines(p=>p.map((s,i)=>i===splineNodeSel.idx?nsp:s))
        } else {
          setLoadError('A spline needs at least '+(splines[splineNodeSel.idx]?.closed?3:2)+' points — select the whole spline and press Delete to remove it.')
          setTimeout(()=>setLoadError(null),4000)
        }
        setSplineNodeSel(null)
        return
      }
      // Delete selected entities
      if (e.key==='Delete'&&!selectDimField){
        commit(snapshot())
        setLines(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='line'&&s.idx===i)))
        setCircles(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='circle'&&s.idx===i)))
        setArcs(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='arc'&&s.idx===i)))
        setSplines(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='spline'&&s.idx===i)))
        setDims(p=>p.filter((_,i)=>!selection.some(s=>s.kind==='dim'&&s.idx===i)))
        resetSelection();return
      }

      // Tab: cycle field, save current input to pending dict, restore any previous value
      if (e.key==='Tab'){
        e.preventDefault()
        // Save current typed value to pending before moving
        if (selectDimField && selectDimInput) {
          setSelectDimPending(p=>({...p,[selectDimField]:selectDimInput}))
        }
        // Determine field list
        let fields=[]
        if (selection.length===1){
          const e0=selection[0]
          if (e0.kind==='line') fields=['length','angle']
          else if (e0.kind==='circle') fields=['radius']
          else if (e0.kind==='arc') fields=['radius','angle']
        } else {
          fields=['width','height']
        }
        if (!fields.length) return
        const idx=fields.indexOf(selectDimField)
        const nextField=fields[(idx+1)%fields.length]
        setSelectDimField(nextField)
        // Restore any previously typed value for this field
        setSelectDimInput(p=>{
          // We use a functional update so we read from pending via closure below
          return ''
        })
        // Restore pending value for next field after state settles
        setTimeout(()=>{
          setSelectDimPending(pending=>{
            setSelectDimInput(pending[nextField]||'')
            return pending
          })
        },0)
        return
      }

      // Typing when a field is active
      if (selectDimField){
        if (e.key==='Backspace'){
          e.preventDefault()
          setSelectDimInput(p=>{
            const n=p.slice(0,-1)
            setSelectDimPending(pd=>({...pd,[selectDimField]:n}))
            return n
          })
          return
        }
        if (/^[0-9.]$/.test(e.key)){
          setSelectDimInput(p=>{
            const n=p+e.key
            setSelectDimPending(pd=>({...pd,[selectDimField]:n}))
            return n
          })
          return
        }
        if (e.key==='Enter'||e.key==='Return'){
          e.preventDefault()
          // Save current input to pending first
          const finalPending = selectDimField
            ? {...selectDimPending,[selectDimField]:selectDimInput}
            : selectDimPending
          applySelectDims(finalPending)
          return
        }
        if (e.key==='Escape'){setSelectDimField(null);setSelectDimPending({});setSelectDimInput('');return}
      }
    }

    if (tool==='spline'){
      if (e.key==='Escape'){resetSpline();return}
      if (e.key==='c'||e.key==='C'){setSplineClosed(p=>!p);return}
      if ((e.key==='Enter'||e.key==='Return')&&splinePoints.length>=2){
        e.preventDefault();finishSpline(splinePoints);return
      }
      return
    }

    if (tool==='offset'){
      if (e.key==='Escape'){resetOffset();return}
      if (offsetEntity){
        // Typing only sets the distance — placing still requires a canvas
        // click, since the click position is what picks which side to offset
        // toward (see OffsetDistPanel.jsx).
        if (e.key==='Backspace'){setOffsetDistInput(p=>p.slice(0,-1));return}
        if (/^[0-9.]$/.test(e.key)){setOffsetDistInput(p=>p+e.key);return}
        // Fallback for when the panel's own input isn't focused (its onKeyDown
        // handles this directly, see OffsetDistPanel.jsx's commitDistance).
        // Locks in the live mouse-follow distance as a real number if nothing
        // was typed yet — previously Tab only toggled a separate
        // offsetDistLocked flag that was unreachable from here in practice
        // (the panel's auto-focused input swallows Tab via stopPropagation),
        // so pressing Tab visibly did nothing no matter how many times.
        if (e.key==='Tab'){
          e.preventDefault()
          if (!offsetDistInput && mousePos){
            setOffsetDistInput(pxToMm(offsetLiveDistPx(mousePos)).toFixed(1))
          }
          return
        }
      }
      return
    }

    if (tool==='dim'){
      // Esc cancels; Enter (or Esc) also ends a Chain / Baseline run
      if (e.key==='Escape'||(e.key==='Enter'&&dimChain)){resetDim();return}
      return
    }

    if (tool==='mirror'){
      if (e.key==='Escape'){resetMirror();return}
      if (e.key==='Tab'){e.preventDefault();if(!mirrorAccepted&&mirrorSel.length>0)setMirrorAccepted(true);return}
      return
    }

    if (tool==='movecopy'){
      if (e.key==='Escape'){resetMoveCopy();resetDrawState();return}
      if (!startPoint){
        if ((e.key==='m'||e.key==='M')&&!e.ctrlKey){setMoveCopyMode('move');return}
        if ((e.key==='c'||e.key==='C')&&!e.ctrlKey){setMoveCopyMode('copy');return}
        if (e.key==='Tab'){e.preventDefault();if(!moveCopyAccepted&&moveCopySel.length>0)setMoveCopyAccepted(true);return}
        if (moveCopyMode==='copy'&&moveCopyAccepted){
          if (e.key==='Backspace'){setMoveCopyCountInput(p=>p.length>1?p.slice(0,-1):'1');return}
          if (/^[0-9]$/.test(e.key)){setMoveCopyCountInput(p=>{const next=p==='1'?e.key:p+e.key;const n=parseInt(next)||1;return String(Math.min(100,n));});return}
        }
        return
      }
      if (e.key==='Tab'){e.preventDefault();if(focusField==='dim'){if(dimInput&&parseFloat(dimInput)>0)setDimLocked(true);setFocusField('angle')}else{if(angleInput&&parseFloat(angleInput)>=0)setAngleLocked(true);setFocusField('dim')};return}
      if (e.key==='Backspace'){if(focusField==='angle'){setAngleInput(p=>p.slice(0,-1));setAngleLocked(false)}else{setDimInput(p=>p.slice(0,-1));setDimLocked(false)};return}
      if (/^[0-9.]$/.test(e.key)){if(focusField==='angle'){setAngleLocked(false);setAngleInput(p=>p+e.key)}else{setDimLocked(false);setDimInput(p=>p+e.key)}}
      return
    }

    if (tool==='rotatecopy'){
      if (e.key==='Escape'){resetRotateCopy();resetDrawState();return}
      if (!startPoint){
        if ((e.key==='r'||e.key==='R')&&!e.ctrlKey){setRotateCopyMode('rotate');return}
        if ((e.key==='c'||e.key==='C')&&!e.ctrlKey){setRotateCopyMode('copy');return}
        if (e.key==='Tab'){e.preventDefault();if(!rotateCopyAccepted&&rotateCopySel.length>0)setRotateCopyAccepted(true);return}
        if (rotateCopyMode==='copy'&&rotateCopyAccepted){
          if (e.key==='Backspace'){setRotateCopyCountInput(p=>p.length>1?p.slice(0,-1):'1');return}
          if (/^[0-9]$/.test(e.key)){setRotateCopyCountInput(p=>{const next=p==='1'?e.key:p+e.key;const n=parseInt(next)||1;return String(Math.min(100,n));});return}
        }
        return
      }
      if (e.key==='Tab'){e.preventDefault();if(angleInput)setAngleLocked(true);return}
      if (e.key==='Backspace'){setAngleInput(p=>p.slice(0,-1));setAngleLocked(false);return}
      if (/^[0-9.-]$/.test(e.key)){setAngleLocked(false);setAngleInput(p=>p===''&&e.key==='-'?'-':p+e.key)}
      return
    }

    if (tool==='resize'){
      if (e.key==='Escape'){resetResize();return}
      if (!resizeAccepted){
        if (e.key==='Tab'){e.preventDefault();if(resizeSel.length>0)setResizeAccepted(true);return}
        return
      }
      // Accepted — type scale factor
      if (e.key==='Backspace'){setResizeScaleInput(p=>p.slice(0,-1));return}
      if (/^[0-9.]$/.test(e.key)){setResizeScaleInput(p=>p+e.key);return}
      return
    }

    if ((tool==='fillet'||tool==='corner')){
      if (e.key==='Escape'){resetFillet();return}
      if (!filletAccepted){
        if (e.key==='Tab'){e.preventDefault();if(filletSel.length===2)setFilletAccepted(true);return}
        return
      }
      // Accepted — type radius then Enter/click to apply (Tab too, as in Solid Edge)
      if (e.key==='Enter'||e.key==='Tab'){
        e.preventDefault()
        applyFillet()
        return
      }
      if (e.key==='Backspace'){setFilletRadiusInput(p=>p.slice(0,-1));return}
      if (/^[0-9.]$/.test(e.key)){setFilletRadiusInput(p=>p+e.key);return}
      return
    }

    if (tool==='circle'&&circleTanA&&circleTanB){
      if (e.key==='Escape'){resetDrawState();return}
      if (e.key==='Enter'){
        e.preventDefault()
        const r=tanCircleCurrentRadius(mousePos)
        const sol=tanCircleSolution(r,mousePos)
        if (sol){
          commit(snapshot())
          setCircles(p=>[...p,{cx:sol.best.x,cy:sol.best.y,r,...(drawStyle?{style:drawStyle}:{})}])
        }
        resetDrawState()
        return
      }
      if (e.key==='Backspace'){setDimInput(p=>p.slice(0,-1));return}
      if (/^[0-9.]$/.test(e.key)){setDimInput(p=>p+e.key);return}
      return
    }

    if (!startPoint&&!circleCenter&&!deferredTangent&&!circleTanA) return
    if (tool==='line'&&startPoint){
      if (e.key==='Escape'){
        // Cancel the WHOLE chain — see the matching comment in App3D.jsx.
        const segsSoFar=linesRef.current.length-chainStartLenRef.current
        if (segsSoFar>0){
          commit(snapshot())
          setLines(p=>p.slice(0,chainStartLenRef.current))
        }
        resetDrawState()
        return
      }
      if (e.key==='Enter'||e.key==='Return'){
        // Typed numbers not locked yet (typing went to the page, not the
        // ribbon box — every segment after the first): Enter locks them.
        if ((dimInput&&parseFloat(dimInput)>0&&!dimLocked)||(angleInput&&parseFloat(angleInput)>=0&&!angleLocked)){
          e.preventDefault();applyDimAngleLock();setFocusField('dim');return
        }
        e.preventDefault();resetDrawState();return
      }
    }
    if (e.key==='Escape'){resetDrawState();return}
    if (e.key==='Tab'){
      e.preventDefault()
      if (tool==='line'){
        if (focusField==='dim'){if(dimInput&&parseFloat(dimInput)>0)setDimLocked(true);setFocusField('angle')}
        else{if(angleInput&&parseFloat(angleInput)>=0)setAngleLocked(true);setFocusField('dim')}
      } else {if(dimInput&&parseFloat(dimInput)>0)setDimLocked(true)}
      return
    }
    if (e.key==='Backspace'){
      if(focusField==='angle'&&tool==='line'){setAngleInput(p=>p.slice(0,-1));setAngleLocked(false)}
      else{setDimInput(p=>p.slice(0,-1));setDimLocked(false)}
      return
    }
    if (/^[0-9.]$/.test(e.key)){
      if(focusField==='angle'&&tool==='line'){setAngleLocked(false);setAngleInput(p=>p+e.key)}
      else{setDimLocked(false);setDimInput(p=>p+e.key)}
    }
  }

  const drawing=startPoint||circleCenter||deferredTangent

  // ── Status bar prompt builder ─────────────────────────────────────────────
  // Returns { step, total, color, action, hints:[{k,l}] }
  // k = key label (shown as badge), l = description (shown as plain text after)
  const getStatusPrompt = () => {
    const C = {
      select:'#64B5F6', line:'#64B5F6', circle:'#2196F3', spline:'#FFB74D',
      mirror:'#CE93D8', movecopy:'#FFB74D', rotatecopy:'#80DEEA',
      resize:'#F48FB1', fillet:'#80CBC4', offset:'#A5D6A7',
      dim:'#F48FB1',    trim:'#FFAB91',   extend:'#80DEEA',
      delete:'#EF9A9A', join:'#26C6DA',   text:'#FFB74D',  trace:'#B0BEC5',
    }
    const c = C[tool] || '#aaa'
    const K = (k,l='') => ({k,l})

    if (tool==='select') {
      if (selectDimField) return { step:3, total:3, color:c,
        action:`✏ ${selectDimField}: ${selectDimInput||'_'}`,
        hints:[K('Tab','next field'), K('Enter','apply'), K('Esc')] }
      if (selection.length>0) return { step:2, total:3, color:c,
        action:`${selection.length} selected`,
        hints:[K('Tab','edit dims'), K('H','dash'), K('D','construction'), K('Del','delete')] }
      return { step:1, total:3, color:c,
        action:'Click to select',
        hints:[K('Shift+click','add'), K('drag','window')] }
    }

    if (tool==='line') {
      if (drawing) {
        if (deferredTangent) return { step:null, total:null, color:'#F48FB1',
          action:'TAN — click end point',
          hints:[K('T','toggle off'), K('Esc')] }
        return { step:null, total:null, color:c,
          action:`${dimLocked?'🔒 ':''}${dimInput||'—'} mm  ·  ${angleLocked?'🔒 ':''}${angleInput||'—'}°`,
          hints:[K('Tab','toggle field'), K('Enter','lock'), K('right-click','finish'), K('hold Shift','lock guide'), K('T','tangent'), K('Esc')] }
      }
      return { step:null, total:null, color:c,
        action:'Click first point',
        hints:[K('T','tangent'), K('P','perpendicular')] }
    }

    if (tool==='circle') {
      if (circleCenter) return { step:2, total:2, color:c,
        action:`${dimLocked?'🔒 R ':'R '}${dimInput||'—'} mm`,
        hints:[K('type + Enter','exact radius'), K('T','tangent'), K('Esc')] }
      return { step:1, total:2, color:c,
        action:'Click centre point',
        hints:[] }
    }

    if (tool==='spline') {
      if (splinePoints.length===0) return { step:1, total:3, color:c,
        action:'Click first point',
        hints:[K('Esc','cancel')] }
      return { step:2, total:3, color:c,
        action:`${splinePoints.length} pts placed`,
        hints:[K('C',splineClosed?'closed':'open'), K('dbl-click / right-click','finish'), K('Esc')] }
    }

    if (tool==='offset') {
      if (!offsetEntity) return { step:1, total:3, color:c,
        action: offsetHover ? `Click to select ${offsetHover.kind}` : 'Hover entity to select',
        hints:[] }
      const d = offsetDistInput ? parseFloat(offsetDistInput)||0
        : (mousePos ? pxToMm(distToEntity(mousePos,
            offsetEntity.kind==='line'?lines[offsetEntity.idx]:
            offsetEntity.kind==='circle'?circles[offsetEntity.idx]:
            offsetEntity.kind==='arc'?arcs[offsetEntity.idx]:splines[offsetEntity.idx],
            offsetEntity.kind)) : 0)
      return { step:'2+3', total:3, color:c,
        action:`Move to side · ${d.toFixed(1)} mm`,
        hints: offsetDistInput
          ? [K('Backspace','clear dist'), K('click','place'), K('Esc')]
          : [K('type or Tab','lock dist'), K('click','place'), K('Esc')] }
    }

    if (tool==='dim') {
      if (dimMode==='circle') return { step:1, total:1, color:c,
        action:'Click a circle or arc',
        hints:[K('Esc')] }
      if (dimMode==='angle') {
        if (dimAngleLines.length===0) return { step:1, total:3, color:c, action:'Click the first line', hints:[K('Esc')] }
        if (dimAngleLines.length===1) return { step:2, total:3, color:c, action:'Click the second line', hints:[K('Esc')] }
        return { step:3, total:3, color:c, action:'Click where the angle goes', hints:[K('Esc')] }
      }
      if (dimMode==='hole') return { step:1, total:1, color:c,
        action:'Click a hole', hints:[K('Esc')] }
      if (dimMode==='note') {
        if (!dimNoteText.trim()) return { step:1, total:3, color:c, action:'Type the note in the panel', hints:[] }
        if (dimToolStep===0) return { step:2, total:3, color:c, action:'Click what the arrow points at', hints:[K('Esc')] }
        return { step:3, total:3, color:c, action:'Click where the text goes', hints:[K('Esc')] }
      }
      if (dimChain) return { step:4, total:4, color:c,
        action:dimMode==='baseline'?'Click the next point (measured from the first)':'Click the next point',
        hints:[K('Enter','finish'),K('Esc')] }
      const hv=dimMode!=='aligned'?[K('H','horizontal'),K('V','vertical')]:[]
      if (dimToolStep===0) return { step:1, total:3, color:c,
        action:'Click the first point',
        hints:[...hv] }
      if (dimToolStep===1) return { step:2, total:3, color:c,
        action:'Click the second point',
        hints:[...hv,K('Esc')] }
      return { step:3, total:3, color:c,
        action:'Click where the dimension goes',
        hints:[...hv,K('Esc')] }
    }

    if (tool==='mirror') {
      if (!mirrorAccepted) {
        if (mirrorSel.length===0) return { step:1, total:4, color:c,
          action:'Click or drag to select',
          hints:[K('Tab','accept')] }
        return { step:2, total:4, color:c,
          action:`${mirrorSel.length} selected`,
          hints:[K('Tab','accept'), K('Esc')] }
      }
      if (!mirrorP1) return { step:3, total:4, color:c,
        action:'Click mirror line pt 1',
        hints:[K('Esc')] }
      return { step:4, total:4, color:c,
        action:'Click mirror line pt 2',
        hints:[K('Esc')] }
    }

    if (tool==='movecopy') {
      const count = Math.max(1, parseInt(moveCopyCountInput)||1)
      const modeLabel = moveCopyMode==='move' ? 'MOVE' : `COPY ×${count}`
      if (!moveCopyAccepted) {
        if (moveCopySel.length===0) return { step:1, total:5, color:c,
          action:'Click or drag to select',
          hints:[K('M','move'), K('C','copy'), K('Tab','accept')] }
        return { step:2, total:5, color:c,
          action:`${moveCopySel.length} selected  [${modeLabel}]`,
          hints:[K('C','switch to copy'), K('Tab','accept'), K('Esc')] }
      }
      if (!startPoint) return { step: moveCopyMode==='copy' ? '3+4' : '4', total:5, color:c,
        action:`Click base point  [${modeLabel}]`,
        hints: moveCopyMode==='copy'
          ? [K('C #','change count'), K('Esc')]
          : [K('C','switch to copy'), K('Esc')] }
      return { step:5, total:5, color:c,
        action:`${dimLocked?'🔒':''}${dimInput||'—'} mm  ·  ${angleLocked?'🔒':''}${angleInput||'—'}°`,
        hints:[K('Tab','next field'), K('Esc')] }
    }

    if (tool==='rotatecopy') {
      const count = Math.max(1, parseInt(rotateCopyCountInput)||1)
      const modeLabel = rotateCopyMode==='rotate' ? 'ROTATE' : `COPY ×${count}`
      if (!rotateCopyAccepted) {
        if (rotateCopySel.length===0) return { step:1, total:5, color:c,
          action:'Click or drag to select',
          hints:[K('R','rotate'), K('C','copy'), K('Tab','accept')] }
        return { step:2, total:5, color:c,
          action:`${rotateCopySel.length} selected  [${modeLabel}]`,
          hints:[K('C','switch to copy'), K('Tab','accept'), K('Esc')] }
      }
      if (!startPoint) return { step: rotateCopyMode==='copy' ? '3+4' : '4', total:5, color:c,
        action:`Click centre point  [${modeLabel}]`,
        hints: rotateCopyMode==='copy'
          ? [K('C #','change count'), K('Esc')]
          : [K('C','switch to copy'), K('Esc')] }
      return { step:5, total:5, color:c,
        action:`${angleLocked?'🔒 ':''}${angleInput||'—'}°`,
        hints:[K('Tab','lock angle'), K('Esc')] }
    }

    if (tool==='resize') {
      if (!resizeAccepted) {
        if (resizeSel.length===0) return { step:1, total:3, color:c,
          action:'Click or drag to select',
          hints:[K('Tab','accept')] }
        return { step:2, total:3, color:c,
          action:`${resizeSel.length} selected`,
          hints:[K('Tab','accept'), K('Esc')] }
      }
      const s = parseFloat(resizeScaleInput)
      return { step:3, total:3, color:c,
        action:'⇲ Scale: '+(resizeScaleInput||'—')+(s>0?'  ('+(s<1?'shrink':'grow')+')':''),
        hints:[K('type','scale factor'), K('click','anchor point'), K('Esc')] }
    }

    if (tool==='corner') return filletAccepted
      ? { step:2, total:2, color:'#EF9A9A',
          action: filletPreview?.parallel ? 'These lines never meet — click another line' : 'Corner needs two straight lines — click a line',
          hints:[K('Esc')] }
      : { step:filletSel.length+1, total:2, color:c,
          action: filletSel.length ? 'Click the second line' : 'Click a line on the side you want to keep',
          hints: filletSel.length ? [K('Esc')] : [] }
    if ((tool==='fillet'||tool==='corner')) {
      if (!filletAccepted) {
        if (filletSel.length===0) return { step:1, total:3, color:c,
          action:'Click a line or arc — or double-click a shape for every corner',
          hints:[] }
        if (filletSel.length===1) return { step:2, total:3, color:c,
          action:'Click the other line or arc',
          hints:[K('Esc')] }
        return { step:2, total:3, color:c,
          action:'2 picked',
          hints:[K('Tab','accept'), K('Esc')] }
      }
      if (filletPreview?.tooLarge) return { step:3, total:3, color:'#EF9A9A',
        action:`R ${filletRadiusInput} mm — too large`,
        hints:[K('type','smaller radius')] }
      return { step:3, total:3, color:c,
        action: filletRadiusInput ? `R ${filletRadiusInput} mm` : 'Type fillet radius',
        hints:[K('Enter','apply')] }
    }

    if (tool==='trim') return { step:null, total:null, color:c,
      action: trimPreview?.kind==='spline'&&!trimPreview.highlightPts
        ? 'No intersections' : 'Hover segment to preview',
      hints:[K('click','trim'), K('Esc','exit')] }

    if (tool==='extend') return { step:null, total:null, color:c,
      action: extendPreview ? 'Click to extend' : 'Hover near the end of a line or arc',
      hints:[K('click','extend'), K('Esc','exit')] }

    if (tool==='delete') return { step:null, total:null, color:c,
      action:'Hover entity to preview',
      hints:[K('click','delete'), K('Esc','exit')] }

    if (tool==='join') return { step:null, total:null, color:c,
      action: joinFirstPt ? 'Click target point to connect' : 'Click an endpoint to move',
      hints:[K('Esc','cancel')] }

    if (tool==='text') return { step:null, total:null, color:c,
      action:'Click for text start point',
      hints:[] }

    if (tool==='trace') return { step:null, total:null, color:c,
      action:'Click for image insert point',
      hints:[] }

    return { step:null, total:null, color:'#666', action:'', hints:[] }
  }

    const toolConfig=[
    ['select',     IconSelect,     'Select / Info',  '#64B5F6'],
    // The Line and Circle buttons show their current mode (Rectangle / 3-point arc).
    ['line',       lineMode==='rect'?IconRect:lineMode==='rectc'?IconRectCentre:IconLine, lineMode==='line'?'Line (R: rectangle)':'Rectangle — a Line tool mode', '#2196F3'],
    ['circle',     circleMode==='arc3'?IconArc3:IconCircle, circleMode==='arc3'?'3-point arc — a Circle tool mode':'Circle (A: 3-point arc)', '#2196F3'],
    ['spline',     IconSpline,     'Spline',         '#FF6F00'],
    ['fillet',     IconFillet,     'Fillet',         '#26A69A'],
    ['text',       IconText,       'Text',           '#FF9800'],
    ['offset',     IconOffset,     'Offset',         '#4CAF50'],
    ['dim',        IconDim,        'Dimension',      '#E91E63'],
    ['trace',      IconTrace,      'Trace Image',    '#607D8B'],
  ]

  const editConfig=[
    ['trim',       IconTrim,       'Trim',           '#FF5722'],
    ['delete',     IconDelete,     'Delete',         '#F44336'],
    ['extend',     IconExtend,     'Extend',         '#00ACC1'],
    ['corner',     IconCorner,     'Trim Corner — click two lines; both are trimmed or stretched to meet', '#FF7043'],
    ['join',       IconJoin,       'Join / Connect', '#76FF03'],
  ]

  const modifyConfig=[
    ['movecopy',   IconMoveCopy,   'Move / Copy',    '#FF9800'],
    ['rotatecopy', IconRotateCopy, 'Rotate / Copy',  '#00BCD4'],
    ['resize',     IconResize,     'Resize / Scale', '#E91E63'],
    ['mirror',     IconMirror,     'Mirror',         '#9C27B0'],
  ]

  const sideFit=sketchSideFit(toolConfig.length, sideH)   // tools column fits the window height
  const btnBase={border:'none',borderRadius:5,cursor:'pointer',padding:4,display:'flex',alignItems:'center',justifyContent:'center',width:68,height:68,transition:'background 0.1s'}
  const zoomPct=Math.round(viewTransform.scale*100)

  // Live size for the Rectangle / Arc panels' placeholder text
  let shapeLive=null
  if (shapeModeOn&&mousePos&&shapePts.length){
    if (tool==='line'&&shapePts.length===1){const sz=rectSize(shapeRectNow(shapePts[0],mousePos));if(sz)shapeLive={w:pxToMm(sz.w),h:pxToMm(sz.h)}}
    else if (tool==='circle'&&shapePts.length===2){const res=shapeArcNow(shapePts[0],shapePts[1],mousePos);if(res)shapeLive={r:pxToMm(res.arc.r),tangent:res.tangent}}
  }

  // Live length/angle for the LineSnapPanel's placeholder text while mid-draw
  let lineLiveLenMm=null, lineLiveAngleDeg=null
  if (tool==='line'&&startPoint&&mousePos&&!deferredTangent){
    const endPt=computeEnd(startPoint,mousePos,trackedPts)
    lineLiveLenMm=pxToMm(Math.hypot(endPt.x-startPoint.x,endPt.y-startPoint.y))
    lineLiveAngleDeg=computeLiveAngle(startPoint,endPt)
  }

  // Live radius for the CircleSnapPanel's placeholder text while mid-draw
  let circleLiveRadiusMm=null
  if (tool==='circle'&&mousePos){
    if (circleTanA&&circleTanB) circleLiveRadiusMm=pxToMm(tanCircleGuessRadius(mousePos))
    else if (circleCenter) circleLiveRadiusMm=pxToMm(Math.hypot(mousePos.x-circleCenter.x,mousePos.y-circleCenter.y))
  }

  // Live angle for the Rotate/Copy panel's placeholder text while picking the angle
  let rotateCopyLiveAngleDeg=null
  if (tool==='rotatecopy'&&rotateCopyAccepted&&startPoint&&mousePos){
    const dx=mousePos.x-startPoint.x,dy=mousePos.y-startPoint.y
    let d=Math.atan2(dy,dx)*180/Math.PI
    if (d<0) d+=360
    rotateCopyLiveAngleDeg=d
  }

  // Live distance/direction for the Move/Copy panel's placeholder text while
  // dragging out the destination point.
  let moveCopyLiveDistMm=null, moveCopyLiveAngleDeg=null
  if (tool==='movecopy'&&moveCopyAccepted&&startPoint&&mousePos){
    const dx=mousePos.x-startPoint.x,dy=mousePos.y-startPoint.y
    moveCopyLiveDistMm=pxToMm(Math.hypot(dx,dy))
    let d=Math.atan2(dy,dx)*180/Math.PI
    if (d<0) d+=360
    moveCopyLiveAngleDeg=d
  }

  // Select-tool: real input-box panel, positioned near the current selection
  let selectDimPanel=null
  if (tool==='select'&&selection.length>0&&canvasRef.current){
    const curLines   = selectLiveGeom?.lines   || lines
    const curCircles = selectLiveGeom?.circles || circles
    const curArcs    = selectLiveGeom?.arcs    || arcs
    const curSplines = selectLiveGeom?.splines || splines
    const bbox=selectionBBox(selection,curLines,curCircles,curArcs,curSplines)
    if (bbox){
      let fields=[],live={}
      if (selection.length===1){
        const e0=selection[0]
        if (e0.kind==='line'){
          const l=curLines[e0.idx]
          if (l){
            const len=pxToMm(Math.hypot(l.x2-l.x1,l.y2-l.y1))
            let ang=Math.atan2(-(l.y2-l.y1),l.x2-l.x1)*180/Math.PI;if(ang<0)ang+=360
            fields=[{key:'length',label:'Length',unit:'mm'},{key:'angle',label:'Angle',unit:'°'}]
            live={length:len,angle:ang}
          }
        } else if (e0.kind==='circle'){
          const c=curCircles[e0.idx]
          if (c){ fields=[{key:'radius',label:'Radius',unit:'mm'}]; live={radius:pxToMm(c.r)} }
        } else if (e0.kind==='arc'){
          const a=curArcs[e0.idx]
          if (a){
            const span=norm2pi(a.endAngle-a.startAngle)*180/Math.PI
            fields=[{key:'radius',label:'Radius',unit:'mm'},{key:'angle',label:'Angle',unit:'°'}]
            live={radius:pxToMm(a.r),angle:span}
          }
        }
      } else {
        fields=[{key:'width',label:'Width',unit:'mm'},{key:'height',label:'Height',unit:'mm'}]
        live={width:pxToMm(bbox.w),height:pxToMm(bbox.h)}
      }
      if (fields.length){
        const sc=viewTransform.scale
        const rect=canvasRef.current.getBoundingClientRect()
        const screenX=bbox.x2*sc+viewTransform.x
        const screenY=bbox.y1*sc+viewTransform.y
        selectDimPanel={
          left:rect.left+screenX+18,
          top:Math.max(rect.top+8,rect.top+screenY-20),
          fields, live,
        }
      }
    }
  }

  // The Drawing tab's tool ribbon (2026-11-20) — the same rows as the 3D
  // sketch's second ribbon (App3D sketchToolRibbon, ported), plus this tab's
  // own Dimension kinds. Every tool's pop-up panel is gone; their options
  // live here. (Drawn with the shared SmartStepBar from ui/StepRibbon.jsx.)
  const modifyToolColor = { movecopy: '#FF9800', rotatecopy: '#00BCD4', resize: '#E91E63', mirror: '#9C27B0' }
  const editToolColor = { trim: '#FF5722', delete: '#F44336', extend: '#00ACC1', corner: '#FF7043', join: '#76FF03' }
  const moveDistRef = useRef(null)
  const lineLenRef = useRef(null)
  const lineAngRef = useRef(null)
  const moveAngleRef = useRef(null)
  const [dimAutoMsg, setDimAutoMsg] = useState('')
  const [dimNumbersOpen, setDimNumbersOpen] = useState(false)
  function drawingToolRibbon() {
    const colorOf = t => modifyToolColor[t]
    const field = color => ({ display: 'flex', alignItems: 'center', gap: 4, height: 24, boxSizing: 'border-box',
      background: '#0a0e1a', border: `1px solid ${color}88`, borderRadius: 12, padding: '0 10px' })
    const label = (t, on) => <span style={{ color: on ? '#FF9800' : '#8fa0b8', fontFamily: 'monospace', fontSize: 10, letterSpacing: '0.06em' }}>{t}</span>
    const unit = t => <span style={{ color: '#6688aa', fontFamily: 'monospace', fontSize: 11 }}>{t}</span>
    const inputStyle = (on, w = 46) => ({ width: w, background: 'none', border: 'none', outline: 'none', color: on ? '#FF9800' : '#dce8ff',
      fontFamily: 'monospace', fontSize: 13, fontWeight: 'bold' })
    const smallBtn = (color, txt, onClick, enabled = true) => (
      <button onClick={onClick} disabled={!enabled} style={{ width: 20, height: 20, borderRadius: 10, border: `1px solid ${color}66`,
        background: 'none', color: enabled ? color : '#555', fontFamily: 'monospace', fontWeight: 'bold', fontSize: 13, lineHeight: '16px',
        padding: 0, cursor: enabled ? 'pointer' : 'default' }}>{txt}</button>
    )
    // Keys typed in a box stay in the box — except Tab / Esc, which the app's
    // key handler still needs (Tab locks the value, as it always has).
    const keepKeys = (e, onEnter) => {
      if (e.key !== 'Tab' && e.key !== 'Escape' && !e.ctrlKey && !e.metaKey) e.stopPropagation()
      if (e.key === 'Enter') onEnter?.()
    }
    // Move | Copy (or Rotate | Copy) plus the number of copies.
    const modeItems = (color, primary, primaryKey, isCopy, setMode, n, setCountText) => {
      const setCount = v => setCountText(String(Math.max(1, Math.min(100, v))))
      return [
        { label: primary, enabled: true, active: !isCopy, title: `${primary} the picked lines (${primaryKey})`, onClick: () => setMode(primary.toLowerCase()) },
        { label: 'Copy', enabled: true, active: isCopy, title: 'Leave the originals and add copies (C)', onClick: () => setMode('copy') },
        ...(isCopy ? [{ node: (
          <div style={field(color)} title="How many copies — each one a step further on">
            {label('COPIES')}
            {smallBtn(color, '−', () => setCount(n - 1), n > 1)}
            <span style={{ color: '#dce8ff', fontFamily: 'monospace', fontWeight: 'bold', fontSize: 13, minWidth: 18, textAlign: 'center' }}>{n}</span>
            {smallBtn(color, '+', () => setCount(n + 1), n < 100)}
          </div>
        ) }] : []),
      ]
    }
    const doneSelecting = (count, accept) => ({ label: '✓ Done selecting', enabled: count > 0, title: 'Finished picking (Tab)', onClick: accept })
    const selectHint = (count, what) => count === 0 ? `Click or drag over the lines you want to ${what}.`
      : `${count} picked — click more, or press Done selecting (Tab).`

    // ── Move / Copy: Select → Base point → Place ──
    if (tool === 'movecopy') {
      const color = colorOf('movecopy')
      const isCopy = moveCopyMode === 'copy'
      const n = Math.max(1, parseInt(moveCopyCountInput) || 1)
      const step = !moveCopyAccepted ? 1 : !startPoint ? 2 : 3
      // Tab hops between the two boxes; the app's key handler still sees it and locks the value.
      const hop = e => {
        if (e.key === 'Tab') { const other = e.target === moveDistRef.current ? moveAngleRef.current : moveDistRef.current; setTimeout(() => other?.focus(), 0); return }
        keepKeys(e, applyDimAngleLock)
      }
      const modes = modeItems(color, 'Move', 'M', isCopy, setMoveCopyMode, n, setMoveCopyCountInput)
      const canLock = (dimInput && parseFloat(dimInput) > 0) || (angleInput && parseFloat(angleInput) >= 0)
      const actions = step === 1 ? [...modes, { divider: true }, doneSelecting(moveCopySel.length, () => setMoveCopyAccepted(true))]
        : step === 2 ? modes
        : [
            { node: (
              <div style={field(color)} title="How far it moves (type it, then Enter to lock it)">
                {label((dimLocked ? '🔒 ' : '') + 'DISTANCE', dimLocked)}
                <input ref={moveDistRef} autoFocus value={dimInput}
                  onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) { setDimLocked(false); setDimInput(e.target.value) } }}
                  onKeyDown={hop} onFocus={() => setFocusField('dim')}
                  placeholder={moveCopyLiveDistMm != null ? moveCopyLiveDistMm.toFixed(1) : '0'} style={inputStyle(dimLocked)}/>
                {unit('mm')}
              </div>
            ) },
            { node: (
              <div style={field(color)} title="Which way it moves, in degrees (0 = right, 90 = up)">
                {label((angleLocked ? '🔒 ' : '') + 'DIRECTION', angleLocked)}
                <input ref={moveAngleRef} value={angleInput}
                  onChange={e => { if (/^-?[0-9.]*$/.test(e.target.value)) { setAngleLocked(false); setAngleInput(e.target.value) } }}
                  onKeyDown={hop} onFocus={() => setFocusField('angle')}
                  placeholder={moveCopyLiveAngleDeg != null ? moveCopyLiveAngleDeg.toFixed(1) : '0'} style={inputStyle(angleLocked)}/>
                {unit('°')}
              </div>
            ) },
            { label: '✓ Lock it in', enabled: !!canLock, title: 'Fix the typed distance / direction (Enter)', onClick: applyDimAngleLock },
          ]
      const hint = step === 1 ? selectHint(moveCopySel.length, 'move or copy')
        : step === 2 ? 'Click the point it moves FROM — a corner or centre snaps.'
        : `Click where it goes${isCopy ? (n > 1 ? ` (${n} copies, evenly spaced)` : ' (a copy)') : ''} — or type a distance and direction, Enter, then click.`
      return {
        op: isCopy ? 'COPY' : 'MOVE', color, hint, action: actions,
        steps: [{ id: 1, label: 'Select' }, { id: 2, label: 'Base point' }, { id: 3, label: 'Place' }],
        currentStep: step,
        onStepBack: id => {
          if (id === 1) { setMoveCopyAccepted(false); setStartPoint(null) }
          if (id === 2) setStartPoint(null)
        },
      }
    }

    // ── Rotate / Copy: Select → Centre → Angle ──
    if (tool === 'rotatecopy') {
      const color = colorOf('rotatecopy')
      const isCopy = rotateCopyMode === 'copy'
      const n = Math.max(1, parseInt(rotateCopyCountInput) || 1)
      const step = !rotateCopyAccepted ? 1 : !startPoint ? 2 : 3
      const lock = () => { if (angleInput) setAngleLocked(true) }
      const modes = modeItems(color, 'Rotate', 'R', isCopy, setRotateCopyMode, n, setRotateCopyCountInput)
      const actions = step === 1 ? [...modes, { divider: true }, doneSelecting(rotateCopySel.length, () => setRotateCopyAccepted(true))]
        : step === 2 ? modes
        : [
            { node: (
              <div style={field(color)} title="How far it turns, in degrees (anticlockwise; a minus number turns clockwise)">
                {label((angleLocked ? '🔒 ' : '') + 'ANGLE', angleLocked)}
                <input autoFocus value={angleInput}
                  onChange={e => { if (/^-?[0-9.]*$/.test(e.target.value)) { setAngleLocked(false); setAngleInput(e.target.value) } }}
                  onKeyDown={e => keepKeys(e, lock)}
                  placeholder={rotateCopyLiveAngleDeg != null ? rotateCopyLiveAngleDeg.toFixed(1) : '0'} style={inputStyle(angleLocked)}/>
                {unit('°')}
              </div>
            ) },
            { label: '✓ Lock it in', enabled: !!angleInput, title: 'Fix the typed angle (Enter)', onClick: lock },
          ]
      const hint = step === 1 ? selectHint(rotateCopySel.length, 'rotate or copy round a point')
        : step === 2 ? 'Click the centre it turns round — a corner or centre snaps.'
        : `Move the mouse round to turn it${isCopy ? (n > 1 ? ` (${n} copies, evenly spaced)` : ' (a copy)') : ''} and click — or type an angle, Enter, then click.`
      return {
        op: isCopy ? 'ROTATE COPY' : 'ROTATE', color, hint, action: actions,
        steps: [{ id: 1, label: 'Select' }, { id: 2, label: 'Centre' }, { id: 3, label: 'Angle' }],
        currentStep: step,
        onStepBack: id => {
          if (id === 1) { setRotateCopyAccepted(false); setStartPoint(null) }
          if (id === 2) setStartPoint(null)
        },
      }
    }

    // ── Scale: Select → Scale (type it, then click the point that stays put) ──
    if (tool === 'resize') {
      const color = colorOf('resize')
      const step = !resizeAccepted ? 1 : 2
      const sc = parseFloat(resizeScaleInput)
      const actions = step === 1 ? [doneSelecting(resizeSel.length, () => setResizeAccepted(true))]
        : [
            { node: (
              <div style={field(color)} title="How much bigger — 2 doubles it, 0.5 halves it">
                {label('SCALE')}
                <input autoFocus value={resizeScaleInput}
                  onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setResizeScaleInput(e.target.value) }}
                  onKeyDown={e => keepKeys(e, () => e.target.blur())} onFocus={e => e.target.select()}
                  placeholder="1" style={inputStyle(false, 40)}/>
                {unit('×')}
              </div>
            ) },
            { label: '½', enabled: true, active: resizeScaleInput === '0.5', title: 'Half size', onClick: () => setResizeScaleInput('0.5') },
            { label: '2×', enabled: true, active: resizeScaleInput === '2', title: 'Double size', onClick: () => setResizeScaleInput('2') },
          ]
      const hint = step === 1 ? selectHint(resizeSel.length, 'scale')
        : !(sc > 0) ? 'Type how much bigger (2 = double, 0.5 = half).'
        : `${sc < 1 ? 'Shrinks' : sc > 1 ? 'Grows' : 'Keeps'} it ×${sc} — click the point that stays still (a corner or centre snaps).`
      return {
        op: 'SCALE', color, hint, action: actions,
        steps: [{ id: 1, label: 'Select' }, { id: 2, label: 'Scale' }],
        currentStep: step,
        onStepBack: id => { if (id === 1) setResizeAccepted(false) },
      }
    }

    // ── Mirror: Select → Mirror line (two clicks) ──
    if (tool === 'mirror') {
      const color = colorOf('mirror')
      const step = !mirrorAccepted ? 1 : 2
      const hint = step === 1 ? selectHint(mirrorSel.length, 'mirror')
        : !mirrorP1 ? 'Click the first point of the mirror line (an axis or line end snaps).'
        : 'Click the second point — the picked lines flip across this line.'
      return {
        op: 'MIRROR', color, hint,
        action: step === 1 ? [doneSelecting(mirrorSel.length, () => setMirrorAccepted(true))] : null,
        steps: [{ id: 1, label: 'Select' }, { id: 2, label: 'Mirror line' }],
        currentStep: step,
        onStepBack: id => { if (id === 1) { setMirrorAccepted(false); setMirrorP1(null) } },
      }
    }

    // ── Fillet / Chamfer: Pick two lines (or double-click a shape) → Size ──
    if (tool === 'fillet') {
      const color = '#26A69A'
      const chamfer = filletMode === 'chamfer'
      const chain = filletSel[0]?.kind === 'chain'
      const step = (filletSel.length === 2 || chain) ? 2 : 1
      const pv = filletPreview
      const canApply = parseFloat(filletRadiusInput) > 0 && !pv?.tooLarge && !pv?.needLines
      const modes = [
        { label: 'Round', enabled: true, active: !chamfer, title: 'Round the corner', onClick: () => setFilletMode('fillet') },
        { label: 'Chamfer', enabled: true, active: chamfer, title: 'Cut the corner off straight', onClick: () => setFilletMode('chamfer') },
      ]
      const actions = step === 1 ? modes : [
        ...modes, { divider: true },
        { node: (
          <div style={field(color)} title={chamfer ? 'How far back along each line the cut starts' : 'How big the rounding is'}>
            {label(chamfer ? 'DISTANCE' : 'RADIUS')}
            <input autoFocus value={filletRadiusInput}
              onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setFilletRadiusInput(e.target.value) }}
              onKeyDown={e => keepKeys(e, () => { if (canApply) applyFillet() })} onFocus={e => e.target.select()}
              placeholder="0" style={inputStyle(false, 40)}/>
            {unit('mm')}
          </div>
        ) },
        { label: '✓ Apply', enabled: canApply, title: 'Round / cut the corner (Enter)', onClick: () => applyFillet() },
      ]
      const hint = step === 1
        ? (filletSel.length === 0 ? `Click two lines that meet (or double-click a shape for every corner) to ${chamfer ? 'chamfer' : 'round'}.`
          : 'Click the second line.')
        : pv?.needLines ? 'Chamfer needs two straight lines — pick lines, or switch to Round.'
        : pv?.tooLarge ? `Too big for ${(pv.count || 0) > 1 ? 'these corners' : 'this corner'} — type a smaller number.`
        : `Type the ${chamfer ? 'distance' : 'radius'}${(pv?.count || 0) > 1 ? ` (${pv.count} corners)` : ''}, then Enter, Apply or click.`
      return {
        op: chamfer ? 'CHAMFER' : 'FILLET', color, hint, action: actions,
        steps: [{ id: 1, label: 'Pick two lines' }, { id: 2, label: 'Size' }],
        currentStep: step,
        onStepBack: id => { if (id === 1) resetFillet() },
      }
    }

    // ── Offset: Pick a line / circle / curve → Distance (and side) ──
    if (tool === 'offset') {
      const color = '#4CAF50'
      const step = offsetEntity ? 2 : 1
      const ent = offsetEntity && (offsetEntity.kind === 'line' ? lines[offsetEntity.idx] : offsetEntity.kind === 'circle' ? circles[offsetEntity.idx]
        : offsetEntity.kind === 'arc' ? arcs[offsetEntity.idx] : splines[offsetEntity.idx])
      const live = step === 2 && mousePos && ent ? pxToMm(offsetLiveDistPx(mousePos)) : null
      const setDist = () => { if (!offsetDistInput && live != null) setOffsetDistInput(live.toFixed(1)) }
      const offModeBtns = [
        { label: 'CHAIN', enabled: true, active: offsetChain, title: 'Copy the whole joined outline (lines and arcs), corners joined', onClick: () => setOffsetChain(true) },
        { label: 'ONE', enabled: true, active: !offsetChain, title: 'Copy just the piece you click', onClick: () => setOffsetChain(false) },
      ]
      return {
        op: 'OFFSET', color,
        steps: [{ id: 1, label: 'Pick' }, { id: 2, label: 'Distance' }],
        currentStep: step,
        action: [...offModeBtns, ...(step === 1 ? [] : [{ divider: true },
          { node: (
            <div style={field(color)} title="How far away the copy sits — follows the mouse until you type">
              {label('DISTANCE')}
              <input autoFocus value={offsetDistInput}
                onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setOffsetDistInput(e.target.value) }}
                onKeyDown={e => { if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); setDist(); return } keepKeys(e, setDist) }}
                placeholder={live != null ? live.toFixed(1) : '0'} style={inputStyle(false, 46)}/>
              {unit('mm')}
            </div>
          ) },
          { label: '✓ Set distance', enabled: !!offsetPreview && !offsetPreview.error, title: 'Fix the distance (Enter) — then click the side to place it', onClick: setDist },
        ])],
        hint: step === 1 ? (offsetChain ? 'Click a line or arc of an outline to copy the whole joined shape.' : 'Click the line, circle or curve to make a parallel copy of.')
          : offsetPreview?.error ? 'That’s too far — the shape folds over. Try a smaller distance.'
          : offsetDistInput ? `${offsetDistInput} mm — move the mouse to the side you want, then click to place it.`
          : 'Move the mouse to set the distance and side (or type a distance), then click to place it.',
        onStepBack: id => { if (id === 1) resetOffset() },
      }
    }

    // ── Draw tools: Line (and its Rectangle modes), Circle (and 3-point arc) ──
    // (Their flyouts — LineSnapPanel, RectPanel, CircleSnapPanel, ArcPanel —
    // are gone; the mode buttons, T / P and the size boxes live here.)
    if (tool === 'line' || tool === 'circle') {
      const color = '#2196F3'
      const isLine = tool === 'line'
      // Mode buttons with their picture above a small label (as in the old flyout).
      const modeBtn = (id, lbl, title, on, pick) => ({ node: (
        <button title={title} onClick={pick} style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
          width: 54, height: 40, boxSizing: 'border-box', padding: '2px 0', borderRadius: 7, cursor: 'pointer', fontFamily: 'monospace',
          background: on ? color + '33' : 'transparent', border: `1px solid ${on ? color : '#3a3a5a'}`,
        }}>
          <ShapeModeIcon id={id} color={on ? color : '#8a93a6'} size={20}/>
          <span style={{ fontSize: 8.5, letterSpacing: '0.05em', color: on ? color : '#8a93a6' }}>{lbl}</span>
        </button>
      ) })
      const modeBtns = isLine
        ? [['line', 'LINE', 'Draw lines'], ['rect', 'RECT', 'Rectangle — corner to corner (R)'], ['rectc', 'CENTRE', 'Rectangle — centre to corner (R again)']]
            .map(([id, lbl, title]) => modeBtn(id, lbl, title, lineMode === id, () => chooseLineMode(id)))
        : [['circle', 'CIRCLE', 'Draw circles'], ['arc3', '3-PT ARC', '3-point arc — start, end, then bend it (A)']]
            .map(([id, lbl, title]) => modeBtn(id, lbl, title, circleMode === id, () => chooseCircleMode(id)))
      // A size box: shows the live value until you type; Enter locks it and
      // hands the keys back to the sketch (so the next Enter finishes).
      const sizeBox = ({ name, value, locked, onChange, live, onEnter, unitTxt = 'mm', title, autoFocus = false, re = /^[0-9.]*$/, ref }) => ({ node: (
        <div style={field(color)} title={title}>
          {label((locked ? '🔒 ' : '') + name, locked)}
          <input ref={ref} autoFocus={autoFocus} value={value}
            onFocus={() => { if (ref === lineLenRef) setFocusField('dim'); else if (ref === lineAngRef) setFocusField('angle') }}
            onBlur={() => { if (ref === lineLenRef || ref === lineAngRef) setFocusField('dim') }}   // typing on the page after a box starts at LENGTH
            onChange={e => { if (re.test(e.target.value)) onChange(e.target.value) }}
            onKeyDown={e => {
              if (e.key === 'Tab' && ref) {
                const other = ref === lineLenRef ? lineAngRef.current : ref === lineAngRef ? lineLenRef.current
                  : ref === rectWRef ? rectHRef.current : ref === rectHRef ? rectWRef.current : null
                // at once: a delayed select ate keys typed straight after Tab. Stop it
                // reaching the page's Tab (that flipped focusField too, so page typing
                // for the next segment went into the wrong number).
                if (other) { e.preventDefault(); e.stopPropagation(); other.focus(); other.select(); if (ref === lineLenRef || ref === lineAngRef) setFocusField(ref === lineLenRef ? 'angle' : 'dim'); return }
              }
              keepKeys(e, () => { onEnter?.(); e.target.blur() })
            }}
            placeholder={live != null ? live.toFixed(1) : '—'} style={inputStyle(locked, 46)}/>
          {unit(unitTxt)}
        </div>
      ) })

      if (isLine && lineMode !== 'line') {
        const centre = lineMode === 'rectc'
        const step = shapePts.length > 0 ? 2 : 1
        // Enter with both sizes typed places it; the mouse picks which way it goes.
        const placeTypedRect = () => { if (shapePts.length === 1 && mousePos && parseFloat(rectW) > 0 && parseFloat(rectH) > 0) handleShapeClick(mousePos) }
        return {
          op: centre ? 'CENTRE RECTANGLE' : 'RECTANGLE', color,
          steps: [{ id: 1, label: centre ? 'Centre' : 'First corner' }, { id: 2, label: 'Opposite corner' }],
          currentStep: step,
          action: [...modeBtns, { divider: true },
            sizeBox({ name: 'WIDTH', value: rectW, locked: rectW !== '' && parseFloat(rectW) > 0, onChange: setRectW, live: shapeLive?.w ?? null, title: 'Type a width to lock it (used for one rectangle) — Tab goes to height', ref: rectWRef, onEnter: placeTypedRect }),
            sizeBox({ name: 'HEIGHT', value: rectH, locked: rectH !== '' && parseFloat(rectH) > 0, onChange: setRectH, live: shapeLive?.h ?? null, title: 'Type a height to lock it (used for one rectangle) — Tab goes to width', ref: rectHRef, onEnter: placeTypedRect }),
          ],
          hint: step === 1 ? (centre ? 'Click the centre of the rectangle.' : 'Click the first corner.') + ' Typing a width or height locks it. Esc starts again.'
            : (rectW && rectH ? 'Press Enter (or click) to place it — the mouse picks which way it goes.'
              : 'Click the opposite corner — or type a width, Tab, a height, then Enter.'),
          onStepBack: id => { if (id === 1) setShapePts([]) },
        }
      }
      if (isLine) {
        const drawing = !!startPoint && !deferredTangent
        const canLock = (dimInput && parseFloat(dimInput) > 0) || (!pKeyDown && angleInput && parseFloat(angleInput) >= 0)
        return {
          op: tKeyDown ? 'TANGENT LINE' : pKeyDown ? 'SQUARE LINE' : 'LINE', color,
          steps: [{ id: 1, label: 'Start' }, { id: 2, label: 'End' }],
          currentStep: drawing ? 2 : 1,
          action: [...modeBtns, { divider: true },
            { label: 'T', enabled: true, active: tKeyDown, title: 'Tangent — start the line touching a circle (T)', onClick: () => setTKeyDown(p => !p) },
            { label: 'P', enabled: true, active: pKeyDown, title: 'Perpendicular — square off a line (P)', onClick: togglePerp },
            ...(drawing ? [{ divider: true },
              sizeBox({ name: 'LENGTH', value: dimInput, locked: dimLocked, onChange: v => { setDimLocked(false); setDimInput(v) }, live: lineLiveLenMm,
                onEnter: applyDimAngleLock, title: 'Type a length, Enter locks it', autoFocus: true, ref: lineLenRef }),
              ...(pKeyDown ? [] : [sizeBox({ name: 'ANGLE', value: angleInput, locked: angleLocked, onChange: v => { setAngleLocked(false); setAngleInput(v) }, live: lineLiveAngleDeg,
                onEnter: applyDimAngleLock, unitTxt: '°', title: 'Type an angle (0 = right, 90 = up), Enter locks it', ref: lineAngRef })]),
              { label: '✓ Lock it in', enabled: !!canLock, title: 'Fix the typed length / angle', onClick: applyDimAngleLock },
            ] : []),
          ],
          hint: !drawing
            ? (tKeyDown ? 'Click near a circle’s edge to start a line that touches it.'
              : pKeyDown ? 'Click a line to start a line square off it.'
              : 'Click to start a line — it snaps to ends, middles and centres.')
            : pKeyDown ? 'Move to pick a side, then click (or type a length) — this line comes out square.'
            : 'Click the end — or type a length / angle and press Enter to lock it. Enter or double-click finishes the line.',
          onStepBack: id => { if (id === 1) resetDrawState() },
        }
      }
      if (circleMode === 'arc3') {
        const step = shapePts.length + 1
        return {
          op: '3-POINT ARC', color,
          steps: [{ id: 1, label: 'Start' }, { id: 2, label: 'End' }, { id: 3, label: 'Bend' }],
          currentStep: Math.min(3, step),
          action: [...modeBtns, { divider: true },
            sizeBox({ name: 'RADIUS', value: arcR, locked: arcR !== '' && parseFloat(arcR) > 0, onChange: setArcR, live: shapeLive?.r ?? null, title: 'Type a radius to lock it (used for one arc)' })],
          hint: step === 1 ? 'Click where the arc starts.' : step === 2 ? 'Click where it ends.'
            : shapeLive?.tangent ? 'Tangent! Click to place it.' : 'Move the mouse to bend it, then click. It snaps to a tangent when it lines up with a line it starts or ends on.',
          onStepBack: id => { if (id === 1) setShapePts([]); if (id === 2) setShapePts(p => p.slice(0, 1)) },
        }
      }
      const drawing = !!circleCenter || (!!circleTanA && !!circleTanB)
      return {
        op: tKeyDown || circleTanA ? 'TANGENT CIRCLE' : 'CIRCLE', color,
        steps: [{ id: 1, label: tKeyDown || circleTanA ? 'Two circles' : 'Centre' }, { id: 2, label: 'Size' }],
        currentStep: drawing ? 2 : 1,
        action: [...modeBtns, { divider: true },
          { label: 'T', enabled: true, active: tKeyDown, title: 'Tangent — a circle touching two others (T)', onClick: () => setTKeyDown(p => !p) },
          ...(drawing ? [{ divider: true },
            sizeBox({ name: 'RADIUS', value: dimInput, locked: dimLocked, onChange: v => { setDimLocked(false); setDimInput(v) }, live: circleLiveRadiusMm,
              onEnter: applyCircleRadius, title: 'Type a radius, Enter locks it', autoFocus: true }),
            { label: '✓ Lock it in', enabled: !!(dimInput && parseFloat(dimInput) > 0), title: 'Fix the typed radius', onClick: applyCircleRadius },
          ] : []),
        ],
        hint: circleTanA && circleTanB ? 'Move to size it (or type a radius), then click to place it.'
          : circleTanA ? 'Click a different circle’s edge.'
          : circleCenter ? 'Click to set the size — or type a radius, press Enter, then click.'
          : tKeyDown ? 'Click a circle’s edge (then a second one) for a circle touching both.'
          : 'Click the centre of the circle.',
        onStepBack: id => { if (id === 1) resetDrawState() },
      }
    }

    // ── Spline: First point → More points, Open | Closed loop (C) ──
    if (tool === 'spline') {
      const color = '#FF6F00'
      const has = splinePoints.length > 0
      const pic = (id, lbl, title, on, onClick, draw) => ({ node: (
        <button title={title} onClick={onClick} style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
          width: 54, height: 40, boxSizing: 'border-box', padding: '2px 0', borderRadius: 7, cursor: 'pointer', fontFamily: 'monospace',
          background: on ? color + '33' : 'transparent', border: `1px solid ${on ? color : '#3a3a5a'}`,
        }}>
          <svg width="20" height="20" viewBox="0 0 22 22">{draw(on ? color : '#8a93a6')}</svg>
          <span style={{ fontSize: 8.5, letterSpacing: '0.05em', color: on ? color : '#8a93a6' }}>{lbl}</span>
        </button>
      ) })
      return {
        op: splineClosed ? 'SPLINE LOOP' : 'SPLINE', color,
        steps: [{ id: 1, label: 'First point' }, { id: 2, label: 'More points' }],
        currentStep: has ? 2 : 1,
        action: [
          pic('open', 'OPEN', 'An open curve — ends where you stop', !splineClosed, () => setSplineClosed(false),
            c => <><path d="M3 16 C7 4, 12 18, 19 6" stroke={c} strokeWidth="2" fill="none" strokeLinecap="round"/><circle cx="3" cy="16" r="1.8" fill={c}/><circle cx="19" cy="6" r="1.8" fill={c}/></>),
          pic('closed', 'LOOP', 'A closed loop — joins back to the start (C)', splineClosed, () => setSplineClosed(true),
            c => <path d="M11 3 C18 3, 20 10, 16 15 C12 20, 4 19, 3 12 C2 6, 6 3, 11 3 Z" stroke={c} strokeWidth="2" fill="none"/>),
        ],
        hint: !has ? 'Click points along the curve. LOOP (or C) makes it join back to the start.'
          : `Keep clicking points — double-click, right-click or Enter to finish${splineClosed ? ' (it joins back to the start)' : ''}.`,
        onStepBack: id => { if (id === 1) resetSpline() },
      }
    }

    // ── Select ──
    if (tool === 'select') {
      const color = '#64B5F6'
      const n = selection.length
      const spline = n === 1 && selection[0].kind === 'spline'
      const sizes = selectDimPanel
      const curStyle = n ? getSelectionStyle(selection) : null
      const apply = () => applySelectDims(selectDimPending)
      const actions = !n ? null : [
        { label: 'Firm', enabled: true, active: curStyle == null, title: 'A solid line', onClick: () => applySelectionStyle(null) },
        { label: 'Dashed', enabled: true, active: curStyle === 'dashed', title: 'A dashed (hidden) line', onClick: () => applySelectionStyle('dashed') },
        { label: 'Construction', enabled: true, active: curStyle === 'construction', title: 'Reference only', onClick: () => applySelectionStyle('construction') },
        ...(sizes ? [{ divider: true }, ...sizes.fields.map((f, i) => ({ node: (
          <div style={field(color)} title={`Type a new ${f.label.toLowerCase()}, then Enter or Apply`}>
            {label(f.label.toUpperCase())}
            <input value={selectDimPending[f.key] || ''}
              onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setSelectDimPending(p => ({ ...p, [f.key]: e.target.value })) }}
              onKeyDown={e => keepKeys(e, apply)}
              placeholder={sizes.live?.[f.key] != null ? sizes.live[f.key].toFixed(2) : '0'}
              style={inputStyle(false, i === 0 ? 52 : 46)}/>
            {unit(f.unit)}
          </div>
        ) })), { label: '✓ Apply', enabled: Object.values(selectDimPending).some(v => v), title: 'Use the typed sizes (Enter)', onClick: apply }] : []),
        { divider: true },
        { label: 'Clear', enabled: true, title: 'Let go of the picked lines (Esc)', onClick: () => resetSelection() },
      ]
      return {
        op: 'SELECT', color,
        steps: [{ id: 1, label: n ? 'Picked' : 'Pick' }], currentStep: 1,
        hint: !n ? 'Click or drag a box to pick. Drag a corner to move it.'
          : spline ? 'Drag a point to reshape the curve, double-click it to add a point, Delete removes the picked point.'
          : `${n} picked — type a new size and press Enter (click a dot on the shape to choose what stays put), drag the handles, or press Delete. Esc lets go.`,
        action: actions,
      }
    }

    // ── Dimension: the kind, its options, Auto sizes and the sheet's number style ──
    if (tool === 'dim') {
      const color = '#E91E63'
      const running = !!dimChain
      const kindBtn = m => ({ node: (
        <button title={m.title} onClick={() => { setDimMode(m.id); resetDim() }} style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
          width: 50, height: 40, boxSizing: 'border-box', padding: '2px 0', borderRadius: 7, cursor: 'pointer', fontFamily: 'monospace',
          background: dimMode === m.id ? color + '33' : 'transparent', border: `1px solid ${dimMode === m.id ? color : '#3a3a5a'}`,
        }}>
          <DimModeIcon id={m.id} color={dimMode === m.id ? color : '#8a93a6'}/>
          <span style={{ fontSize: 7.5, letterSpacing: '0.02em', color: dimMode === m.id ? color : '#8a93a6' }}>{m.label}</span>
        </button>
      ) })
      const chip = (lbl, on, onClick, title) => ({ label: lbl, enabled: true, active: on, title, onClick })
      const extra = []
      if (dimMode === 'hv' || ((dimMode === 'chain' || dimMode === 'baseline') && !running))
        extra.push(chip('Auto', !dimOrientLock, () => setDimOrientLock(null), 'Drag up/down for horizontal, sideways for vertical'),
          chip('H', dimOrientLock === 'h', () => setDimOrientLock('h'), 'Always horizontal'), chip('V', dimOrientLock === 'v', () => setDimOrientLock('v'), 'Always vertical'))
      if (dimMode === 'circle')
        extra.push(chip('Auto', dimCircleKind === 'auto', () => setDimCircleKind('auto'), 'Diameter for circles, radius for arcs'),
          chip('⌀', dimCircleKind === 'diameter', () => setDimCircleKind('diameter'), 'Diameter'), chip('R', dimCircleKind === 'radius', () => setDimCircleKind('radius'), 'Radius'))
      if (dimMode === 'note')
        extra.push({ node: (
          <div style={field(color)} title="The note's text">
            {label('NOTE')}
            <input value={dimNoteText} onChange={e => setDimNoteText(e.target.value)} maxLength={40} placeholder="e.g. M6 THREAD"
              onKeyDown={e => keepKeys(e, () => e.target.blur())} style={{ ...inputStyle(false, 110), textTransform: 'uppercase' }}/>
          </div>
        ) })
      if (running) extra.push({ label: '✓ Finish', enabled: true, title: 'End the row of dimensions (Enter)', onClick: resetDim })
      const st = dimStyle
      const numbers = (
        <div style={{ position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 300, background: '#0f1428', border: `1px solid ${color}`,
          borderRadius: 8, padding: '8px 10px', fontFamily: 'monospace', display: 'flex', flexDirection: 'column', gap: 6, whiteSpace: 'nowrap' }}>
          {[['DECIMALS', [0, 1, 2].map(d => [String(d), st.decimals === d, () => setDimStyle({ ...st, decimals: d })])],
            ['UNITS', [['40', !st.units, () => setDimStyle({ ...st, units: false })], ['40 mm', !!st.units, () => setDimStyle({ ...st, units: true })]]],
            ['TEXT', [2.5, 3.5, 5].map(h => [String(h), st.textMm === h, () => setDimStyle({ ...st, textMm: h })])]].map(([name, opts]) => (
            <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 62, fontSize: 9, color: '#8fa0b8' }}>{name}</span>
              {opts.map(([t, on, f]) => (
                <button key={t} onClick={f} style={{ padding: '3px 8px', borderRadius: 10, cursor: 'pointer', fontFamily: 'monospace', fontSize: 10,
                  background: on ? color + '33' : 'transparent', color: on ? color : '#8a93a6', border: `1px solid ${on ? color : '#3a3a5a'}` }}>{t}</button>
              ))}
            </div>
          ))}
        </div>
      )
      const tip = dimMode === 'hv' ? (dimOrientLock ? `Locked ${dimOrientLock === 'h' ? 'horizontal' : 'vertical'} — click two points, then where it goes.` : 'Click two points, then drag up/down for horizontal or sideways for vertical, and click.')
        : dimMode === 'aligned' ? 'Click two points — it measures straight from one to the other — then click where it goes.'
        : dimMode === 'circle' ? 'Click a circle or arc, then where the size goes (small holes get a leader outside).'
        : dimMode === 'chain' ? (running ? 'Click each next point · Enter or Finish ends the row.' : 'Place the first dimension, then keep clicking points.')
        : dimMode === 'baseline' ? (running ? 'Click each next point · Enter or Finish ends it.' : 'The first point is the edge everything is measured from.')
        : dimMode === 'hole' ? 'Click a hole — same-size holes in the same view are counted ("4× ⌀10").'
        : dimMode === 'note' ? (dimNoteText.trim() ? 'Click the arrow tip, then where the text goes.' : 'Type the note in the NOTE box first.')
        : dimAngleLines.length === 0 ? 'Click two lines.' : dimAngleLines.length === 1 ? 'Now the second line.' : 'Move to pick the side, then click.'
      return {
        op: 'DIMENSION', color,
        steps: [{ id: 1, label: 'Measure' }], currentStep: 1,
        action: [
          ...DIM_MODES.map(kindBtn),
          ...(extra.length ? [{ divider: true }, ...extra] : []),
          { divider: true },
          { label: '⚡ Auto sizes', enabled: true, title: 'Overall width, height and depth on the generated views — each shown once',
            onClick: () => { const n = addAutoSizes(); setDimAutoMsg(n ? `Added ${n} overall size${n > 1 ? 's' : ''}.` : 'Generate the orthographic views first.') } },
          { label: '⚙ Numbers', enabled: true, active: dimNumbersOpen, title: 'Decimals, units and text size — for the whole sheet',
            onClick: () => setDimNumbersOpen(o => !o), popover: dimNumbersOpen ? numbers : null },
        ],
        hint: dimAutoMsg ? dimAutoMsg + ' ' + tip : tip,
      }
    }

    // ── Text: WORDS / SIZE / ANGLE / FONT, a faint copy follows the mouse ──
    if (tool === 'text') {
      const color = '#FF9800'
      const box = (name, value, set, w, unitTxt, title, re) => ({ node: (
        <div style={field(color)} title={title}>
          {label(name)}
          <input value={value} onChange={e => { if (!re || re.test(e.target.value)) set(e.target.value) }}
            onKeyDown={e => keepKeys(e, () => e.target.blur())} onFocus={e => e.target.select()}
            style={inputStyle(false, w)}/>
          {unitTxt && unit(unitTxt)}
        </div>
      ) })
      return {
        op: 'TEXT', color,
        steps: [{ id: 1, label: 'Type & place' }], currentStep: 1,
        action: [
          box('WORDS', textWords, setTextWords, 120, null, 'The words to add'),
          box('SIZE', textSizeMm, setTextSizeMm, 32, 'mm', 'How tall the capital letters are', /^[0-9.]*$/),
          box('ANGLE', textAngleDeg, setTextAngleDeg, 32, '°', 'Turns the words (0 = level)', /^-?[0-9.]*$/),
          { node: (
            <div style={field(color)} title="The font">
              {label('FONT')}
              <select value={textFontLabel} onChange={e => {
                  if (e.target.value === '__upload') { textFileRef.current?.click(); return }
                  const pr = PRESET_FONTS.find(f => f.label === e.target.value); if (pr) pickTextFont(pr)
                }}
                style={{ background: '#0a0e1a', color: '#dce8ff', border: 'none', outline: 'none', fontFamily: 'monospace', fontSize: 12, cursor: 'pointer' }}>
                {!PRESET_FONTS.some(f => f.label === textFontLabel) && textFontLabel && <option value={textFontLabel}>{textFontLabel}</option>}
                {PRESET_FONTS.map(f => <option key={f.label} value={f.label}>{f.label}</option>)}
                <option value="__upload">Upload a font…</option>
              </select>
              <input ref={textFileRef} type="file" accept=".ttf,.otf,.woff" style={{ display: 'none' }}
                onChange={e => {
                  const file = e.target.files?.[0]; if (!file) return
                  setTextFontMsg('Loading font…')
                  loadFontFromFile(file)
                    .then(f => { setTextFont(f); setTextFontLabel(file.name.replace(/\.[^.]+$/, '')); setTextFontMsg(null) })
                    .catch(err => setTextFontMsg('Could not load the font: ' + err.message))
                  e.target.value = ''
                }}/>
            </div>
          ) },
        ],
        hint: textFontMsg || (!textWords.trim() ? 'Type some words in the WORDS box.'
          : 'Move the mouse to see the words, then click where they start (their bottom-left). Click again to add more.'),
      }
    }
    // ── Trace: pick a picture, its settings, then click to place the outline ──
    if (tool === 'trace') {
      const color = '#22c55e'
      const slider = (name, value, set, min, max, step, title, fmt) => ({ node: (
        <div style={field(color)} title={title}>
          {label(name)}
          <input type="range" min={min} max={max} step={step} value={value}
            onChange={e => set(step < 1 ? parseFloat(e.target.value) : parseInt(e.target.value))}
            style={{ width: 80, accentColor: color, cursor: 'pointer' }}/>
          <span style={{ color: '#dce8ff', fontFamily: 'monospace', fontSize: 11, minWidth: 26 }}>{fmt(value)}</span>
        </div>
      ) })
      const picked = !!traceImg
      return {
        op: 'TRACE IMAGE', color,
        steps: [{ id: 1, label: 'Pick a picture' }, { id: 2, label: 'Place it' }], currentStep: picked ? 2 : 1,
        action: [
          { label: picked ? '🖼 Change picture' : '🖼 Pick a picture', enabled: true, active: !picked,
            title: traceImg ? traceImg.name : 'A PNG / JPG with a dark shape on a light background', onClick: () => traceFileRef.current?.click() },
          ...(picked ? [
            { node: (
              <div style={field(color)} title="How wide the traced outline is">
                {label('WIDTH')}
                <input value={traceWidthMm} onChange={e => { if (/^[0-9.]*$/.test(e.target.value)) setTraceWidthMm(e.target.value) }}
                  onKeyDown={e => keepKeys(e, () => e.target.blur())} onFocus={e => e.target.select()} style={inputStyle(false, 40)}/>
                {unit('mm')}
              </div>
            ) },
            slider('DARKNESS', traceThreshold, setTraceThreshold, 0, 255, 1, 'Which pixels count as the shape — lower = only very dark ones', v => String(v)),
            slider('SIMPLIFY', traceSimplify, setTraceSimplify, 0, 8, 0.1, 'Higher = fewer, longer lines', v => v.toFixed(1)),
            { label: 'Invert', enabled: true, active: traceInvert, title: 'Trace a light shape on a dark background', onClick: () => setTraceInvert(v => !v) },
          ] : []),
          { node: <input ref={traceFileRef} type="file" accept="image/*" style={{ display: 'none' }}
              onChange={e => { pickTraceImage(e.target.files?.[0]); e.target.value = '' }}/> },
        ],
        hint: traceMsg || (!picked ? 'Pick a picture to trace — a dark shape on a light background works best.'
          : !traceOutlines.length ? 'Nothing found to trace — move DARKNESS, or try Invert.'
          : `${traceOutlines.length} outline${traceOutlines.length === 1 ? '' : 's'} — move the mouse to see it, then click where its centre goes. Click again to add another.`),
        onStepBack: id => { if (id === 1) setTraceImg(null) },
      }
    }

    // ── Edit tools (Trim, Delete, Extend, Trim Corner, Join) ──
    if (tool === 'trim') return {
      op: 'TRIM', color: editToolColor.trim, steps: [{ id: 1, label: 'Click to trim' }], currentStep: 1,
      hint: trimPreview?.kind === 'spline' && !trimPreview.highlightPts
        ? 'Nothing crosses this curve, so there is no piece to cut off — use Delete to remove it whole.'
        : 'Hover the piece you want to cut away (it stops where other lines cross), then click.',
    }
    if (tool === 'delete') return {
      op: 'DELETE', color: editToolColor.delete, steps: [{ id: 1, label: 'Click to delete' }], currentStep: 1,
      hint: 'Hover a line, circle or curve — it turns red — then click to delete it.',
    }
    if (tool === 'extend') return {
      op: 'EXTEND', color: editToolColor.extend, steps: [{ id: 1, label: 'Click to extend' }], currentStep: 1,
      hint: extendPreview ? 'Click to stretch it out to the line in the way (shown dashed).'
        : 'Hover near the END of a line or arc you want to stretch.',
    }
    if (tool === 'corner') {
      const stuck = filletAccepted && (filletPreview?.parallel || filletPreview?.needLines)
      return {
        op: 'TRIM CORNER', color: editToolColor.corner,
        steps: [{ id: 1, label: 'First line' }, { id: 2, label: 'Second line' }],
        currentStep: filletSel.length === 0 ? 1 : 2,
        hint: stuck ? (filletPreview?.parallel ? 'Those lines are parallel, so they never meet — click a line to start again.'
                                               : 'Trim Corner needs two straight lines — click a line to start again.')
          : filletSel.length === 0 ? 'Click the first line, on the part you want to keep.'
          : 'Click the second line, on the part you want to keep — both are trimmed or stretched to meet.',
        onStepBack: id => { if (id === 1) resetFillet() },
      }
    }
    if (tool === 'join') return {
      op: 'JOIN', color: editToolColor.join,
      steps: [{ id: 1, label: 'Pick an end' }, { id: 2, label: 'Join it' }],
      currentStep: joinFirstPt ? 2 : 1,
      hint: joinFirstPt ? 'Click where it should join — a line end or corner snaps.'
        : 'Click the loose end you want to move (ends light up as you hover).',
      onStepBack: id => { if (id === 1) setJoinFirstPt(null) },
    }
    return null
  }

  return (
    <div ref={rootDivRef} style={{display:'flex',height:'100%',outline:'none'}} tabIndex={0} onKeyDown={handleKeyDown}>
      <div ref={sidebarRef} style={{width:sideFit.width,background:'#1e1e1e',flexShrink:0,
        ...(sideFit.cols > 1
          ? { display:'grid', gridTemplateColumns:`repeat(2, ${sideFit.btn}px)`, gridAutoRows:sideFit.btn, alignContent:'start' }
          : { display:'flex', flexDirection:'column' }),
        padding:'8px 4px',gap:5,overflowY:'auto',overflowX:'hidden'}}>
        {toolConfig.map(([t,Icon,title,activeColor])=>(
          <div key={t} style={{position:'relative'}}>
            <button
              onClick={()=>pickSketchTool(t)}
              title={title}
              style={{...btnBase,width:sideFit.btn,height:sideFit.btn,padding:0,background:tool===t?activeColor+'33':'transparent',
                outline:tool===t?`2px solid ${activeColor}`:'none',outlineOffset:'-2px'}}>
              {sideFit.k === 1 ? <Icon active={tool===t} /> : (
                <div style={{width:48*sideFit.k, height:62*sideFit.k}}>
                  <div style={{transform:`scale(${sideFit.k})`, transformOrigin:'top left'}}><Icon active={tool===t}/></div>
                </div>
              )}
            </button>
          </div>
        ))}
      </div>

      <div style={{flex:1,display:'flex',flexDirection:'column',minWidth:0}}>
        {/* ── Top toolbar: Edit + Modify ── */}
        <div style={{background:'#1e1e1e',display:'flex',alignItems:'center',padding:'0 8px',gap:4,flexShrink:0,borderBottom:'1px solid #333',flexWrap:'wrap'}}>
          {/* Edit group */}
          <span style={{color:'#555',fontFamily:'monospace',fontSize:9,textTransform:'uppercase',letterSpacing:'0.1em',marginRight:2}}>Edit</span>
          {editConfig.map(([t,Icon,title,activeColor])=>(
            <button key={t}
              onClick={()=>pickSketchTool(t)}
              title={title}
              style={{...btnBase,background:tool===t?activeColor+'33':'transparent',
                outline:tool===t?`2px solid ${activeColor}`:'none',outlineOffset:'-2px'}}>
              <Icon active={tool===t}/>
            </button>
          ))}
          {/* Divider */}
          <div style={{width:1,height:48,background:'#333',margin:'0 6px'}}/>
          {/* Modify group */}
          <span style={{color:'#555',fontFamily:'monospace',fontSize:9,textTransform:'uppercase',letterSpacing:'0.1em',marginRight:2}}>Modify</span>
          {modifyConfig.map(([t,Icon,title,activeColor])=>(
            <div key={t} style={{position:'relative'}}>
              <button
                onClick={()=>pickSketchTool(t)}
                title={title}
                style={{...btnBase,background:tool===t?activeColor+'33':'transparent',
                  outline:tool===t?`2px solid ${activeColor}`:'none',outlineOffset:'-2px'}}>
                <Icon active={tool===t}/>
              </button>
            </div>
          ))}
        </div>
        {/* ── Canvas ── */}
        <div style={{flex:1,display:'flex',minHeight:0}}>
          <div ref={canvasBoxRef} style={{flex:1,overflow:'hidden',minWidth:0,position:'relative'}}>
          <SmartStepBar {...(drawingToolRibbon() || { op: null })}/>
          <canvas ref={canvasRef}
          width={canvasSize.w} height={canvasSize.h}
          style={{background:'white',cursor:isPanningRef.current?'grabbing':tool==='select'?((selectDragHandleRef.current||splineNodeDragging)?'grabbing':(selectHover||splineNodeHover)?'pointer':'default'):'crosshair',display:'block',touchAction:'none'}}
          onClick={handleClick} onDoubleClick={handleDoubleClick} onContextMenu={handleContextMenu}
          onMouseMove={handleMouseMove} onMouseDown={handleMouseDown} onMouseUp={handleMouseUp}
        />
          {navMode && (
            <div onPointerDown={navPointerDown} onPointerMove={navPointerMove}
              onPointerUp={navPointerUp} onPointerCancel={navPointerUp}
              style={{position:'absolute',inset:0,zIndex:5,touchAction:'none',
                cursor:navMode==='pan'?'grab':'ns-resize'}}/>
          )}
          <div style={{position:'absolute',top:'calc(var(--ribbon-h, 0px) + 8px)',right:8,zIndex:6,display:'flex',gap:4}}>
            {[
              {id:'pan',title:'Pan view — drag to move (Esc to exit)',
                icon:<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" />},
              {id:'zoom',title:'Zoom view — drag up/down (Esc to exit)',
                icon:<><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5M8 10.5h5M10.5 8v5"/></>},
            ].map(({id,title,icon})=>{
              const on = navMode===id
              return (
                <button key={id} title={title} onClick={()=>setNavMode(on ? null : id)}
                  style={{width:30,height:30,padding:0,cursor:'pointer',borderRadius:5,
                    background: on ? '#3ad6ff33' : '#0d0d1acc',
                    border:`1px solid ${on ? '#3ad6ff' : '#3ad6ff66'}`,
                    display:'flex',alignItems:'center',justifyContent:'center'}}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                    stroke={on ? '#fff' : '#3ad6ff'} strokeWidth="1.8"
                    strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
                </button>
              )
            })}
          </div>
          </div>
        </div>
        <div style={{height:52,background:'#16162a',display:'flex',alignItems:'center',padding:'0 8px',gap:4,flexShrink:0,borderTop:'2px solid #2a2a4a'}}>
          <button onClick={()=>undo(snapshot(),restoreSketch)} title="Undo (Ctrl+Z)" disabled={!canUndo}
            style={{...btnBase,opacity:canUndo?1:0.3,background:'transparent',border:'none',cursor:canUndo?'pointer':'default'}}>
            <IconUndo active={canUndo}/>
          </button>
          <button onClick={()=>redo(snapshot(),restoreSketch)} title="Redo (Ctrl+Y)" disabled={!canRedo}
            style={{...btnBase,opacity:canRedo?1:0.3,background:'transparent',border:'none',cursor:canRedo?'pointer':'default'}}>
            <IconRedo active={canRedo}/>
          </button>
          <button onClick={zoomToFit} title="Zoom to fit (F)" style={{...btnBase,background:'transparent',border:'none'}}>
            <IconFitView/>
          </button>
          <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
          <button onClick={handleSave} title="Save (Ctrl+S)" style={{...btnBase,background:'transparent',border:'none'}}>
            <IconSave/>
          </button>
          <button onClick={()=>loadFileRef.current.click()} title="Load drawing" style={{...btnBase,background:'transparent',border:'none'}}>
            <IconLoad/>
          </button>
          <button onClick={()=>setPageSetupOpen(true)} title="Page Setup & Export PDF" style={{...btnBase,background:'transparent',border:'none'}}>
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none"><rect x="3" y="2" width="13" height="18" rx="1.5" stroke="#aaa" strokeWidth="1.5"/><line x1="6" y1="7" x2="13" y2="7" stroke="#aaa" strokeWidth="1.2"/><line x1="6" y1="10" x2="13" y2="10" stroke="#aaa" strokeWidth="1.2"/><line x1="6" y1="13" x2="11" y2="13" stroke="#aaa" strokeWidth="1.2"/><rect x="12" y="13" width="7" height="7" rx="1" fill="#E53935"/><text x="13.5" y="19" fontSize="5" fill="white" fontFamily="monospace">PDF</text></svg>
          </button>
          <label title="Import DXF file" style={{...btnBase,background:'transparent',border:'none',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
              <rect x="3" y="2" width="11" height="15" rx="1" stroke="#aaa" strokeWidth="1.5"/>
              <path d="M10 2v5h4" stroke="#aaa" strokeWidth="1.2" fill="none"/>
              <text x="3.5" y="19" fontSize="5" fill="#4CAF50" fontFamily="monospace" fontWeight="bold">DXF</text>
              <path d="M16 13l3 3-3 3" stroke="#4CAF50" strokeWidth="1.5" strokeLinecap="round" fill="none"/>
            </svg>
            <input type="file" accept=".dxf" style={{display:'none'}} onChange={async e=>{
              const file=e.target.files?.[0];if(!file)return
              try{
                const text=await file.text()
                // Centred on the origin and framed (DXFs usually start at the part's corner).
                const result=centreDxfResult(parseDXF(text,2))
                commit(snapshot())
                setLines(p=>[...p,...result.lines])
                setCircles(p=>[...p,...result.circles])
                setArcs(p=>[...p,...result.arcs])
                setSplines(p=>[...p,...result.splines])
                const total=result.lines.length+result.circles.length+result.arcs.length+result.splines.length
                setLoadError(null)
                if (result.box) zoomToBox(result.box.minX,result.box.maxX,result.box.minY,result.box.maxY)
                alert(`DXF imported: ${total} entities (${result.lines.length} lines, ${result.circles.length} circles, ${result.arcs.length} arcs, ${result.splines.length} polylines)${result.units && result.units !== 'mm' ? ` — drawing was in ${result.units}, converted to mm` : ''}`)
              }catch(err){
                setLoadError('DXF import failed: '+err.message)
              }
              e.target.value=''
            }}/>
          </label>
          <button onClick={()=>exportDXF(lines,circles,arcs,splines,undefined,{dims,dimStyle})} title="Export DXF" style={{...btnBase,background:'transparent',border:'none'}}>
            <IconDXF/>
          </button>
          <button onClick={()=>setOrthoWizardOpen(true)} title="Generate Orthogonal Views from the open 3D project" style={{...btnBase,background:'transparent',border:'none'}}>
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
              <rect x="2" y="2" width="7" height="7" stroke="#FF7043" strokeWidth="1.3"/>
              <rect x="12" y="2" width="8" height="7" stroke="#FF7043" strokeWidth="1.3" opacity="0.5"/>
              <rect x="2" y="12" width="7" height="8" stroke="#FF7043" strokeWidth="1.3" opacity="0.5"/>
              <path d="M9 5.5h3M5.5 9v3" stroke="#FF7043" strokeWidth="1.1"/>
            </svg>
          </button>
          <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
          {/* Grid toggle */}
          <button
            onClick={()=>setGridVisible(p=>!p)}
            title={gridVisible?'Hide grid':'Show grid'}
            style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',
              background:gridVisible?'#3949AB44':'#1a1a2e',
              border:`2px solid ${gridVisible?'#5C6BC0':'#3a3a5a'}`,
              color:gridVisible?'#9FA8DA':'#666',
              borderRadius:5,padding:'3px 8px',cursor:'pointer',gap:1}}>
            <span style={{fontSize:14,lineHeight:1}}>⊞</span>
            <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em'}}>GRID</span>
          </button>
          {/* Grid size */}
          <select
            value={gridSizeMm}
            onChange={e=>setGridSizeMm(Number(e.target.value))}
            title="Grid size"
            style={{background:'#1a1a2e',border:'2px solid #3a3a5a',color:'#9FA8DA',
              borderRadius:5,padding:'4px 6px',fontFamily:'monospace',fontSize:11,cursor:'pointer',height:36}}>
            {[0.5,1,2,5,10,25,50].map(v=><option key={v} value={v}>{v}mm</option>)}
          </select>
          {/* Snap toggle */}
          <button
            onClick={()=>setGridSnap(p=>!p)}
            title={gridSnap?'Snap to grid ON':'Snap to grid OFF'}
            style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',
              background:gridSnap?'#00695C44':'#1a1a2e',
              border:`2px solid ${gridSnap?'#26A69A':'#3a3a5a'}`,
              color:gridSnap?'#80CBC4':'#666',
              borderRadius:5,padding:'3px 8px',cursor:'pointer',gap:1}}>
            <span style={{fontSize:14,lineHeight:1}}>⊠</span>
            <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em'}}>SNAP</span>
          </button>
          <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
          {/* Line style buttons */}
          {[
            {s:null,        label:'FIRM',    title:'Normal line',        color:'#aaa',    line:'——'},
            {s:'dashed',    label:'DASH',    title:'Dashed line (H)',    color:'#FF9800', line:'- -'},
            {s:'construction',label:'CONST', title:'Construction (D)',   color:'#9E9E9E', line:'···'},
          ].map(({s,label,title,color,line})=>(
            <button key={s||'normal'} onClick={()=>setDrawStyle(s)} title={title}
              style={{
                display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',
                background: drawStyle===s?color+'33':'#1a1a2e',
                border:`2px solid ${drawStyle===s?color:'#3a3a5a'}`,
                color: drawStyle===s?color:'#666',
                borderRadius:5,padding:'3px 8px',cursor:'pointer',gap:1,
              }}>
              <span style={{fontSize:11,fontFamily:'monospace',letterSpacing:'0.1em',lineHeight:1}}>{line}</span>
              <span style={{fontSize:8,fontFamily:'monospace',letterSpacing:'0.05em'}}>{label}</span>
            </button>
          ))}
          <div style={{width:1,height:28,background:'#2a2a4a',margin:'0 4px'}}/>
          {(()=>{
            const p = getStatusPrompt()
            if (!p) return <div style={{flex:1}}/>
            return (
              <div style={{flex:1,display:'flex',alignItems:'center',gap:8,overflow:'hidden',minWidth:0}}>
                {/* Step badge */}
                {p.step!==null && p.total!==null && (
                  <div style={{
                    flexShrink:0,
                    background: p.color+'22',
                    border:`1px solid ${p.color}66`,
                    borderRadius:4,
                    padding:'2px 7px',
                    fontFamily:'monospace',
                    fontSize:10,
                    fontWeight:'bold',
                    color: p.color,
                    letterSpacing:'0.05em',
                    whiteSpace:'nowrap',
                  }}>
                    {typeof p.step==='string'?p.step:`${p.step}/${p.total}`}
                  </div>
                )}
                {/* Action text */}
                <span style={{
                  flexShrink:0,
                  fontFamily:'monospace',
                  fontSize:13,
                  fontWeight:'bold',
                  color: p.color,
                  whiteSpace:'nowrap',
                }}>
                  {p.action}
                </span>
                {/* Key badges */}
                {p.hints && p.hints.length>0 && <>
                  <span style={{color:'#2a2a4a',fontSize:11,flexShrink:0}}>·</span>
                  <div style={{display:'flex',alignItems:'center',gap:5,flexWrap:'nowrap',overflow:'hidden'}}>
                    {p.hints.map(({k,l},i)=>(
                      <span key={i} style={{display:'flex',alignItems:'center',gap:4,flexShrink:0}}>
                        <span style={{
                          display:'inline-flex',alignItems:'center',justifyContent:'center',
                          fontFamily:'monospace',fontSize:11,fontWeight:500,
                          padding:'2px 7px',
                          borderRadius:4,
                          background:'#333',
                          border:'1px solid #888',
                          color:'#fff',
                          whiteSpace:'nowrap',
                        }}>{k}</span>
                        {l && <span style={{
                          fontFamily:'monospace',fontSize:10,color:'#999',whiteSpace:'nowrap',
                        }}>{l}</span>}
                      </span>
                    ))}
                  </div>
                </>}
              </div>
            )
          })()}
          <div style={{color:'#777',fontFamily:'monospace',fontSize:11,paddingLeft:8,borderLeft:'1px solid #2a2a4a'}}>{zoomPct}%</div>
        </div>
      </div>

      {/* Hidden file input */}
      <input ref={loadFileRef} type="file" accept=".json" style={{display:'none'}}
        onChange={async e=>{
          const file=e.target.files[0];e.target.value=''
          if (!file) return
          try {
            const data=await loadJSON(file)
            if (data.dims) setDims(data.dims)
            commit(snapshot())
            setLines(data.lines);setCircles(data.circles);setArcs(data.arcs);setSplines(data.splines||[])
            resetDrawState()
          } catch(err) {setLoadError(err.message);setTimeout(()=>setLoadError(null),3000)}
        }}
      />
      {loadError&&<div style={{position:'fixed',top:10,left:'50%',transform:'translateX(-50%)',background:'#b71c1c',color:'white',padding:'6px 16px',borderRadius:4,fontFamily:'monospace',fontSize:12,pointerEvents:'none'}}>⚠ {loadError}</div>}
      {followMsg&&<div style={{position:'fixed',top:10,left:'50%',transform:'translateX(-50%)',background:'#b71c1c',color:'white',padding:'6px 16px',borderRadius:4,fontFamily:'monospace',fontSize:12,pointerEvents:'none',zIndex:50}}>{followMsg}</div>}
      {saveToast&&<div style={{position:'fixed',top:10,left:'50%',transform:'translateX(-50%)',background:'#2e7d32',color:'white',padding:'6px 16px',borderRadius:4,fontFamily:'monospace',fontSize:12,pointerEvents:'none'}}>✓ {saveToast}</div>}
      {tKeyDown&&(tool==='line'||tool==='circle')&&<div style={{position:'fixed',top:10,right:10,background:'#E91E6399',color:'white',padding:'3px 10px',borderRadius:4,fontFamily:'monospace',fontSize:11,fontWeight:'bold',pointerEvents:'none'}}>TAN</div>}
      {pKeyDown&&tool==='line'&&<div style={{position:'fixed',top:10,right:60,background:'#00BCD499',color:'white',padding:'3px 10px',borderRadius:4,fontFamily:'monospace',fontSize:11,fontWeight:'bold',pointerEvents:'none'}}>PERP</div>}



      {orthoWizardOpen&&(
        <OrthoViewsPanel
          getSolidIds={getSolidIds}
          pageConfig={pageConfig}
          onGenerate={({lines:nLines,circles:nCircles,arcs:nArcs,splines:nSplines},{wMm,hMm})=>{
            commit(snapshot())
            setLines(p=>[...p,...nLines])
            setCircles(p=>[...p,...nCircles])
            setArcs(p=>[...p,...nArcs])
            setSplines(p=>[...p,...nSplines])
            setOrthoWizardOpen(false)
            // The views are centred on the page (which is centred on the
            // origin) — show the page and frame whichever is bigger.
            setPageConfig(pc=>pc.showPage?pc:{...pc,showPage:true})
            const {w:aw,h:ah}=pageAreaMm(pageConfig),m=pageConfig.margin??10
            const bw=mmToPx(Math.max(aw+2*m,wMm))/2,bh=mmToPx(Math.max(ah+2*m,hMm))/2
            zoomToBox(-bw,bw,-bh,bh)
          }}
          onClose={()=>setOrthoWizardOpen(false)}
        />
      )}

      {saveAsOpen&&(
        <SaveAsPanel
          defaultName="drawing"
          onSave={async filename=>{ setSaveAsOpen(false); await saveProjectAs(lines,circles,arcs,splines,dims,filename) }}
          onClose={()=>setSaveAsOpen(false)}
        />
      )}

      {pageSetupOpen&&(
        <PageSetupPanel
          lines={lines} circles={circles} arcs={arcs} splines={splines} dims={dims} dimStyle={dimStyle}
          pxToMm={pxToMm} mmToPx={mmToPx}
          pageConfig={pageConfig} setPageConfig={setPageConfig}
          onClose={()=>setPageSetupOpen(false)}
        />
      )}
    </div>
  )
})

export default DrawingApp
