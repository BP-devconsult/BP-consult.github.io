// Where things lie on a drawn page (A2-10, "ask about this"). Chrome measures the marked elements of the page (see MEASURE_SCRIPT and the
// data-line, data-span, data-row and data-col marks in templates.js); layoutFrom turns that into the `layout` of the `render` message, in
// picture pixels (page pixels times the tile scale):
//   { kind: 'lines', lineTops }                      lineTops[i - 1] is the top of source line i
//   { kind: 'rows', rowTops, colLefts, rowBottom, colRight }   rowTops[0] is the header row
//   { kind: 'none' }
// A block that covers several source lines (a Markdown paragraph or list) gives those lines evenly spaced tops inside the block; blank
// lines between blocks share the gap. Tops never go backwards.

/**
 * The script Chrome runs once on the freshly loaded page. It only reads positions and returns plain data.
 * Page scripts stay off (the page's own CSP forbids them); this runs in Chrome's own context for this one measurement.
 */
export const MEASURE_SCRIPT = `(() => {
  const box = (e) => { const b = e.getBoundingClientRect(); return { left: b.left + scrollX, right: b.right + scrollX, top: b.top + scrollY, bottom: b.bottom + scrollY }; };
  const kind = document.body.dataset.layout || 'none';
  const out = { height: Math.ceil(document.documentElement.getBoundingClientRect().height), kind, total: Number(document.body.dataset.total || 0), lines: [], rows: [], cols: [], right: 0 };
  if (kind === 'lines') {
    for (const e of document.querySelectorAll('[data-line]')) { const b = box(e); out.lines.push({ line: Number(e.dataset.line), span: Number(e.dataset.span || 1), top: b.top, bottom: b.bottom }); }
  } else if (kind === 'rows') {
    for (const e of document.querySelectorAll('tr[data-row]')) { const b = box(e); out.rows.push({ row: Number(e.dataset.row), top: b.top, bottom: b.bottom }); }
    for (const e of document.querySelectorAll('tr[data-row="0"] [data-col]')) out.cols.push(box(e).left);
    const t = document.querySelector('table');
    if (t) out.right = box(t).right;
  }
  return out;
})()`;

const round = (n) => Math.round(n * 10) / 10;
const finite = (n) => typeof n === 'number' && Number.isFinite(n);

/**
 * @param {object | null | undefined} geo what MEASURE_SCRIPT returned
 * @param {number} scale picture pixels per page pixel
 * @returns {{ kind: 'none' } | { kind: 'lines', lineTops: number[] } | { kind: 'rows', rowTops: number[], colLefts: number[], rowBottom: number, colRight: number }}
 */
export function layoutFrom(geo, scale) {
  const none = { kind: 'none' };
  if (!geo || !(scale > 0)) return none;
  if (geo.kind === 'lines') {
    const blocks = (geo.lines ?? []).filter((b) => Number.isInteger(b.line) && b.line >= 1 && finite(b.top) && finite(b.bottom)).sort((a, b) => a.line - b.line);
    if (blocks.length === 0) return none;
    const tops = [];
    const put = (line, top) => { tops[line - 1] = Math.max(top, tops.length ? tops[tops.length - 1] : 0); };
    const fill = (fromLine, toLine, from, to) => { // lines fromLine..toLine share [from, to) evenly
      const n = toLine - fromLine + 1;
      for (let k = 0; k < n; k += 1) put(fromLine + k, from + ((to - from) * k) / n);
    };
    let next = 1;
    let edge = 0;
    for (const b of blocks) {
      if (b.line < next) continue; // overlapping marks: the first one wins
      if (b.line > next) fill(next, b.line - 1, edge, b.top);
      const span = Math.max(1, Number.isInteger(b.span) ? b.span : 1);
      fill(b.line, b.line + span - 1, b.top, b.bottom);
      next = b.line + span;
      edge = b.bottom;
    }
    // trailing lines no block covers are left out: nothing is drawn for them
    return { kind: 'lines', lineTops: tops.map((t) => round(t * scale)) };
  }
  if (geo.kind === 'rows') {
    const rows = [...(geo.rows ?? [])].filter((r) => Number.isInteger(r.row) && finite(r.top) && finite(r.bottom)).sort((a, b) => a.row - b.row);
    const cols = (geo.cols ?? []).filter(finite);
    if (rows.length === 0 || cols.length === 0 || rows[0].row !== 0) return none;
    return { kind: 'rows', rowTops: rows.map((r) => round(r.top * scale)), colLefts: cols.map((c) => round(c * scale)),
      rowBottom: round(rows[rows.length - 1].bottom * scale), colRight: round((finite(geo.right) && geo.right > cols[cols.length - 1] ? geo.right : cols[cols.length - 1]) * scale) };
  }
  return none;
}
