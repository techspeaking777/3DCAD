/**
 * cadEngine.js — Main thread interface to the CAD worker
 *
 * Usage:
 *   import { cadEngine } from './cadEngine.js'
 *   const { faces, edges } = await cadEngine.extrude({ pts, depthMm, planeId })
 *
 * The engine lazily starts the worker on first use.
 * Subsequent calls reuse the same worker (OCC stays loaded).
 */

class CadEngine {
  constructor() {
    this._worker  = null
    this._ready   = false
    this._pending = new Map()   // id → { resolve, reject }
    this._readyPromise = null
    this._idCounter = 0
    this._stopped = false        // the worker died (see _markStopped) — every request fails at once
    this._stopListeners = new Set()
    this._memMb = 0               // engine memory after its last job (worker 'mem' message)
    this._memListeners = new Set()
  }

  /** Calls fn(memMb) whenever the engine's memory grows; returns an unsubscribe function. */
  onMemory(fn) { this._memListeners.add(fn); return () => this._memListeners.delete(fn) }
  get memMb() { return this._memMb }

  // The worker can't go on (an uncaught error, or OCC out of memory / aborted):
  // fail every waiting request now instead of leaving the app on "Updating the
  // model…" for good, and tell the app (onStopped) so it can offer a reload.
  _markStopped(reason) {
    if (this._stopped) return
    this._stopped = true
    console.error('[cadEngine] CAD engine stopped:', reason)
    for (const p of this._pending.values()) p.reject(Object.assign(new Error('the CAD engine stopped'), { engineStopped: true }))
    this._pending.clear()
    try { this._worker?.terminate() } catch { /* already gone */ }
    for (const fn of this._stopListeners) { try { fn(reason) } catch { /* listener bug */ } }
  }

  /** Calls fn(reason) once if the CAD worker dies; returns an unsubscribe function. */
  onStopped(fn) { this._stopListeners.add(fn); return () => this._stopListeners.delete(fn) }

  get isStopped() { return this._stopped }

  // ── Lazy worker init ────────────────────────────────────────────────────────

  _ensureWorker() {
    if (this._worker) return this._readyPromise

    this._readyPromise = new Promise((resolve, reject) => {
      this._worker = new Worker(
        new URL('./cadWorker.js', import.meta.url),
        { type: 'module' }
      )

      this._worker.onmessage = (e) => {
        const { type, id, faces, edges, stlBlob, stepBlob, dxfData, orthoViews, soften, softenEdges, filletEdges, filletMax, snapshots, restored, health, diagnostics, cleared, relocated, centers, faceKind, message } = e.data
        const { chain, filletPartial, joinFlawed, joinSuspect, stepTexts, hits } = e.data

        if (type === 'ready') {
          this._ready = true
          resolve()
          return
        }

        if (type === 'fatal') { this._markStopped(message || 'fatal'); return }

        if (type === 'mem') {
          this._memMb = e.data.memMb
          for (const fn of this._memListeners) { try { fn(this._memMb) } catch { /* listener bug */ } }
          return
        }

        if (type === 'helperJob') {
          const worker = this._worker
          this._runHelperJob(e.data.job).then(reply => worker.postMessage({ type: 'helperReply', jobId: e.data.jobId, reply }))
          return
        }

        if (type === 'error' && id === null) {
          // OCC failed to initialize (cadWorker.js's initOC().catch posts this
          // with id:null since there's no per-request id yet). Without this,
          // _readyPromise never resolves OR rejects — every _send() call
          // awaits it forever with no visible error, just a silent hang.
          reject(new Error(message || 'CAD worker failed to initialize'))
          return
        }

        const pending = this._pending.get(id)
        if (!pending) return
        this._pending.delete(id)

        if (type === 'result') {
          // Most operations return mesh data for Three.js; exportSTL returns a
          // Blob instead, exportFaceDXF/computeOrthoViews return plain
          // geometry — pass through whichever fields are actually present.
          pending.resolve(
            stlBlob ? { stlBlob } :
            stepBlob ? { stepBlob } :
            stepTexts ? { stepTexts } :
            dxfData ? { dxfData } :
            orthoViews ? { orthoViews } :
            softenEdges ? { softenEdges } :
            filletEdges ? { filletEdges } :
            filletMax !== undefined ? { filletMax } :
            chain !== undefined ? { chain } :
            snapshots ? { snapshots } :
            restored ? { restored } :
            health ? { health } :
            diagnostics ? { diagnostics, memMb: e.data.memMb ?? null } :
            cleared ? { cleared } :
            relocated ? { relocated } :
            centers ? { centers } :
            faceKind !== undefined ? { faceKind } :
            hits ? { hits } :
            { faces, edges, ...(soften ? { soften } : {}), ...(filletPartial ? { filletPartial } : {}), ...(joinFlawed ? { joinFlawed } : {}), ...(joinSuspect ? { joinSuspect } : {}) }
          )
        } else if (type === 'error') {
          pending.reject(new Error(message || 'CAD operation failed'))
        }
      }

      this._worker.onerror = (err) => {
        console.error('CAD worker error:', err)
        reject(new Error(err.message))
        if (this._ready) this._markStopped(err.message || 'worker error')
      }
    })

    return this._readyPromise
  }

