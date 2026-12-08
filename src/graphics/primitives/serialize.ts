import { createShapeFromParams, SHAPE_NAMES, validateParams, type RGB, type Shape, type ShapeType } from './shapes.ts'

// Zapis figur do tekstu (JSON) i odczyt z powrotem.
// Każda figura: typ, kolor i lista liczb (te same parametry, co w polach tekstowych).

interface SavedShape {
  type: ShapeType
  color: RGB
  params: number[]
}

export function shapesToJson(shapes: Shape[]) {
  const data = {
    format: 'grafika-biometria-figury',
    version: 1,
    shapes: shapes.map<SavedShape>((s) => ({
      type: s.type,
      color: s.color,
      // 2 miejsca po przecinku wystarczą, a plik jest czytelniejszy
      params: s.getParams().map((v) => Math.round(v * 100) / 100),
    })),
  }
  return JSON.stringify(data, null, 2)
}

export function shapesFromJson(text: string): Shape[] {
  let data: { shapes?: SavedShape[] }
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('To nie jest poprawny plik JSON')
  }
  if (!data || !Array.isArray(data.shapes)) throw new Error('W pliku nie ma listy figur')

  return data.shapes.map((d, i) => {
    if (!(d.type in SHAPE_NAMES)) throw new Error(`Figura ${i + 1}: nieznany typ „${d.type}”`)
    const params = Array.isArray(d.params) ? d.params.map(Number) : []
    const err = validateParams(d.type, params)
    if (err) throw new Error(`Figura ${i + 1}: ${err}`)
    const s = createShapeFromParams(d.type, params)
    if (Array.isArray(d.color) && d.color.length === 3) {
      s.color = d.color.map((v) => Math.max(0, Math.min(255, Math.round(Number(v)) || 0))) as RGB
    }
    return s
  })
}
