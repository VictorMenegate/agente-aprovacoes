import { beforeEach, describe, expect, test } from 'vitest'
import { verificar } from '../src/core/auditoria.ts'
import type { Planejador } from '../src/core/planejador.ts'
import type { Regua } from '../src/core/regua.ts'
import type { Item } from '../src/core/tipos.ts'
import { createApp } from '../src/server/app.ts'
import { ErroDeCanal, canalSimulado, gravarModo, type Canal } from '../src/server/canal.ts'
import { abrirNode } from '../src/server/db-node.ts'
import type { Db } from '../src/server/db.ts'
import { enviar, manter, passar, reivindicar } from '../src/server/executor.ts'
import { lerProposta, type Proposta } from '../src/server/repo.ts'
import { criarTabelas } from '../src/server/schema.ts'
import { REGUA_INICIAL, semear } from '../src/server/semente.ts'
import { lerTrilha, registrar, selar } from '../src/server/trilha.ts'

const INICIO = new Date('2026-05-12T15:00:00Z')
const por = 'Rita Campos'
let db: Db
let canal: Canal
let t: Date
let app: ReturnType<typeof createApp>
let sugestoes: unknown
const agora = () => t
const anda = (segundos: number) => { t = new Date(t.getTime() + segundos * 1000) }
const roteiro: Planejador = { nome: 'roteiro', planejar: async () => sugestoes }

const chamar = async <T = Record<string, never>>(metodo: string, url: string, corpo?: unknown) => {
  const r = await app.request(url, { method: metodo, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo), headers: { 'content-type': 'application/json' } }) })
  return { status: r.status, corpo: (await r.json()) as T & { erro?: string } }
}
const post = <T = Record<string, never>>(url: string, extra: object = {}) => chamar<T>('POST', url, { por, ...extra })
const idDe = (sku: string) => db.get<{ id: number }>('SELECT id FROM produto WHERE sku = ?', sku)!.id
const sugerir = (sku: string, tipo: string, para: unknown) => ({ produtoId: idDe(sku), acao: { tipo, para }, motivo: 'teste', fatos: ['estoque'] })
const ultima = () => db.get<{ id: number }>('SELECT MAX(id) AS id FROM proposta')!.id
/** Uma rodada com uma sugestão só; devolve o id da proposta criada. */
const propor = async (sku: string, tipo: string, para: unknown) => {
  sugestoes = [sugerir(sku, tipo, para)]
  expect((await post('/api/rodadas')).status).toBe(201)
  return ultima()
}
const mudarRegua = async (m: Partial<Regua>) => {
  const { corpo } = await chamar<{ versao: number; regua: Regua }>('GET', '/api/regua')
  expect((await chamar('PUT', '/api/regua', { por, versao: corpo.versao, regua: { ...corpo.regua, ...m } })).status).toBe(200)
}
const estado = (id: number) => lerProposta(db, id).estado
const envia = async () => { anda(11); return passar(db, canal, agora) }

// CAF-104: R$ 98,90, custo R$ 52,00. Começa sem nada aberto.
beforeEach(() => {
  db = abrirNode()
  criarTabelas(db)
  semear(db, INICIO)
  db.run("UPDATE proposta SET estado = 'rejeitada', decidida_em = '2020-01-01T00:00:00.000Z' WHERE estado IN ('proposta', 'aprovada', 'falhou')")
  db.run("UPDATE proposta SET decidida_por = 'x' WHERE decidida_por = 'agente'")
  t = INICIO
  canal = canalSimulado(db)
  app = createApp(db, { canal, planejador: roteiro, agora })
})

