import type { ImageBuffer } from '../../core/imageBuffer.ts'
import { applyMat, type Mat3 } from '../transform/matrix.ts'
import { drawCircle, drawDashedLine, drawLine, drawRect } from './raster.ts'

export type ShapeType = 'line' | 'rect' | 'circle' | 'bezier' | 'polygon'
export type RGB = [number, number, number]

export interface Point {
  x: number
  y: number
}

export const SHAPE_NAMES: Record<ShapeType, string> = {
  line: 'Linia',
  rect: 'Prostokąt',
  circle: 'Okrąg',
  bezier: 'Krzywa Béziera',
  polygon: 'Wielokąt',
}

// kształty opisane listą punktów (dowolnie wiele) - mają osobne pola x, y dla każdego punktu
export function isPointShape(t: ShapeType) {
  return t === 'bezier' || t === 'polygon'
}

// nazwy pól tekstowych dla każdego kształtu (w tej kolejności co getParams)
export const PARAM_NAMES: Record<ShapeType, string[]> = {
  line: ['x1', 'y1', 'x2', 'y2'],
  rect: ['x', 'y', 'szerokość', 'wysokość'],
  circle: ['środek x', 'środek y', 'promień'],
  bezier: [],
  polygon: [],
}

export const DEFAULT_PARAMS: Record<ShapeType, number[]> = {
  line: [60, 60, 320, 220],
  rect: [120, 100, 240, 150],
  circle: [400, 250, 90],
  bezier: [100, 400, 180, 120, 420, 120, 500, 400],
  polygon: [300, 120, 440, 200, 400, 360, 200, 360, 160, 200],
}

// żeby ktoś nie wpisał miliona i nie zawiesił rysowania
const LIMIT = 20000

function toInt(v: number) {
  return Math.max(-LIMIT, Math.min(LIMIT, Math.round(v)))
}

// odległość punktu od odcinka AB
function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

// wspólne rzeczy dla wszystkich kształtów
export abstract class Shape {
  abstract type: ShapeType
  color: RGB = [0, 0, 0]

  abstract getParams(): number[]
  abstract setParams(p: number[]): void
  abstract draw(buf: ImageBuffer): void
  // czy kliknięcie (x, y) trafia w obiekt
  abstract hitTest(x: number, y: number, tolerance: number): boolean
  // punkty, za które można złapać i zmienić kształt
  abstract getHandles(): Point[]
  abstract moveHandle(index: number, x: number, y: number): void
  abstract moveBy(dx: number, dy: number): void
  // dodatkowe linie pomocnicze, rysowane tylko gdy obiekt jest zaznaczony
  drawGuides(_buf: ImageBuffer) {}
}

export class Line extends Shape {
  type: ShapeType = 'line'
  x1: number
  y1: number
  x2: number
  y2: number

  constructor(x1: number, y1: number, x2: number, y2: number) {
    super()
    this.x1 = x1
    this.y1 = y1
    this.x2 = x2
    this.y2 = y2
  }

  getParams() {
    return [this.x1, this.y1, this.x2, this.y2]
  }

  setParams(p: number[]) {
    this.x1 = toInt(p[0])
    this.y1 = toInt(p[1])
    this.x2 = toInt(p[2])
    this.y2 = toInt(p[3])
  }

  draw(buf: ImageBuffer) {
    const [r, g, b] = this.color
    drawLine(buf, this.x1, this.y1, this.x2, this.y2, r, g, b)
  }

  hitTest(x: number, y: number, tolerance: number) {
    return distToSegment(x, y, this.x1, this.y1, this.x2, this.y2) <= tolerance
  }

  getHandles() {
    return [
      { x: this.x1, y: this.y1 },
      { x: this.x2, y: this.y2 },
    ]
  }

  moveHandle(index: number, x: number, y: number) {
    if (index === 0) {
      this.x1 = x
      this.y1 = y
    } else {
      this.x2 = x
      this.y2 = y
    }
  }

  moveBy(dx: number, dy: number) {
    this.x1 += dx
    this.y1 += dy
    this.x2 += dx
    this.y2 += dy
  }
}

// prostokąt trzymamy jako dwa przeciwległe rogi
export class Rect extends Shape {
  type: ShapeType = 'rect'
  x1: number
  y1: number
  x2: number
  y2: number

  constructor(x1: number, y1: number, x2: number, y2: number) {
    super()
    this.x1 = x1
    this.y1 = y1
    this.x2 = x2
    this.y2 = y2
  }

  getParams() {
    return [
      Math.min(this.x1, this.x2),
      Math.min(this.y1, this.y2),
      Math.abs(this.x2 - this.x1),
      Math.abs(this.y2 - this.y1),
    ]
  }

  setParams(p: number[]) {
    this.x1 = toInt(p[0])
    this.y1 = toInt(p[1])
    this.x2 = this.x1 + toInt(p[2])
    this.y2 = this.y1 + toInt(p[3])
  }

  draw(buf: ImageBuffer) {
    const [r, g, b] = this.color
    drawRect(buf, this.x1, this.y1, this.x2, this.y2, r, g, b)
  }

