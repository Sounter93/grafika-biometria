import { bindSlider, segmented, sliderRow } from '../../core/ui.ts'
import { METRICS, type MetricId, type MetricParams } from './classifiers.ts'
import {
  buildFeatures, DEFAULT_FEATURES, parseSample, sampleToText, userFromPath,
  type FeatureOptions, type FeatureSet, type Keystroke, type Sample, type UserRule,
} from './data.ts'
import { evaluate, explain, type EvalResult } from './evaluate.ts'

// Okno "Dynamika pisania" - Biometria, zadanie 6
export function mountKeystrokeWindow() {
  const dialog = document.createElement('dialog')
  dialog.className = 'dialog ks-dialog'
  dialog.innerHTML = `
    <header class="ks-head">
      <div>
        <div class="task-tag">Biometria · zadanie 6</div>
        <h3>Dynamika pisania na klawiaturze (Keystroke Dynamics)</h3>
      </div>
      <button type="button" class="btn js-ks-close">Zamknij</button>
    </header>

    <div class="ks-body">
      <div class="ks-side">
        <section class="card">
          <h3>1. Dane</h3>
          <p class="op-desc">Jeden plik = jedna próbka. Wiersz: klawisz, czas wciśnięcia (od poprzedniego klawisza), czas puszczenia (od wciśnięcia).</p>
          <div class="btn-row">
            <button type="button" class="btn js-ks-files">Wczytaj pliki…</button>
            <button type="button" class="btn js-ks-folder">Wczytaj folder…</button>
          </div>
          <input type="file" multiple class="hidden js-ks-files-in" />
          <input type="file" multiple webkitdirectory class="hidden js-ks-folder-in" />
          <div class="label">Użytkownik to</div>
          <div class="seg js-ks-rule">
            <button data-value="folder">nazwa folderu</button>
            <button data-value="prefix">początek nazwy pliku</button>
          </div>
          <div class="info-row js-ks-summary">Brak danych.</div>
          <ul class="ks-users js-ks-users"></ul>
          <button type="button" class="btn small js-ks-clear">Wyczyść dane</button>
        </section>

        <section class="card">
          <h3>2. Wektor cech</h3>
          <label class="check"><input type="checkbox" class="js-f-dwell" checked /> Dwell – czas trzymania każdego klawisza</label>
          <label class="check"><input type="checkbox" class="js-f-flight" checked /> Flight – czas dojścia do każdego klawisza</label>
          <label class="check"><input type="checkbox" class="js-f-digraph" checked /> Pary klawiszy (np. t→h) – czas między nimi</label>
          <label class="check"><input type="checkbox" class="js-f-global" checked /> Ogólne – średnie, rozrzut, tempo, backspace</label>
          <div class="label">Wartość z kilku naciśnięć</div>
          <div class="seg js-f-stat">
            <button data-value="median">mediana</button>
            <button data-value="mean">średnia</button>
          </div>
          <div class="label">Normalizacja cech</div>
          <div class="seg js-f-norm">
            <button data-value="minmax">min-max 0..1</button>
            <button data-value="zscore">z-score</button>
            <button data-value="none">brak</button>
          </div>
          ${sliderRow('W % próbek', 'js-f-share', 10, 100, 5, DEFAULT_FEATURES.minShare * 100)}
          <div class="info-row js-f-info"></div>
        </section>

        <section class="card">
          <h3>3. Klasyfikacja – leave-one-out</h3>
          ${sliderRow('k max', 'js-c-k', 1, 25, 1, 10)}
          ${sliderRow('p (Mink.)', 'js-c-p', 1, 6, 0.5, 3)}
          ${sliderRow('tol (Hamm.)', 'js-c-tol', 0, 1, 0.01, 0.1)}
          ${sliderRow('α (Bayes)', 'js-c-alpha', 0, 1, 0.01, 0.1)}
          ${sliderRow('Głęb. drzewa', 'js-c-depth', 1, 20, 1, 8)}
          <label class="field"><span>Metryka dla k-Means</span>
            <select class="js-c-kmeans">${METRICS.map((m) => `<option value="${m.id}">${m.name}</option>`).join('')}</select>
          </label>
          <button type="button" class="btn primary wide js-ks-run">Testuj (leave-one-out)</button>
          <div class="muted js-ks-progress"></div>
        </section>

        <details class="op">
          <summary>Nagraj własną próbkę</summary>
          <div class="op-body">
            <label class="field"><span>Użytkownik</span><input type="text" class="js-rec-user" value="ja" /></label>
            <textarea class="ks-rec js-rec-area" rows="4" placeholder="Kliknij i przepisz zdanie: the quick brown fox jumps over the lazy dog"></textarea>
            <div class="muted js-rec-info">Wciśnięć: 0</div>
            <div class="btn-row">
              <button type="button" class="btn primary js-rec-add">Dodaj do danych</button>
              <button type="button" class="btn js-rec-save">Pobierz plik</button>
              <button type="button" class="btn js-rec-clear">Od nowa</button>
            </div>
          </div>
        </details>
      </div>

      <div class="ks-main">
        <div class="ks-best js-ks-best">Wczytaj dane i kliknij „Testuj”.</div>
        <div class="js-ks-tables"></div>

        <section class="card">
          <h3>Jedna próbka pod lupą (k-NN)</h3>
          <div class="ks-one">
            <label class="field"><span>Próbka</span><select class="js-one-sample"></select></label>
            <label class="field"><span>Metryka</span><select class="js-one-metric">${METRICS.map((m) => `<option value="${m.id}">${m.name}</option>`).join('')}</select></label>
            <label class="field"><span>k</span><input type="number" class="js-one-k" min="1" max="25" value="3" /></label>
          </div>
          <div class="js-one-out"></div>
        </section>

        <section class="card">
          <h3>Metryki odległości</h3>
          <table class="ks-table ks-formulas">
            ${METRICS.map((m) => `<tr><td>${m.name}</td><td class="mono">${m.formula}</td></tr>`).join('')}
          </table>
        </section>
      </div>
    </div>`
  document.body.appendChild(dialog)

  const $ = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!
  $('.js-ks-close').addEventListener('click', () => dialog.close())

  // ---------- dane ----------
  // pliki trzymamy jako tekst, żeby po zmianie reguły "kto to pisał" przeliczyć użytkowników
  let files: { path: string; text: string }[] = []
  let recorded: Sample[] = []
  let samples: Sample[] = []
  let features: FeatureSet | null = null
  let result: EvalResult | null = null

  const getRule = segmented($('.js-ks-rule'), 'prefix', () => rebuild())

  async function addFiles(list: FileList | null) {
    if (!list) return
    for (const f of Array.from(list)) {
      const path = (f as File & { webkitRelativePath: string }).webkitRelativePath || f.name
      files.push({ path, text: await f.text() })
    }
    // folder z podfolderami (jeden podfolder = jeden użytkownik) -> użytkownik z nazwy folderu
    const parents = new Set(files.map((f) => f.path.split(/[\\/]/).slice(0, -1).join('/')))
    const rule = parents.size > 1 ? 'folder' : 'prefix'
    if (getRule() !== rule) $<HTMLButtonElement>(`.js-ks-rule [data-value="${rule}"]`).click()
    else rebuild()
  }

  const filesIn = $<HTMLInputElement>('.js-ks-files-in')
  const folderIn = $<HTMLInputElement>('.js-ks-folder-in')
  $('.js-ks-files').addEventListener('click', () => {
    filesIn.value = ''
    filesIn.click()
  })
  $('.js-ks-folder').addEventListener('click', () => {
    folderIn.value = ''
    folderIn.click()
  })
  filesIn.addEventListener('change', () => addFiles(filesIn.files))
  folderIn.addEventListener('change', () => addFiles(folderIn.files))
  $('.js-ks-clear').addEventListener('click', () => {
    files = []
    recorded = []
    rebuild()
  })

  // ---------- cechy ----------
  const share = bindSlider(dialog, 'js-f-share', () => rebuild())
  const fBoxes = ['dwell', 'flight', 'digraph', 'global'].map((k) => $<HTMLInputElement>(`.js-f-${k}`))
  fBoxes.forEach((b) => b.addEventListener('change', () => rebuild()))
  const getStat = segmented($('.js-f-stat'), DEFAULT_FEATURES.stat, () => rebuild())
  const getNorm = segmented($('.js-f-norm'), DEFAULT_FEATURES.norm, () => rebuild())

  const featureOptions = (): FeatureOptions => ({
    ...DEFAULT_FEATURES,
    dwell: fBoxes[0].checked,
    flight: fBoxes[1].checked,
    digraph: fBoxes[2].checked,
    global: fBoxes[3].checked,
    stat: getStat() as FeatureOptions['stat'],
    norm: getNorm() as FeatureOptions['norm'],
    minShare: share.get() / 100,
  })

  function rebuild() {
    const rule = getRule() as UserRule
    samples = [
      ...files.map((f) => parseSample(f.text, f.path, userFromPath(f.path, rule))).filter((s) => s.keys.length > 0),
      ...recorded,
    ]
    result = null
    const users = new Map<string, number>()
    let rows = 0
    for (const s of samples) {
      users.set(s.user, (users.get(s.user) ?? 0) + 1)
      rows += s.keys.length
    }
    const skipped = files.length + recorded.length - samples.length
    $('.js-ks-summary').innerHTML = samples.length
      ? `Próbek: <b>${samples.length}</b> · użytkowników: <b>${users.size}</b> · pomiarów: <b>${rows}</b>` +
        (skipped ? ` <span class="warn">(pominięto ${skipped} plików bez danych)</span>` : '')
      : 'Brak danych.'
    $('.js-ks-users').innerHTML = [...users]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([u, c]) => `<li><span>${u}</span><span class="mono">${c}</span></li>`)
      .join('')

    features = samples.length >= 2 ? buildFeatures(samples, featureOptions()) : null
    $('.js-f-info').innerHTML = features ? `Długość wektora cech: <b>${features.names.length}</b>` : ''
    $<HTMLSelectElement>('.js-one-sample').innerHTML = samples
      .map((s, i) => `<option value="${i}">${s.user} – ${s.name.split(/[\\/]/).pop()}</option>`)
      .join('')
    renderResults()
    renderOne()
  }

  // ---------- test leave-one-out ----------
  const kMax = bindSlider(dialog, 'js-c-k', () => {})
  const pMink = bindSlider(dialog, 'js-c-p', () => renderOne())
  const tol = bindSlider(dialog, 'js-c-tol', () => renderOne())
  const alpha = bindSlider(dialog, 'js-c-alpha', () => {})
  const depth = bindSlider(dialog, 'js-c-depth', () => {})
  const mp = (): MetricParams => ({ p: pMink.get(), tol: tol.get() })
  const progress = $('.js-ks-progress')
  const runBtn = $<HTMLButtonElement>('.js-ks-run')

  runBtn.addEventListener('click', async () => {
    if (!features || features.users.length < 2) {
      progress.textContent = 'Potrzeba próbek co najmniej dwóch użytkowników.'
      return
    }
    runBtn.disabled = true
    const t0 = performance.now()
    result = await evaluate(
      features,
      { kMax: kMax.get(), mp: mp(), nbAlpha: alpha.get(), treeDepth: depth.get(), kmeansMetric: $<HTMLSelectElement>('.js-c-kmeans').value as MetricId },
      (t) => (progress.textContent = t),
    )
    progress.textContent = `Gotowe w ${((performance.now() - t0) / 1000).toFixed(1)} s.`
    runBtn.disabled = false
    renderResults()
  })

  const pct = (a: number) => (a * 100).toFixed(1) + '%'
  // im lepszy wynik, tym mocniejszy kolor komórki
  const cell = (a: number, best: boolean) =>
    `<td class="mono${best ? ' top' : ''}" style="background:rgba(59,130,246,${Math.max(0, a - 0.3) * 0.7})">${(a * 100).toFixed(1)}</td>`

  function table(title: string, data: Record<string, number[]>, desc: string) {
    const r = result!
    let max = 0
    for (const m of METRICS) for (const a of data[m.id]) max = Math.max(max, a)
    const ks = Array.from({ length: r.kMax }, (_, k) => k + 1)
    return `
      <section class="card">
        <h3>${title}</h3>
        <p class="op-desc">${desc}</p>
        <div class="ks-scroll">
          <table class="ks-table">
            <tr><th>Metryka \\ k</th>${ks.map((k) => `<th>${k}</th>`).join('')}</tr>
            ${METRICS.map((m) => `<tr><td>${m.name}</td>${data[m.id].map((a) => cell(a, a === max)).join('')}</tr>`).join('')}
          </table>
        </div>
      </section>`
  }

  function renderResults() {
    const box = $('.js-ks-tables')
    const bestBox = $('.js-ks-best')
    if (!result) {
      box.innerHTML = ''
      bestBox.innerHTML = samples.length ? 'Kliknij „Testuj”, żeby sprawdzić wszystkie kombinacje.' : 'Wczytaj dane i kliknij „Testuj”.'
      return
    }
    const r = result
    bestBox.innerHTML = `Najlepsza kombinacja: <b>${r.best.name}</b> → <b class="big">${pct(r.best.acc)}</b>
      <span class="muted">(${r.n} próbek, każda testowana na wszystkich pozostałych)</span>`
    box.innerHTML =
      table('k-NN – skuteczność [%]', r.knn, 'k najbliższych próbek głosuje, wygrywa najczęstszy użytkownik (remis → bliższy).') +
      table(
        'Naive Bayes na k najbliższych – skuteczność [%]',
        r.nbk,
        'Bierzemy k najbliższych próbek (wg metryki) i na nich uczymy Naive Bayesa: średnia i wariancja każdej cechy dla każdego użytkownika.',
      ) +
      `<section class="card">
        <h3>Pozostałe klasyfikatory</h3>
        <table class="ks-table">
          <tr><td>Naive Bayes – uczony na wszystkich pozostałych próbkach</td>${cell(r.nbAll, false)}</tr>
          <tr><td>Drzewo decyzyjne (CART, indeks Giniego)</td>${cell(r.tree, false)}</tr>
          <tr><td>k-Means (grupy = użytkownicy, próbka → najbliższy środek)</td>${cell(r.kmeans, false)}</tr>
        </table>
      </section>`
  }

  // ---------- jedna próbka ----------
  const oneSample = $<HTMLSelectElement>('.js-one-sample')
  const oneMetric = $<HTMLSelectElement>('.js-one-metric')
  const oneK = $<HTMLInputElement>('.js-one-k')
  ;[oneSample, oneMetric, oneK].forEach((el) => el.addEventListener('input', () => renderOne()))

  function renderOne() {
    const out = $('.js-one-out')
    if (!features || samples.length < 2) {
      out.innerHTML = ''
      return
    }
    const i = Number(oneSample.value) || 0
    const k = Math.max(1, Math.min(samples.length - 1, Math.round(Number(oneK.value)) || 1))
    const e = explain(features, i, oneMetric.value as MetricId, k, mp())
    const real = features.users[features.y[i]]
    const pred = features.users[e.predicted]
    out.innerHTML = `
      <div class="info-row">Prawdziwy: <b>${real}</b> · rozpoznany: <b>${pred}</b>
        <span class="verdict ${real === pred ? 'ok' : 'bad'}">${real === pred ? 'trafione' : 'pomyłka'}</span></div>
      <table class="ks-table">
        <tr><th>#</th><th>Sąsiad</th><th>Użytkownik</th><th>Odległość</th></tr>
        ${e.near
          .map(
            (n, r) => `<tr class="${r < k ? '' : 'dim'}"><td>${r + 1}</td><td>${samples[n.j].name.split(/[\\/]/).pop()}</td>
              <td>${samples[n.j].user}</td><td class="mono">${n.dist.toFixed(4)}</td></tr>`,
          )
          .join('')}
      </table>`
  }

  // ---------- nagrywanie własnej próbki ----------
  const area = $<HTMLTextAreaElement>('.js-rec-area')
  let rec: Keystroke[] = []
  let lastPress = 0
  const down = new Map<string, { at: number; idx: number }>()
  const keyName = (e: KeyboardEvent) => (e.key === ' ' ? 'space' : e.key.toLowerCase())

  area.addEventListener('keydown', (e) => {
    if (e.repeat) return
    const now = performance.now()
    const k = keyName(e)
    rec.push({ key: k, flight: rec.length ? now - lastPress : 0, dwell: 0 })
    down.set(e.code, { at: now, idx: rec.length - 1 })
    lastPress = now
    $('.js-rec-info').textContent = `Wciśnięć: ${rec.length}`
  })
  area.addEventListener('keyup', (e) => {
    const d = down.get(e.code)
    if (!d) return
    rec[d.idx].dwell = performance.now() - d.at
    down.delete(e.code)
  })

  const recUser = $<HTMLInputElement>('.js-rec-user')
  const resetRec = () => {
    rec = []
    down.clear()
    area.value = ''
    $('.js-rec-info').textContent = 'Wciśnięć: 0'
  }
  $('.js-rec-clear').addEventListener('click', resetRec)
  $('.js-rec-add').addEventListener('click', () => {
    if (rec.length < 5) return
    const user = recUser.value.trim() || 'ja'
    const nr = recorded.filter((s) => s.user === user).length + 1
    // przez tekst, żeby nagranie wyglądało dokładnie tak samo jak plik z danymi
    recorded.push(parseSample(sampleToText(rec), `${user}_nagranie_${nr}`, user))
    resetRec()
    rebuild()
  })
  $('.js-rec-save').addEventListener('click', () => {
    if (!rec.length) return
    const blob = new Blob([sampleToText(rec)], { type: 'text/plain' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${recUser.value.trim() || 'ja'}_${Date.now()}.txt`
    a.click()
    URL.revokeObjectURL(a.href)
  })

  rebuild()
  return { open: () => dialog.showModal() }
}
