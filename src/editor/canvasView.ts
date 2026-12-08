import { ImageBuffer } from '../core/imageBuffer.ts'
import { showBuffer } from '../core/io.ts'
import { drawCircle, drawDashedLine, drawHandle, drawLine } from '../graphics/primitives/raster.ts'
import {
  Bezier, createShape, Polygon, PointShape, type Point, type RGB, type Shape, type ShapeType,
} from '../graphics/primitives/shapes.ts'
import { applyMat, rotationAround, scalingAround, translation, type Mat3 } from '../graphics/transform/matrix.ts'
import type { Editor } from './editor.ts'

export type Tool = 'select' | ShapeType | 'picker'

// co robi przeciąganie zaznaczonej figury: przesuwa, obraca czy skaluje
export type TransformMode = 'move' | 'rotate' | 'scale'

export const TOOLS: { id: Tool; name: string; key: string; icon: string }[] = [
  { id: 'select', name: 'Zaznacz / przesuń', key: 'V', icon: '<path class="fill" d="M6 3l12 9-5.5 1L10 19z"/>' },
  { id: 'line', name: 'Linia', key: 'L', icon: '<path d="M5 19L19 5"/>' },
  { id: 'rect', name: 'Prostokąt', key: 'P', icon: '<rect x="4" y="6" width="16" height="12"/>' },
  { id: 'circle', name: 'Okrąg', key: 'O', icon: '<circle cx="12" cy="12" r="8"/>' },
  { id: 'bezier', name: 'Krzywa Béziera', key: 'B', icon: '<path d="M4 19C6 5 18 5 20 19"/><circle cx="4" cy="19" r="1.5"/><circle cx="20" cy="19" r="1.5"/>' },
  { id: 'polygon', name: 'Wielokąt', key: 'W', icon: '<path d="M12 3l8 6-3 11H7L4 9z"/>' },
  {
    id: 'picker',
    name: 'Pipeta (pobierz kolor z obrazu)',
    key: 'I',
    icon: '<path d="M14 4l6 6M17 7l-9 9-4 1 1-4 9-9"/>',
  },
]

const HINTS: Record<Tool, string> = {
  select: 'Kliknij obiekt, żeby go zaznaczyć. Złap figurę – przesuwasz (albo obracasz/skalujesz), złap uchwyt – zmieniasz punkt. Delete usuwa.',
  line: 'Kliknij punkt początkowy, a potem końcowy (albo przeciągnij).',
  rect: 'Kliknij jeden róg, a potem przeciwległy (albo przeciągnij).',
  circle: 'Kliknij środek, a potem punkt na okręgu (albo przeciągnij).',
  bezier: 'Klikaj kolejne punkty kontrolne krzywej (stopień ustawiasz w zakładce Obiekty).',
  polygon: 'Klikaj kolejne wierzchołki. Koniec: kliknij pierwszy punkt, kliknij dwa razy albo Enter.',
  picker: 'Kliknij w obraz, żeby pobrać kolor.',
}

const ZOOMS = [0.1, 0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8]

interface Elements {
  area: HTMLElement
  canvas: HTMLCanvasElement
  toolbox: HTMLElement
  zoomLabel: HTMLElement
  pos: HTMLElement
  pixel: HTMLElement
  hint: HTMLElement
}

interface Drag {
  kind: 'handle' | 'move' | 'transform' | 'pivot'
  handle: number
  last: Point
  start: Point
  orig: Point[] // punkty figury z chwili złapania (przekształcamy zawsze od nich)
  piv: Point
}

// Środek ekranu: canvas z obrazem, zoom i obsługa myszy (narzędzia)
export class CanvasView {
  editor: Editor
  el: Elements
  display = new ImageBuffer(1, 1)
  zoom = 1
  tool: Tool = 'select'

  // rysowanie: pierwszy klik zapamiętujemy tutaj
  drawStart: Point | null = null
  startedThisPress = false
  // krzywa i wielokąt: kolejne kliknięte punkty
  drawPoints: Point[] = []
  bezierDegree = 3
  mouse: Point = { x: 0, y: 0 }
  drag: Drag | null = null

