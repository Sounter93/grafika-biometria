// Dane Keystroke Dynamics.
// Próbka = jeden plik. Pomiar = jeden wiersz: klawisz, czas wciśnięcia, czas puszczenia.
//  - czas wciśnięcia liczony od wciśnięcia poprzedniego klawisza -> flight time
//  - czas puszczenia liczony od wciśnięcia bieżącego -> dwell time (jak długo klawisz był wciśnięty)

export interface Keystroke {
  key: string
  flight: number
  dwell: number
}

export interface Sample {
  name: string // nazwa pliku
  user: string // kto pisał (klasa)
  keys: Keystroke[]
}

// nazwy klawiszy sprowadzamy do jednej postaci (małe litery, spacja jako słowo)
function normKey(k: string) {
  if (k === ' ') return 'space'
  let s = k.trim()
  // 'a' albo "a" -> a
  if (s.length >= 3 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) s = s.slice(1, -1)
  if (s === '' || s === ' ') return 'space'
  s = s.toLowerCase()
  if (s.startsWith('key.')) s = s.slice(4)
  if (s === 'spacebar' || s === 'spacja') return 'space'
  return s
}

function toNumber(s: string) {
  return Number(s.trim().replace(',', '.'))
}

// Czytamy plik "na luzie": separator to przecinek, średnik, tabulator albo spacje.
// Ostatnie dwie liczby w wierszu to czasy, wszystko przed nimi to klawisz.
export function parseSample(text: string, name: string, user: string): Sample {
  const keys: Keystroke[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, '')
    if (!line.trim()) continue
    let sep = ' '
    if (line.includes(';')) sep = ';'
    else if (line.includes('\t')) sep = '\t'
    else if (line.split(',').length >= 3) sep = ','
    let parts = sep === ' ' ? line.trim().split(/\s+/) : line.split(sep)
    if (parts.length < 3) {
      // np. "  120 80" - sama spacja jako klawisz
      const nums = line.trim().split(/\s+/)
      if (nums.length === 2 && line.startsWith(' ')) parts = [' ', ...nums]
      else continue
    }
    const flight = toNumber(parts[parts.length - 2])
    const dwell = toNumber(parts[parts.length - 1])
    if (!Number.isFinite(flight) || !Number.isFinite(dwell)) continue // nagłówek albo śmieci
    keys.push({ key: normKey(parts.slice(0, parts.length - 2).join(sep)), flight, dwell })
  }
  return { name, user, keys }
}

// skąd wziąć nazwę użytkownika
export type UserRule = 'folder' | 'prefix'

export function userFromPath(path: string, rule: UserRule) {
  const parts = path.split(/[\\/]/)
  const file = parts[parts.length - 1]
  if (rule === 'folder' && parts.length >= 2) return parts[parts.length - 2]
  // nazwa pliku bez rozszerzenia i bez numeru próbki na końcu: "jan_kowalski_3.txt" -> "jan_kowalski"
  const base = file.replace(/\.[^.]*$/, '')
  const stripped = base.replace(/[\s_\-.()]*\d+[\s)]*$/, '')
  return stripped || base
}

// ---------- wektor cech ----------

export interface FeatureOptions {
  dwell: boolean // czas trzymania każdego klawisza
  flight: boolean // czas dojścia do każdego klawisza
  digraph: boolean // czas między konkretną parą klawiszy (np. "a" -> "n")
  global: boolean // ogólne: średnie, rozrzut, tempo, poprawki
  stat: 'mean' | 'median'
  minShare: number // klawisz musi być w takiej części próbek (0..1), inaczej go pomijamy
  maxDigraphs: number
  norm: 'minmax' | 'zscore' | 'none'
}

export const DEFAULT_FEATURES: FeatureOptions = {
  dwell: true,
  flight: true,
  digraph: true,
  global: true,
  stat: 'median',
  minShare: 0.5,
  maxDigraphs: 40,
  norm: 'minmax',
}

function mean(v: number[]) {
  let s = 0
  for (const x of v) s += x
  return s / v.length
}

