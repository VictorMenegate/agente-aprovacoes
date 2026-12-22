import { ABERTOS } from '../core/estados.ts'
import { evidenciar } from '../core/fatos.ts'
import { lerSugestoes, type Planejador, type Sugestao } from '../core/planejador.ts'
import { avaliar } from '../core/regua.ts'
import type { Avaliacao, Item } from '../core/tipos.ts'
import type { Canal } from './canal.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'
import { AGENTE, aprovar, automaticasHoje, juntar, lerConfig, lerProdutos, mover, precoReferencia } from './repo.ts'
import { registrar } from './trilha.ts'

export const listaSql = (l: readonly string[]) => l.map((x) => `'${x}'`).join(', ')

export async function rodar(db: Db, canal: Canal, planejador: Planejador, por: string, agora: () => Date) {
  if (!lerConfig(db).ligado) throw new ErroDeRegra('Agente desligado', 409)
  const itens = juntar(lerProdutos(db), await canal.listar())
  const { validas, descartadas } = lerSugestoes(await planejador.planejar(itens), itens)
  // O planejador pode demorar: o interruptor vale também para o que ele devolve depois.
  if (!lerConfig(db).ligado) throw new ErroDeRegra('Agente desligado', 409)
  return gravarRodada(db, itens, validas, descartadas, planejador.nome, por, agora())
}

/** Passa cada sugestão pela régua e dá o destino: executa sozinha, vai para a fila ou fica barrada. */
export function gravarRodada(db: Db, itens: Item[], sugestoes: Sugestao[], descartadas: number, planejador: string, por: string, agora: Date) {
  return db.tx(() => {
    const { regua } = lerConfig(db)
    const em = agora.toISOString()
    const descanso = new Date(agora.getTime() - regua.descansoDias * 86_400_000).toISOString()
    const porId = new Map(itens.map((i) => [i.id, i]))
    const r = { automaticas: 0, naFila: 0, barradas: 0, repetidas: 0, descartadas }
    const { id: rodadaId } = db.run('INSERT INTO rodada (em, por, planejador, lidos, automaticas, na_fila, barradas, repetidas, descartadas) VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0)', em, por, planejador, itens.length)
    // A fila mostra só o que a leitura de agora sustenta: sugestão que não se repetiu igual sai.
    const atuais = new Set(sugestoes.map((s) => `${s.produtoId}:${s.acao.tipo}:${JSON.stringify(porId.get(s.produtoId)!.anuncio[s.acao.tipo])}:${JSON.stringify(s.acao.para)}`))
    let superadas = 0
    for (const p of db.all<{ id: number; produto_id: number; tipo: string; de: string; para_sugerido: string }>("SELECT id, produto_id, tipo, de, para_sugerido FROM proposta WHERE estado = 'proposta'")) {
      if (atuais.has(`${p.produto_id}:${p.tipo}:${p.de}:${p.para_sugerido}`)) continue
      mover(db, p.id, 'proposta', 'expirada')
      registrar(db, agora, AGENTE, 'expirou', p.id, { motivo: `superada na rodada ${rodadaId}` })
      superadas++
    }
    let livres = regua.tetoVerde - automaticasHoje(db, agora)

    for (const s of sugestoes) {
      const item = porId.get(s.produtoId)!
      const para = JSON.stringify(s.acao.para)
      const repetida = db.get(`SELECT 1 FROM proposta WHERE produto_id = ? AND tipo = ? AND (
          estado IN (${listaSql(ABERTOS)})
          OR (estado = 'rejeitada' AND decidida_em > ?)
          OR (estado = 'desfeita' AND EXISTS (SELECT 1 FROM proposta d WHERE d.desfaz_id = proposta.id AND d.executada_em > ?))
          OR (estado = 'barrada' AND para = ? AND criada_em > ?))`, item.id, s.acao.tipo, descanso, descanso, para, descanso)
      if (repetida) { r.repetidas++; continue }

      let a: Avaliacao = avaliar(s.acao, item, regua, precoReferencia(db, item.id, item.anuncio.preco, agora))
      if (a.zona === 'verde' && livres <= 0)
        a = { zona: 'amarela', conferencias: [...a.conferencias, { regra: 'teto', zona: 'amarela', texto: `Teto de ${regua.tetoVerde} automáticas do dia atingido` }] }
      const estado = a.zona === 'vermelha' ? 'barrada' : a.zona === 'verde' ? 'aprovada' : 'proposta'
      const { id } = db.run(`INSERT INTO proposta (rodada_id, produto_id, tipo, de, para, para_sugerido, motivo, evidencias, zona, conferencias, origem, estado, criada_em, expira_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'agente', ?, ?, ?)`,
        rodadaId, item.id, s.acao.tipo, JSON.stringify(item.anuncio[s.acao.tipo]), para, para, s.motivo,
        JSON.stringify(evidenciar(item, s.fatos)), a.zona, JSON.stringify(a.conferencias), estado, em,
        new Date(agora.getTime() + regua.validadeHoras * 3_600_000).toISOString())
      registrar(db, agora, AGENTE, estado === 'barrada' ? 'barrou' : 'propos', id, { sku: item.sku, tipo: s.acao.tipo, de: item.anuncio[s.acao.tipo], para: s.acao.para, zona: a.zona })
      if (estado === 'aprovada') {
        aprovar(db, id, AGENTE, agora, regua.carenciaSegundos)
        registrar(db, agora, AGENTE, 'aprovou', id, { zona: 'verde' })
        livres--
        r.automaticas++
      } else if (estado === 'proposta') r.naFila++
      else r.barradas++
    }
    db.run('UPDATE rodada SET automaticas = ?, na_fila = ?, barradas = ?, repetidas = ?, descartadas = ? WHERE id = ?', r.automaticas, r.naFila, r.barradas, r.repetidas, r.descartadas, rodadaId)
    registrar(db, agora, por, 'rodou', null, { rodada: rodadaId, planejador, lidos: itens.length, superadas, ...r })
    return { id: rodadaId, lidos: itens.length, superadas, ...r }
  })
}