describe('rodada', () => {
  test('cada zona tem um destino', async () => {
    sugestoes = [sugerir('CAF-104', 'preco', 9800), sugerir('CAF-105', 'preco', 4000), sugerir('CAP-202', 'preco', 1000), { lixo: true }]
    const { corpo } = await post<{ automaticas: number; naFila: number; barradas: number; descartadas: number }>('/api/rodadas')
    // CAF-105 foi desfeita há poucos dias: descansa.
    expect(corpo).toMatchObject({ automaticas: 1, naFila: 0, barradas: 1, repetidas: 1, descartadas: 1 })
  })
  test('barrada não se aprova', async () => {
    const id = await propor('CAP-202', 'preco', 1000)
    expect(estado(id)).toBe('barrada')
    expect((await post(`/api/propostas/${id}/aprovar`)).status).toBe(409)
    expect(estado(id)).toBe('barrada')
  })
  test('teto automático manda o excedente para a fila', async () => {
    await mudarRegua({ tetoVerde: 1 })
    sugestoes = [sugerir('CAF-104', 'preco', 9800), sugerir('CAP-202', 'preco', 2480)]
    expect((await post('/api/rodadas')).corpo).toMatchObject({ automaticas: 1, naFila: 1 })
    expect(lerProposta(db, ultima()).conferencias.at(-1)).toMatchObject({ regra: 'teto', zona: 'amarela' })
    // No dia seguinte o teto zera.
    anda(86_400)
    sugestoes = [sugerir('ACE-305', 'preco', 4880), sugerir('CAP-202', 'preco', 2480)]
    expect((await post('/api/rodadas')).corpo).toMatchObject({ automaticas: 1 })
  })
  test('rejeitada descansa e depois pode voltar', async () => {
    const id = await propor('CAF-104', 'preco', 9000)
    await post(`/api/propostas/${id}/rejeitar`, { motivo: 'Momento ruim' })
    expect((await post('/api/rodadas')).corpo).toMatchObject({ repetidas: 1, naFila: 0 })
    anda(8 * 86_400)
    expect((await post('/api/rodadas')).corpo).toMatchObject({ repetidas: 0, naFila: 1 })
  })
  test('sugestão que não se repete sai da fila; igual, fica', async () => {
    const id = await propor('CAF-104', 'preco', 9000)
    expect((await post('/api/rodadas')).corpo).toMatchObject({ superadas: 0, repetidas: 1 })
    expect(estado(id)).toBe('proposta')
    const outra = await propor('CAF-104', 'preco', 9100)
    expect(estado(id)).toBe('expirada')
    expect(estado(outra)).toBe('proposta')
  })
  test('desligar durante o planejamento descarta o que voltar', async () => {
    let soltar!: (v: unknown) => void
    app = createApp(db, { canal, agora, planejador: { nome: 'lento', planejar: () => new Promise((ok) => { soltar = ok }) } })
    const r = post('/api/rodadas')
    await new Promise((ok) => setTimeout(ok, 5))
    await post('/api/interruptor', { ligado: false })
    soltar([sugerir('CAF-104', 'preco', 9800)])
    expect((await r).status).toBe(409)
    expect((await post('/api/rodadas')).status).toBe(409)
  })
  test('a semente usa o planejador de regras de ponta a ponta', async () => {
    app = createApp(db, { canal, agora })
    const { corpo } = await post<{ naFila: number }>('/api/rodadas')
    expect(corpo.naFila).toBeGreaterThan(3)
    const f = await chamar<{ propostas: (Proposta & { item: Item })[] }>('GET', '/api/fila')
    const pesos = f.corpo.propostas.map((p) => p.item.vendas30 * p.item.anuncio.preco)
    expect(pesos).toEqual([...pesos].sort((a, b) => b - a))
  })
})