  // trafienie tylko w krawędź, nie w środek
  hitTest(x: number, y: number, tolerance: number) {
    const { x1, y1, x2, y2 } = this
    return (
      distToSegment(x, y, x1, y1, x2, y1) <= tolerance ||
      distToSegment(x, y, x2, y1, x2, y2) <= tolerance ||
      distToSegment(x, y, x2, y2, x1, y2) <= tolerance ||
      distToSegment(x, y, x1, y2, x1, y1) <= tolerance
    )
  }

  // 4 rogi + 4 środki boków
  getHandles() {
    const { x1, y1, x2, y2 } = this
    const mx = Math.round((x1 + x2) / 2)
    const my = Math.round((y1 + y2) / 2)
    return [
      { x: x1, y: y1 },
      { x: x2, y: y1 },
      { x: x2, y: y2 },
      { x: x1, y: y2 },
      { x: mx, y: y1 },
      { x: x2, y: my },
      { x: mx, y: y2 },
      { x: x1, y: my },
    ]
  }

  moveHandle(index: number, x: number, y: number) {
    switch (index) {
      case 0:
        this.x1 = x
        this.y1 = y
        break
      case 1:
        this.x2 = x
        this.y1 = y
        break
      case 2:
        this.x2 = x
        this.y2 = y
        break
      case 3:
        this.x1 = x
        this.y2 = y
        break
      case 4:
        this.y1 = y
        break
      case 5:
        this.x2 = x
        break
      case 6:
        this.y2 = y
        break
      case 7:
        this.x1 = x
        break
    }
  }

  moveBy(dx: number, dy: number) {
    this.x1 += dx
    this.y1 += dy
    this.x2 += dx
    this.y2 += dy
  }
}

export class Circle extends Shape {
  type: ShapeType = 'circle'
  cx: number
  cy: number
  r: number

  constructor(cx: number, cy: number, r: number) {
    super()
    this.cx = cx
    this.cy = cy
    this.r = r
  }

  getParams() {
    return [this.cx, this.cy, this.r]
  }

  setParams(p: number[]) {
    this.cx = toInt(p[0])
    this.cy = toInt(p[1])
    this.r = Math.abs(toInt(p[2]))
  }

  draw(buf: ImageBuffer) {
    const [r, g, b] = this.color
    drawCircle(buf, this.cx, this.cy, this.r, r, g, b)
  }

  hitTest(x: number, y: number, tolerance: number) {
    const d = Math.hypot(x - this.cx, y - this.cy)
    return Math.abs(d - this.r) <= tolerance
  }

  // 4 punkty na okręgu (zmiana promienia) + środek (przesuwanie)
  getHandles() {
    const { cx, cy, r } = this
    return [
      { x: cx + r, y: cy },
      { x: cx, y: cy + r },
      { x: cx - r, y: cy },
      { x: cx, y: cy - r },
      { x: cx, y: cy },
    ]
  }

  moveHandle(index: number, x: number, y: number) {
    if (index === 4) {
      this.cx = x
      this.cy = y
    } else {
      this.r = Math.round(Math.hypot(x - this.cx, y - this.cy))
    }
  }

  moveBy(dx: number, dy: number) {
    this.cx += dx
    this.cy += dy
  }
}

// ---------- kształty z listy punktów ----------

export abstract class PointShape extends Shape {
  points: Point[]

  constructor(points: Point[]) {
    super()
    this.points = points.map((p) => ({ x: p.x, y: p.y }))
  }

  // parametry = x0, y0, x1, y1, ... (punkty mogą być ułamkowe po obrotach)
  getParams() {
    return this.points.flatMap((p) => [p.x, p.y])
  }

  setParams(p: number[]) {
    const clamp = (v: number) => Math.max(-LIMIT, Math.min(LIMIT, v))
    this.points = []
    for (let i = 0; i + 1 < p.length; i += 2) this.points.push({ x: clamp(p[i]), y: clamp(p[i + 1]) })
  }

  getHandles() {
    return this.points.map((p) => ({ x: p.x, y: p.y }))
  }

  moveHandle(index: number, x: number, y: number) {
    this.points[index] = { x, y }
  }

  moveBy(dx: number, dy: number) {
    for (const p of this.points) {
      p.x += dx
      p.y += dy
    }
  }

  // przekształcenie macierzą 3x3 (współrzędne jednorodne) - każdy punkt osobno
  transform(M: Mat3) {
    this.points = this.points.map((p) => applyMat(M, p.x, p.y))
  }

  // środek ciężkości punktów
  center(): Point {
    let x = 0
    let y = 0
    for (const p of this.points) {
      x += p.x
      y += p.y
    }
    const n = this.points.length || 1
    return { x: x / n, y: y / n }
  }
}

// Wielokąt: punkty łączymy po kolei odcinkami, ostatni z pierwszym
export class Polygon extends PointShape {
  type: ShapeType = 'polygon'

