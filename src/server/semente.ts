import type { Estado } from '../core/estados.ts'
import { evidenciar, type Fato } from '../core/fatos.ts'
import { planejarPorRegras } from '../core/planejador.ts'
import { avaliar, type Regua } from '../core/regua.ts'
import type { Acao, Anuncio, Item, Produto, Situacao } from '../core/tipos.ts'

import type { Db } from './db.ts'
import { AGENTE, lerProdutos } from './repo.ts'
import { gravarRodada } from './rodada.ts'
import { registrar } from './trilha.ts'

export const REGUA_INICIAL: Regua = {
  taxaBp: 1600, margemMinimaBp: 1500, variacaoVerdeBp: 300, variacaoMaximaBp: 1500,
  tituloMax: 60, termosProibidos: ['frete grátis', 'promoção', 'o melhor', 'imperdível'],
  zonaTitulo: 'amarela', zonaPausa: 'verde', zonaReativar: 'amarela', giroProtegido: 40,
  tetoVerde: 6, tetoDia: 20, validadeHoras: 48, descansoDias: 7, carenciaSegundos: 10,
}

type P = [sku: string, nome: string, titulo: string, custo: number, preco: number, concorrente: number | null, estoque: number, vendas: number, visitas: number, atributos: string[], situacao?: Situacao, travado?: boolean]
const PRODUTOS: P[] = [
  ['CAF-101', 'Café Serra Alta', 'Café Serra Alta em grãos, torra média, 250 g', 1480, 3290, 2990, 140, 22, 1900, ['em grãos', 'torra média', '250 g']],
  ['CAF-102', 'Café Vale Fundo', 'Café Vale Fundo moído, torra escura, 500 g', 2890, 5490, 5350, 84, 18, 1400, ['moído', 'torra escura', '500 g']],
  ['CAF-103', 'Café Boa Vista descafeinado', 'Café Boa Vista descafeinado moído, 250 g', 2150, 3490, 2790, 38, 9, 900, ['descafeinado', 'moído', '250 g']],
  ['CAF-104', 'Café Três Pontes', 'Café Três Pontes em grãos, torra clara, 1 kg', 5200, 9890, 10490, 120, 74, 2600, ['em grãos', 'torra clara', '1 kg']],
  ['CAF-105', 'Café Ribeirão', 'Café Ribeirão em grãos, torra média, 500 g', 2300, 4290, 4390, 96, 41, 1700, ['em grãos', 'torra média', '500 g']],
  ['CAP-201', 'Cápsulas Intenso', 'CÁPSULAS INTENSO', 1190, 2490, 2590, 210, 132, 4100, ['torra escura', '10 un']],
  ['CAP-202', 'Cápsulas Suave', 'Cápsulas Suave, torra clara, 10 un', 1190, 2490, 2590, 190, 88, 3300, ['torra clara', '10 un']],
  ['ACE-301', 'Moedor manual Granito', 'Moedor de café manual Granito, inox, 30 g', 8900, 18900, 19990, 6, 24, 1100, ['manual', 'inox', '30 g']],
  ['ACE-302', 'Chaleira bico fino', 'Chaleira bico fino de inox, 1 L', 11200, 23900, 24900, 64, 6, 310, ['bico fino', 'inox', '1 L']],
  ['ACE-303', 'Prensa francesa', 'Prensa francesa de vidro, 600 ml', 4300, 9490, 9900, 45, 12, 260, ['vidro', '600 ml'], 'pausado'],
  ['ACE-304', 'Balança com timer', 'Balança digital com timer, 3 kg', 7400, 14900, 13900, 27, 7, 820, ['timer', '3 kg'], 'ativo', true],
  ['ACE-305', 'Coador cônico', 'Coador cônico de cerâmica, tamanho 02', 2100, 4890, 4950, 70, 46, 1500, ['cônico', 'cerâmica', 'tamanho 02']],
  ['ACE-306', 'Garrafa para cold brew', 'Garrafa para cold brew com filtro, 1 L', 4100, 6290, null, 88, 8, 240, ['filtro', '1 L']],
  ['FIL-401', 'Filtro de papel 103', 'Filtro de papel 103, 100 un', 620, 1490, 1550, 0, 31, 760, ['papel', '100 un']],
  ['FIL-402', 'Filtro de papel 102', 'Filtro de papel 102, 100 un', 560, 1390, 1450, 0, 64, 1240, ['papel', '100 un']],
  ['XIC-501', 'Xícara Barro', 'Xícara Barro', 1350, 3290, 3390, 58, 26, 940, ['cerâmica', '180 ml', 'com pires']],
  ['XIC-502', 'Caneca esmaltada', 'Caneca esmaltada azul, 350 ml', 1420, 3490, 3590, 74, 29, 1010, ['azul', '350 ml']],
  ['KIT-601', 'Kit degustação', 'Kit degustação com 4 cafés, 4 x 50 g', 2600, 5990, 6200, 52, 38, 1650, ['4 x 50 g']],
]

