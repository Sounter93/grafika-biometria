// Klasyfikatory i metryki odległości do zadania z dynamiką pisania.
// Każda próbka to wektor cech (tablica liczb), a klasa to użytkownik.

// ---------- metryki odległości ----------

export type MetricId = 'euclid' | 'manhattan' | 'chebyshev' | 'minkowski' | 'braycurtis' | 'canberra' | 'cosine' | 'hamming'

export const METRICS: { id: MetricId; name: string; formula: string }[] = [
  { id: 'euclid', name: 'Euklidesowa', formula: '√Σ(aᵢ − bᵢ)²' },
  { id: 'manhattan', name: 'Manhattan', formula: 'Σ|aᵢ − bᵢ|' },
  { id: 'chebyshev', name: 'Czebyszewa', formula: 'max |aᵢ − bᵢ|' },
  { id: 'minkowski', name: 'Minkowskiego', formula: '(Σ|aᵢ − bᵢ|ᵖ)^(1/p)' },
  { id: 'braycurtis', name: 'Bray-Curtis', formula: 'Σ|aᵢ − bᵢ| / Σ|aᵢ + bᵢ|' },
  { id: 'canberra', name: 'Canberra', formula: 'Σ |aᵢ − bᵢ| / (|aᵢ| + |bᵢ|)' },
  { id: 'cosine', name: 'Kosinusowa', formula: '1 − a·b / (|a|·|b|)' },
  { id: 'hamming', name: 'Hamminga', formula: 'ile cech różni się o więcej niż tol (część wszystkich)' },
]

export interface MetricParams {
  p: number // dla Minkowskiego
  tol: number // dla Hamminga
}

export function distance(id: MetricId, a: number[], b: number[], mp: MetricParams) {
  const n = a.length
  let s = 0
  switch (id) {
    case 'euclid':
      for (let i = 0; i < n; i++) s += (a[i] - b[i]) ** 2
      return Math.sqrt(s)
    case 'manhattan':
      for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i])
      return s
    case 'chebyshev':
      for (let i = 0; i < n; i++) s = Math.max(s, Math.abs(a[i] - b[i]))
      return s
    case 'minkowski':
      for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i]) ** mp.p
      return s ** (1 / mp.p)
    case 'braycurtis': {
      let den = 0
      for (let i = 0; i < n; i++) {
        s += Math.abs(a[i] - b[i])
        den += Math.abs(a[i] + b[i])
      }
      return den ? s / den : 0
    }
    case 'canberra':
      for (let i = 0; i < n; i++) {
        const den = Math.abs(a[i]) + Math.abs(b[i])
        if (den) s += Math.abs(a[i] - b[i]) / den
      }
      return s
    case 'cosine': {
      let na = 0
      let nb = 0
      for (let i = 0; i < n; i++) {
        s += a[i] * b[i]
        na += a[i] * a[i]
        nb += b[i] * b[i]
      }
      return na && nb ? 1 - s / Math.sqrt(na * nb) : 1
    }
    case 'hamming':
      for (let i = 0; i < n; i++) if (Math.abs(a[i] - b[i]) > mp.tol) s++
      return s / n
  }
}

// odległości między wszystkimi parami próbek (liczymy raz, potem tylko czytamy)
export function distanceMatrix(X: number[][], id: MetricId, mp: MetricParams) {
  const n = X.length
  const D = new Float64Array(n * n)
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = distance(id, X[i], X[j], mp)
      D[i * n + j] = d
      D[j * n + i] = d
    }
  }
  return D
}

// pozostałe próbki posortowane od najbliższej (bez samej próbki i - leave-one-out)
export function neighbours(D: Float64Array, n: number, i: number) {
  const idx: number[] = []
  for (let j = 0; j < n; j++) if (j !== i) idx.push(j)
  idx.sort((a, b) => D[i * n + a] - D[i * n + b])
  return idx
}