  // A second engine copy for steps that can lock OCC up for good (the join's
  // tidy-up, see cadWorker fuseJoinTimed). The job gets a time limit; over it,
  // the copy is stopped (and started fresh next time), so the main worker and
  // every body in it never get stuck. Resolves the job's result,
  // {timedOut:true} or {unavailable:true} — never rejects.
  async _runHelperJob({ type, params, limitMs }) {
    if (this._helperBroken) return { unavailable: true }
    if (!this._helper) {
      const w = new Worker(new URL('./cadWorker.js', import.meta.url), { type: 'module', name: 'cad-helper' })
      this._helper = w
      this._helperPending = new Map()
      this._helperReady = new Promise(resolve => {
        const t = setTimeout(() => resolve(false), 30000)
        w.onmessage = (e) => {
          const d = e.data
          if (d.type === 'ready') { clearTimeout(t); resolve(true); return }
          if (d.type === 'error' && d.id === null) { clearTimeout(t); resolve(false); return }
          if (d.type === 'fatal') { this._stopHelper(w); return }   // crashed (out of memory): don't wait out the time limit
          const done = this._helperPending.get(d.id)
          if (!done) return
          this._helperPending.delete(d.id)
          done(d.type === 'result' ? d.joined : { error: d.message || 'CAD operation failed' })
        }
        w.onerror = () => { clearTimeout(t); resolve(false); this._stopHelper(w) }
      })
    }
    const w = this._helper
    if (!(await this._helperReady)) { this._helperBroken = true; this._stopHelper(w); return { unavailable: true } }
    if (this._helper !== w) return { timedOut: true }   // stopped by another job while starting
    const id = ++this._idCounter
    return new Promise(resolve => {
      const timer = setTimeout(() => { console.warn('[cadEngine] helper job over time — stopped:', type); this._stopHelper(w) }, limitMs)
      this._helperPending.set(id, reply => { clearTimeout(timer); resolve(reply) })
      w.postMessage({ type, id, params })
    })
  }

