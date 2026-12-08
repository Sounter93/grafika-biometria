import { toGray } from '../../core/channels.ts'
import { ImageBuffer } from '../../core/imageBuffer.ts'
import { IntegralImage, localMeanStd } from '../../core/integral.ts'
import { isBinary } from '../../graphics/filters/morphology.ts'
import { drawCircle, drawLine, drawRect } from '../../graphics/primitives/raster.ts'
import { findMinutiae, MINUTIA_COLORS, type Minutia, type MinutiaType } from './minutiae.ts'
import { removeStairs, thin, type ThinMethod } from './thinning.ts'

// Cała droga od zdjęcia odcisku do minucji:
// obraz -> binaryzacja (linie = 1) -> szkielet -> Crossing Number -> minucje

export interface FingerParams {
  win: number // okno binaryzacji lokalnej
  smooth: number // rozmycie przed binaryzacją (1 = brak)
  sMin: number // minimalny kontrast, poniżej to tło (poza odciskiem)
  minArea: number // mniejsze plamki i dziurki usuwamy
  lightRidges: boolean // linie jasne na ciemnym tle
  method: ThinMethod
  stairs: boolean // usuwanie schodków ze szkieletu
  margin: number // odstęp od brzegu odcisku
  minDist: number
  spurLen: number
}

export const DEFAULT_FINGER: FingerParams = {
  win: 15,
  smooth: 5,
  sMin: 12,
  minArea: 25,
  lightRidges: false,
  method: 'k3m',
  stairs: true,
  margin: 22,
  minDist: 6,
  spurLen: 10,
}

// usuwa kawałki o wartości `target` mniejsze niż minArea (zamienia je na przeciwną wartość)
function removeSmall(mask: Uint8Array, w: number, h: number, target: number, minArea: number) {
  const seen = new Uint8Array(w * h)
  const stack: number[] = []
  const part: number[] = []
  // linie łączymy po skosie (8 sąsiadów), tło tylko na krzyż (4 sąsiadów)
  const diag = target === 1
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || mask[s] !== target) continue
    stack.push(s)
    seen[s] = 1
    part.length = 0
    while (stack.length) {
      const p = stack.pop()!
      part.push(p)
      const x = p % w
      const y = (p - x) / w
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          if (!diag && dx && dy) continue
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
          const q = ny * w + nx
          if (!seen[q] && mask[q] === target) {
            seen[q] = 1
            stack.push(q)
          }
        }
      }
    }
    if (part.length < minArea) for (const p of part) mask[p] = 1 - target
  }
}

export interface Binarized {
  ridge: Uint8Array // 1 = linia papilarna
  region: Uint8Array // 1 = obszar odcisku
}

// binaryzacja odcisku: piksel jest linią, jeśli jest ciemniejszy od średniej w swoim oknie
export function binarizeFinger(src: ImageBuffer, p: FingerParams): Binarized {
  const { width: w, height: h } = src
  const gray = toGray(src)
  const n = w * h
  const ridge = new Uint8Array(n)

  const binary = isBinary(src)
  // lekkie rozmycie (średnia w małym oknie) - mniej szumu, gładsze brzegi linii
  const smooth = p.smooth > 1 && !binary ? localMeanStd(gray, w, h, p.smooth).mean : gray

  // obszar odcisku: tam, gdzie w większym oknie jest kontrast (linie), a nie jednolite tło
  const big = localMeanStd(smooth instanceof Uint8Array ? smooth : Uint8Array.from(smooth), w, h, p.win * 2 + 1)
  const region = new Uint8Array(n)
  for (let i = 0; i < n; i++) region[i] = big.std[i] >= p.sMin ? 1 : 0

  if (binary) {
    // obraz już czarno-biały - nic nie liczymy, tylko odczytujemy
    for (let i = 0; i < n; i++) ridge[i] = (gray[i] < 128) !== p.lightRidges ? 1 : 0
  } else {
    const loc = localMeanStd(gray, w, h, p.win)
    for (let i = 0; i < n; i++) {
      if (!region[i]) continue
      const dark = smooth[i] < loc.mean[i]
      ridge[i] = dark !== p.lightRidges ? 1 : 0
    }
  }

  // czyszczenie: małe plamki linii i małe dziurki w liniach
  removeSmall(ridge, w, h, 1, p.minArea)
  removeSmall(ridge, w, h, 0, p.minArea)
  return { ridge, region }
}

