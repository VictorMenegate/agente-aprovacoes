export interface Pedaco { tipo: 'igual' | 'sai' | 'entra'; texto: string }

/** Diferença por palavra (maior subsequência comum). Pontuação é pedaço próprio. */
export function diferenca(de: string, para: string): Pedaco[] {
  const partir = (t: string) => t.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []
  const a = partir(de)
  const b = partir(para)
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!)
  const r: Pedaco[] = []
  const por = (tipo: Pedaco['tipo'], texto: string) => {
    const u = r.at(-1)
    if (u?.tipo === tipo) u.texto += texto
    else r.push({ tipo, texto })
  }
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { por('igual', a[i]!); i++; j++ }
    else if (i < a.length && (j >= b.length || t[i + 1]![j]! >= t[i]![j + 1]!)) por('sai', a[i++]!)
    else por('entra', b[j++]!)
  }
  return r
}
