import { MAX_TENTATIVAS, POSSE_MS, esperaMs, type Estado } from '../core/estados.ts'
import { avaliar } from '../core/regua.ts'
import type { Anuncio, Avaliacao } from '../core/tipos.ts'
import type { Canal } from './canal.ts'
import type { Db } from './db.ts'
import { AGENTE, acaoDe, enviosHoje, gravarAvaliacao, lerConfig, lerProduto, lerProposta, mover, precoReferencia } from './repo.ts'
import { registrar, selar } from './trilha.ts'

/** Vence proposta velha e solta envio cuja posse caducou. */
export function manter(db: Db, agora: Date) {
  db.tx(() => {
    for (const { id } of db.all<{ id: number }>("SELECT id FROM proposta WHERE estado = 'proposta' AND expira_em <= ?", agora.toISOString()))
      if (mover(db, id, 'proposta', 'expirada')) registrar(db, agora, AGENTE, 'expirou', id)
    const limite = new Date(agora.getTime() - POSSE_MS).toISOString()
    for (const { id, tentativas } of db.all<{ id: number; tentativas: number }>("SELECT p.id, e.tentativas FROM proposta p JOIN envio e ON e.proposta_id = p.id WHERE p.estado = 'enviando' AND e.reivindicado_em <= ?", limite)) {
      const destino = tentativas >= MAX_TENTATIVAS ? 'falhou' : 'aprovada'
      if (!mover(db, id, 'enviando', destino)) continue
      db.run("UPDATE envio SET posse = posse + 1, erro = 'Envio interrompido' WHERE proposta_id = ?", id)
      registrar(db, agora, AGENTE, destino === 'falhou' ? 'falhou' : 'retomou', id, { erro: 'Envio interrompido' })
    }
  })
}

/** Só um executor leva cada proposta: quem troca aprovada por enviando. Devolve o número da posse. */
export function reivindicar(db: Db, id: number, agora: Date): number | null {
  return db.tx(() => {
    const { ligado, regua } = lerConfig(db)
    const p = lerProposta(db, id)
    if (p.origem === 'agente') {
      const jaContada = p.envio?.enviadaEm != null
      if (!ligado || (!jaContada && enviosHoje(db, agora) >= regua.tetoDia)) return null
    }
    if (!mover(db, id, 'aprovada', 'enviando')) return null
    db.run('UPDATE envio SET posse = posse + 1, tentativas = tentativas + 1, reivindicado_em = ? WHERE proposta_id = ?', agora.toISOString(), id)
    return db.get<{ posse: number }>('SELECT posse FROM envio WHERE proposta_id = ?', id)!.posse
  })
}

type Veredito = { caso: 'envia' } | { caso: 'solta' } | { caso: 'falha'; erro: string } | { caso: 'fila'; avaliacao: Avaliacao }

/** Confere de novo na hora de enviar: régua, produto e anúncio podem ter mudado desde a decisão. */
function revalidar(db: Db, id: number, anuncio: Anuncio, agora: Date): Veredito {
  const p = lerProposta(db, id)
  if (anuncio[p.tipo] !== p.de) return { caso: 'falha', erro: 'O anúncio mudou depois da proposta' }
  // Desfazer devolve um estado que já existiu, a pedido de uma pessoa: a régua não opina.
  if (p.origem === 'desfazer') return { caso: 'envia' }
  const { ligado, regua } = lerConfig(db)
  if (!ligado) return { caso: 'solta' }
  const avaliacao = avaliar(acaoDe(p), { ...lerProduto(db, p.produtoId), anuncio }, regua, precoReferencia(db, p.produtoId, anuncio.preco, agora))
  if (avaliacao.zona === 'vermelha')
    return { caso: 'falha', erro: `Barrada na conferência final: ${avaliacao.conferencias.filter((c) => c.zona === 'vermelha').map((c) => c.texto).join('; ')}` }
  if (avaliacao.zona === 'amarela' && p.decididaPor === AGENTE) return { caso: 'fila', avaliacao }
  return { caso: 'envia' }
}

