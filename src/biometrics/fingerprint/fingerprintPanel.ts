import type { ImageBuffer } from '../../core/imageBuffer.ts'
import { loadImageFile, showBuffer } from '../../core/io.ts'
import { bindSlider, segmented, sliderRow } from '../../core/ui.ts'
import type { Editor } from '../../editor/editor.ts'
import { setupAccordion, type Preview } from '../../editor/preview.ts'
import { analyzeFinger, DEFAULT_FINGER, renderFinger, type FingerParams, type FingerResult, type Stage } from './fingerprint.ts'
import { countByType, matchMinutiae, MINUTIA_COLORS, MINUTIA_NAMES, type MinutiaType, type MatchResult } from './minutiae.ts'
import { THIN_NAMES, type ThinMethod } from './thinning.ts'

const THIN_DESC: Record<ThinMethod, string> = {
  zhangSuen:
    'Dwa podkroki na zmianę. Piksel usuwamy, gdy ma 2–6 sąsiadów, dookoła jest dokładnie jedno przejście 0→1 i nie jest w "środku" linii (warunki P2·P4·P6 = 0 itd.).',
  guoHall:
    'Podobnie jak Zhang-Suen dwa podkroki, ale piksel usuwamy, gdy sąsiedzi tworzą jeden kawałek (C = 1) i ma ich 2–3 (N). Lepiej zachowuje linie ukośne.',
  k3m:
    'Najpierw zaznaczamy piksele brzegowe, potem w 5 fazach usuwamy te, które mają 3, 4, 5, 6 i 7 sąsiadów "w ciągu". Układ sąsiadów zamieniamy na liczbę (suma wag) i sprawdzamy ją w tablicy.',
}

const TYPES: MinutiaType[] = ['ending', 'bifurcation', 'crossing', 'point']

