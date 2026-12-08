// Minucje - charakterystyczne punkty linii papilarnych, szukane na szkielecie
// metodą Crossing Number (CN).
//
// CN = ½ · Σ |P(i) − P(i+1)|   (idziemy dookoła 8 sąsiadów i liczymy zmiany 0↔1)
//   CN = 0 -> pojedynczy punkt
//   CN = 1 -> zakończenie linii
//   CN = 2 -> zwykły kawałek linii (to nie jest minucja)
//   CN = 3 -> rozwidlenie
//   CN ≥ 4 -> skrzyżowanie

export type MinutiaType = 'ending' | 'bifurcation' | 'crossing' | 'point'

export const MINUTIA_NAMES: Record<MinutiaType, string> = {
  ending: 'Zakończenie (CN = 1)',
  bifurcation: 'Rozwidlenie (CN = 3)',
  crossing: 'Skrzyżowanie (CN ≥ 4)',
  point: 'Punkt (CN = 0)',
}

export const MINUTIA_COLORS: Record<MinutiaType, [number, number, number]> = {
  ending: [235, 50, 50],
  bifurcation: [40, 110, 245],
  crossing: [200, 40, 200],
  point: [245, 150, 0],
}

export interface Minutia {
  x: number
  y: number
  type: MinutiaType
  angle: number | null // kierunek w radianach (do porównywania odcisków)
}

// sąsiedzi po kolei dookoła: N, NE, E, SE, S, SW, W, NW
function offsets(W: number) {
  return [-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1]
}


function crossingNumber(m: Uint8Array, i: number, off: number[]) {
  let s = 0
  for (let k = 0; k < 8; k++) s += Math.abs(m[i + off[k]] - m[i + off[(k + 1) % 8]])
  return s / 2
}

// Idziemy wzdłuż linii szkieletu, aż do końca linii, rozwidlenia albo maxLen kroków.
function trace(m: Uint8Array, off: number[], visited: Set<number>, first: number, maxLen: number) {
  let cur = first
  let len = 1
  visited.add(cur)
  while (len < maxLen) {
    const cn = crossingNumber(m, cur, off)
    if (cn >= 3) return { idx: cur, len, stop: 'junction' as const }
    let next = -1
    // najpierw sąsiedzi "na krzyż", potem po skosie
    for (const k of [0, 2, 4, 6, 1, 3, 5, 7]) {
      const j = cur + off[k]
      if (m[j] && !visited.has(j)) {
        next = j
        break
      }
    }
    if (next < 0) return { idx: cur, len, stop: 'end' as const }
    visited.add(next)
    cur = next
    len++
  }
  return { idx: cur, len, stop: 'length' as const }
}

// początki gałęzi wychodzących z piksela (sąsiedzi stykający się ze sobą to ta sama gałąź)
function branchStarts(m: Uint8Array, i: number, off: number[]) {
  const starts: number[] = []
  for (let k = 0; k < 8; k++) {
    const prev = m[i + off[(k + 7) % 8]]
    if (m[i + off[k]] && !prev) {
      // początek ciągu jedynek - jeśli następny jest "na krzyż", bierzemy jego (bliżej środka linii)
      const k2 = (k + 1) % 8
      if (k % 2 === 1 && m[i + off[k2]]) starts.push(i + off[k2])
      else starts.push(i + off[k])
    }
  }
  // wszystkie sąsiedzi są obiektem - jeden ciąg bez początku
  if (!starts.length) for (let k = 0; k < 8; k += 2) if (m[i + off[k]]) starts.push(i + off[k])
  return starts
}

function angleDiff(a: number, b: number) {
  let d = Math.abs(a - b) % (2 * Math.PI)
  if (d > Math.PI) d = 2 * Math.PI - d
  return d
}

export interface MinutiaeOptions {
  safe: Uint8Array | null // 1 = wolno tu szukać (z dala od brzegu odcisku)
  minDist: number // dwie minucje bliżej niż to -> to raczej szum
  spurLen: number // krótsze odgałęzienia to "ostrogi" (szum)
}

export interface MinutiaeResult {
  minutiae: Minutia[]
  raw: number // ile było przed czyszczeniem
}