// ---------- k-NN ----------
// Bierzemy k najbliższych próbek i wybieramy użytkownika, który występuje najczęściej.
// Remis -> wygrywa ten, którego próbka była bliżej.
// Zwraca od razu odpowiedzi dla k = 1..kMax (żeby nie sortować wiele razy).
export function knnAllK(order: number[], y: number[], classes: number, kMax: number) {
  const votes = new Int32Array(classes)
  const firstRank = new Int32Array(classes).fill(-1)
  const out: number[] = []
  for (let k = 1; k <= Math.min(kMax, order.length); k++) {
    const c = y[order[k - 1]]
    votes[c]++
    if (firstRank[c] < 0) firstRank[c] = k - 1
    let best = -1
    for (let cl = 0; cl < classes; cl++) {
      if (!votes[cl]) continue
      if (best < 0 || votes[cl] > votes[best] || (votes[cl] === votes[best] && firstRank[cl] < firstRank[best])) best = cl
    }
    out.push(best)
  }
  return out
}

// ---------- Naive Bayes (Gaussowski) ----------
// Dla każdego użytkownika liczymy średnią i wariancję każdej cechy.
// "Naiwnie" zakładamy, że cechy są niezależne, więc prawdopodobieństwa mnożymy (logarytmy dodajemy):
//   wynik(c) = ln P(c) + Σ ln N(xᵢ; μᵢ, σᵢ²)
// alpha dodaje trochę do wariancji, żeby przy 1-2 próbkach nie dzielić przez 0.
export function naiveBayes(train: number[], X: number[][], y: number[], x: number[], alpha: number) {
  const d = x.length
  const byClass = new Map<number, number[]>()
  for (const t of train) {
    if (!byClass.has(y[t])) byClass.set(y[t], [])
    byClass.get(y[t])!.push(t)
  }

  // wariancja całego zbioru treningowego - do wygładzania
  const gVar = new Float64Array(d)
  for (let j = 0; j < d; j++) {
    let m = 0
    for (const t of train) m += X[t][j]
    m /= train.length
    let v = 0
    for (const t of train) v += (X[t][j] - m) ** 2
    gVar[j] = v / train.length
  }

  let best = -1
  let bestScore = -Infinity
  for (const [c, rows] of byClass) {
    let score = Math.log(rows.length / train.length)
    for (let j = 0; j < d; j++) {
      let m = 0
      for (const r of rows) m += X[r][j]
      m /= rows.length
      let v = 0
      for (const r of rows) v += (X[r][j] - m) ** 2
      v = v / rows.length + alpha * gVar[j] + 1e-9
      score += -0.5 * Math.log(2 * Math.PI * v) - ((x[j] - m) ** 2) / (2 * v)
    }
    if (score > bestScore) {
      bestScore = score
      best = c
    }
  }
  return best
}

// ---------- drzewo decyzyjne (CART, indeks Giniego) ----------
// W każdym węźle szukamy cechy i progu, które najlepiej rozdzielają użytkowników.
interface TreeNode {
  leaf: boolean
  cls: number
  feat: number
  thr: number
  left: TreeNode | null
  right: TreeNode | null
}

function majority(rows: number[], y: number[], classes: number) {
  const cnt = new Int32Array(classes)
  for (const r of rows) cnt[y[r]]++
  let best = 0
  for (let c = 1; c < classes; c++) if (cnt[c] > cnt[best]) best = c
  return { best, pure: cnt[best] === rows.length }
}