describe('decisão', () => {
  test('aprovar, executar e guardar o antes', async () => {
    const id = await propor('CAF-104', 'preco', 9000)
    expect((await post(`/api/propostas/${id}/aprovar`)).status).toBe(200)
    expect(await passar(db, canal, agora)).toBe(0) // carência
    expect(await envia()).toBe(1)
    const p = lerProposta(db, id)
    expect(p).toMatchObject({ estado: 'executada', decididaPor: por })
    expect(p.envio!.antes).toMatchObject({ preco: 9890 })
    expect((await canal.ler('CAF-104')).preco).toBe(9000)
  })
  test('quem decide depois recebe conflito', async () => {
    const id = await propor('CAF-104', 'preco', 9000)
    const r = await Promise.all([post(`/api/propostas/${id}/aprovar`), post(`/api/propostas/${id}/aprovar`)])
    expect(r.map((x) => x.status).sort()).toEqual([200, 409])
    expect((await post(`/api/propostas/${id}/rejeitar`, { motivo: 'x' })).status).toBe(409)
  })
  test('editar passa pela régua', async () => {
    const id = await propor('CAF-104', 'preco', 9000)
    expect((await post(`/api/propostas/${id}/aprovar`, { para: 8000 })).corpo.erro).toContain('máximo 15%')
    expect((await post(`/api/propostas/${id}/aprovar`, { para: 9890 })).status).toBe(422)
    expect((await post(`/api/propostas/${id}/aprovar`, { para: 'barato' })).status).toBe(400)
    expect((await post(`/api/propostas/${id}/aprovar`, { para: 9300 })).status).toBe(200)
    expect(lerProposta(db, id)).toMatchObject({ para: 9300, paraSugerido: 9000 })
    expect(lerTrilha(db, id).at(-1)!.evento).toBe('editou')
  })
  test('vencida não se aprova e some da fila', async () => {
    const id = await propor('CAF-104', 'preco', 9000)
    anda(48 * 3600)
    expect((await post(`/api/propostas/${id}/aprovar`)).corpo.erro).toContain('venceu')
    expect((await chamar<{ propostas: [] }>('GET', '/api/fila')).corpo.propostas).toEqual([])
    manter(db, t)
    expect(estado(id)).toBe('expirada')
  })
  test('anúncio que mudou não se aprova com o diff antigo', async () => {
    const id = await propor('CAF-104', 'preco', 9000)
    await chamar('PATCH', `/api/catalogo/${idDe('CAF-104')}`, { por, preco: 9500 })
    expect((await post(`/api/propostas/${id}/aprovar`)).status).toBe(409)
  })
  test('voltar vale na carência e para a rejeitada, não depois do envio', async () => {
    const id = await propor('CAF-104', 'preco', 9000)
    await post(`/api/propostas/${id}/aprovar`, { para: 9300 })
    expect((await post(`/api/propostas/${id}/voltar`)).corpo).toMatchObject({ estado: 'proposta', para: 9000, decididaPor: null })
    await post(`/api/propostas/${id}/rejeitar`, { motivo: 'x' })
    expect((await post(`/api/propostas/${id}/voltar`)).status).toBe(200)
    await post(`/api/propostas/${id}/aprovar`)
    await envia()
    expect((await post(`/api/propostas/${id}/voltar`)).status).toBe(409)
  })
})

