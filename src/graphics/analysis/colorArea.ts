import { ImageBuffer } from '../../core/imageBuffer.ts'
import { IntegralImage } from '../../core/integral.ts'

// Ile procent obrazu ma dany kolor (np. tereny zielone).
// Każdy piksel sprawdzamy raz (jedno przejście po tablicy), więc działa szybko nawet dla dużych zdjęć.

export type AreaMethod = 'hsv' | 'exg' | 'similar'

export interface AreaParams {
  method: AreaMethod
  // HSV: barwa od hMin do hMax (stopnie, może "przejść przez 0", np. 340..20 dla czerwieni)
  hMin: number
  hMax: number
  sMin: number // minimalne nasycenie 0..1 (szare piksele odrzucamy)
  vMin: number // minimalna jasność 0..1 (bardzo ciemne odrzucamy - cienie)
  // ExG = 2G − R − B (indeks "nadmiaru zieleni")
  exg: number
  // podobny kolor: odległość w RGB od wybranego koloru
  target: [number, number, number]
  tol: number
  denoise: boolean // usuwanie pojedynczych pikseli (większość w oknie 3x3)
}

export const AREA_PRESETS: { id: string; name: string; hMin: number; hMax: number; sMin: number; vMin: number }[] = [
  { id: 'green', name: 'Zieleń', hMin: 70, hMax: 170, sMin: 0.15, vMin: 0.1 },
  { id: 'water', name: 'Woda / niebieski', hMin: 180, hMax: 250, sMin: 0.2, vMin: 0.1 },
  { id: 'yellow', name: 'Żółty / piasek', hMin: 35, hMax: 69, sMin: 0.2, vMin: 0.2 },
  { id: 'red', name: 'Czerwony / dachy', hMin: 340, hMax: 20, sMin: 0.3, vMin: 0.15 },
]

export const DEFAULT_AREA: AreaParams = {
  method: 'hsv',
  hMin: 70,
  hMax: 170,
  sMin: 0.15,
  vMin: 0.1,
  exg: 20,
  target: [60, 130, 60],
  tol: 60,
  denoise: false,
}

// barwa w stopniach (0..360) - ten sam wzór co przy HSV w panelu koloru
function hue(r: number, g: number, b: number, max: number, d: number) {
  let h: number
  if (max === r) h = 60 * ((g - b) / d)
  else if (max === g) h = 60 * ((b - r) / d + 2)
  else h = 60 * ((r - g) / d + 4)
  return h < 0 ? h + 360 : h
}

// maska: 1 = piksel ma szukany kolor
export function colorMask(src: ImageBuffer, p: AreaParams) {
  const n = src.width * src.height
  const d = src.data
  const mask = new Uint8Array(n)
  const wrap = p.hMin > p.hMax // np. 340..20
  const vMin255 = p.vMin * 255
  const tol2 = p.tol * p.tol
  const [tr, tg, tb] = p.target

  for (let k = 0, i = 0; k < n; k++, i += 4) {
    const r = d[i]
    const g = d[i + 1]
    const b = d[i + 2]
    let hit = false

    if (p.method === 'hsv') {
      const max = r > g ? (r > b ? r : b) : g > b ? g : b
      const min = r < g ? (r < b ? r : b) : g < b ? g : b
      const delta = max - min
      if (max >= vMin255 && delta > 0 && delta / max >= p.sMin) {
        const h = hue(r, g, b, max, delta)
        hit = wrap ? h >= p.hMin || h <= p.hMax : h >= p.hMin && h <= p.hMax
      }
    } else if (p.method === 'exg') {
      hit = 2 * g - r - b >= p.exg
    } else {
      const dr = r - tr
      const dg = g - tg
      const db = b - tb
      hit = dr * dr + dg * dg + db * db <= tol2
    }
    mask[k] = hit ? 1 : 0
  }

  return p.denoise ? majority3(mask, src.width, src.height) : mask
}

// piksel dostaje wartość, której jest więcej w jego oknie 3x3 (usuwa pojedyncze "kropki")
function majority3(mask: Uint8Array, w: number, h: number) {
  const ii = new IntegralImage(mask, w, h)
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1)
    const y1 = Math.min(h - 1, y + 1)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1)
      const x1 = Math.min(w - 1, x + 1)
      const area = (x1 - x0 + 1) * (y1 - y0 + 1)
      out[y * w + x] = ii.rectSum(x0, y0, x1, y1) * 2 > area ? 1 : 0
    }
  }
  return out
}

export function countMask(mask: Uint8Array) {
  let c = 0
  for (let i = 0; i < mask.length; i++) c += mask[i]
  return c
}

// podgląd: znalezione piksele w oryginalnym kolorze, reszta przyciemniona na szaro
// (albo czysta maska czarno-biała)
export function renderMask(src: ImageBuffer, mask: Uint8Array, mode: 'highlight' | 'mask') {
  const out = new ImageBuffer(src.width, src.height)
  const s = src.data
  const d = out.data
  for (let k = 0, i = 0; k < mask.length; k++, i += 4) {
    if (mode === 'mask') {
      const v = mask[k] ? 255 : 0
      d[i] = d[i + 1] = d[i + 2] = v
    } else if (mask[k]) {
      d[i] = s[i]
      d[i + 1] = s[i + 1]
      d[i + 2] = s[i + 2]
    } else {
      const g = ((s[i] + s[i + 1] + s[i + 2]) / 3) * 0.35 + 20
      d[i] = d[i + 1] = d[i + 2] = g
    }
    d[i + 3] = 255
  }
  return out
}
