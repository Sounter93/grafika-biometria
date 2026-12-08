// Szkieletyzacja (ścienianie) obrazu binarnego.
// Maska: 1 = linia papilarna (obiekt), 0 = tło.
// Wszystkie metody zdejmują piksele z brzegu obiektu warstwa po warstwie,
// aż zostanie linia grubości 1 piksela, która nie jest nigdzie przerwana.

// Sąsiedzi piksela P1 (tak jak w artykułach):
//   P9 P2 P3
//   P8 P1 P4
//   P7 P6 P5

// Pracujemy na masce z ramką 1 px, żeby nie sprawdzać brzegów obrazu.
function pad(mask: Uint8Array, w: number, h: number) {
  const W = w + 2
  const out = new Uint8Array(W * (h + 2))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) out[(y + 1) * W + x + 1] = mask[y * w + x] ? 1 : 0
  }
  return out
}

function unpad(m: Uint8Array, w: number, h: number) {
  const W = w + 2
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) out[y * w + x] = m[(y + 1) * W + x + 1]
  }
  return out
}

export interface ThinResult {
  skeleton: Uint8Array
  iterations: number
}

// ---------- Zhang-Suen (1984) ----------
// Dwa podkroki na zmianę. W każdym najpierw zaznaczamy piksele do usunięcia,
// a dopiero potem je usuwamy (algorytm "równoległy").
export function zhangSuen(mask: Uint8Array, w: number, h: number): ThinResult {
  const W = w + 2
  const m = pad(mask, w, h)
  const del: number[] = []
  let iterations = 0
  let changed = true

  while (changed) {
    changed = false
    iterations++
    for (let step = 0; step < 2; step++) {
      del.length = 0
      for (let y = 1; y <= h; y++) {
        for (let x = 1; x <= w; x++) {
          const i = y * W + x
          if (!m[i]) continue
          const p2 = m[i - W], p3 = m[i - W + 1], p4 = m[i + 1], p5 = m[i + W + 1]
          const p6 = m[i + W], p7 = m[i + W - 1], p8 = m[i - 1], p9 = m[i - W - 1]

          // B - ilu sąsiadów jest obiektem
          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
          if (B < 2 || B > 6) continue

          // A - ile razy idąc dookoła przechodzimy z 0 na 1
          const A =
            (+(!p2 && p3)) + (+(!p3 && p4)) + (+(!p4 && p5)) + (+(!p5 && p6)) +
            (+(!p6 && p7)) + (+(!p7 && p8)) + (+(!p8 && p9)) + (+(!p9 && p2))
          if (A !== 1) continue

          if (step === 0) {
            if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue
          } else {
            if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue
          }
          del.push(i)
        }
      }
      for (const i of del) m[i] = 0
      if (del.length) changed = true
    }
  }
  return { skeleton: unpad(m, w, h), iterations }
}

// ---------- Guo-Hall (1989) ----------
// Też dwa podkroki, ale inne warunki - lepiej trzyma linie ukośne.
export function guoHall(mask: Uint8Array, w: number, h: number): ThinResult {
  const W = w + 2
  const m = pad(mask, w, h)
  const del: number[] = []
  let iterations = 0
  let changed = true

  while (changed) {
    changed = false
    iterations++
    for (let step = 0; step < 2; step++) {
      del.length = 0
      for (let y = 1; y <= h; y++) {
        for (let x = 1; x <= w; x++) {
          const i = y * W + x
          if (!m[i]) continue
          const p2 = m[i - W], p3 = m[i - W + 1], p4 = m[i + 1], p5 = m[i + W + 1]
          const p6 = m[i + W], p7 = m[i + W - 1], p8 = m[i - 1], p9 = m[i - W - 1]

          // C - liczba oddzielnych kawałków obiektu wokół piksela
          const C =
            (+(!p2 && (p3 || p4))) + (+(!p4 && (p5 || p6))) +
            (+(!p6 && (p7 || p8))) + (+(!p8 && (p9 || p2)))
          if (C !== 1) continue

          const N1 = (p9 | p2) + (p3 | p4) + (p5 | p6) + (p7 | p8)
          const N2 = (p2 | p3) + (p4 | p5) + (p6 | p7) + (p8 | p9)
          const N = Math.min(N1, N2)
          if (N < 2 || N > 3) continue

          const M = step === 0 ? (p6 | p7 | (1 - p9)) & p8 : (p2 | p3 | (1 - p5)) & p4
          if (M !== 0) continue
          del.push(i)
        }
      }
      for (const i of del) m[i] = 0
      if (del.length) changed = true
    }
  }
  return { skeleton: unpad(m, w, h), iterations }
}

// ---------- K3M (Saeed, Tabędzki, Rybnik, Adamski 2010) ----------
// Każdy sąsiad ma swoją wagę, suma wag opisuje cały układ sąsiedztwa (liczba 0..255):
//   128   1   2
//    64   .   4
//    32  16   8
// Potem tylko sprawdzamy, czy ta liczba jest w odpowiedniej tablicy.

function weight(m: Uint8Array, i: number, W: number) {
  return (
    m[i - W] * 1 + m[i - W + 1] * 2 + m[i + 1] * 4 + m[i + W + 1] * 8 +
    m[i + W] * 16 + m[i + W - 1] * 32 + m[i - 1] * 64 + m[i - W - 1] * 128
  )
}

function table(values: number[]) {
  const t = new Uint8Array(256)
  for (const v of values) t[v] = 1
  return t
}

