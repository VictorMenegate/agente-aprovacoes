export interface Entrada {
  seq: number
  em: string
  ator: string
  evento: string
  propostaId: number | null
  /** JSON como texto: entra no hash byte a byte, sem depender de ordem de chaves. */
  dados: string
  anterior: string | null
  hash: string | null
}
export const GENESE = '0'.repeat(64)

export async function calcularHash(e: Omit<Entrada, 'hash' | 'anterior'>, anterior: string) {
  const texto = JSON.stringify([e.seq, e.em, e.ator, e.evento, e.propostaId, e.dados, anterior])
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto))
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

export type Quebra = 'sequencia' | 'elo' | 'conteudo' | 'ancora'
export type Verificacao = { ok: true; total: number; ultimo: string } | { ok: false; seq: number | null; quebra: Quebra }

/**
 * Refaz a corrente do começo. `ancora` é um hash guardado fora do sistema: sem ele, quem
 * controla o banco pode apagar o fim ou recalcular tudo e a corrente continua coerente.
 */
export async function verificar(entradas: Entrada[], ancora?: string): Promise<Verificacao> {
  let anterior = GENESE
  let achou = !ancora || ancora === GENESE
  for (const [i, e] of entradas.entries()) {
    if (e.seq !== i + 1) return { ok: false, seq: i + 1, quebra: 'sequencia' }
    if (e.anterior !== anterior) return { ok: false, seq: e.seq, quebra: 'elo' }
    if ((await calcularHash(e, anterior)) !== e.hash) return { ok: false, seq: e.seq, quebra: 'conteudo' }
    anterior = e.hash
    if (anterior === ancora) achou = true
  }
  return achou ? { ok: true, total: entradas.length, ultimo: anterior } : { ok: false, seq: null, quebra: 'ancora' }
}
