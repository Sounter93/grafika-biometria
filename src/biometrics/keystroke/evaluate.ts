import {
  buildTree, distance, distanceMatrix, kMeansClassify, knnAllK, METRICS, naiveBayes, neighbours, predictTree,
  type MetricId, type MetricParams,
} from './classifiers.ts'
import type { FeatureSet } from './data.ts'

// Test leave-one-out: każdą próbkę po kolei wyjmujemy, uczymy się na wszystkich pozostałych
// i sprawdzamy, czy dobrze zgadliśmy użytkownika. Skuteczność = trafione / wszystkie.

export interface EvalOptions {
  kMax: number
  mp: MetricParams
  nbAlpha: number
  treeDepth: number
  kmeansMetric: MetricId
}

export interface EvalResult {
  n: number
  kMax: number
  knn: Record<string, number[]> // metryka -> skuteczność dla k = 1..kMax
  nbk: Record<string, number[]> // Naive Bayes uczony na k najbliższych
  nbAll: number // Naive Bayes na wszystkich pozostałych
  tree: number
  kmeans: number
  best: { name: string; acc: number }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

export async function evaluate(fs: FeatureSet, o: EvalOptions, progress: (t: string) => void): Promise<EvalResult> {
  const { X, y } = fs
  const n = X.length
  const C = fs.users.length
  const kMax = Math.min(o.kMax, n - 1)
  const all = X.map((_, i) => i)
  const others = (i: number) => all.filter((j) => j !== i)

  const res: EvalResult = { n, kMax, knn: {}, nbk: {}, nbAll: 0, tree: 0, kmeans: 0, best: { name: '', acc: -1 } }
  const consider = (name: string, acc: number) => {
    if (acc > res.best.acc) res.best = { name, acc }
  }

  // k-NN i Naive Bayes na k sąsiadach - dla każdej metryki
  for (const m of METRICS) {
    progress(`Metryka: ${m.name}…`)
    await tick()
    const D = distanceMatrix(X, m.id, o.mp)
    const knnOk = new Array(kMax).fill(0)
    const nbOk = new Array(kMax).fill(0)
    for (let i = 0; i < n; i++) {
      const order = neighbours(D, n, i)
      knnAllK(order, y, C, kMax).forEach((pred, k) => pred === y[i] && knnOk[k]++)
      for (let k = 1; k <= kMax; k++) {
        if (naiveBayes(order.slice(0, k), X, y, X[i], o.nbAlpha) === y[i]) nbOk[k - 1]++
      }
    }
    res.knn[m.id] = knnOk.map((c) => c / n)
    res.nbk[m.id] = nbOk.map((c) => c / n)
    res.knn[m.id].forEach((a, k) => consider(`k-NN · ${m.name} · k = ${k + 1}`, a))
    res.nbk[m.id].forEach((a, k) => consider(`Naive Bayes · ${m.name} · k = ${k + 1}`, a))
  }

  progress('Naive Bayes na całym zbiorze…')
  await tick()
  let ok = 0
  for (let i = 0; i < n; i++) if (naiveBayes(others(i), X, y, X[i], o.nbAlpha) === y[i]) ok++
  res.nbAll = ok / n
  consider('Naive Bayes · wszystkie próbki', res.nbAll)

  progress('Drzewo decyzyjne…')
  await tick()
  ok = 0
  for (let i = 0; i < n; i++) {
    const tree = buildTree(others(i), X, y, C, o.treeDepth)
    if (predictTree(tree, X[i]) === y[i]) ok++
    if (i % 20 === 19) await tick()
  }
  res.tree = ok / n
  consider(`Drzewo decyzyjne · głębokość ${o.treeDepth}`, res.tree)

  ok = 0
  const mName = METRICS.find((m) => m.id === o.kmeansMetric)!.name
  for (let i = 0; i < n; i++) {
    if (i % 10 === 0) {
      progress(`k-Means (${mName}): ${i}/${n}…`)
      await tick()
    }
    if (kMeansClassify(others(i), X, y, C, X[i], o.kmeansMetric, o.mp) === y[i]) ok++
  }
  res.kmeans = ok / n
  consider(`k-Means · ${mName}`, res.kmeans)

  progress('')
  return res
}

// jedna próbka "pod lupą" - do pokazania, jak działa k-NN
export function explain(fs: FeatureSet, i: number, metric: MetricId, k: number, mp: MetricParams) {
  const dist = fs.X.map((x) => distance(metric, fs.X[i], x, mp))
  const order = fs.X.map((_, j) => j).filter((j) => j !== i).sort((a, b) => dist[a] - dist[b])
  const pred = knnAllK(order, fs.y, fs.users.length, k)
  return {
    predicted: pred[pred.length - 1],
    near: order.slice(0, Math.max(k, 5)).map((j) => ({ j, dist: dist[j] })),
  }
}
