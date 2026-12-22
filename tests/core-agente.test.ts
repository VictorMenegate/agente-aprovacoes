import { describe, expect, test } from 'vitest'
import { GENESE, calcularHash, verificar, type Entrada } from '../src/core/auditoria.ts'
import { diferenca } from '../src/core/diff.ts'
import { ESTADOS, esperaMs, inicioDoDia, podeIr } from '../src/core/estados.ts'
import { evidenciar } from '../src/core/fatos.ts'
import { lerSugestoes, planejarPorRegras } from '../src/core/planejador.ts'
import { chaveDeTexto, contem } from '../src/core/texto.ts'
import type { Item } from '../src/core/tipos.ts'

const item = (m: Partial<Item> = {}): Item => ({
  id: 1, sku: 'X', nome: 'X', custo: 5000, estoque: 50, vendas30: 30, visitas30: 1000, concorrente: null, atributos: [], travado: false,
  anuncio: { titulo: 'Café', preco: 10000, situacao: 'ativo' }, ...m,
})
const planeja = (m: Partial<Item>) => planejarPorRegras([item(m)]).map((s) => s.acao)

describe('planejador de regras', () => {
  test('produto saudável não gera nada', () => expect(planeja({})).toEqual([]))
  test('iguala o concorrente só com visita e conversão baixa', () => {
    expect(planeja({ concorrente: 9000, vendas30: 10 })).toEqual([{ tipo: 'preco', para: 9000 }])
    expect(planeja({ concorrente: 9000, vendas30: 20 })).toEqual([])
    expect(planeja({ concorrente: 9000, vendas30: 3, visitas30: 199, estoque: 5 })).toEqual([])
    expect(planeja({ concorrente: 9804, vendas30: 10, estoque: 20 })).toEqual([])
  })
  test('estoque acabando sobe, sem passar do concorrente', () => {
    expect(planeja({ estoque: 9 })).toEqual([{ tipo: 'preco', para: 10500 }])
    expect(planeja({ estoque: 9, concorrente: 10200 })).toEqual([{ tipo: 'preco', para: 10200 }])
  })
  test('estoque parado baixa, inclusive sem venda nenhuma', () => {
    expect(planeja({ vendas30: 0 })).toEqual([{ tipo: 'preco', para: 9000 }])
    expect(planeja({ vendas30: 0, estoque: 29 })).toEqual([])
  })
  test('sem estoque pausa e não sugere preço', () => expect(planeja({ estoque: 0, concorrente: 5000, vendas30: 1 })).toEqual([{ tipo: 'situacao', para: 'pausado' }]))
  test('reativa só com folga de estoque', () => {
    const anuncio = { titulo: 'café', preco: 1, situacao: 'pausado' } as const
    expect(planeja({ anuncio, estoque: 9 })).toEqual([])
    expect(planeja({ anuncio, estoque: 10 })).toEqual([{ tipo: 'situacao', para: 'ativo' }])
  })
  test('título completa o que falta e tira a caixa alta', () => {
    expect(planeja({ anuncio: { titulo: 'CAFÉ  ALTO', preco: 10000, situacao: 'ativo' }, atributos: ['250 g', 'café'] })).toEqual([{ tipo: 'titulo', para: 'Café alto, 250 g' }])
  })
})

describe('leitura do que o planejador devolve', () => {
  const boa = { produtoId: 1, acao: { tipo: 'preco', para: 9000 }, motivo: 'x', fatos: ['estoque'] }
  test('aceita a boa e descarta o resto', () => {
    const r = lerSugestoes([
      boa, { ...boa, acao: { tipo: 'preco', para: 8000 } }, { ...boa, produtoId: 9 }, { ...boa, acao: { tipo: 'apagar', para: 1 } },
      { ...boa, acao: { tipo: 'preco', para: 90.5 } }, { ...boa, fatos: ['inventado'] }, { ...boa, acao: { tipo: 'titulo', para: 'Café' } }, null,
    ], [item()])
    expect(r.validas).toEqual([boa])
    expect(r.descartadas).toBe(7)
  })
  test.each([null, 'texto', { propostas: [] }])('resposta que não é lista: %j', (b) => expect(lerSugestoes(b, [item()])).toEqual({ validas: [], descartadas: 1 }))
  test('zona enviada pelo planejador é ignorada', () => expect(lerSugestoes([{ ...boa, zona: 'verde' }], [item()]).validas[0]).not.toHaveProperty('zona'))
})

test('evidência sai do produto, sem repetir', () => {
  expect(evidenciar(item({ vendas30: 0 }), ['cobertura', 'cobertura', 'estoque']).map((e) => e.valor)).toEqual([null, 50])
  expect(evidenciar(item({ visitas30: 0 }), ['conversao'])[0]!.valor).toBeNull()
})