// Panel "Odcisk" - Biometria, zadanie 7
export function mountFingerprintPanel(root: HTMLElement, editor: Editor, preview: Preview) {
  const rgb = (t: MinutiaType) => `rgb(${MINUTIA_COLORS[t].join(',')})`

  root.innerHTML = `
    <div class="task-tag">Biometria · zadanie 7</div>
    <p class="op-desc">
      Odcisk palca: binaryzacja → szkielet (linie grubości 1 px) → minucje metodą Crossing Number → porównanie dwóch odcisków.
    </p>

    <details class="op" data-op="fp-bin" open>
      <summary>1. Binaryzacja odcisku</summary>
      <div class="op-body">
        <p class="op-desc">Piksel jest linią papilarną, gdy jest ciemniejszy od średniej w swoim oknie. Tam, gdzie nie ma kontrastu (tło), nie ma linii.</p>
        ${sliderRow('Okno', 'js-fp-win', 5, 41, 2, DEFAULT_FINGER.win)}
        ${sliderRow('Rozmycie', 'js-fp-smooth', 1, 9, 2, DEFAULT_FINGER.smooth)}
        ${sliderRow('Kontrast', 'js-fp-smin', 0, 80, 1, DEFAULT_FINGER.sMin)}
        ${sliderRow('Plamki <', 'js-fp-area', 0, 200, 1, DEFAULT_FINGER.minArea)}
        <label class="check"><input type="checkbox" class="js-fp-light" /> Linie są jasne na ciemnym tle</label>
        <div class="btn-row">
          <button type="button" class="btn primary js-apply">Zastosuj</button>
          <button type="button" class="btn js-cancel">Anuluj</button>
        </div>
      </div>
    </details>

    <details class="op" data-op="fp-skel">
      <summary>2. Szkieletyzacja</summary>
      <div class="op-body">
        <div class="seg js-fp-method">
          ${(Object.keys(THIN_NAMES) as ThinMethod[]).map((m) => `<button data-value="${m}">${THIN_NAMES[m]}</button>`).join('')}
        </div>
        <p class="op-desc js-fp-method-desc"></p>
        <label class="check"><input type="checkbox" class="js-fp-stairs" checked /> Usuń schodki (szkielet dokładnie 1 px)</label>
        <div class="info-row js-fp-skel-info"></div>
        <div class="btn-row">
          <button type="button" class="btn primary js-apply">Zastosuj</button>
          <button type="button" class="btn js-cancel">Anuluj</button>
        </div>
      </div>
    </details>

    <details class="op" data-op="fp-min">
      <summary>3. Minucje (Crossing Number)</summary>
      <div class="op-body">
        <div class="formula mono">CN = ½ · Σ |P(i) − P(i+1)|, i = 1..8<br />0 punkt · 1 zakończenie · 2 linia · 3 rozwidlenie · ≥4 skrzyżowanie</div>
        <div class="minutia-list js-fp-types">
          ${TYPES.map(
            (t) => `<label class="check"><input type="checkbox" data-type="${t}" checked />
              <span class="dot" style="background:${rgb(t)}"></span>${MINUTIA_NAMES[t]}<b class="mono" data-count="${t}">0</b></label>`,
          ).join('')}
        </div>
        <div class="label">Usuwanie fałszywych minucji</div>
        ${sliderRow('Od brzegu', 'js-fp-margin', 0, 60, 1, DEFAULT_FINGER.margin)}
        ${sliderRow('Min. odl.', 'js-fp-dist', 0, 20, 1, DEFAULT_FINGER.minDist)}
        ${sliderRow('Ostrogi <', 'js-fp-spur', 0, 30, 1, DEFAULT_FINGER.spurLen)}
        <div class="label">Tło</div>
        <div class="seg js-fp-bg">
          <button data-value="original">Oryginał</button>
          <button data-value="binary">Binarny</button>
          <button data-value="none">Białe</button>
        </div>
        <div class="info-row js-fp-min-info"></div>
        <div class="btn-row">
          <button type="button" class="btn primary js-apply">Zastosuj</button>
          <button type="button" class="btn js-cancel">Anuluj</button>
        </div>
      </div>
    </details>

    <details class="op" data-op="fp-cmp">
      <summary>4. Porównanie dwóch odcisków</summary>
      <div class="op-body">
        <p class="op-desc">
          Obraz 1 to ten w edytorze. Drugi wczytujemy tutaj, liczymy go tymi samymi ustawieniami.
          Szukamy obrotu i przesunięcia, przy którym najwięcej minucji z obu obrazów na siebie trafia.
        </p>
        <button type="button" class="btn wide js-fp-load">Wczytaj drugi odcisk…</button>
        <input type="file" accept="image/*" class="hidden js-fp-file" />
        <div class="muted js-fp-file-name">Nie wczytano drugiego obrazu.</div>
        ${sliderRow('Tolerancja', 'js-fp-tol', 4, 30, 1, 12)}
        ${sliderRow('Próg %', 'js-fp-th', 10, 90, 1, 40)}
        <div class="js-fp-result"></div>
        <div class="btn-row">
          <button type="button" class="btn primary js-fp-show">Pokaż oba obok siebie</button>
          <button type="button" class="btn js-cancel">Anuluj</button>
        </div>
      </div>
    </details>
  `

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!

  // okienko z dwoma odciskami obok siebie
  const dialog = document.createElement('dialog')
  dialog.className = 'dialog compare-dialog'
  dialog.innerHTML = `
    <div class="compare-head">
      <h3>Porównanie odcisków</h3>
      <div class="js-cmp-verdict"></div>
      <button type="button" class="btn js-cmp-close">Zamknij</button>
    </div>
    <div class="compare-body">
      <figure><canvas class="js-cmp-a"></canvas><figcaption class="js-cmp-a-cap"></figcaption></figure>
      <figure><canvas class="js-cmp-b"></canvas><figcaption class="js-cmp-b-cap"></figcaption></figure>
    </div>`
  document.body.appendChild(dialog)
  dialog.querySelector('.js-cmp-close')!.addEventListener('click', () => dialog.close())

  // ---------- ustawienia ----------
  // przeliczamy najwyżej raz na klatkę (suwak wysyła dużo zdarzeń)
  let frame = 0
  const update = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      refresh()
    })
  }
  const win = bindSlider(root, 'js-fp-win', update)
  const smooth = bindSlider(root, 'js-fp-smooth', update)
  const sMin = bindSlider(root, 'js-fp-smin', update)
  const area = bindSlider(root, 'js-fp-area', update)
  const margin = bindSlider(root, 'js-fp-margin', update)
  const dist = bindSlider(root, 'js-fp-dist', update)
  const spur = bindSlider(root, 'js-fp-spur', update)
  const tol = bindSlider(root, 'js-fp-tol', update)
  const th = bindSlider(root, 'js-fp-th', update)
  const light = $<HTMLInputElement>('.js-fp-light')
  const stairs = $<HTMLInputElement>('.js-fp-stairs')
  light.addEventListener('change', update)
  stairs.addEventListener('change', update)

  const methodDesc = $<HTMLParagraphElement>('.js-fp-method-desc')
  const getMethod = segmented($('.js-fp-method'), DEFAULT_FINGER.method, update)
  const getBg = segmented($('.js-fp-bg'), 'original', update)
  const typeBoxes = root.querySelectorAll<HTMLInputElement>('[data-type]')
  typeBoxes.forEach((b) => b.addEventListener('change', update))

  const params = (): FingerParams => ({
    win: win.get(),
    smooth: smooth.get(),
    sMin: sMin.get(),
    minArea: area.get(),
    lightRidges: light.checked,
    method: getMethod() as ThinMethod,
    stairs: stairs.checked,
    margin: margin.get(),
    minDist: dist.get(),
    spurLen: spur.get(),
  })

  const shownTypes = () => {
    const s = new Set<MinutiaType>()
    typeBoxes.forEach((b) => b.checked && s.add(b.dataset.type as MinutiaType))
    return s
  }

  // ---------- liczenie (z pamięcią ostatniego wyniku) ----------
  let mainCache: { img: ImageBuffer; key: string; res: FingerResult } | null = null
  function analyze(img: ImageBuffer) {
    const key = JSON.stringify(params())
    if (mainCache && mainCache.img === img && mainCache.key === key) return mainCache.res
    mainCache = { img, key, res: analyzeFinger(img, params()) }
    return mainCache.res
  }

  let second: { img: ImageBuffer; name: string } | null = null
  let secondCache: { key: string; res: FingerResult } | null = null
  function analyzeSecond() {
    if (!second) return null
    const key = JSON.stringify(params())
    if (secondCache && secondCache.key === key) return secondCache.res
    secondCache = { key, res: analyzeFinger(second.img, params()) }
    return secondCache.res
  }

  let openOp = 'fp-bin'
  const STAGE: Record<string, Stage> = { 'fp-bin': 'binary', 'fp-skel': 'skeleton', 'fp-min': 'minutiae', 'fp-cmp': 'minutiae' }

  function compare(a: FingerResult, b: FingerResult): MatchResult {
    return matchMinutiae(a.minutiae, b.minutiae, { dist: tol.get(), angle: Math.PI / 6 })
  }

  function render(stage: Stage, img: ImageBuffer, res: FingerResult, matched?: Set<number>) {
    const bg = getBg() as 'original' | 'binary' | 'none'
    return renderFinger(img, res, { stage, background: stage === 'skeleton' ? 'none' : bg, types: shownTypes(), matched })
  }

  // tekst pod sekcjami
  function updateInfo(res: FingerResult) {
    methodDesc.textContent = THIN_DESC[getMethod() as ThinMethod]
    let px = 0
    for (const v of res.skeleton) px += v
    $('.js-fp-skel-info').innerHTML =
      `Iteracje: <b>${res.iterations}</b> · czas: <b>${res.timeThin.toFixed(0)}</b> ms · piksele szkieletu: <b>${px}</b>`

    const counts = countByType(res.minutiae)
    for (const t of TYPES) $(`[data-count="${t}"]`).textContent = String(counts[t])
    $('.js-fp-min-info').innerHTML =
      `Minucje: <b>${res.minutiae.length}</b> <span class="muted">(przed czyszczeniem ${res.raw})</span>`
  }

  function updateCompare(a: FingerResult) {
    const box = $('.js-fp-result')
    const b = analyzeSecond()
    if (!b) {
      box.innerHTML = ''
      return null
    }
    const m = compare(a, b)
    const ca = countByType(a.minutiae)
    const cb = countByType(b.minutiae)
    const same = m.score * 100 >= th.get()
    box.innerHTML = `
      <table class="cmp-table">
        <tr><th>Minucje</th><th>Obraz 1</th><th>Obraz 2</th></tr>
        ${TYPES.map((t) => `<tr><td><span class="dot" style="background:${rgb(t)}"></span> ${MINUTIA_NAMES[t].split(' (')[0]}</td><td>${ca[t]}</td><td>${cb[t]}</td></tr>`).join('')}
        <tr class="sum"><td>Razem</td><td>${a.minutiae.length}</td><td>${b.minutiae.length}</td></tr>
      </table>
      <div class="info-row">Dopasowane: <b>${m.matched}</b> · zgodność: <b>${(m.score * 100).toFixed(0)}%</b> · obrót: ${((m.rotation * 180) / Math.PI).toFixed(0)}°</div>
      <div class="verdict ${same ? 'ok' : 'bad'}">${same ? 'Ten sam odcisk' : 'Inne odciski'}</div>
      <div class="formula mono">zgodność = 2 · dopasowane / (n₁ + n₂)</div>`
    return { m, b, same }
  }

  function refresh() {
    const img = editor.base
    const res = analyze(img)
    updateInfo(res)
    const cmp = updateCompare(res)
    if (!root.querySelector('details.op[open]')) return
    const matched = openOp === 'fp-cmp' && cmp ? new Set(cmp.m.pairs.map((p) => p[0])) : undefined
    preview.show(openOp, () => render(STAGE[openOp], img, res, matched))
  }

  setupAccordion(root, preview, (op) => {
    openOp = op
    refresh()
  })

  // przyciski
  root.querySelectorAll<HTMLButtonElement>('.js-apply').forEach((btn) =>
    btn.addEventListener('click', () => {
      const img = editor.base
      const res = analyze(img)
      preview.apply(() => render(STAGE[openOp], img, res))
    }),
  )
  root.querySelectorAll<HTMLButtonElement>('.js-cancel').forEach((btn) => btn.addEventListener('click', () => preview.cancel()))

  const fileInput = $<HTMLInputElement>('.js-fp-file')
  $('.js-fp-load').addEventListener('click', () => {
    fileInput.value = ''
    fileInput.click()
  })
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0]
    if (!file) return
    try {
      second = { img: await loadImageFile(file), name: file.name }
      secondCache = null
      $('.js-fp-file-name').textContent = `Obraz 2: ${file.name} (${second.img.width} × ${second.img.height})`
      refresh()
    } catch {
      $('.js-fp-file-name').textContent = 'Nie udało się wczytać pliku.'
    }
  })

  $('.js-fp-show').addEventListener('click', () => {
    if (!second) {
      $('.js-fp-file-name').textContent = 'Najpierw wczytaj drugi odcisk.'
      return
    }
    const img = editor.base
    const a = analyze(img)
    const cmp = updateCompare(a)!
    const matchedA = new Set(cmp.m.pairs.map((p) => p[0]))
    const matchedB = new Set(cmp.m.pairs.map((p) => p[1]))
    showBuffer(dialog.querySelector('.js-cmp-a')!, render('minutiae', img, a, matchedA))
    showBuffer(dialog.querySelector('.js-cmp-b')!, render('minutiae', second.img, cmp.b, matchedB))
    dialog.querySelector('.js-cmp-a-cap')!.textContent = `Obraz 1: ${editor.fileName} · minucje: ${a.minutiae.length}`
    dialog.querySelector('.js-cmp-b-cap')!.textContent = `Obraz 2: ${second.name} · minucje: ${cmp.b.minutiae.length}`
    dialog.querySelector('.js-cmp-verdict')!.innerHTML =
      `<span class="verdict ${cmp.same ? 'ok' : 'bad'}">${cmp.same ? 'Ten sam odcisk' : 'Inne odciski'}</span>
       <span class="muted">dopasowane ${cmp.m.matched}, zgodność ${(cmp.m.score * 100).toFixed(0)}% (zielone kółka)</span>`
    dialog.showModal()
  })

  // nowy obraz albo cofnięcie -> liczymy od nowa, jeśli panel jest widoczny
  editor.on('doc', () => {
    if (root.offsetParent) refresh()
  })
  methodDesc.textContent = THIN_DESC[DEFAULT_FINGER.method]

  // panel wywołuje to, gdy zakładka zostanie otwarta
  return {
    show() {
      openOp = root.querySelector<HTMLDetailsElement>('details.op[open]')?.dataset.op ?? openOp
      refresh()
    },
  }
}
