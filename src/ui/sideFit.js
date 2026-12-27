// Tools column fit (sideH = the column's measured height; 8 px padding top and
// bottom, 5 px gaps). Sketch tools: one column of 68 px buttons, shrunk to fit;
// below 85 % they go two to a row instead (bigger icons beat a thin column),
// shrinking only as needed, never under 55 % — past that the column scrolls.
// Feature tools: tiles 99 px tall, down to 64.
export function sketchSideFit(n, sideH) {
  const fit = rows => (sideH - 16 - 5 * (rows - 1)) / rows / 68
  const k1 = Math.min(1, Math.floor(fit(n) * 100) / 100)
  const k2 = Math.max(0.55, Math.min(1, Math.floor(fit(Math.ceil(n / 2)) * 100) / 100))
  if (k1 >= 0.85 || k2 <= k1) return { cols: 1, k: k1, btn: Math.floor(68 * k1), width: 72 }
  const btn = Math.floor(68 * k2)
  return { cols: 2, k: k2, btn, width: btn * 2 + 5 + 8 }
}
export function featureTileHeight(rows, sideH) {
  // 5 px gap per row: the spacer after the last row takes a gap too
  return Math.max(64, Math.min(99, Math.floor((sideH - 16 - 5 * rows) / Math.max(1, rows))))
}