export function findMinutiae(skel: Uint8Array, w: number, h: number, opt: MinutiaeOptions): MinutiaeResult {
  const W = w + 2
  const m = new Uint8Array(W * (h + 2))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[(y + 1) * W + x + 1] = skel[y * w + x]
  const off = offsets(W)
  const toXY = (i: number) => ({ x: (i % W) - 1, y: Math.floor(i / W) - 1 })

  // 1. CN dla każdego piksela szkieletu
  interface Cand { i: number; cn: number; removed: boolean; type: MinutiaType; x: number; y: number }
  const cands: Cand[] = []
  const junctionAt = new Map<number, Cand>()
  for (let y = 1; y <= h; y++) {
    for (let x = 1; x <= w; x++) {
      const i = y * W + x
      if (!m[i]) continue
      const cn = crossingNumber(m, i, off)
      if (cn === 2) continue
      const type: MinutiaType = cn === 0 ? 'point' : cn === 1 ? 'ending' : cn === 3 ? 'bifurcation' : 'crossing'
      const c = { i, cn, removed: false, type, x: x - 1, y: y - 1 }
      cands.push(c)
      if (cn >= 3) junctionAt.set(i, c)
    }
  }
  const raw = cands.length

  // 2. stykające się piksele rozwidleń to jedno miejsce - łączymy je
  //    (np. dwa sąsiednie CN = 3 to w sumie 4 gałęzie, czyli skrzyżowanie)
  for (const c of cands) {
    if (c.removed || c.cn < 3) continue
    const group = [c]
    for (let g = 0; g < group.length; g++) {
      for (let k = 0; k < 8; k++) {
        const o = junctionAt.get(group[g].i + off[k])
        if (o && !o.removed && !group.includes(o)) group.push(o)
      }
    }
    if (group.length < 2) continue
    let branches = 0
    for (const g of group) branches += g.cn
    branches -= 2 * (group.length - 1)
    for (let g = 1; g < group.length; g++) group[g].removed = true
    c.type = branches >= 4 ? 'crossing' : 'bifurcation'
  }

  // 3. poza obszarem odcisku (przy brzegu linie się "urywają", ale to nie są minucje)
  if (opt.safe) {
    for (const c of cands) if (!opt.safe[c.y * w + c.x]) c.removed = true
  }

  // 4. ostrogi i krótkie kreski: idziemy od zakończenia wzdłuż linii
  for (const c of cands) {
    if (c.removed || c.type !== 'ending') continue
    const visited = new Set<number>([c.i])
    const starts = branchStarts(m, c.i, off)
    if (!starts.length) continue
    const t = trace(m, off, visited, starts[0], opt.spurLen)
    if (t.stop === 'junction') {
      c.removed = true
      // usuwamy też rozwidlenie, z którego ta ostroga wychodzi
      const p = toXY(t.idx)
      for (const o of cands) {
        if (!o.removed && o.cn >= 3 && Math.abs(o.x - p.x) <= 2 && Math.abs(o.y - p.y) <= 2) o.removed = true
      }
    } else if (t.stop === 'end') {
      c.removed = true
      const p = toXY(t.idx)
      for (const o of cands) if (o.type === 'ending' && o.x === p.x && o.y === p.y) o.removed = true
    }
  }

  // 5. dwie minucje tego samego typu bardzo blisko siebie -> przerwana linia albo mostek
  const alive = cands.filter((c) => !c.removed && c.type !== 'point')
  const d2 = opt.minDist * opt.minDist
  for (let a = 0; a < alive.length; a++) {
    for (let b = a + 1; b < alive.length; b++) {
      const A = alive[a]
      const B = alive[b]
      if (A.type !== B.type) continue
      const dx = A.x - B.x
      const dy = A.y - B.y
      if (dx * dx + dy * dy < d2) {
        A.removed = true
        B.removed = true
      }
    }
  }

  // 6. kierunek minucji: idziemy kawałek wzdłuż każdej gałęzi
  const LEN = 10
  const minutiae: Minutia[] = []
  for (const c of cands) {
    if (c.removed) continue
    let angle: number | null = null
    if (c.type === 'ending' || c.type === 'bifurcation') {
      const starts = branchStarts(m, c.i, off)
      const visited = new Set<number>([c.i, ...starts])
      const dirs: number[] = []
      for (const s of starts) {
        visited.delete(s)
        const t = trace(m, off, visited, s, LEN)
        const p = toXY(t.idx)
        if (p.x !== c.x || p.y !== c.y) dirs.push(Math.atan2(p.y - c.y, p.x - c.x))
      }
      if (c.type === 'ending' && dirs.length) {
        // od linii w stronę jej końca
        angle = dirs[0] + Math.PI
      } else if (c.type === 'bifurcation' && dirs.length === 3) {
        // "trzon" rozwidlenia to gałąź najbardziej oddalona kątem od dwóch pozostałych
        let best = 0
        let bestD = -1
        for (let k = 0; k < 3; k++) {
          const d = Math.min(angleDiff(dirs[k], dirs[(k + 1) % 3]), angleDiff(dirs[k], dirs[(k + 2) % 3]))
          if (d > bestD) {
            bestD = d
            best = k
          }
        }
        angle = dirs[best] + Math.PI
      }
      if (angle !== null) angle = Math.atan2(Math.sin(angle), Math.cos(angle))
    }
    minutiae.push({ x: c.x, y: c.y, type: c.type, angle })
  }
  return { minutiae, raw }
}

