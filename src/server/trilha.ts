import { GENESE, calcularHash, type Entrada } from '../core/auditoria.ts'
import type { Db } from './db.ts'

/**
 * Grava a entrada na mesma transação do fato. O Web Crypto é assíncrono e a transação não,
 * então o hash entra depois, em `selar`.
 */
export function registrar(db: Db, agora: Date, ator: string, evento: string, propostaId: number | null, dados: object = {}) {
  db.run('INSERT INTO auditoria (seq, em, ator, evento, proposta_id, dados) SELECT COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ? FROM auditoria',
    agora.toISOString(), ator, evento, propostaId, JSON.stringify(dados))
}

const COLUNAS = 'seq, em, ator, evento, proposta_id AS propostaId, dados, anterior, hash'

/** Fecha a corrente até o fim. O hash só depende do conteúdo, então duas chamadas ao mesmo tempo gravam o mesmo valor. */
export async function selar(db: Db) {
  const abertas = db.all<Entrada>(`SELECT ${COLUNAS} FROM auditoria WHERE hash IS NULL ORDER BY seq`)
  if (!abertas[0]) return
  let anterior = db.get<{ hash: string }>('SELECT hash FROM auditoria WHERE seq = ?', abertas[0].seq - 1)?.hash ?? GENESE
  const selos: [string, string, number][] = []
  for (const e of abertas) {
    const hash = await calcularHash(e, anterior)
    selos.push([anterior, hash, e.seq])
    anterior = hash
  }
  db.tx(() => { for (const s of selos) db.run('UPDATE auditoria SET anterior = ?, hash = ? WHERE seq = ? AND hash IS NULL', ...s) })
}
export const lerTrilha = (db: Db, propostaId?: number) =>
  propostaId === undefined
    ? db.all<Entrada>(`SELECT ${COLUNAS} FROM auditoria ORDER BY seq`)
    : db.all<Entrada>(`SELECT ${COLUNAS} FROM auditoria WHERE proposta_id = ? ORDER BY seq`, propostaId)