export function concluir(db: Db, id: number, de: Estado, agora: Date, posse?: number) {
  return db.tx(() => {
    if (!mover(db, id, de, 'executada', posse)) return false
    db.run('UPDATE proposta SET executada_em = ? WHERE id = ?', agora.toISOString(), id)
    db.run('UPDATE envio SET erro = NULL WHERE proposta_id = ?', id)
    const p = lerProposta(db, id)
    registrar(db, agora, AGENTE, 'executou', id, { chave: p.envio!.chave, antes: p.envio!.antes, para: p.para })
    if (p.desfazId !== null && mover(db, p.desfazId, 'executada', 'desfeita')) registrar(db, agora, p.decididaPor!, 'desfez', p.desfazId, { por: id })
    return true
  })
}

export async function enviar(db: Db, canal: Canal, id: number, posse: number, agora: () => Date) {
  const { sku, tipo, para, envio } = lerProposta(db, id)
  const { chave } = envio!
  const falhar = (erro: string, espera: number | null) => db.tx(() => {
    if (!mover(db, id, 'enviando', espera === null ? 'falhou' : 'aprovada', posse)) return
    const t = agora()
    db.run('UPDATE envio SET erro = ?, proximo_em = ? WHERE proposta_id = ?', erro, new Date(t.getTime() + (espera ?? 0)).toISOString(), id)
    registrar(db, t, AGENTE, espera === null ? 'falhou' : 'adiou', id, { erro, tentativa: envio!.tentativas })
  })
  try {
    // Com o antes já gravado, uma tentativa anterior pode ter chegado ao canal. O recibo responde.
    if (envio!.antes && (await canal.recibo(chave))) { concluir(db, id, 'enviando', agora(), posse); return }
    const anuncio = await canal.ler(sku)
    const v = db.tx((): Veredito => {
      const v = revalidar(db, id, anuncio, agora())
      if (v.caso === 'envia') {
        const { mudou } = db.run('UPDATE envio SET antes = COALESCE(antes, ?), enviada_em = COALESCE(enviada_em, ?) WHERE proposta_id = ? AND posse = ?', JSON.stringify(anuncio), agora().toISOString(), id, posse)
        return mudou ? v : { caso: 'solta' }
      }
      if (v.caso === 'solta' && mover(db, id, 'enviando', 'aprovada', posse)) db.run('UPDATE envio SET tentativas = tentativas - 1 WHERE proposta_id = ?', id)
      if (v.caso === 'fila' && mover(db, id, 'enviando', 'proposta', posse)) {
        gravarAvaliacao(db, id, v.avaliacao)
        db.run('UPDATE proposta SET decidida_em = NULL, decidida_por = NULL, expira_em = ? WHERE id = ?', new Date(agora().getTime() + lerConfig(db).regua.validadeHoras * 3_600_000).toISOString(), id)
        registrar(db, agora(), AGENTE, 'devolveu', id, { zona: 'amarela' })
      }
      return v
    })
    if (v.caso === 'falha') falhar(v.erro, null)
    if (v.caso !== 'envia') return
    await canal.aplicar(chave, sku, { [tipo]: para })
    concluir(db, id, 'enviando', agora(), posse)
  } catch (e) {
    falhar((e as Error).message, esperaMs(envio!.tentativas))
  }
}

/** Uma passada pela caixa de saída. Desfazer vai na frente. */
export async function passar(db: Db, canal: Canal, agora: () => Date = () => new Date()) {
  manter(db, agora())
  let enviados = 0
  for (const { id } of db.all<{ id: number }>(`SELECT p.id FROM proposta p JOIN envio e ON e.proposta_id = p.id
      WHERE p.estado = 'aprovada' AND e.proximo_em <= ? ORDER BY p.origem = 'desfazer' DESC, e.proximo_em, p.id`, agora().toISOString())) {
    const posse = reivindicar(db, id, agora())
    if (posse === null) continue
    await enviar(db, canal, id, posse, agora)
    enviados++
  }
  await selar(db)
  return enviados
}

/** Laço do executor. Uma passada só começa quando a anterior termina. */
export function ligarExecutor(db: Db, canal: Canal, intervaloMs = 1000) {
  const laco = async () => {
    try { await passar(db, canal) } catch (e) { console.error(e) }
    setTimeout(() => void laco(), intervaloMs)
  }
  void laco()
}
