import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { planejadorDeRegras, type Planejador } from '../core/planejador.ts'
import { Regua } from '../core/regua.ts'
import { MODOS, canalSimulado, gravarModo, lerModo, type Canal } from './canal.ts'
import { editarProduto } from './catalogo.ts'
import type { Db } from './db.ts'
import { aprovarProposta, desfazer, descartar, rejeitar, repetir, voltar } from './decisoes.ts'
import { ErroDeRegra, tratarErros } from './erros.ts'
import { automaticasHoje, enviosHoje, juntar, lerConfig, lerProdutos, lerProposta, lerPropostas, precoReferencia } from './repo.ts'
import { rodar } from './rodada.ts'
import { lerTrilha, registrar, selar } from './trilha.ts'

const por = z.string().trim().min(1).max(60)
const Id = z.coerce.number().int().positive()

export function createApp(db: Db, op: { canal?: Canal; planejador?: Planejador; agora?: () => Date } = {}) {
  const { canal = canalSimulado(db), planejador = planejadorDeRegras, agora = () => new Date() } = op
  const app = new Hono()
  tratarErros(app)
  app.use('/api/*', async (c, next) => { await next(); if (c.req.method !== 'GET') await selar(db) })
  const id = (c: Context) => Id.parse(c.req.param('id'))
  const corpo = async <T>(c: Context, s: z.ZodType<T>) => s.parse(await c.req.json())

  app.get('/api/painel', (c) => {
    const { ligado, regua } = lerConfig(db)
    const t = agora()
    const n = (onde: string) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM proposta WHERE ${onde}`)!.n
    return c.json({
      ligado, canal: lerModo(db),
      naFila: db.get<{ n: number }>("SELECT COUNT(*) AS n FROM proposta WHERE estado = 'proposta' AND expira_em > ?", t.toISOString())!.n,
      falhas: n("estado = 'falhou'"), saindo: n("estado IN ('aprovada', 'enviando')"),
      automaticas: automaticasHoje(db, t), tetoVerde: regua.tetoVerde, envios: enviosHoje(db, t), tetoDia: regua.tetoDia,
      ultimaRodada: db.get<{ em: string }>('SELECT em FROM rodada ORDER BY id DESC LIMIT 1')?.em ?? null,
    })
  })
  app.post('/api/interruptor', async (c) => {
    const b = await corpo(c, z.object({ ligado: z.boolean(), por }))
    db.tx(() => {
      if (db.run('UPDATE config SET ligado = ? WHERE ligado <> ?', Number(b.ligado), Number(b.ligado)).mudou) registrar(db, agora(), b.por, b.ligado ? 'ligou' : 'desligou', null)
    })
    return c.json({ ligado: b.ligado })
  })
  app.post('/api/rodadas', async (c) => c.json(await rodar(db, canal, planejador, (await corpo(c, z.object({ por }))).por, agora), 201))

  app.get('/api/fila', async (c) => {
    const t = agora()
    const itens = new Map(juntar(lerProdutos(db), await canal.listar()).map((i) => [i.id, i]))
    const propostas = lerPropostas(db, "WHERE p.estado = 'proposta' AND p.expira_em > ? ORDER BY p.id", t.toISOString()).flatMap((p) => {
      const item = itens.get(p.produtoId)
      return item ? [{ ...p, item, referencia: precoReferencia(db, item.id, item.anuncio.preco, t) }] : []
    })
    // Primeiro o que mexe em mais receita.
    const peso = (i: { vendas30: number; anuncio: { preco: number } }) => i.vendas30 * i.anuncio.preco
    propostas.sort((a, b) => peso(b.item) - peso(a.item) || a.id - b.id)
    return c.json({ propostas, regua: lerConfig(db).regua })
  })
  app.get('/api/propostas', (c) => c.json(lerPropostas(db, "WHERE p.estado <> 'proposta' ORDER BY COALESCE(p.executada_em, p.decidida_em, p.criada_em) DESC, p.id DESC LIMIT 300")))
  app.get('/api/propostas/:id', (c) => c.json({ ...lerProposta(db, id(c)), trilha: lerTrilha(db, id(c)) }))
  app.post('/api/propostas/:id/aprovar', async (c) => {
    const b = await corpo(c, z.object({ por, para: z.union([z.string(), z.number()]).optional() }))
    await aprovarProposta(db, canal, id(c), b.por, b.para, agora())
    return c.json(lerProposta(db, id(c)))
  })
  app.post('/api/propostas/:id/rejeitar', async (c) => {
    const b = await corpo(c, z.object({ por, motivo: z.string().trim().min(1).max(200) }))
    rejeitar(db, id(c), b.por, b.motivo, agora())
    return c.json(lerProposta(db, id(c)))
  })
  for (const [nome, fn] of [['voltar', voltar], ['repetir', repetir]] as const)
    app.post(`/api/propostas/:id/${nome}`, async (c) => {
      fn(db, id(c), (await corpo(c, z.object({ por }))).por, agora())
      return c.json(lerProposta(db, id(c)))
    })
  app.post('/api/propostas/:id/descartar', async (c) => c.json(await descartar(db, canal, id(c), (await corpo(c, z.object({ por }))).por, agora())))
  app.post('/api/propostas/:id/desfazer', async (c) => c.json(await desfazer(db, canal, id(c), (await corpo(c, z.object({ por }))).por, agora()), 201))

  app.get('/api/regua', (c) => { const { regua, versao } = lerConfig(db); return c.json({ regua, versao }) })
  app.put('/api/regua', async (c) => {
    const b = await corpo(c, z.object({ por, versao: z.number().int(), regua: Regua }))
    db.tx(() => {
      const antes = lerConfig(db)
      if (antes.versao !== b.versao) throw new ErroDeRegra('Outra pessoa mudou a régua. Recarregue.', 409)
      const chaves = Object.keys(b.regua) as (keyof Regua)[]
      const mudou = Object.fromEntries(chaves.filter((k) => JSON.stringify(antes.regua[k]) !== JSON.stringify(b.regua[k])).map((k) => [k, { de: antes.regua[k], para: b.regua[k] }]))
      if (!Object.keys(mudou).length) return
      db.run('UPDATE config SET regua = ?, versao = versao + 1', JSON.stringify(b.regua))
      registrar(db, agora(), b.por, 'mudou-regua', null, mudou)
    })
    const { regua, versao } = lerConfig(db)
    return c.json({ regua, versao })
  })

  app.get('/api/catalogo', async (c) => c.json(juntar(lerProdutos(db), await canal.listar())))
  app.patch('/api/catalogo/:id', async (c) => c.json(await editarProduto(db, canal, id(c), await c.req.json(), agora)))
  app.put('/api/canal', async (c) => {
    const b = await corpo(c, z.object({ por, modo: z.enum(MODOS) }))
    db.tx(() => { if (lerModo(db) !== b.modo) { gravarModo(db, b.modo); registrar(db, agora(), b.por, 'mudou-canal', null, { modo: b.modo }) } })
    return c.json({ modo: b.modo })
  })
  app.get('/api/auditoria', async (c) => { await selar(db); return c.json(lerTrilha(db)) })
  return app
}
