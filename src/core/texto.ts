const real = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const emReais = (centavos: number) => real.format(centavos / 100).replace(/\s/g, ' ')
export const emPct = (bp: number, sinal = false) =>
  `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, signDisplay: sinal ? 'exceptZero' : 'auto' }).format(bp / 100)}%`.replace('-', '−')
/** Sem acento, sem caixa e com espaço simples: serve para comparar, não para mostrar. */
export const chaveDeTexto = (t: string) =>
  t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** Procura a expressão em palavras inteiras: "un" não casa com "unido". */
export const contem = (texto: string, termo: string) => {
  const t = chaveDeTexto(termo)
  return t !== '' && ` ${chaveDeTexto(texto)} `.includes(` ${t} `)
}