  draw(buf: ImageBuffer) {
    const [r, g, b] = this.color
    const pts = this.points
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const c = pts[(i + 1) % pts.length]
      drawLine(buf, a.x, a.y, c.x, c.y, r, g, b)
    }
  }

  // trafienie w krawędź albo w środek figury
  hitTest(x: number, y: number, tolerance: number) {
    const pts = this.points
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const c = pts[(i + 1) % pts.length]
      if (distToSegment(x, y, a.x, a.y, c.x, c.y) <= tolerance) return true
    }
    return pointInPolygon(x, y, pts)
  }
}

// czy punkt jest w środku: puszczamy promień w prawo i liczymy przecięcia z krawędziami
// (nieparzysta liczba = w środku)
export function pointInPolygon(x: number, y: number, pts: Point[]) {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]
    const b = pts[j]
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

// Krzywa Béziera stopnia n (n + 1 punktów kontrolnych):
//   B(t) = Σ C(n, i) · tⁱ · (1 − t)ⁿ⁻ⁱ · Pᵢ,   t od 0 do 1
// C(n, i) - symbol Newtona (liczymy z trójkąta Pascala)
export function binomials(n: number) {
  const row = [1]
  for (let k = 1; k <= n; k++) {
    for (let i = k; i > 0; i--) row[i] = (row[i] ?? 0) + row[i - 1]
  }
  return row
}

export function bezierPoint(pts: Point[], coef: number[], t: number): Point {
  const n = pts.length - 1
  let x = 0
  let y = 0
  for (let i = 0; i <= n; i++) {
    const b = coef[i] * Math.pow(t, i) * Math.pow(1 - t, n - i)
    x += b * pts[i].x
    y += b * pts[i].y
  }
  return { x, y }
}

// punkty na krzywej - tyle kroków, żeby kolejne punkty były blisko siebie
export function bezierCurve(pts: Point[]): Point[] {
  if (pts.length < 2) return pts.slice()
  let len = 0
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
  const steps = Math.max(10, Math.min(3000, Math.ceil(len / 3)))
  const coef = binomials(pts.length - 1)
  const out: Point[] = []
  for (let s = 0; s <= steps; s++) out.push(bezierPoint(pts, coef, s / steps))
  return out
}

export class Bezier extends PointShape {
  type: ShapeType = 'bezier'

  get degree() {
    return this.points.length - 1
  }

  draw(buf: ImageBuffer) {
    const [r, g, b] = this.color
    const c = bezierCurve(this.points)
    for (let i = 1; i < c.length; i++) drawLine(buf, c[i - 1].x, c[i - 1].y, c[i].x, c[i].y, r, g, b)
  }

  // łamana kontrolna (przerywana) - widać, jak punkty "ciągną" krzywą
  drawGuides(buf: ImageBuffer) {
    const p = this.points
    for (let i = 1; i < p.length; i++) drawDashedLine(buf, p[i - 1].x, p[i - 1].y, p[i].x, p[i].y, 120, 130, 150)
  }

  hitTest(x: number, y: number, tolerance: number) {
    const c = bezierCurve(this.points)
    for (let i = 1; i < c.length; i++) {
      if (distToSegment(x, y, c[i - 1].x, c[i - 1].y, c[i].x, c[i].y) <= tolerance) return true
    }
    return false
  }
}

// kształt z dwóch klikniętych punktów
export function createShape(type: ShapeType, a: Point, b: Point): Shape {
  if (type === 'line') return new Line(a.x, a.y, b.x, b.y)
  if (type === 'rect') return new Rect(a.x, a.y, b.x, b.y)
  if (type === 'bezier') return new Bezier([a, b])
  if (type === 'polygon') return new Polygon([a, b])
  return new Circle(a.x, a.y, Math.round(Math.hypot(b.x - a.x, b.y - a.y)))
}

// kształt z liczb wpisanych w pola
export function createShapeFromParams(type: ShapeType, p: number[]): Shape {
  const s = createShape(type, { x: 0, y: 0 }, { x: 0, y: 0 })
  s.setParams(p)
  return s
}

// kopia obiektu (do historii cofania)
export function cloneShape(s: Shape): Shape {
  const copy = createShapeFromParams(s.type, s.getParams())
  copy.color = [...s.color] as RGB
  return copy
}

// sprawdzenie wpisanych wartości, zwraca tekst błędu albo null
export function validateParams(type: ShapeType, p: number[]): string | null {
  if (isPointShape(type)) {
    if (p.some((v) => !Number.isFinite(v))) return 'Współrzędne punktów muszą być liczbami'
    if (type === 'polygon' && p.length < 6) return 'Wielokąt musi mieć co najmniej 3 punkty'
    if (type === 'bezier' && p.length < 4) return 'Krzywa musi mieć co najmniej 2 punkty (stopień ≥ 1)'
    return null
  }
  const names = PARAM_NAMES[type]
  for (let i = 0; i < names.length; i++) {
    if (!Number.isFinite(p[i])) return `Pole „${names[i]}” musi być liczbą`
  }
  if (type === 'rect' && (p[2] < 0 || p[3] < 0)) return 'Szerokość i wysokość nie mogą być ujemne'
  if (type === 'circle' && p[2] < 0) return 'Promień nie może być ujemny'
  return null
}