describe('estados', () => {
  test('vermelha não sai do lugar', () => ESTADOS.forEach((e) => expect(podeIr('barrada', e)).toBe(false)))
  test('só se envia o que foi aprovado', () => expect(ESTADOS.filter((e) => podeIr(e, 'enviando'))).toEqual(['aprovada']))
  test('só se desfaz o que foi executado', () => expect(ESTADOS.filter((e) => podeIr(e, 'desfeita'))).toEqual(['executada']))
  test('espera cresce e acaba', () => expect([1, 2, 3].map(esperaMs)).toEqual([5000, 20000, null]))
  test('o dia vira à meia-noite de Brasília', () => {
    expect(inicioDoDia(new Date('2026-05-10T02:59:59Z')).toISOString()).toBe('2026-05-09T03:00:00.000Z')
    expect(inicioDoDia(new Date('2026-05-10T03:00:00Z')).toISOString()).toBe('2026-05-10T03:00:00.000Z')
  })
})

describe('auditoria', () => {
  const corrente = async (n: number, desde = 1, anterior = GENESE) => {
    const r: Entrada[] = []
    for (let i = desde; i < desde + n; i++) {
      const e = { seq: i, em: `2026-05-10T10:00:0${i}.000Z`, ator: 'Rita', evento: 'aprovou', propostaId: i, dados: `{"n":${i}}` }
      const hash = await calcularHash(e, anterior)
      r.push({ ...e, anterior, hash })
      anterior = hash
    }
    return r
  }
  test('íntegra e vazia', async () => {
    const c = await corrente(4)
    expect(await verificar(c)).toEqual({ ok: true, total: 4, ultimo: c[3]!.hash })
    expect(await verificar([])).toEqual({ ok: true, total: 0, ultimo: GENESE })
  })
  test.each(['em', 'ator', 'evento', 'propostaId', 'dados'] as const)('mudar %s quebra naquela linha', async (campo) => {
    const c = await corrente(4)
    c[1] = { ...c[1]!, [campo]: campo === 'propostaId' ? null : 'outro' }
    expect(await verificar(c)).toEqual({ ok: false, seq: 2, quebra: 'conteudo' })
  })
  test('refazer o hash da linha alterada quebra na seguinte', async () => {
    const c = await corrente(4)
    const e = { ...c[1]!, dados: '{}' }
    c[1] = { ...e, hash: await calcularHash(e, e.anterior!) }
    expect(await verificar(c)).toEqual({ ok: false, seq: 3, quebra: 'elo' })
  })
  test('linha do meio apagada', async () => {
    const c = await corrente(4)
    c.splice(1, 1)
    expect(await verificar(c)).toEqual({ ok: false, seq: 2, quebra: 'sequencia' })
  })
  test('apagar o fim só aparece com um hash guardado', async () => {
    const c = await corrente(4)
    const guardado = c[3]!.hash!
    expect(await verificar(c, guardado)).toMatchObject({ ok: true })
    c.pop()
    expect(await verificar(c)).toMatchObject({ ok: true, total: 3 })
    expect(await verificar(c, guardado)).toEqual({ ok: false, seq: null, quebra: 'ancora' })
  })
  test('âncora antiga continua valendo depois que a corrente cresce', async () => {
    const c = await corrente(2)
    const mais = [...c, ...(await corrente(2, 3, c[1]!.hash!))]
    expect(await verificar(mais, c[1]!.hash!)).toMatchObject({ ok: true, total: 4 })
  })
})

describe('diferença de texto', () => {
  test('remonta os dois lados', () => {
    const [a, b] = ['CÁPSULAS INTENSO 10', 'Cápsulas INTENSO, torra escura, 10 un']
    const d = diferenca(a, b)
    expect(d.filter((p) => p.tipo !== 'entra').map((p) => p.texto).join('')).toBe(a)
    expect(d.filter((p) => p.tipo !== 'sai').map((p) => p.texto).join('')).toBe(b)
  })
  test('só acréscimo', () => expect(diferenca('Xícara', 'Xícara, 180 ml')).toEqual([{ tipo: 'igual', texto: 'Xícara' }, { tipo: 'entra', texto: ', 180 ml' }]))
  test('vazios', () => { expect(diferenca('', '')).toEqual([]); expect(diferenca('a', '')).toEqual([{ tipo: 'sai', texto: 'a' }]) })
})

test('texto normalizado', () => {
  expect(chaveDeTexto('  Café, 250 g! ')).toBe('cafe 250 g')
  expect(contem('Kit unido', 'un')).toBe(false)
  expect(contem('qualquer', '!!')).toBe(false)
})
