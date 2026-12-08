import { ImageBuffer } from '../../core/imageBuffer.ts'
import { showBuffer } from '../../core/io.ts'
import { bindSlider, segmented, sliderRow } from '../../core/ui.ts'
import type { Editor } from '../../editor/editor.ts'
import type { Preview } from '../../editor/preview.ts'
import { hsvToRgb, rgbToHex } from '../color/convert.ts'
import { AREA_PRESETS, colorMask, countMask, DEFAULT_AREA, renderMask, type AreaMethod, type AreaParams } from './colorArea.ts'

const FORMULAS: Record<AreaMethod, string> = {
  hsv: 'Piksel RGB → HSV. Liczy się, gdy:<br />barwa H w zakresie [od, do], nasycenie S ≥ S min, jasność V ≥ V min<br />wynik = liczba takich pikseli / wszystkie · 100%',
  exg: 'ExG = 2·G − R − B  (nadmiar zieleni)<br />piksel liczy się, gdy ExG ≥ próg<br />wynik = liczba takich pikseli / wszystkie · 100%',
  similar: 'odległość = √((R−R₀)² + (G−G₀)² + (B−B₀)²)<br />piksel liczy się, gdy odległość ≤ tolerancja',
}

// Panel "Analiza" - Grafika, zadanie 5: ile procent obrazu to tereny zielone (albo inny kolor)
export function mountAreaPanel(root: HTMLElement, editor: Editor, preview: Preview) {
  root.innerHTML = `
    <div class="task-tag">Grafika · zadanie 5</div>
    <p class="op-desc">Ile procent obrazu zajmują tereny zielone. Kolor i warunki można zmienić, żeby liczyć też wodę, piasek, dachy albo dowolny wybrany kolor.</p>

    <div class="area-result js-result"></div>

    <section class="op">
      <div class="op-body">
        <div class="label">Metoda</div>
        <div class="seg js-method">
          <button data-value="hsv">Zakres HSV</button>
          <button data-value="exg">ExG (zieleń)</button>
          <button data-value="similar">Podobny kolor</button>
        </div>

        <div data-for="hsv">
          <div class="se-presets js-presets">
            ${AREA_PRESETS.map((p) => `<button type="button" class="btn small" data-preset="${p.id}">${p.name}</button>`).join('')}
          </div>
          <canvas class="hue-strip js-hue"></canvas>
          ${sliderRow('Barwa od', 'js-hmin', 0, 360, 1, DEFAULT_AREA.hMin)}
          ${sliderRow('Barwa do', 'js-hmax', 0, 360, 1, DEFAULT_AREA.hMax)}
          ${sliderRow('S min', 'js-smin', 0, 1, 0.01, DEFAULT_AREA.sMin)}
          ${sliderRow('V min', 'js-vmin', 0, 1, 0.01, DEFAULT_AREA.vMin)}
        </div>

        <div data-for="exg">
          ${sliderRow('Próg ExG', 'js-exg', -50, 200, 1, DEFAULT_AREA.exg)}
        </div>

        <div data-for="similar">
          <div class="target-row">
            <span class="target-swatch js-target"></span>
            <span class="mono js-target-text"></span>
          </div>
          <p class="op-desc">Kolor bierzemy z aktualnego koloru – najłatwiej pipetą (I) kliknąć w obraz.</p>
          ${sliderRow('Tolerancja', 'js-tol', 0, 255, 1, DEFAULT_AREA.tol)}
        </div>

        <label class="check"><input type="checkbox" class="js-denoise" /> Usuń pojedyncze piksele (większość w oknie 3×3)</label>

        <div class="label">Podgląd</div>
        <div class="seg js-view">
          <button data-value="highlight">Podświetl znalezione</button>
          <button data-value="mask">Maska</button>
        </div>

        <label class="field">
          <span>Skala: 1 piksel = ? metrów (opcjonalnie, do policzenia powierzchni)</span>
          <input type="number" min="0" step="any" class="js-scale" placeholder="np. 0.5" />
        </label>

        <div class="formula mono js-formula"></div>

        <div class="btn-row">
          <button type="button" class="btn primary js-apply">Zastosuj podgląd</button>
          <button type="button" class="btn js-cancel">Anuluj</button>
        </div>
        <button type="button" class="btn wide js-summary-btn">Policz wszystkie kolory naraz</button>
        <div class="js-summary"></div>
      </div>
    </section>
  `

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!

  let frame = 0
  const update = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      refresh()
    })
  }

  const hMin = bindSlider(root, 'js-hmin', update)
  const hMax = bindSlider(root, 'js-hmax', update)
  const sMin = bindSlider(root, 'js-smin', update)
  const vMin = bindSlider(root, 'js-vmin', update)
  const exg = bindSlider(root, 'js-exg', update)
  const tol = bindSlider(root, 'js-tol', update)
  const denoise = $<HTMLInputElement>('.js-denoise')
  const scale = $<HTMLInputElement>('.js-scale')
  denoise.addEventListener('change', update)
  scale.addEventListener('input', update)

  let presetName = 'Zieleń'
  const getMethod = segmented($('.js-method'), 'hsv', () => {
    showMethodRows()
    update()
  })
  const getView = segmented($('.js-view'), 'highlight', update)

  function showMethodRows() {
    const m = getMethod()
    root.querySelectorAll<HTMLElement>('[data-for]').forEach((el) => el.classList.toggle('hidden', el.dataset.for !== m))
    $('.js-formula').innerHTML = FORMULAS[m as AreaMethod]
  }

  root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
    b.addEventListener('click', () => {
      const p = AREA_PRESETS.find((x) => x.id === b.dataset.preset)!
      hMin.set(p.hMin)
      hMax.set(p.hMax)
      sMin.set(p.sMin)
      vMin.set(p.vMin)
      presetName = p.name
      update()
    }),
  )
  // ręczna zmiana suwaków barwy = już nie gotowe ustawienie
  for (const cls of ['js-hmin', 'js-hmax', 'js-smin', 'js-vmin']) {
    root.querySelectorAll(`.${cls}-range, .${cls}-num`).forEach((el) => el.addEventListener('input', () => (presetName = 'wybrany zakres')))
  }

  const params = (): AreaParams => ({
    method: getMethod() as AreaMethod,
    hMin: hMin.get(),
    hMax: hMax.get(),
    sMin: sMin.get(),
    vMin: vMin.get(),
    exg: exg.get(),
    target: [...editor.color] as [number, number, number],
    tol: tol.get(),
    denoise: denoise.checked,
  })

  // pasek barw: zaznaczony zakres jasno, reszta przyciemniona
  const hueCanvas = $<HTMLCanvasElement>('.js-hue')
  const hueBuf = new ImageBuffer(360, 14)
  const rgb = [0, 0, 0]
  function drawHueStrip() {
    const a = hMin.get()
    const b = hMax.get()
    for (let x = 0; x < 360; x++) {
      const inside = a <= b ? x >= a && x <= b : x >= a || x <= b
      hsvToRgb(x, 1, inside ? 1 : 0.28, rgb)
      for (let y = 0; y < 14; y++) hueBuf.setPixel(x, y, rgb[0] * 255, rgb[1] * 255, rgb[2] * 255)
    }
    showBuffer(hueCanvas, hueBuf)
  }

  function targetInfo() {
    const [r, g, b] = editor.color
    $<HTMLSpanElement>('.js-target').style.background = `rgb(${r}, ${g}, ${b})`
    $('.js-target-text').textContent = `${rgbToHex(r, g, b)}  (${r}, ${g}, ${b})`
  }

  function areaText(px: number) {
    const s = parseFloat(scale.value)
    if (!Number.isFinite(s) || s <= 0) return ''
    const m2 = px * s * s
    return ` · powierzchnia: <b>${m2 >= 10000 ? (m2 / 10000).toFixed(2) + ' ha' : m2.toFixed(1) + ' m²'}</b>`
  }

  function refresh() {
    const img = editor.base
    const p = params()
    drawHueStrip()
    targetInfo()

    const t0 = performance.now()
    const mask = colorMask(img, p)
    const count = countMask(mask)
    const ms = performance.now() - t0
    const total = mask.length
    const pct = (100 * count) / total

    const what = p.method === 'hsv' ? presetName : p.method === 'exg' ? 'Zieleń (ExG)' : 'wybrany kolor'
    $('.js-result').innerHTML = `
      <div class="area-label">${what}</div>
      <div class="area-pct">${pct.toFixed(2)}%</div>
      <div class="area-bar"><span style="width:${pct}%"></span></div>
      <div class="muted">${count.toLocaleString('pl-PL')} z ${total.toLocaleString('pl-PL')} pikseli · ${ms.toFixed(1)} ms${areaText(count)}</div>`

    if (root.offsetParent) {
      const mode = getView() as 'highlight' | 'mask'
      preview.show('area', () => renderMask(img, mask, mode))
    }
  }

  $('.js-apply').addEventListener('click', () => {
    const img = editor.base
    const mask = colorMask(img, params())
    preview.apply(() => renderMask(img, mask, getView() as 'highlight' | 'mask'))
  })
  $('.js-cancel').addEventListener('click', () => preview.cancel())

  // wszystkie gotowe kolory naraz - mała tabelka
  $('.js-summary-btn').addEventListener('click', () => {
    const img = editor.base
    const total = img.width * img.height
    const rows = AREA_PRESETS.map((pr) => {
      const m = colorMask(img, { ...params(), method: 'hsv', hMin: pr.hMin, hMax: pr.hMax, sMin: pr.sMin, vMin: pr.vMin })
      return [pr.name, (100 * countMask(m)) / total] as const
    })
    const ex = colorMask(img, { ...params(), method: 'exg' })
    rows.push(['Zieleń (ExG)', (100 * countMask(ex)) / total])
    $('.js-summary').innerHTML = `
      <table class="cmp-table">
        <tr><th>Kolor</th><th>Udział</th></tr>
        ${rows.map(([n, v]) => `<tr><td>${n}</td><td>${v.toFixed(2)}%</td></tr>`).join('')}
      </table>`
  })

  editor.on('color', () => {
    if (getMethod() === 'similar') update()
    else targetInfo()
  })
  editor.on('doc', () => {
    $('.js-summary').innerHTML = ''
    if (root.offsetParent) update()
  })

  showMethodRows()
  return {
    show: () => refresh(),
  }
}