describe('executor', () => {
  const aprovada = async (para = 9000) => { const id = await propor('CAF-104', 'preco', para); await post(`/api/propostas/${id}/aprovar`); anda(11); return id }

  test('só um leva cada proposta', async () => {
    const id = await aprovada()
    expect([reivindicar(db, id, t), reivindicar(db, id, t)]).toEqual([1, null])
  })
  test('duas passadas ao mesmo tempo aplicam uma vez', async () => {
    const id = await aprovada()
    let vezes = 0
    const contado: Canal = { ...canal, aplicar: async (...a) => { vezes++; await canal.aplicar(...a) } }
    await Promise.all([passar(db, contado, agora), passar(db, contado, agora)])
    expect(vezes).toBe(1)
    expect(estado(id)).toBe('executada')
  })
  test('resposta perdida: a segunda tentativa acha o recibo e não aplica de novo', async () => {
    const id = await aprovada()
    gravarModo(db, 'perde')
    let vezes = 0
    const contado: Canal = { ...canal, aplicar: async (...a) => { vezes++; await canal.aplicar(...a) } }
    await passar(db, contado, agora)
    expect(lerProposta(db, id)).toMatchObject({ estado: 'aprovada', envio: { tentativas: 1, erro: 'Canal não respondeu a tempo' } })
    expect((await canal.ler('CAF-104')).preco).toBe(9000)
    await envia()
    expect(vezes).toBe(1)
    expect(lerProposta(db, id)).toMatchObject({ estado: 'executada', envio: { antes: { preco: 9890 } } })
  })
  test('a mesma chave não aplica duas vezes no canal', async () => {
    await canal.aplicar('k', 'CAF-104', { preco: 9000 })
    await canal.aplicar('outra', 'CAF-104', { preco: 9500 })
    await canal.aplicar('k', 'CAF-104', { preco: 9000 })
    expect((await canal.ler('CAF-104')).preco).toBe(9500)
  })
  test('canal fora: tenta três vezes, falha, e repetir à mão conclui', async () => {
    const id = await aprovada()
    gravarModo(db, 'recusa')
    await passar(db, canal, agora)
    expect(await passar(db, canal, agora)).toBe(0) // ainda na espera
    anda(5); await passar(db, canal, agora)
    anda(20); await passar(db, canal, agora)
    expect(lerProposta(db, id)).toMatchObject({ estado: 'falhou', envio: { tentativas: 3 } })
    gravarModo(db, 'normal')
    expect((await post(`/api/propostas/${id}/repetir`)).status).toBe(200)
    await passar(db, canal, agora)
    expect(estado(id)).toBe('executada')
  })
  test('descartar uma falha que na verdade entrou conclui em vez de esconder', async () => {
    const id = await aprovada()
    const perdido: Canal = { ...canal, aplicar: async (...a) => { await canal.aplicar(...a); throw new ErroDeCanal('sem resposta') }, recibo: async () => { throw new ErroDeCanal('fora') } }
    await passar(db, perdido, agora); anda(5); await passar(db, perdido, agora); anda(20); await passar(db, perdido, agora)
    expect(estado(id)).toBe('falhou')
    expect((await post(`/api/propostas/${id}/descartar`)).corpo).toEqual({ aplicada: true })
    expect(estado(id)).toBe('executada')
  })
  test('falha comum se descarta', async () => {
    const id = await aprovada()
    await canal.aplicar('fora', 'CAF-104', { preco: 9700 })
    await passar(db, canal, agora)
    expect(lerProposta(db, id)).toMatchObject({ estado: 'falhou', envio: { erro: 'O anúncio mudou depois da proposta', antes: null } })
    expect((await post(`/api/propostas/${id}/descartar`)).corpo).toEqual({ aplicada: false })
    expect(estado(id)).toBe('rejeitada')
  })
  test('a régua vale de novo na hora do envio', async () => {
    const id = await aprovada()
    await mudarRegua({ variacaoMaximaBp: 500 })
    await passar(db, canal, agora)
    expect(lerProposta(db, id).envio!.erro).toContain('Barrada na conferência final')
    expect((await canal.ler('CAF-104')).preco).toBe(9890)
  })
  test('custo novo barra a aprovação antiga', async () => {
    const id = await aprovada()
    await chamar('PATCH', `/api/catalogo/${idDe('CAF-104')}`, { por, custo: 8000 })
    await passar(db, canal, agora)
    expect(estado(id)).toBe('falhou')
  })
  test('automática que deixou de ser verde volta para uma pessoa', async () => {
    const id = await propor('CAF-104', 'preco', 9700)
    expect(estado(id)).toBe('aprovada')
    await mudarRegua({ variacaoVerdeBp: 100 })
    await envia()
    expect(lerProposta(db, id)).toMatchObject({ estado: 'proposta', zona: 'amarela', decididaPor: null })
    await post(`/api/propostas/${id}/aprovar`)
    await envia()
    expect(lerProposta(db, id)).toMatchObject({ estado: 'executada', envio: { chave: `proposta-${id}-2` } })
  })
  test('interruptor segura os envios sem perder a aprovação', async () => {
    const id = await aprovada()
    await post('/api/interruptor', { ligado: false })
    expect(await passar(db, canal, agora)).toBe(0)
    expect(estado(id)).toBe('aprovada')
    await post('/api/interruptor', { ligado: true })
    await passar(db, canal, agora)
    expect(estado(id)).toBe('executada')
  })
  test('desligar entre a reivindicação e o envio ainda segura', async () => {
    const id = await aprovada()
    const lento: Canal = { ...canal, ler: async (s) => { await post('/api/interruptor', { ligado: false }); return canal.ler(s) } }
    await passar(db, lento, agora)
    expect(lerProposta(db, id)).toMatchObject({ estado: 'aprovada', envio: { tentativas: 0, antes: null } })
    expect((await canal.ler('CAF-104')).preco).toBe(9890)
  })
  test('teto do dia segura o excedente até o dia seguinte', async () => {
    await mudarRegua({ tetoVerde: 1, tetoDia: 1 })
    sugestoes = [sugerir('CAF-104', 'preco', 9800), sugerir('CAP-202', 'preco', 2480)]
    await post('/api/rodadas')
    const id = ultima()
    // O teto automático mandou para a fila; uma pessoa aprova, mas o teto de envios também vale para ela.
    await post(`/api/propostas/${id}/aprovar`)
    expect(await envia()).toBe(1)
    const presa = [id - 1, id].find((x) => estado(x) === 'aprovada')!
    expect(presa).toBeDefined()
    anda(86_400)
    await passar(db, canal, agora)
    expect(estado(presa)).toBe('executada')
  })
  test('posse abandonada é retomada e o dono antigo não conclui', async () => {
    const id = await aprovada()
    const antiga = reivindicar(db, id, t)!
    anda(61)
    manter(db, t)
    expect(estado(id)).toBe('aprovada')
    const nova = reivindicar(db, id, t)!
    expect(nova).toBeGreaterThan(antiga)
    let vezes = 0
    await enviar(db, { ...canal, aplicar: async () => { vezes++ } }, id, antiga, agora)
    expect(vezes).toBe(0)
    expect(estado(id)).toBe('enviando')
    await enviar(db, canal, id, nova, agora)
    expect(estado(id)).toBe('executada')
  })
  test('reduções automáticas seguidas somam', async () => {
    const a = await propor('CAF-104', 'preco', 9700)
    await envia()
    expect(estado(a)).toBe('executada')
    // Sozinha seria −2%; somada passa de 3%.
    const b = await propor('CAF-104', 'preco', 9500)
    expect(estado(b)).toBe('proposta')
    // Depois que uma pessoa aprova, a conta recomeça.
    await post(`/api/propostas/${b}/aprovar`)
    await envia()
    expect(estado(await propor('CAF-104', 'preco', 9400))).toBe('aprovada')
  })
})