export function countByType(list: Minutia[]) {
  const counts: Record<MinutiaType, number> = { ending: 0, bifurcation: 0, crossing: 0, point: 0 }
  for (const m of list) counts[m.type]++
  return counts
}

// ---------- porównanie dwóch odcisków ----------
// Zakładamy, że para minucji (a z pierwszego, b z drugiego) to ten sam punkt.
// Z tego wychodzi obrót (różnica kierunków) i przesunięcie. Obracamy cały pierwszy
// zbiór i liczymy, ile minucji trafiło w minucje drugiego. Wygrywa najlepsze ułożenie.

export interface MatchOptions {
  dist: number // tolerancja położenia (px)
  angle: number // tolerancja kierunku (radiany)
}

export interface MatchResult {
  matched: number
  score: number // 0..1
  pairs: [number, number][] // indeksy dopasowanych minucji (w A i w B)
  rotation: number
}

export function matchMinutiae(A: Minutia[], B: Minutia[], opt: MatchOptions): MatchResult {
  const a = A.filter((m) => m.angle !== null)
  const b = B.filter((m) => m.angle !== null)
  const ia = A.map((_, k) => k).filter((k) => A[k].angle !== null)
  const ib = B.map((_, k) => k).filter((k) => B[k].angle !== null)

  let best: MatchResult = { matched: 0, score: 0, pairs: [], rotation: 0 }
  if (!a.length || !b.length) return best

  const used = new Uint8Array(b.length)
  const d2 = opt.dist * opt.dist
  const tx = new Float64Array(a.length)
  const ty = new Float64Array(a.length)

  // przy bardzo wielu minucjach sprawdzamy co którąś parę startową, żeby nie liczyć za długo
  const stepP = Math.max(1, Math.ceil(a.length / 80))
  const stepQ = Math.max(1, Math.ceil(b.length / 80))

  for (let p = 0; p < a.length; p += stepP) {
    for (let q = 0; q < b.length; q += stepQ) {
      if (a[p].type !== b[q].type) continue
      const rot = b[q].angle! - a[p].angle!
      const cos = Math.cos(rot)
      const sin = Math.sin(rot)

      // obrót wokół a[p] i przesunięcie na b[q]
      for (let k = 0; k < a.length; k++) {
        const dx = a[k].x - a[p].x
        const dy = a[k].y - a[p].y
        tx[k] = b[q].x + dx * cos - dy * sin
        ty[k] = b[q].y + dx * sin + dy * cos
      }

      used.fill(0)
      let count = 0
      const pairs: [number, number][] = []
      for (let k = 0; k < a.length; k++) {
        let bestL = -1
        let bestD = d2
        for (let l = 0; l < b.length; l++) {
          if (used[l] || b[l].type !== a[k].type) continue
          const dx = tx[k] - b[l].x
          const dy = ty[k] - b[l].y
          const dd = dx * dx + dy * dy
          if (dd > bestD) continue
          if (angleDiff(a[k].angle! + rot, b[l].angle!) > opt.angle) continue
          bestD = dd
          bestL = l
        }
        if (bestL >= 0) {
          used[bestL] = 1
          count++
          pairs.push([ia[k], ib[bestL]])
        }
      }

      if (count > best.matched) {
        best = { matched: count, score: 0, pairs, rotation: rot }
      }
    }
  }
  best.score = (2 * best.matched) / (a.length + b.length)
  return best
}