export function buildTree(rows: number[], X: number[][], y: number[], classes: number, depth: number): TreeNode {
  const { best, pure } = majority(rows, y, classes)
  const leaf = { leaf: true, cls: best, feat: -1, thr: 0, left: null, right: null }
  if (pure || depth <= 0 || rows.length < 2) return leaf

  const d = X[0].length
  const total = new Int32Array(classes)
  for (const r of rows) total[y[r]]++
  const leftCnt = new Int32Array(classes)
  let bestGini = Infinity
  let bestFeat = -1
  let bestThr = 0
  const n = rows.length

  for (let j = 0; j < d; j++) {
    const sorted = [...rows].sort((a, b) => X[a][j] - X[b][j])
    leftCnt.fill(0)
    // suma kwadratów liczności klas po lewej i po prawej (do szybkiego liczenia Giniego)
    let sqL = 0
    let sqR = 0
    for (let c = 0; c < classes; c++) sqR += total[c] * total[c]
    for (let k = 0; k < n - 1; k++) {
      const c = y[sorted[k]]
      sqL += 2 * leftCnt[c] + 1
      sqR -= 2 * (total[c] - leftCnt[c]) - 1
      leftCnt[c]++
      const a = X[sorted[k]][j]
      const b = X[sorted[k + 1]][j]
      if (a === b) continue
      const nL = k + 1
      const nR = n - nL
      // ważony Gini = nL·(1 − ΣpL²) + nR·(1 − ΣpR²)
      const gini = nL - sqL / nL + (nR - sqR / nR)
      if (gini < bestGini) {
        bestGini = gini
        bestFeat = j
        bestThr = (a + b) / 2
      }
    }
  }
  if (bestFeat < 0) return leaf

  const L = rows.filter((r) => X[r][bestFeat] <= bestThr)
  const R = rows.filter((r) => X[r][bestFeat] > bestThr)
  return {
    leaf: false,
    cls: best,
    feat: bestFeat,
    thr: bestThr,
    left: buildTree(L, X, y, classes, depth - 1),
    right: buildTree(R, X, y, classes, depth - 1),
  }
}

export function predictTree(node: TreeNode, x: number[]): number {
  while (!node.leaf) node = x[node.feat] <= node.thr ? node.left! : node.right!
  return node.cls
}

// ---------- k-Means ----------
// Grupujemy próbki treningowe w tyle grup, ilu jest użytkowników.
// Start: środek każdej grupy = średnia próbek jednego użytkownika, potem zwykłe iteracje k-Means
// (przypisz do najbliższego środka -> przelicz środki). Grupa dostaje nazwę użytkownika,
// którego próbek jest w niej najwięcej. Nową próbkę dajemy do najbliższego środka.
export function kMeansClassify(
  train: number[], X: number[][], y: number[], classes: number, x: number[], metric: MetricId, mp: MetricParams,
) {
  const d = x.length
  let cent: number[][] = []
  for (let c = 0; c < classes; c++) {
    const rows = train.filter((t) => y[t] === c)
    if (!rows.length) continue
    const m = new Array(d).fill(0)
    for (const r of rows) for (let j = 0; j < d; j++) m[j] += X[r][j] / rows.length
    cent.push(m)
  }

  const assign = new Int32Array(train.length)
  for (let it = 0; it < 15; it++) {
    let moved = false
    train.forEach((t, k) => {
      let best = 0
      let bd = Infinity
      cent.forEach((c, ci) => {
        const dd = distance(metric, X[t], c, mp)
        if (dd < bd) {
          bd = dd
          best = ci
        }
      })
      if (assign[k] !== best) moved = true
      assign[k] = best
    })
    // nowe środki
    const next = cent.map(() => new Array(d).fill(0))
    const cnt = new Int32Array(cent.length)
    train.forEach((t, k) => {
      cnt[assign[k]]++
      for (let j = 0; j < d; j++) next[assign[k]][j] += X[t][j]
    })
    cent = next.map((c, ci) => (cnt[ci] ? c.map((v) => v / cnt[ci]) : cent[ci]))
    if (!moved && it > 0) break
  }

  // nazwa grupy = najczęstszy użytkownik w grupie
  const label = cent.map((_, ci) => {
    const rows = train.filter((_, k) => assign[k] === ci)
    return rows.length ? majority(rows, y, classes).best : -1
  })
  let best = -1
  let bd = Infinity
  cent.forEach((c, ci) => {
    if (label[ci] < 0) return
    const dd = distance(metric, x, c, mp)
    if (dd < bd) {
      bd = dd
      best = label[ci]
    }
  })
  return best
}