const HORA = 3_600_000
/** Dados fictícios. Só entra com o banco vazio. */
export function semear(db: Db, hoje = new Date()) {
  if (db.get('SELECT 1 FROM config')) return
  const ha = (horas: number, min = 0) => new Date(hoje.getTime() - horas * HORA - min * 60_000)
  db.tx(() => {
    db.run('INSERT INTO config (id, ligado, versao, regua) VALUES (1, 1, 1, ?)', JSON.stringify(REGUA_INICIAL))
    db.run("INSERT INTO canal_modo (id, modo) VALUES (1, 'normal')")
    for (const [sku, nome, titulo, custo, preco, conc, estoque, vendas, visitas, atributos, situacao = 'ativo', travado = false] of PRODUTOS) {
      db.run('INSERT INTO produto (sku, nome, custo, estoque, vendas30, visitas30, concorrente, atributos, travado) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        sku, nome, custo, estoque, vendas, visitas, conc, JSON.stringify(atributos), Number(travado))
      db.run('INSERT INTO canal_anuncio (sku, titulo, preco, situacao) VALUES (?, ?, ?, ?)', sku, titulo, preco, situacao)
    }
    const anuncios = new Map(db.all<Anuncio & { sku: string }>('SELECT * FROM canal_anuncio').map(({ sku, ...a }) => [sku, a]))
    const itens: Item[] = lerProdutos(db).map((p: Produto) => ({ ...p, anuncio: anuncios.get(p.sku)! }))
    // A corrente é cronológica: junta tudo e grava em ordem.
    const notas: Nota[] = []
    const anotar: Anotar = (...n) => { notas.push(n) }
    const h = historico(db, itens, anotar)

    anotar(ha(170), 'Rita Campos', 'ligou', null)
    h.passada({ sku: 'KIT-601', acao: { tipo: 'titulo', para: 'Kit degustação com 4 cafés, 4 x 50 g' }, de: 'Kit degustação', motivo: 'Título não diz: 4 x 50 g', fatos: ['atributos', 'visitas30', 'conversao'], quando: ha(146), por: 'Rita Campos', estado: 'executada' })
    h.passada({ sku: 'CAF-105', acao: { tipo: 'preco', para: 3990 }, de: 4290, motivo: 'Muita visita, pouca venda e concorrente mais barato', fatos: ['concorrente', 'visitas30', 'conversao'], quando: ha(122), por: 'Davi Moraes', estado: 'desfeita', desfeitaEm: ha(98, 20) })
    h.passada({ sku: 'ACE-306', acao: { tipo: 'titulo', para: 'Garrafa para cold brew com filtro, 1 L' }, de: 'GARRAFA PARA COLD BREW COM FILTRO', motivo: 'Título não diz: 1 L', fatos: ['atributos', 'visitas30'], quando: ha(97), por: 'Davi Moraes', estado: 'executada' })
    h.passada({ sku: 'CAP-202', acao: { tipo: 'preco', para: 2240 }, de: 2490, motivo: 'Estoque parado', fatos: ['estoque', 'cobertura', 'vendas30'], quando: ha(74), por: null, estado: 'expirada' })
    h.passada({ sku: 'XIC-502', acao: { tipo: 'preco', para: 3140 }, de: 3490, motivo: 'Estoque parado', fatos: ['estoque', 'cobertura', 'vendas30'], quando: ha(51), por: 'Rita Campos', estado: 'rejeitada', erro: 'Momento ruim' })
    h.passada({ sku: 'ACE-305', acao: { tipo: 'preco', para: 4890 }, de: 4990, motivo: 'Muita visita, pouca venda e concorrente mais barato', fatos: ['concorrente', 'visitas30', 'conversao'], quando: ha(49), por: AGENTE, estado: 'executada' })
    anotar(ha(30, 50), 'Rita Campos', 'editou-produto', null, { sku: 'CAF-104', preco: { de: 9990, para: 9890 } })
    h.passada({ sku: 'CAF-104', acao: { tipo: 'preco', para: 10490 }, de: 9990, motivo: 'Estoque acaba antes da reposição', fatos: ['estoque', 'cobertura', 'vendas30', 'concorrente'], quando: ha(31), por: 'Lia Prado', estado: 'falhou', erro: 'O anúncio mudou depois da proposta' })
    for (const [quando, ...r] of notas.sort((x, y) => x[0].getTime() - y[0].getTime())) registrar(db, quando, ...r)
    gravarRodada(db, itens, planejarPorRegras(itens), 0, 'regras', 'Lia Prado', ha(1, 12))
  })
}

type Nota = [quando: Date, ator: string, evento: string, propostaId: number | null, dados?: object]
type Anotar = (...n: Nota) => void
interface Passada { sku: string; acao: Acao; de: string | number; motivo: string; fatos: Fato[]; quando: Date; por: string | null; estado: Estado; desfeitaEm?: Date; erro?: string }

/** Escreve no passado o mesmo que os fluxos de verdade teriam gravado. */
function historico(db: Db, itens: Item[], anotar: Anotar) {
  const inserir = (p: Passada, item: Item, extra: { desfaz?: number; aprovada: Date; fim: Date }) => {
    const a = avaliar(p.acao, item, REGUA_INICIAL)
    const em = p.quando.toISOString()
    const id = db.run(`INSERT INTO proposta (produto_id, tipo, de, para, para_sugerido, motivo, evidencias, zona, conferencias, origem, desfaz_id, estado, criada_em, expira_em, decidida_em, decidida_por, motivo_rejeicao, executada_em, aprovacoes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      item.id, p.acao.tipo, JSON.stringify(p.de), JSON.stringify(p.acao.para), JSON.stringify(p.acao.para), p.motivo,
      extra.desfaz ? '[]' : JSON.stringify(evidenciar(item, p.fatos)), extra.desfaz ? 'amarela' : a.zona, extra.desfaz ? '[]' : JSON.stringify(a.conferencias),
      extra.desfaz ? 'desfazer' : 'agente', extra.desfaz ?? null, p.estado, em, new Date(p.quando.getTime() + 48 * HORA).toISOString(),
      p.por ? extra.aprovada.toISOString() : null, p.por, p.estado === 'rejeitada' ? p.erro! : null,
      p.estado === 'executada' || p.estado === 'desfeita' ? extra.fim.toISOString() : null, p.estado === 'rejeitada' || p.estado === 'expirada' ? 0 : 1).id
    if (p.estado === 'rejeitada' || p.estado === 'expirada') return id
    const falhou = p.estado === 'falhou'
    db.run('INSERT INTO envio (proposta_id, chave, antes, tentativas, proximo_em, posse, reivindicado_em, enviada_em, erro) VALUES (?, ?, ?, 1, ?, 1, ?, ?, ?)',
      id, `proposta-${id}-1`, falhou ? null : JSON.stringify(item.anuncio), extra.aprovada.toISOString(), extra.fim.toISOString(), falhou ? null : extra.fim.toISOString(), falhou ? p.erro! : null)
    if (!falhou) db.run('INSERT INTO canal_recibo (chave, sku, em) VALUES (?, ?, ?)', `proposta-${id}-1`, item.sku, extra.fim.toISOString())
    return id
  }
  return {
    passada(p: Passada) {
      const agora = itens.find((i) => i.sku === p.sku)!
      const item: Item = { ...agora, anuncio: { ...agora.anuncio, [p.acao.tipo]: p.de } }
      const aprovada = new Date(p.quando.getTime() + (p.por === AGENTE ? 0 : 26 * 60_000))
      const fim = new Date(aprovada.getTime() + 11_000)
      const id = inserir(p, item, { aprovada, fim })
      anotar(p.quando, AGENTE, 'propos', id, { sku: p.sku, tipo: p.acao.tipo, de: p.de, para: p.acao.para })
      if (p.estado === 'expirada') return anotar(new Date(p.quando.getTime() + 48 * HORA), AGENTE, 'expirou', id)
      if (p.estado === 'rejeitada') return anotar(aprovada, p.por!, 'rejeitou', id, { motivo: p.erro })
      anotar(aprovada, p.por!, 'aprovou', id, { para: p.acao.para })
      if (p.estado === 'falhou') return anotar(fim, AGENTE, 'falhou', id, { erro: p.erro })
      anotar(fim, AGENTE, 'executou', id, { chave: `proposta-${id}-1`, antes: item.anuncio, para: p.acao.para })
      if (!p.desfeitaEm) return
      const volta = { ...p, de: p.acao.para, acao: { tipo: p.acao.tipo, para: p.de } as Acao, motivo: `Desfaz a ${id}`, quando: p.desfeitaEm, estado: 'executada' as const }
      const depois: Item = { ...item, anuncio: { ...item.anuncio, [p.acao.tipo]: p.acao.para } }
      const outra = inserir(volta, depois, { desfaz: id, aprovada: p.desfeitaEm, fim: p.desfeitaEm })
      anotar(p.desfeitaEm, p.por!, 'pediu-desfazer', outra, { desfaz: id })
      anotar(p.desfeitaEm, AGENTE, 'executou', outra, { chave: `proposta-${outra}-1`, antes: depois.anuncio, para: p.de })
      anotar(p.desfeitaEm, p.por!, 'desfez', id, { por: outra })
    },
  }
}