function median(v: number[]) {
  const s = [...v].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function std(v: number[]) {
  const m = mean(v)
  let s = 0
  for (const x of v) s += (x - m) * (x - m)
  return Math.sqrt(s / v.length)
}

export interface FeatureSet {
  names: string[]
  X: number[][] // X[próbka][cecha]
  y: number[] // numer użytkownika dla każdej próbki
  users: string[]
}

export function buildFeatures(samples: Sample[], o: FeatureOptions): FeatureSet {
  const stat = o.stat === 'median' ? median : mean
  const n = samples.length

  // klawisze i pary klawiszy, które są w odpowiednio wielu próbkach
  const keyCount = new Map<string, number>()
  const pairCount = new Map<string, number>()
  for (const s of samples) {
    const ks = new Set<string>()
    const ps = new Set<string>()
    s.keys.forEach((k, i) => {
      ks.add(k.key)
      if (i > 0) ps.add(s.keys[i - 1].key + '→' + k.key)
    })
    ks.forEach((k) => keyCount.set(k, (keyCount.get(k) ?? 0) + 1))
    ps.forEach((p) => pairCount.set(p, (pairCount.get(p) ?? 0) + 1))
  }
  const need = Math.max(1, Math.ceil(o.minShare * n))
  const keys = [...keyCount].filter(([, c]) => c >= need).sort((a, b) => b[1] - a[1]).map(([k]) => k)
  const pairs = [...pairCount]
    .filter(([, c]) => c >= need)
    .sort((a, b) => b[1] - a[1])
    .slice(0, o.maxDigraphs)
    .map(([p]) => p)

  const names: string[] = []
  if (o.dwell) keys.forEach((k) => names.push(`dwell ${k}`))
  if (o.flight) keys.forEach((k) => names.push(`flight ${k}`))
  if (o.digraph) pairs.forEach((p) => names.push(`para ${p}`))
  if (o.global) names.push('dwell średni', 'dwell rozrzut', 'flight średni', 'flight rozrzut', 'tempo (klawisze/s)', 'udział backspace')

  // NaN = brak danych (klawisza nie było w próbce), uzupełnimy później
  const X: number[][] = samples.map((s) => {
    const row: number[] = []
    const dw = new Map<string, number[]>()
    const fl = new Map<string, number[]>()
    const pr = new Map<string, number[]>()
    s.keys.forEach((k, i) => {
      if (!dw.has(k.key)) {
        dw.set(k.key, [])
        fl.set(k.key, [])
      }
      dw.get(k.key)!.push(k.dwell)
      if (i > 0) {
        fl.get(k.key)!.push(k.flight)
        const p = s.keys[i - 1].key + '→' + k.key
        if (!pr.has(p)) pr.set(p, [])
        pr.get(p)!.push(k.flight)
      }
    })
    const val = (m: Map<string, number[]>, k: string) => {
      const v = m.get(k)
      return v && v.length ? stat(v) : NaN
    }
    if (o.dwell) keys.forEach((k) => row.push(val(dw, k)))
    if (o.flight) keys.forEach((k) => row.push(val(fl, k)))
    if (o.digraph) pairs.forEach((p) => row.push(val(pr, p)))
    if (o.global) {
      const d = s.keys.map((k) => k.dwell)
      const f = s.keys.slice(1).map((k) => k.flight)
      const total = f.reduce((a, b) => a + b, 0)
      const back = s.keys.filter((k) => k.key === 'backspace' || k.key === 'back').length
      row.push(
        d.length ? stat(d) : NaN,
        d.length ? std(d) : NaN,
        f.length ? stat(f) : NaN,
        f.length ? std(f) : NaN,
        total > 0 ? s.keys.length / total : NaN,
        s.keys.length ? back / s.keys.length : 0,
      )
    }
    return row
  })

  // braki -> średnia tej cechy ze wszystkich próbek
  const d = names.length
  for (let j = 0; j < d; j++) {
    const col = X.map((r) => r[j]).filter((v) => Number.isFinite(v))
    const fill = col.length ? mean(col) : 0
    for (const r of X) if (!Number.isFinite(r[j])) r[j] = fill
  }

  // normalizacja - żeby cechy o dużych liczbach nie "przykryły" pozostałych
  if (o.norm !== 'none') {
    for (let j = 0; j < d; j++) {
      const col = X.map((r) => r[j])
      if (o.norm === 'minmax') {
        const mn = Math.min(...col)
        const range = Math.max(...col) - mn || 1
        for (const r of X) r[j] = (r[j] - mn) / range
      } else {
        const m = mean(col)
        const s = std(col) || 1
        for (const r of X) r[j] = (r[j] - m) / s
      }
    }
  }

  const users = [...new Set(samples.map((s) => s.user))].sort()
  const y = samples.map((s) => users.indexOf(s.user))
  return { names, X, y, users }
}

// zapis próbki w tym samym formacie, co pliki z zestawu
export function sampleToText(keys: Keystroke[]) {
  return keys.map((k) => `${k.key === 'space' ? ' ' : k.key};${Math.round(k.flight)};${Math.round(k.dwell)}`).join('\n')
}