  // przekształcenia myszą
  transformMode: TransformMode = 'move'
  pivot: Point | null = null // punkt obrotu / skalowania (null = środek figury)
  pickingPivot = false
  lastMatrix: Mat3 | null = null

  private frame = 0
  private messageTimer = 0
  private listeners: (() => void)[] = []

  constructor(editor: Editor, el: Elements) {
    this.editor = editor
    this.el = el

    el.toolbox.insertAdjacentHTML(
      'afterbegin',
      TOOLS.map(
        (t) => `
        <button class="tool-btn" data-tool="${t.id}" title="${t.name} (${t.key})">
          <svg viewBox="0 0 24 24">${t.icon}</svg>
        </button>`,
      ).join(''),
    )
    el.toolbox.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => this.setTool(btn.dataset.tool as Tool))
    })

    editor.on('image', () => this.requestRender())
    editor.on('shapes', () => this.requestRender())
    editor.on('doc', () => {
      this.drawStart = null
      this.drawPoints = []
      this.drag = null
      this.pivot = null
      this.fit(false)
    })

    this.setupMouse()
    this.setTool('select')
  }

  // panel przekształceń chce wiedzieć o zmianie punktu obrotu itd.
  onChange(fn: () => void) {
    this.listeners.push(fn)
  }

  notify() {
    this.listeners.forEach((fn) => fn())
    this.requestRender()
  }

  // rysujemy najwyżej raz na klatkę, nawet jak zmian było kilka
  requestRender() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.render()
    })
  }

  render() {
    const src = this.editor.current
    if (this.display.width !== src.width || this.display.height !== src.height) {
      this.display = new ImageBuffer(src.width, src.height)
      this.applyZoom()
    }
    this.display.data.set(src.data)

    for (const s of this.editor.shapes) s.draw(this.display)

    const [cr, cg, cb] = this.editor.color
    // podgląd kształtu w trakcie rysowania
    if (this.drawStart && this.isShapeTool()) {
      const preview = createShape(this.tool as ShapeType, this.drawStart, this.mouse)
      preview.color = this.editor.color
      preview.draw(this.display)
    }
    if (this.drawPoints.length) {
      const pts = [...this.drawPoints, this.mouse]
      if (this.tool === 'bezier') {
        const b = new Bezier(pts)
        b.color = this.editor.color
        b.draw(this.display)
        b.drawGuides(this.display)
      } else {
        for (let i = 1; i < pts.length; i++) drawLine(this.display, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, cr, cg, cb)
        const f = pts[0]
        drawDashedLine(this.display, this.mouse.x, this.mouse.y, f.x, f.y, cr, cg, cb)
      }
      const size = Math.max(2, Math.round(3 / this.zoom))
      for (const p of this.drawPoints) drawHandle(this.display, p.x, p.y, size)
    }

    const sel = this.editor.selected
    if (sel) {
      sel.drawGuides(this.display)
      const size = Math.max(2, Math.round(4 / this.zoom))
      for (const h of sel.getHandles()) drawHandle(this.display, Math.round(h.x), Math.round(h.y), size)
    }

    // punkt obrotu / skalowania: czerwony krzyżyk w kółku
    const piv = this.showPivot() ? this.effectivePivot() : null
    if (piv) {
      const s = Math.max(5, Math.round(9 / this.zoom))
      const x = Math.round(piv.x)
      const y = Math.round(piv.y)
      drawLine(this.display, x - s, y, x + s, y, 230, 40, 40)
      drawLine(this.display, x, y - s, x, y + s, 230, 40, 40)
      drawCircle(this.display, x, y, Math.round(s * 0.6), 230, 40, 40)
    }

    showBuffer(this.el.canvas, this.display)
  }

  // ---------- narzędzia ----------

  isShapeTool() {
    return this.tool === 'line' || this.tool === 'rect' || this.tool === 'circle'
  }

  isMultiTool() {
    return this.tool === 'bezier' || this.tool === 'polygon'
  }

  setTool(t: Tool) {
    this.tool = t
    this.drawStart = null
    this.drawPoints = []
    this.el.toolbox.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === t)
    })
    this.el.canvas.style.cursor = t === 'select' ? 'default' : 'crosshair'
    this.updateHint()
    this.requestRender()
  }

  updateHint() {
    this.el.hint.classList.remove('error')
    let text = HINTS[this.tool]
    if (this.pickingPivot) text = 'Kliknij w miejsce, które ma być punktem obrotu / skalowania. Esc – anuluj.'
    else if (this.drawStart) text = 'Kliknij drugi punkt. Esc – anuluj.'
    else if (this.drawPoints.length && this.tool === 'bezier')
      text = `Krzywa stopnia ${this.bezierDegree}: punkt ${this.drawPoints.length + 1} z ${this.bezierDegree + 1}. Backspace – cofnij punkt, Esc – anuluj.`
    else if (this.drawPoints.length)
      text = `Wierzchołków: ${this.drawPoints.length}. Koniec: kliknij pierwszy punkt, dwa razy albo Enter. Backspace – cofnij punkt.`
    this.el.hint.textContent = text
  }

  showMessage(text: string, error = false) {
    this.el.hint.textContent = text
    this.el.hint.classList.toggle('error', error)
    clearTimeout(this.messageTimer)
    this.messageTimer = window.setTimeout(() => this.updateHint(), 3000)
  }

  cancel() {
    if (this.pickingPivot) this.pickingPivot = false
    else if (this.drawStart) this.drawStart = null
    else if (this.drawPoints.length) this.drawPoints = []
    else this.editor.select(null)
    this.updateHint()
    this.requestRender()
  }

  // Backspace w trakcie rysowania krzywej / wielokąta
  removeLastPoint() {
    if (!this.drawPoints.length) return false
    this.drawPoints.pop()
    this.updateHint()
    this.requestRender()
    return true
  }

  // Enter - koniec rysowania wielokąta
  finishMulti() {
    const pts = this.drawPoints
    if (this.tool === 'polygon' && pts.length < 3) return
    if (this.tool === 'bezier' && pts.length < 2) return
    const s = this.tool === 'bezier' ? new Bezier(pts) : new Polygon(pts)
    s.color = [...this.editor.color] as RGB
    this.drawPoints = []
    this.editor.addShape(s)
    this.updateHint()
  }

  // ---------- punkt obrotu ----------

  effectivePivot(): Point | null {
    if (this.pivot) return this.pivot
    const sel = this.editor.selected
    return sel instanceof PointShape ? sel.center() : null
  }

  showPivot() {
    return this.pickingPivot || (this.transformMode !== 'move' && this.editor.selected instanceof PointShape)
  }

  // ---------- zoom ----------

  applyZoom() {
    const { canvas } = this.el
    canvas.style.width = `${this.display.width * this.zoom}px`
    canvas.style.height = `${this.display.height * this.zoom}px`
    // przy powiększeniu chcemy widzieć ostre piksele
    canvas.style.imageRendering = this.zoom >= 2 ? 'pixelated' : 'auto'
    this.el.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`
    this.requestRender()
  }

  setZoom(z: number) {
    this.zoom = Math.max(0.05, Math.min(16, z))
    this.applyZoom()
  }

  zoomIn() {
    this.setZoom(ZOOMS.find((z) => z > this.zoom + 0.001) ?? this.zoom)
  }

  zoomOut() {
    const smaller = ZOOMS.filter((z) => z < this.zoom - 0.001)
    this.setZoom(smaller.length ? smaller[smaller.length - 1] : this.zoom)
  }

  // dopasowanie obrazu do okna (upscale = czy wolno powiększyć mały obraz)
  fit(upscale: boolean) {
    const img = this.editor.current
    const w = this.el.area.clientWidth - 48
    const h = this.el.area.clientHeight - 48
    let z = Math.min(w / img.width, h / img.height)
    if (!upscale) z = Math.min(1, z)
    this.setZoom(z)
  }

  // ---------- mysz ----------

  toImage(e: PointerEvent): Point {
    const r = this.el.canvas.getBoundingClientRect()
    return {
      x: Math.floor(((e.clientX - r.left) * this.el.canvas.width) / r.width),
      y: Math.floor(((e.clientY - r.top) * this.el.canvas.height) / r.height),
    }
  }

  // tolerancja w pikselach obrazu, żeby przy oddaleniu dalej dało się trafić
  tolerance() {
    return 6 / this.zoom
  }

  near(a: Point, b: Point) {
    const tol = this.tolerance()
    return Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol
  }

  // szukamy od końca, bo ostatni obiekt jest na wierzchu
  findShapeAt(p: Point): Shape | null {
    const shapes = this.editor.shapes
    for (let i = shapes.length - 1; i >= 0; i--) {
      if (shapes[i].hitTest(p.x, p.y, this.tolerance())) return shapes[i]
    }
    return null
  }

  findHandle(s: Shape, p: Point): number {
    const handles = s.getHandles()
    for (let i = 0; i < handles.length; i++) {
      if (this.near(handles[i], p)) return i
    }
    return -1
  }

  pixelAt(p: Point): RGB | null {
    const img = this.editor.current
    if (p.x < 0 || p.y < 0 || p.x >= img.width || p.y >= img.height) return null
    const i = (p.y * img.width + p.x) * 4
    return [img.data[i], img.data[i + 1], img.data[i + 2]]
  }

  finishDrawing(p: Point) {
    if (!this.drawStart || !this.isShapeTool()) return
    const s = createShape(this.tool as ShapeType, this.drawStart, p)
    s.color = [...this.editor.color] as RGB
    this.drawStart = null
    this.editor.addShape(s)
    this.updateHint()
  }

  // klik przy rysowaniu krzywej albo wielokąta
  addMultiPoint(p: Point) {
    const pts = this.drawPoints
    if (!pts.length) this.editor.select(null)
    if (this.tool === 'polygon' && pts.length) {
      // klik w pierwszy punkt albo drugi raz w ten sam = koniec
      if (pts.length >= 3 && (this.near(p, pts[0]) || this.near(p, pts[pts.length - 1]))) {
        this.finishMulti()
        return
      }
      if (this.near(p, pts[pts.length - 1])) return
    }
    pts.push(p)
    if (this.tool === 'bezier' && pts.length === this.bezierDegree + 1) this.finishMulti()
    this.updateHint()
    this.requestRender()
  }

  // macierz dla przeciągania myszą (zawsze liczona od punktu złapania)
  dragMatrix(d: Drag, p: Point): { M: Mat3; info: string } {
    if (this.transformMode === 'rotate') {
      const a0 = Math.atan2(d.start.y - d.piv.y, d.start.x - d.piv.x)
      const a1 = Math.atan2(p.y - d.piv.y, p.x - d.piv.x)
      let deg = ((a1 - a0) * 180) / Math.PI
      if (deg > 180) deg -= 360
      if (deg < -180) deg += 360
      return { M: rotationAround(deg, d.piv.x, d.piv.y), info: `Obrót o ${deg.toFixed(1)}° wokół (${Math.round(d.piv.x)}, ${Math.round(d.piv.y)})` }
    }
    if (this.transformMode === 'scale') {
      const d0 = Math.hypot(d.start.x - d.piv.x, d.start.y - d.piv.y)
      const k = d0 > 0 ? Math.hypot(p.x - d.piv.x, p.y - d.piv.y) / d0 : 1
      return { M: scalingAround(k, d.piv.x, d.piv.y), info: `Skalowanie × ${k.toFixed(3)} względem (${Math.round(d.piv.x)}, ${Math.round(d.piv.y)})` }
    }
    const dx = p.x - d.start.x
    const dy = p.y - d.start.y
    return { M: translation(dx, dy), info: `Przesunięcie o wektor [${dx}, ${dy}]` }
  }

  setupMouse() {
    const { canvas } = this.el
    const editor = this.editor

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      canvas.setPointerCapture(e.pointerId)
      const p = this.toImage(e)
      this.mouse = p

      if (this.pickingPivot) {
        this.pivot = p
        this.pickingPivot = false
        this.updateHint()
        this.notify()
        return
      }

      if (this.tool === 'picker') {
        const c = this.pixelAt(p)
        if (c) editor.setColor(c)
        return
      }

      if (this.tool === 'select') {
        const sel = editor.selected
        const base = { last: p, start: p, orig: [] as Point[], piv: p, handle: -1 }

        // złapanie punktu obrotu
        const piv = this.showPivot() ? this.effectivePivot() : null
        if (piv && this.near(piv, p)) {
          this.drag = { ...base, kind: 'pivot' }
          return
        }

        const h = sel ? this.findHandle(sel, p) : -1
        if (h >= 0) {
          editor.saveUndo()
          this.drag = { ...base, kind: 'handle', handle: h }
          return
        }

        const hit = this.findShapeAt(p)
        editor.select(hit)
        if (!hit) {
          this.drag = null
          return
        }
        editor.saveUndo()
        if (hit instanceof PointShape) {
          // figury z punktów przekształcamy macierzą (współrzędne jednorodne)
          this.drag = { ...base, kind: 'transform', orig: hit.points.map((q) => ({ ...q })), piv: this.effectivePivot()! }
        } else {
          this.drag = { ...base, kind: 'move' }
        }
        return
      }

      if (this.isMultiTool()) {
        this.addMultiPoint(p)
        return
      }

      if (!this.drawStart) {
        this.drawStart = p
        this.startedThisPress = true
        editor.select(null)
        this.updateHint()
      } else {
        this.finishDrawing(p)
      }
      this.requestRender()
    })

    canvas.addEventListener('pointermove', (e) => {
      const p = this.toImage(e)
      this.mouse = p
      this.updateStatus(p)

      const sel = editor.selected
      const d = this.drag
      if (d && d.kind === 'pivot') {
        this.pivot = p
        this.notify()
        return
      }
      if (d && sel) {
        if (d.kind === 'handle') {
          sel.moveHandle(d.handle, p.x, p.y)
        } else if (d.kind === 'transform' && sel instanceof PointShape) {
          const { M, info } = this.dragMatrix(d, p)
          sel.points = d.orig.map((q) => applyMat(M, q.x, q.y))
          this.lastMatrix = M
          this.el.hint.textContent = info
          this.notify()
        } else {
          sel.moveBy(p.x - d.last.x, p.y - d.last.y)
          d.last = p
        }
        editor.emit('shapes')
        return
      }

      if (this.drawStart || this.drawPoints.length) {
        this.requestRender()
        return
      }

      // zmiana kursora, żeby było widać co można złapać
      if (this.tool === 'select') {
        const piv = this.showPivot() ? this.effectivePivot() : null
        if (piv && this.near(piv, p)) canvas.style.cursor = 'grab'
        else if (sel && this.findHandle(sel, p) >= 0) canvas.style.cursor = 'crosshair'
        else if (this.findShapeAt(p)) canvas.style.cursor = this.transformMode === 'move' ? 'move' : 'alias'
        else canvas.style.cursor = 'default'
      }
    })

    canvas.addEventListener('pointerup', () => {
      this.drag = null
      // jeśli ktoś przeciągnął zamiast drugiego kliknięcia
      if (this.drawStart && this.startedThisPress) {
        this.startedThisPress = false
        const d = Math.hypot(this.mouse.x - this.drawStart.x, this.mouse.y - this.drawStart.y)
        if (d * this.zoom > 4) this.finishDrawing(this.mouse)
      }
    })

    canvas.addEventListener('pointerleave', () => {
      this.el.pos.textContent = 'x: –  y: –'
      this.el.pixel.innerHTML = ''
    })

    // Ctrl + kółko = zoom
    this.el.area.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey) return
        e.preventDefault()
        if (e.deltaY < 0) this.zoomIn()
        else this.zoomOut()
      },
      { passive: false },
    )
  }

  updateStatus(p: Point) {
    this.el.pos.textContent = `x: ${p.x}  y: ${p.y}`
    const c = this.pixelAt(p)
    this.el.pixel.innerHTML = c
      ? `<span class="dot" style="background: rgb(${c[0]}, ${c[1]}, ${c[2]})"></span> RGB ${c[0]}, ${c[1]}, ${c[2]}`
      : ''
  }
}