  _stopHelper(w) {
    if (this._helper !== w) return
    w.terminate()
    this._helper = null
    for (const done of this._helperPending.values()) done({ timedOut: true })
    this._helperPending.clear()
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  async _send(type, params) {
    if (this._stopped) throw Object.assign(new Error('the CAD engine stopped'), { engineStopped: true })
    await this._ensureWorker()
    const id = ++this._idCounter
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject })
      this._worker.postMessage({ type, id, params })
    })
  }

  /** Extrude a 2D profile to a solid. Returns { faces, edges } mesh data. */
  async extrude(params) {
    return this._send('extrude', params)
  }

  /** Same as extrude but marks the result as a cutout operation. */
  async cutout(params) {
    return this._send('cutout', params)
  }

  /** Round (or bevel) one or more edges of an existing solid — params: {solidId, edgePoints:[[x,y,z],...] (mm), radius, operation:'fillet'|'chamfer' (defaults to 'fillet'), base?, partial? (a NEW fillet: if all the edges won't round together, round the biggest set that will)}. Resolves {faces, edges, filletPartial?: {ok:[[x,y,z]] (the points that rounded — save only these), failed:[{edgeId, point}] (on the new shape), failedCount}}. */
  async fillet3d(params) {
    return this._send('fillet3d', params)
  }

  /** Which edges one Fillet click means — params: {solidId, edgeId?, point:[x,y,z]? (an edge pick; chain:false keeps just that edge, otherwise the smooth edges flowing into it come too), facePoint:[x,y,z]? (a face pick: all that face's roundable edges), base?}. Resolves {filletEdges:[{edgeId, point:[x,y,z]}]}. */
  async filletEdges(params) {
    return this._send('filletEdges', params)
  }

  /** Include Edge on a curved edge: that edge plus the curved edges flowing smoothly into it, in order, sampled along the true curves — params: {solidId, edgeId, point:[x,y,z] (mm, shape coordinates)}. Resolves {chain: {points:[[x,y,z],...] (mm), closed, edgeIds} | null (a line/circle, or not found)}. */
  async edgeChain(params) {
    return this._send('edgeChain', params)
  }

  /** After a failed fillet/chamfer: the largest radius (rounded down to 0.1 mm) that does work on those edges, 0 if none. Nothing is changed. params: {solidId, edgePoints, radius (the one that failed), operation, base?}. Resolves {filletMax}. */
  async filletMaxRadius(params) {
    return this._send('filletMaxRadius', params)
  }

  /** Round edges of a solid as much as each will take — params: {solidId, radius (mm, the target), minRadius?, edges?:[{edgeId, point:[x,y,z]},...] (just these; default every edge), keepFacePoints?:[[x,y,z],...] (faces whose outline edges stay sharp), base?}. Resolves {faces, edges, soften:{rounds:[{radius, edgePoints}], total, skipped, leftover:[{edgeId, point}], timedOut}}. */
  /** Model health readout — params: {solidIds}. Resolves {health:[{solidId, faces, edges, faceTypes, edgeTypes, tinyEdges, minEdge, tinyFaces, minFace, solids, valid, volume} | {solidId, error}]}. */
  /** The face at a point on a body — params {solidId, point:[x,y,z] mm, normal:[x,y,z]}. Resolves {faceKind: {type:'PLANE'|'CYLINDER'|…, parallel} | null}. */
  async faceKind(params) {
    return this._send('faceKind', params)
  }

  /** Which stored bodies a cut removes material from — params {cut (cut worker params), solidIds}. Resolves {hits:[solidId,...]}. */
  async cutHits(params) {
    return this._send('cutHits', params)
  }


  async shapeHealth(params) {
    return this._send('shapeHealth', params)
  }
  /** Replay harness: the worker's fallback log since the last call — resolves {diagnostics:[{kind, detail}]}. */
  async takeDiagnostics() {
    return this._send('takeDiagnostics', {})
  }
  /** Bounding-box centres (mm) of two base shapes built from params {oldBase, newBase}. Resolves {centers:[[x,y,z],[x,y,z]]}. */
  async baseCenters(params) {
    return this._send('baseCenters', params)
  }
  /** Follow the face (edit history, Session 2): re-find stored points after a body's own recipe changed. params: {oldBase, newBase (worker base params), queries:[{kind:'edge'|'face', p} | {kind:'plane', origin, normal, p?, strict?}]} (mm). Resolves {relocated:[{same} | {point, d} | {d} | {lost} | {none}]}. Nothing stored is changed. */
  async relocatePoints(params) {
    return this._send('relocatePoints', params)
  }
  /** Replay harness: frees every stored shape (a clean slate between projects). */
  async clearShapes() {
    return this._send('clearShapes', {})
  }
  async softenAll(params) {
    return this._send('softenAll', params)
  }

  /** The edges Soften could round on a solid — params: {solidId, keepFacePoints?:[[x,y,z],...] (leave out these faces' outlines), base?}. Resolves {softenEdges:[{edgeId, point:[x,y,z]}]}. */
  async softenEdges(params) {
    return this._send('softenEdges', params)
  }

  /** Hollow an existing solid — params: {solidId, facePoints:[[x,y,z],...] (mm) of faces to remove, thickness, direction:'inward'|'outward' (defaults to 'inward'), base?}. */
  async shell3d(params) {
    return this._send('shell3d', params)
  }

  /** Revolve a 2D profile around an axis line (drawn in the same sketch) to a solid. */
  async revolve(params) {
    return this._send('revolve', params)
  }

  /**
   * Loft a solid through 2+ profiles sketched on parallel planes that share
   * one normal/uAxis basis. params: {solidId, profiles:[{pts,circle,offsetMm},...],
   * normal, origin, uAxis, ruled?}.
   */
  async loft(params) {
    return this._send('loft', params)
  }

  /**
   * Sweep a closed profile (sketched on a plane auto-placed at the path's
   * start) along an open or closed path curve. params: {solidId, pathPts,
   * planeId, normal, origin, uAxis, profilePts, profileCircle?}.
   */
  async sweep(params) {
    return this._send('sweep', params)
  }

  /**
   * Build a helical coil-spring solid by sweeping a hand-sketched wire
   * profile around an axis sketched in the same plane. params: {solidId,
   * pitchMm, heightMm, lefthand?, springAxis:{x1,y1,x2,y2} (sketch px),
   * springReverse?, normal, origin, uAxis (the sketch plane, mm/unit),
   * profilePts, profileCircle?}. Projects saved before the axis flow have no
   * springAxis and carry {coilRadiusMm, origin, normal} instead — still built.
   */
  async spring(params) {
    return this._send('spring', params)
  }

  /** Rebuild a base extrude and subtract one or more cut volumes. */
  async subtract(params) {
    return this._send('subtract', params)
  }

  /**
   * Mirror a solid's full rebuilt chain across a plane — cold-rebuilds the
   * source fresh every time rather than trusting any cache (this is the
   * app's first cross-solid dependency). params: {solidId, base, ops,
   * plane: {kind:'workplane', planeId} | {kind:'face', origin, normal, uAxis}}.
   */
  async mirrorShape(params) {
    return this._send('mirrorShape', params)
  }

  /**
   * Boolean-union several existing solids into one new solid. params:
   * {solidId, members: [{solidId, base, ops}, ...]} — base/ops are the same
   * shape buildBaseWorkerParams()/buildSolidOpsForWorker() already produce,
   * used only as a cold-rebuild fallback if a member isn't in shapeStore.
   * With `mode: 'subtract'` the FIRST member is the target and every later
   * member is cut out of it instead of fused in.
   */
  async joinShapes(params) {
    return this._send('joinShapes', params)
  }

  /**
   * Bakes a Move/Copy/Rotate's transform into a solid's actual geometry.
   * params: {solidId, position?:[dxMm,dyMm,dzMm], rotation?:{angleDeg,
   * axis:[x,y,z], pivot?:[xMm,yMm,zMm]}, sourceSolidId?, base?, ops?} —
   * solidId is written to; without sourceSolidId it's also read from (a
   * plain Move/Rotate, re-targeting the same body). Copy passes a distinct
   * sourceSolidId to read the original body's shape from while writing the
   * new duplicate's shape to solidId. base/ops are the same cold-rebuild
   * fallback shape buildBaseWorkerParams()/buildSolidOpsForWorker() already
   * produce elsewhere, used only if the source isn't in shapeStore.
   *
   * A live incremental rotate always includes rotation.pivot (the body's
   * current world center, already known on the main thread). Omitting
   * pivot — used when replaying a feature's whole cumulative `transform`
   * against its pristine shape on a full rebuild — tells the worker to
   * compute it itself from the shape's own bounding box.
   */
  async transformShape(params) {
    return this._send('transformShape', params)
  }

  /**
   * Imports a STEP file's geometry as a new solid's actual shape. params:
   * {solidId, stepText} — stepText is the raw STEP file content (plain
   * ASCII, straight from File.text()). Used identically for a fresh
   * user-initiated import and for replaying that same import during a cold
   * project rebuild — a STEP file's saved text produces the same shape
   * every time, so there's no separate "build fresh" vs "replay" case the
   * way extrude/revolve's ops-replay needs.
   */
  async importStep(params) {
    return this._send('importStep', params)
  }

  /** {solidId} → {stepTexts:[text]} — a built body as STEP (frozen Mirror source). */
  async shapeToStep(params) {
    return this._send('shapeToStep', params)
  }

  /** {items:[{data}]} (saved body snapshots) → {stepTexts} — imports a .trc project's bodies. */
  async snapshotsToStep(params) {
    return this._send('snapshotsToStep', params)
  }

  /**
   * Fuse every top-level solid (cutouts already baked in) into one body and
   * export it as a single STL Blob — for 3D printing, which needs one
   * continuous manifold mesh, not several independently-overlapping bodies.
   * params.solids: [{ solidId, base: {...extrude/revolve params}, ops: [{type:'cut',params}|{type:'fillet',radius,edgePoint}] }]
   */
  async exportSTL(params) {
    return this._send('exportSTL', params)
  }

  /**
   * Same params shape as exportSTL — export the selected solids fused into
   * one real B-rep STEP file instead of a triangle mesh (keeps exact
   * curves/fillets, unlike STL).
   */
  async exportSTEP(params) {
    return this._send('exportSTEP', params)
  }

  /**
   * Export a picked face's real OCC boundary (outer loop + every hole) as
   * flat 2D geometry in mm — params: {solidId, point:[x,y,z] (mm), base?}.
   * Returns {dxfData:{lines,circles,arcs}}, ready for saveLoad.js's
   * exportFaceDXF() to write out as an actual .dxf file.
   */
  async exportFaceDXF(params) {
    return this._send('exportFaceDXF', params)
  }

  /**
   * Project every edge of one or more existing solids onto one or more fixed
   * canonical view planes — params: {solidIds:[id,...], views:['front','top',...]}
   * (views ⊂ front|back|left|right|top|bottom). True circles/arcs are
   * preserved where an edge's own plane lines up with the view; everything
   * else falls back to a straight chord or a sampled polyline (see
   * cadWorker.js's projectEdge for the exact policy — same one exportFaceDXF
   * already uses). Returns {orthoViews:{views:{front:{lines,circles,arcs,splines}, ...}}},
   * each view's geometry in mm, in one shared world-anchored frame per view
   * (not yet laid out on a page — see tools/orthoViewsMath.js for that step).
   */
  async computeOrthoViews(params) {
    return this._send('computeOrthoViews', params)
  }

  /** Each listed body's finished shape as compressed text, for saving next to the feature recipe — params: {solidIds:[id,...]}. Resolves {snapshots:[{solidId, data}]}; a body the worker doesn't hold is left out. */
  async snapshotShapes(params) {
    return this._send('snapshotShapes', params)
  }

  /** Loads saved snapshots back into the worker's shape store and meshes them — params: {items:[{solidId, data}]}. Resolves {restored:{meshes:[{solidId, faces, edges}], failed:[solidId]}}; a failed body must be rebuilt from its features. */
  async restoreShapes(params) {
    return this._send('restoreShapes', params)
  }

  /** How many requests the worker is still working on — a snapshot taken while this is above 0 could be out of step with the app's own state. */
  get pendingCount() { return this._pending.size }

  /** True once OpenCascade has finished loading. */
  get isReady() { return this._ready }
}

// Singleton — one worker for the whole app
export const cadEngine = new CadEngine()
// Dev only: a handle for profiling / debugging from the browser console.
if (import.meta.env.DEV) window.__cadEngine = cadEngine