// obszar "bezpieczny" do szukania minucji: cały kwadrat wokół piksela leży w odcisku
function safeRegion(region: Uint8Array, w: number, h: number, margin: number) {
  const ii = new IntegralImage(region, w, h)
  const safe = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = x - margin
      const y0 = y - margin
      const x1 = x + margin
      const y1 = y + margin
      if (x0 < 0 || y0 < 0 || x1 >= w || y1 >= h) continue
      const area = (2 * margin + 1) * (2 * margin + 1)
      if (ii.rectSum(x0, y0, x1, y1) === area) safe[y * w + x] = 1
    }
  }
  return safe
}

export interface FingerResult {
  w: number
  h: number
  ridge: Uint8Array
  skeleton: Uint8Array
  minutiae: Minutia[]
  raw: number
  iterations: number
  timeThin: number
  timeAll: number
}

export function analyzeFinger(src: ImageBuffer, p: FingerParams): FingerResult {
  const t0 = performance.now()
  const { width: w, height: h } = src
  const { ridge, region } = binarizeFinger(src, p)

  const t1 = performance.now()
  const res = thin(p.method, ridge, w, h)
  const skeleton = p.stairs ? removeStairs(res.skeleton, w, h) : res.skeleton
  const timeThin = performance.now() - t1

  const safe = safeRegion(region, w, h, p.margin)
  const { minutiae, raw } = findMinutiae(skeleton, w, h, { safe, minDist: p.minDist, spurLen: p.spurLen })
  return {
    w,
    h,
    ridge,
    skeleton,
    minutiae,
    raw,
    iterations: res.iterations,
    timeThin,
    timeAll: performance.now() - t0,
  }
}

// ---------- rysowanie wyników ----------

export type Stage = 'binary' | 'skeleton' | 'minutiae'

export interface DrawOptions {
  stage: Stage
  background: 'original' | 'binary' | 'none'
  types: Set<MinutiaType>
  matched?: Set<number> // indeksy minucji dopasowanych przy porównaniu
}

export function renderFinger(src: ImageBuffer, r: FingerResult, o: DrawOptions) {
  const { w, h } = r
  const out = new ImageBuffer(w, h)
  const d = out.data
  const s = src.data

  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    let v: number
    if (o.stage === 'binary') v = r.ridge[p] ? 0 : 255
    else if (r.skeleton[p]) v = 0
    else if (o.background === 'original') v = 150 + Math.round(((s[i] + s[i + 1] + s[i + 2]) / 3) * 0.4)
    else if (o.background === 'binary') v = r.ridge[p] ? 205 : 255
    else v = 255
    d[i] = v
    d[i + 1] = v
    d[i + 2] = v
    d[i + 3] = 255
  }
  if (o.stage !== 'minutiae') return out

  // wielkość znaczków zależy od wielkości obrazu
  const size = Math.max(4, Math.round(Math.min(w, h) / 70))
  r.minutiae.forEach((m, k) => {
    if (!o.types.has(m.type)) return
    const [cr, cg, cb] = MINUTIA_COLORS[m.type]
    if (m.type === 'ending') {
      drawCircle(out, m.x, m.y, size, cr, cg, cb)
      drawCircle(out, m.x, m.y, size + 1, cr, cg, cb)
    } else if (m.type === 'bifurcation') {
      drawRect(out, m.x - size, m.y - size, m.x + size, m.y + size, cr, cg, cb)
      drawRect(out, m.x - size - 1, m.y - size - 1, m.x + size + 1, m.y + size + 1, cr, cg, cb)
    } else if (m.type === 'crossing') {
      drawLine(out, m.x - size, m.y - size, m.x + size, m.y + size, cr, cg, cb)
      drawLine(out, m.x - size, m.y + size, m.x + size, m.y - size, cr, cg, cb)
      drawCircle(out, m.x, m.y, size + 1, cr, cg, cb)
    } else {
      drawCircle(out, m.x, m.y, Math.max(2, size >> 1), cr, cg, cb)
    }
    // kreska pokazuje kierunek minucji
    if (m.angle !== null) {
      const len = size * 2.2
      drawLine(out, m.x, m.y, m.x + Math.cos(m.angle) * len, m.y + Math.sin(m.angle) * len, cr, cg, cb)
    }
    // dopasowane przy porównaniu - dodatkowe zielone kółko
    if (o.matched?.has(k)) {
      drawCircle(out, m.x, m.y, size + 4, 20, 170, 60)
      drawCircle(out, m.x, m.y, size + 5, 20, 170, 60)
    }
  })
  return out
}
