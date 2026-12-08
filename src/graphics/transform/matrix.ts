// Przekształcenia we współrzędnych jednorodnych.
// Punkt (x, y) zapisujemy jako [x, y, 1], a każde przekształcenie to macierz 3x3.
// Dzięki temu przesunięcie też jest mnożeniem macierzy, a kilka przekształceń
// można złożyć w jedną macierz (mnożąc je przez siebie).

export type Mat3 = number[] // 9 liczb, wierszami

export function identity(): Mat3 {
  return [1, 0, 0, 0, 1, 0, 0, 0, 1]
}

// przesunięcie o wektor (dx, dy)
//  | 1 0 dx |
//  | 0 1 dy |
//  | 0 0 1  |
export function translation(dx: number, dy: number): Mat3 {
  return [1, 0, dx, 0, 1, dy, 0, 0, 1]
}

// obrót o kąt a (radiany) wokół (0, 0)
//  | cos −sin 0 |
//  | sin  cos 0 |
//  |  0    0  1 |
export function rotation(a: number): Mat3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [c, -s, 0, s, c, 0, 0, 0, 1]
}

// skalowanie względem (0, 0)
//  | sx 0  0 |
//  | 0  sy 0 |
//  | 0  0  1 |
export function scaling(sx: number, sy: number): Mat3 {
  return [sx, 0, 0, 0, sy, 0, 0, 0, 1]
}

// iloczyn A · B (najpierw działa B, potem A)
export function multiply(A: Mat3, B: Mat3): Mat3 {
  const C = new Array(9).fill(0)
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      for (let k = 0; k < 3; k++) C[r * 3 + c] += A[r * 3 + k] * B[k * 3 + c]
    }
  }
  return C
}

// przekształcenie względem punktu (px, py):
// przesuwamy punkt do (0,0), robimy przekształcenie, przesuwamy z powrotem
// M' = T(px, py) · M · T(−px, −py)
export function aroundPoint(M: Mat3, px: number, py: number): Mat3 {
  return multiply(translation(px, py), multiply(M, translation(-px, -py)))
}

export function rotationAround(deg: number, px: number, py: number) {
  return aroundPoint(rotation((deg * Math.PI) / 180), px, py)
}

export function scalingAround(k: number, px: number, py: number) {
  return aroundPoint(scaling(k, k), px, py)
}

// [x', y', w] = M · [x, y, 1]
export function applyMat(M: Mat3, x: number, y: number) {
  const nx = M[0] * x + M[1] * y + M[2]
  const ny = M[3] * x + M[4] * y + M[5]
  const w = M[6] * x + M[7] * y + M[8]
  return { x: nx / w, y: ny / w }
}