describe('desfazer', () => {
  const executada = async () => { const id = await propor('CAF-104', 'preco', 9000); await post(`/api/propostas/${id}/aprovar`); await envia(); return id }

  test('devolve o antes, mesmo com o agente desligado', async () => {
    const id = await executada()
    await post('/api/interruptor', { ligado: false })
    const r = await post<{ id: number }>(`/api/propostas/${id}/desfazer`)
    expect(r.status).toBe(201)
    expect((await post(`/api/propostas/${id}/desfazer`)).status).toBe(409)
    await passar(db, canal, agora)
    expect((await canal.ler('CAF-104')).preco).toBe(9890)
    expect([estado(id), estado(r.corpo.id)]).toEqual(['desfeita', 'executada'])
    expect((await post(`/api/propostas/${r.corpo.id}/desfazer`)).status).toBe(409)
  })
  test('não passa por cima de mudança mais nova', async () => {
    const id = await executada()
    await chamar('PATCH', `/api/catalogo/${idDe('CAF-104')}`, { por, preco: 9200 })
    expect((await post(`/api/propostas/${id}/desfazer`)).status).toBe(409)
    expect((await canal.ler('CAF-104')).preco).toBe(9200)
  })
  test('tira da fila a sugestão que estava esperando', async () => {
    const id = await executada()
    const nova = await propor('CAF-104', 'preco', 8500)
    expect((await post(`/api/propostas/${id}/desfazer`)).status).toBe(201)
    expect(estado(nova)).toBe('expirada')
  })
  test('o agente não refaz logo em seguida', async () => {
    const id = await executada()
    anda(20 * 86_400)
    await post(`/api/propostas/${id}/desfazer`)
    await passar(db, canal, agora)
    sugestoes = [sugerir('CAF-104', 'preco', 9000)]
    expect((await post('/api/rodadas')).corpo).toMatchObject({ repetidas: 1, naFila: 0 })
  })
})

