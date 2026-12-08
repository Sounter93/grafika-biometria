import type { CanvasView, TransformMode } from '../../editor/canvasView.ts'
import type { Editor } from '../../editor/editor.ts'
import { segmented } from '../../core/ui.ts'
import { rotationAround, scalingAround, translation, type Mat3 } from '../transform/matrix.ts'
import { shapesFromJson, shapesToJson } from './serialize.ts'
import {
  DEFAULT_PARAMS,
  PARAM_NAMES,
  PointShape,
  SHAPE_NAMES,
  createShapeFromParams,
  isPointShape,
  validateParams,
  type RGB,
  type ShapeType,
} from './shapes.ts'

// liczba do pola: całkowita bez przecinka, inaczej 1 miejsce po przecinku
const fmt = (v: number) => String(Math.round(v * 10) / 10)

// punkty startowe krzywej stopnia n - zygzak, żeby od razu było widać kształt
function bezierDefault(n: number) {
  if (n === 3) return DEFAULT_PARAMS.bezier
  const p: number[] = []
  for (let i = 0; i <= n; i++) p.push(Math.round(80 + (520 * i) / n), i % 2 ? 120 : 420)
  return p
}

// Panel "Obiekty": dodawanie z pól tekstowych, edycja zaznaczonego, przekształcenia, zapis, lista
export function mountObjectsPanel(root: HTMLElement, editor: Editor, view: CanvasView) {
  root.innerHTML = `
    <section class="card">
      <h3>Nowy obiekt z parametrów</h3>
      <form class="js-new-form">
        <label class="field">
          <span>Typ</span>
          <select class="js-new-type">
            ${(Object.keys(SHAPE_NAMES) as ShapeType[]).map((t) => `<option value="${t}">${SHAPE_NAMES[t]}</option>`).join('')}
          </select>
        </label>
        <div class="js-bezier-box hidden">
          <div class="task-tag">Grafika · zadanie 3</div>
          <div class="slider-row">
            <span>Stopień n</span>
            <input type="number" min="1" max="100" step="1" value="3" class="js-degree" />
            <span class="muted js-degree-info">4 pkt</span>
          </div>
          <p class="op-desc">
            Ten stopień działa też przy rysowaniu myszą (narzędzie B): klikasz n + 1 punktów kontrolnych.
          </p>
          <div class="formula mono">B(t) = Σ C(n,i) · tⁱ · (1−t)ⁿ⁻ⁱ · Pᵢ,  t ∈ [0, 1]</div>
        </div>
        <div class="fields js-new-fields"></div>
        <button type="submit" class="btn primary wide">Narysuj</button>
      </form>
    </section>

    <section class="card">
      <h3>Zaznaczony obiekt</h3>
      <p class="muted js-sel-empty">Nic nie jest zaznaczone. Wybierz narzędzie „Zaznacz” i kliknij obiekt.</p>
      <form class="js-edit-form hidden">
        <div class="sel-name js-sel-name"></div>
        <div class="fields js-edit-fields"></div>
        <div class="btn-row">
          <button type="submit" class="btn primary">Zastosuj</button>
          <button type="button" class="btn danger js-delete">Usuń</button>
        </div>
      </form>
    </section>

    <section class="card">
      <h3>Przekształcenia</h3>
      <div class="task-tag">Grafika · zadanie 4</div>
      <p class="op-desc">Działają na zaznaczonym wielokącie albo krzywej. Każde przekształcenie to macierz 3×3 we współrzędnych jednorodnych [x, y, 1].</p>

      <div class="label">Przeciąganie figury myszą</div>
      <div class="seg js-mode">
        <button type="button" data-value="move">Przesuń</button>
        <button type="button" data-value="rotate">Obróć</button>
        <button type="button" data-value="scale">Skaluj</button>
      </div>

      <div class="label">Punkt obrotu / skalowania <span class="muted js-piv-auto"></span></div>
      <div class="tf-row">
        <input type="number" step="1" class="js-piv-x" placeholder="x" />
        <input type="number" step="1" class="js-piv-y" placeholder="y" />
        <button type="button" class="btn small js-piv-set">Ustaw</button>
      </div>
      <div class="btn-row">
        <button type="button" class="btn small js-piv-pick">Wskaż myszą</button>
        <button type="button" class="btn small js-piv-center">Środek figury</button>
      </div>

      <div class="label">Przesunięcie o wektor</div>
      <div class="tf-row">
        <input type="number" step="1" value="50" class="js-dx" title="dx" />
        <input type="number" step="1" value="0" class="js-dy" title="dy" />
        <button type="button" class="btn small primary js-do-move">Przesuń</button>
      </div>

      <div class="label">Obrót o kąt (°, dodatni = zgodnie ze wskazówkami zegara)</div>
      <div class="tf-row">
        <input type="number" step="1" value="30" class="js-angle" />
        <button type="button" class="btn small primary js-do-rotate">Obróć</button>
      </div>

      <div class="label">Skalowanie o współczynnik</div>
      <div class="tf-row">
        <input type="number" step="0.1" value="1.5" class="js-k" />
        <button type="button" class="btn small primary js-do-scale">Skaluj</button>
      </div>

      <div class="label">Ostatnia macierz</div>
      <div class="matrix mono js-matrix"></div>
    </section>

    <section class="card">
      <h3>Obiekty na obrazie</h3>
      <ul class="scene-list js-list"></ul>
      <div class="btn-row">
        <button type="button" class="btn js-clear">Usuń wszystkie</button>
        <button type="button" class="btn js-flatten" title="Obiekty staną się zwykłymi pikselami obrazu">Wtop w obraz</button>
      </div>
      <div class="btn-row">
        <button type="button" class="btn js-save-shapes">Zapisz figury…</button>
        <button type="button" class="btn js-load-shapes">Wczytaj figury…</button>
      </div>
      <input type="file" accept=".json,application/json" class="hidden js-shapes-file" />
    </section>
  `

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!

  const newForm = $<HTMLFormElement>('.js-new-form')
  const newType = $<HTMLSelectElement>('.js-new-type')
  const newFields = $<HTMLDivElement>('.js-new-fields')
  const editForm = $<HTMLFormElement>('.js-edit-form')
  const editFields = $<HTMLDivElement>('.js-edit-fields')
  const selEmpty = $<HTMLParagraphElement>('.js-sel-empty')
  const selName = $<HTMLDivElement>('.js-sel-name')
  const list = $<HTMLUListElement>('.js-list')
  const degreeInput = $<HTMLInputElement>('.js-degree')

  let editKey = ''

  // ---------- pola ----------

  function buildFields(container: HTMLElement, type: ShapeType, values: number[]) {
    container.classList.toggle('fields', !isPointShape(type))
    if (isPointShape(type)) {
      buildPointFields(container, type, values)
      return
    }
    container.innerHTML = PARAM_NAMES[type]
      .map(
        (name, i) => `
        <label class="field">
          <span>${name}</span>
          <input type="number" step="1" data-i="${i}" value="${values[i]}" />
        </label>`,
      )
      .join('')
  }

  // lista punktów: P0 [x] [y] [×]
  function buildPointFields(container: HTMLElement, type: ShapeType, values: number[]) {
    const n = values.length / 2
    const canAdd = type === 'polygon' || container === editFields
    const min = type === 'polygon' ? 3 : 2
    let rows = ''
    for (let i = 0; i < n; i++) {
      rows += `
        <div class="pt-row">
          <span class="mono">P${i}</span>
          <input type="number" step="any" value="${fmt(values[2 * i])}" title="x" />
          <input type="number" step="any" value="${fmt(values[2 * i + 1])}" title="y" />
          ${canAdd ? `<button type="button" class="btn small js-pt-del" data-i="${i}" ${n <= min ? 'disabled' : ''} title="Usuń punkt">×</button>` : ''}
        </div>`
    }
    container.innerHTML = `
      <div class="pt-head"><span></span><span>x</span><span>y</span><span></span></div>
      <div class="pt-list">${rows}</div>
      ${canAdd ? '<button type="button" class="btn small wide js-pt-add">+ Dodaj punkt</button>' : ''}`

    container.querySelectorAll<HTMLButtonElement>('.js-pt-del').forEach((b) =>
      b.addEventListener('click', () => {
        const v = readFields(container)
        v.splice(Number(b.dataset.i) * 2, 2)
        buildPointFields(container, type, v)
      }),
    )
    container.querySelector('.js-pt-add')?.addEventListener('click', () => {
      const v = readFields(container)
      const k = v.length
      // nowy punkt trochę obok ostatniego
      v.push((v[k - 2] ?? 100) + 40, (v[k - 1] ?? 100) + 20)
      buildPointFields(container, type, v)
    })
  }

  function readFields(container: HTMLElement): number[] {
    const inputs = container.querySelectorAll<HTMLInputElement>('input')
    return Array.from(inputs, (inp) => parseFloat(inp.value))
  }

  function fillEditForm() {
    const sel = editor.selected
    if (!sel) {
      editForm.classList.add('hidden')
      selEmpty.classList.remove('hidden')
      editKey = ''
      return
    }
    editForm.classList.remove('hidden')
    selEmpty.classList.add('hidden')
    const values = sel.getParams()
    const extra = sel.type === 'bezier' ? ` · stopień ${values.length / 2 - 1}` : sel.type === 'polygon' ? ` · ${values.length / 2} wierzchołków` : ''
    selName.textContent = `${SHAPE_NAMES[sel.type]} #${editor.shapes.indexOf(sel) + 1}${extra}`

    // pola budujemy od nowa tylko, gdy zmienił się obiekt albo liczba punktów
    const key = `${editor.shapes.indexOf(sel)}:${sel.type}:${values.length}`
    if (key !== editKey) {
      buildFields(editFields, sel.type, values)
      editKey = key
    } else {
      const inputs = editFields.querySelectorAll<HTMLInputElement>('input')
      inputs.forEach((inp, i) => {
        if (document.activeElement !== inp) inp.value = fmt(values[i])
      })
    }
  }

  function refreshList() {
    if (editor.shapes.length === 0) {
      list.innerHTML = '<li class="muted">Brak obiektów</li>'
      return
    }
    list.innerHTML = editor.shapes
      .map((s, i) => {
        const active = s === editor.selected ? 'active' : ''
        const [r, g, b] = s.color
        const p = s.getParams()
        const info = isPointShape(s.type) ? `${p.length / 2} pkt` : p.join(', ')
        return `
          <li class="${active}" data-i="${i}">
            <span class="dot" style="background: rgb(${r}, ${g}, ${b})"></span>
            <span>${SHAPE_NAMES[s.type]} #${i + 1}</span>
            <span class="mono muted">${info}</span>
          </li>`
      })
      .join('')
  }

  editor.on('shapes', () => {
    fillEditForm()
    refreshList()
    updatePivotFields()
  })

  // ---------- nowy obiekt ----------

  function rebuildNew() {
    const t = newType.value as ShapeType
    $('.js-bezier-box').classList.toggle('hidden', t !== 'bezier')
    buildFields(newFields, t, t === 'bezier' ? bezierDefault(degree()) : DEFAULT_PARAMS[t])
  }

  function degree() {
    const n = Math.round(Number(degreeInput.value))
    return Number.isFinite(n) ? Math.max(1, Math.min(100, n)) : 3
  }

  degreeInput.addEventListener('input', () => {
    const n = degree()
    view.bezierDegree = n
    $('.js-degree-info').textContent = `${n + 1} pkt`
    if (newType.value === 'bezier') {
      // zostawiamy wpisane punkty, dokładamy albo ucinamy
      const v = readFields(newFields)
      const def = bezierDefault(n)
      const out = def.map((d, i) => (i < v.length && Number.isFinite(v[i]) ? v[i] : d))
      buildPointFields(newFields, 'bezier', out)
    }
  })

  newType.addEventListener('change', rebuildNew)

  newForm.addEventListener('submit', (e) => {
    e.preventDefault()
    const type = newType.value as ShapeType
    const p = readFields(newFields)
    const err = validateParams(type, p)
    if (err) return view.showMessage(err, true)
    const s = createShapeFromParams(type, p)
    s.color = [...editor.color] as RGB
    editor.addShape(s)
    view.showMessage(`Dodano: ${SHAPE_NAMES[type]}`)
  })

  editForm.addEventListener('submit', (e) => {
    e.preventDefault()
    const sel = editor.selected
    if (!sel) return
    const p = readFields(editFields)
    const err = validateParams(sel.type, p)
    if (err) return view.showMessage(err, true)
    editor.saveUndo()
    sel.setParams(p)
    editKey = ''
    editor.emit('shapes')
    view.showMessage('Zmieniono parametry obiektu')
  })

  $<HTMLButtonElement>('.js-delete').addEventListener('click', () => editor.deleteSelected())
  $<HTMLButtonElement>('.js-clear').addEventListener('click', () => editor.clearShapes())
  $<HTMLButtonElement>('.js-flatten').addEventListener('click', () => editor.flatten())

  list.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest<HTMLLIElement>('li[data-i]')
    if (!li) return
    view.setTool('select')
    editor.select(editor.shapes[Number(li.dataset.i)])
  })

  // ---------- przekształcenia ----------

  segmented($('.js-mode'), view.transformMode, (v) => {
    view.transformMode = v as TransformMode
    view.setTool('select')
    view.notify()
  })

  const pivX = $<HTMLInputElement>('.js-piv-x')
  const pivY = $<HTMLInputElement>('.js-piv-y')

  function updatePivotFields() {
    const p = view.effectivePivot()
    $('.js-piv-auto').textContent = view.pivot ? '' : '(środek figury)'
    for (const [inp, v] of [[pivX, p?.x], [pivY, p?.y]] as const) {
      if (document.activeElement === inp) continue
      inp.value = v === undefined ? '' : fmt(v)
    }
  }
  view.onChange(() => {
    updatePivotFields()
    if (view.lastMatrix) showMatrix(view.lastMatrix)
  })

  $('.js-piv-set').addEventListener('click', () => {
    const x = parseFloat(pivX.value)
    const y = parseFloat(pivY.value)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return view.showMessage('Podaj x i y punktu', true)
    view.pivot = { x, y }
    view.notify()
  })
  $('.js-piv-pick').addEventListener('click', () => {
    view.setTool('select')
    view.pickingPivot = true
    view.updateHint()
    view.notify()
  })
  $('.js-piv-center').addEventListener('click', () => {
    view.pivot = null
    view.notify()
  })

  function showMatrix(M: Mat3) {
    const c = (v: number) => `<span>${(Math.abs(v) < 1e-9 ? 0 : v).toFixed(3)}</span>`
    $('.js-matrix').innerHTML = M.map(c).join('')
  }

  // przekształcenie zaznaczonej figury macierzą
  function applyMatrix(make: (piv: { x: number; y: number }) => Mat3 | null, label: string) {
    const sel = editor.selected
    if (!(sel instanceof PointShape)) return view.showMessage('Zaznacz wielokąt albo krzywą Béziera', true)
    const piv = view.effectivePivot() ?? sel.center()
    const M = make(piv)
    if (!M) return
    editor.saveUndo()
    sel.transform(M)
    view.lastMatrix = M
    showMatrix(M)
    editor.emit('shapes')
    view.notify()
    view.showMessage(label)
  }

  const num = (sel: string) => parseFloat($<HTMLInputElement>(sel).value)

  $('.js-do-move').addEventListener('click', () => {
    const dx = num('.js-dx')
    const dy = num('.js-dy')
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return view.showMessage('Podaj wektor [dx, dy]', true)
    applyMatrix(() => translation(dx, dy), `Przesunięto o wektor [${dx}, ${dy}]`)
  })
  $('.js-do-rotate').addEventListener('click', () => {
    const a = num('.js-angle')
    if (!Number.isFinite(a)) return view.showMessage('Podaj kąt', true)
    applyMatrix((p) => rotationAround(a, p.x, p.y), `Obrócono o ${a}°`)
  })
  $('.js-do-scale').addEventListener('click', () => {
    const k = num('.js-k')
    if (!Number.isFinite(k) || k === 0) return view.showMessage('Współczynnik musi być liczbą różną od 0', true)
    applyMatrix((p) => scalingAround(k, p.x, p.y), `Przeskalowano × ${k}`)
  })

  // ---------- zapis i odczyt ----------

  $('.js-save-shapes').addEventListener('click', () => {
    if (!editor.shapes.length) return view.showMessage('Nie ma figur do zapisania', true)
    const blob = new Blob([shapesToJson(editor.shapes)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'figury.json'
    a.click()
    URL.revokeObjectURL(a.href)
    view.showMessage(`Zapisano ${editor.shapes.length} figur do pliku figury.json`)
  })

  const shapesFile = $<HTMLInputElement>('.js-shapes-file')
  $('.js-load-shapes').addEventListener('click', () => {
    shapesFile.value = ''
    shapesFile.click()
  })
  shapesFile.addEventListener('change', async () => {
    const f = shapesFile.files?.[0]
    if (!f) return
    try {
      const shapes = shapesFromJson(await f.text())
      editor.setShapes(shapes)
      view.setTool('select')
      view.showMessage(`Wczytano ${shapes.length} figur z ${f.name}`)
    } catch (err) {
      view.showMessage((err as Error).message, true)
    }
  })

  rebuildNew()
  refreshList()
  showMatrix([1, 0, 0, 0, 1, 0, 0, 0, 1])
}