// A0 - piksele brzegowe (zaznaczamy je w fazie 0)
const A0 = table([
  3, 6, 7, 12, 14, 15, 24, 28, 30, 31, 48, 56, 60, 62, 63, 96, 112, 120, 124, 126, 127, 129, 131, 135, 143, 159,
  191, 192, 193, 195, 199, 207, 223, 224, 225, 227, 231, 239, 240, 241, 243, 247, 248, 249, 251, 252, 253, 254,
])
// A1..A5 - kiedy wolno usunąć piksel brzegowy w fazie 1..5 (od 3 do 7 sąsiadów "w ciągu")
const A_PHASES = [
  table([7, 14, 28, 56, 112, 131, 193, 224]),
  table([7, 14, 15, 28, 30, 56, 60, 112, 120, 131, 135, 193, 195, 224, 225, 240]),
  table([
    7, 14, 15, 28, 30, 31, 56, 60, 62, 112, 120, 124, 131, 135, 143, 193, 195, 199, 224, 225, 227, 240, 241, 248,
  ]),
  table([
    7, 14, 15, 28, 30, 31, 56, 60, 62, 63, 112, 120, 124, 126, 131, 135, 143, 159, 193, 195, 199, 207, 224, 225,
    227, 231, 240, 241, 243, 248, 249, 252,
  ]),
  table([
    7, 14, 15, 28, 30, 31, 56, 60, 62, 63, 112, 120, 124, 126, 131, 135, 143, 159, 191, 193, 195, 199, 207, 224,
    225, 227, 231, 239, 240, 241, 243, 248, 249, 251, 252, 254,
  ]),
]
// A1pix - ostatnie przejście: zdejmuje pojedyncze "schodki", żeby linia miała dokładnie 1 px
const A1PIX = table([
  3, 6, 7, 12, 14, 15, 24, 28, 30, 31, 48, 56, 60, 62, 63, 96, 112, 120, 124, 126, 127, 129, 131, 135, 143, 159,
  191, 192, 193, 195, 199, 207, 223, 224, 225, 227, 231, 239, 240, 241, 243, 247, 248, 249, 251, 252, 253, 254,
])

// tablice do sprawdzenia w testach
export const K3M_TABLES = { A0, A_PHASES, A1PIX }

export function k3m(mask: Uint8Array, w: number, h: number): ThinResult {
  const W = w + 2
  const m = pad(mask, w, h)
  const border: number[] = []
  let iterations = 0
  let changed = true

  while (changed) {
    changed = false
    iterations++

    // faza 0: zaznaczamy brzeg
    border.length = 0
    for (let y = 1; y <= h; y++) {
      for (let x = 1; x <= w; x++) {
        const i = y * W + x
        if (m[i] && A0[weight(m, i, W)]) border.push(i)
      }
    }

    // fazy 1..5: usuwamy piksele brzegowe (od razu, po kolei - algorytm sekwencyjny)
    for (const A of A_PHASES) {
      for (const i of border) {
        if (m[i] && A[weight(m, i, W)]) {
          m[i] = 0
          changed = true
        }
      }
    }
  }

  thinToOnePixel(m, w, h)
  return { skeleton: unpad(m, w, h), iterations }
}

// Ostatnia faza K3M - można jej też użyć po innych metodach
function thinToOnePixel(m: Uint8Array, w: number, h: number) {
  const W = w + 2
  for (let y = 1; y <= h; y++) {
    for (let x = 1; x <= w; x++) {
      const i = y * W + x
      if (m[i] && A1PIX[weight(m, i, W)]) m[i] = 0
    }
  }
}

// Usuwanie "schodków": piksel w rogu kształtu L, bez którego linia dalej jest połączona (po skosie).
// Po tym szkielet ma wszędzie dokładnie 1 px, więc Crossing Number nie daje fałszywych rozwidleń.
export function removeStairs(skel: Uint8Array, w: number, h: number) {
  const W = w + 2
  const m = pad(skel, w, h)
  for (let y = 1; y <= h; y++) {
    for (let x = 1; x <= w; x++) {
      const i = y * W + x
      if (!m[i]) continue
      const p2 = m[i - W], p3 = m[i - W + 1], p4 = m[i + 1], p5 = m[i + W + 1]
      const p6 = m[i + W], p7 = m[i + W - 1], p8 = m[i - 1], p9 = m[i - W - 1]
      const corner = (p2 && p4) || (p4 && p6) || (p6 && p8) || (p8 && p2)
      if (!corner) continue
      const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
      if (B < 2) continue
      // C = 1 -> sąsiedzi tworzą jeden kawałek, więc po usunięciu nic się nie rozłączy
      const C =
        (+(!p2 && (p3 || p4))) + (+(!p4 && (p5 || p6))) +
        (+(!p6 && (p7 || p8))) + (+(!p8 && (p9 || p2)))
      if (C === 1) m[i] = 0
    }
  }
  return unpad(m, w, h)
}

export type ThinMethod = 'zhangSuen' | 'guoHall' | 'k3m'

export const THIN_NAMES: Record<ThinMethod, string> = {
  zhangSuen: 'Zhang-Suen',
  guoHall: 'Guo-Hall',
  k3m: 'K3M',
}

export function thin(method: ThinMethod, mask: Uint8Array, w: number, h: number): ThinResult {
  if (method === 'guoHall') return guoHall(mask, w, h)
  if (method === 'k3m') return k3m(mask, w, h)
  return zhangSuen(mask, w, h)
}