describe('auditoria', () => {
  test('semente e fluxo formam uma corrente íntegra e em ordem', async () => {
    const id = await propor('CAF-104', 'preco', 9000)
    await post(`/api/propostas/${id}/aprovar`)
    await envia()
    const trilha = (await chamar<ReturnType<typeof lerTrilha>>('GET', '/api/auditoria')).corpo
    expect(await verificar(trilha)).toMatchObject({ ok: true, total: trilha.length })
    expect(trilha.map((e) => e.em)).toEqual(trilha.map((e) => e.em).sort())
    expect(lerTrilha(db, id).map((e) => e.evento)).toEqual(['propos', 'aprovou', 'executou'])
  })
  test('selos ao mesmo tempo não se atrapalham', async () => {
    const lote = [selar(db)]
    for (let i = 0; i < 5; i++) { registrar(db, t, por, 'teste', null, { i }); lote.push(selar(db)) }
    await Promise.all(lote)
    await selar(db)
    expect(await verificar(lerTrilha(db))).toMatchObject({ ok: true })
  })
  test('o banco recusa alterar e apagar', async () => {
    await selar(db)
    expect(() => db.run("UPDATE auditoria SET ator = 'x' WHERE seq = 1")).toThrow('não se altera')
    expect(() => db.run('DELETE FROM auditoria WHERE seq = 1')).toThrow('não se apaga')
    registrar(db, t, por, 'teste', null)
    expect(() => db.run("UPDATE auditoria SET ator = 'x' WHERE hash IS NULL")).toThrow('não se altera')
  })
})

describe('régua e catálogo', () => {
  test('régua: versão velha e valor incoerente', async () => {
    expect((await chamar('PUT', '/api/regua', { por, versao: 9, regua: REGUA_INICIAL })).status).toBe(409)
    expect((await chamar('PUT', '/api/regua', { por, versao: 1, regua: { ...REGUA_INICIAL, tetoVerde: 99 } })).status).toBe(400)
    // Salvar sem mudar nada não cria versão.
    expect((await chamar('PUT', '/api/regua', { por, versao: 1, regua: REGUA_INICIAL })).corpo).toMatchObject({ versao: 1 })
  })
  test('edição do produto vai para o canal e para a trilha', async () => {
    const r = await chamar<Item>('PATCH', `/api/catalogo/${idDe('CAF-104')}`, { por, preco: 9500, estoque: 3, travado: true })
    expect(r.corpo).toMatchObject({ estoque: 3, travado: true, anuncio: { preco: 9500 } })
    expect(JSON.parse(lerTrilha(db).at(-1)!.dados)).toMatchObject({ sku: 'CAF-104', preco: { de: 9890, para: 9500 } })
  })
  test('canal fora não deixa edição pela metade', async () => {
    gravarModo(db, 'recusa')
    expect((await chamar('PATCH', `/api/catalogo/${idDe('CAF-104')}`, { por, preco: 9500, estoque: 3 })).status).toBe(409)
    expect(db.get("SELECT estoque FROM produto WHERE sku = 'CAF-104'")).toMatchObject({ estoque: 120 })
  })
  test('entradas ruins', async () => {
    expect((await chamar('GET', '/api/propostas/999')).status).toBe(404)
    expect((await chamar('GET', '/api/propostas/abc')).status).toBe(400)
    expect((await chamar('PATCH', '/api/catalogo/1', { por, preco: -1 })).status).toBe(400)
    expect((await chamar('POST', '/api/interruptor', { ligado: true })).status).toBe(400)
    expect((await app.request('/api/rodadas', { method: 'POST', body: '{' })).status).toBe(400)
  })
})
