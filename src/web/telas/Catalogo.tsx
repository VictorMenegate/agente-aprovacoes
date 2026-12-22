import { useState } from 'react'
import { cobertura } from '../../core/fatos.ts'
import type { Item } from '../../core/tipos.ts'
import { useAcao } from '../comum.tsx'
import { useDados } from '../kit/api.ts'
import { centavos, dinheiro, numero } from '../kit/formato.ts'
import { Botao, Campo, Cartao, Dialogo, Estado, Selo, Tabela, Topo, avisar, tentar } from '../kit/ui.tsx'

export function Catalogo() {
  const itens = useDados<Item[]>('/api/catalogo')
  const [aberto, setAberto] = useState<Item | null>(null)
  const [busca, setBusca] = useState('')
  const achados = (itens.dados ?? []).filter((i) => `${i.nome} ${i.sku} ${i.anuncio.titulo}`.toLowerCase().includes(busca.trim().toLowerCase()))
  return (
    <>
      <Topo titulo="Catálogo"><input type="search" aria-label="Buscar" placeholder="Buscar" value={busca} onChange={(e) => setBusca(e.target.value)} /></Topo>
      <Estado {...itens}><Cartao>
        <Tabela linhas={achados} chave={(i) => i.id} aoAbrir={setAberto} vazio="Nenhum produto" colunas={[
          { titulo: 'Anúncio', ver: (i) => <div className="col-anuncio">{i.anuncio.titulo}<small>{i.sku}</small></div> },
          { titulo: 'Situação', ver: (i) => <span className="linha-flex nao-quebra"><Selo tom={i.anuncio.situacao === 'ativo' ? 'bom' : 'neutro'}>{i.anuncio.situacao === 'ativo' ? 'No ar' : 'Pausado'}</Selo>{i.travado && <Selo tom="ruim">Travado</Selo>}</span> },
          { titulo: 'Preço', num: true, ver: (i) => dinheiro(i.anuncio.preco) },
          { titulo: 'Concorrente', num: true, ver: (i) => (i.concorrente === null ? 'sem dado' : dinheiro(i.concorrente)) },
          { titulo: 'Custo', num: true, ver: (i) => dinheiro(i.custo) },
          { titulo: 'Estoque', num: true, ver: (i) => { const d = cobertura(i); return <>{numero(i.estoque)}<small>{d === null ? 'sem venda' : `${numero(d)} dias`}</small></> } },
          { titulo: 'Vendas 30 d', num: true, ver: (i) => numero(i.vendas30) },
        ]} />
      </Cartao></Estado>
      {aberto && <Edicao item={aberto} aoFechar={() => setAberto(null)} aoSalvar={async () => { setAberto(null); await itens.recarregar() }} />}
    </>
  )
}

const texto = (c: number | null) => (c === null ? '' : (c / 100).toFixed(2).replace('.', ','))
function Edicao({ item, aoFechar, aoSalvar }: { item: Item; aoFechar: () => void; aoSalvar: () => Promise<void> }) {
  const acao = useAcao()
  const [f, setF] = useState({ titulo: item.anuncio.titulo, preco: texto(item.anuncio.preco), custo: texto(item.custo), concorrente: texto(item.concorrente), estoque: String(item.estoque), situacao: item.anuncio.situacao, travado: item.travado })
  const [salvando, setSalvando] = useState(false)
  const por = (m: Partial<typeof f>) => setF({ ...f, ...m })
  const salvar = async () => {
    const preco = centavos(f.preco)
    const custo = centavos(f.custo)
    const concorrente = f.concorrente.trim() ? centavos(f.concorrente) : null
    if (!preco || custo === null || (f.concorrente.trim() && !concorrente) || !/^\d+$/.test(f.estoque.trim()) || !f.titulo.trim()) return avisar('Confira os valores', 'ruim')
    setSalvando(true)
    if (await tentar(() => acao(`/api/catalogo/${item.id}`, { titulo: f.titulo, preco, custo, concorrente, estoque: Number(f.estoque), situacao: f.situacao, travado: f.travado }, 'PATCH'), 'Salvo')) await aoSalvar()
    else setSalvando(false)
  }
  const dinheiroEm = (rotulo: string, k: 'preco' | 'custo' | 'concorrente') => <Campo rotulo={rotulo}>{(id) => <input id={id} inputMode="decimal" value={f[k]} onChange={(e) => por({ [k]: e.target.value })} />}</Campo>
  return (
    <Dialogo titulo={item.nome} aoFechar={aoFechar} pe={<><Botao onClick={aoFechar}>Cancelar</Botao><Botao tipo="primario" disabled={salvando} onClick={salvar}>Salvar</Botao></>}>
      <Campo rotulo="Título">{(id) => <input id={id} value={f.titulo} onChange={(e) => por({ titulo: e.target.value })} />}</Campo>
      <div className="dupla">{dinheiroEm('Preço', 'preco')}{dinheiroEm('Concorrente', 'concorrente')}{dinheiroEm('Custo', 'custo')}
        <Campo rotulo="Estoque">{(id) => <input id={id} inputMode="numeric" value={f.estoque} onChange={(e) => por({ estoque: e.target.value })} />}</Campo></div>
      <Campo rotulo="Situação">{(id) => <select id={id} value={f.situacao} onChange={(e) => por({ situacao: e.target.value as typeof f.situacao })}><option value="ativo">No ar</option><option value="pausado">Pausado</option></select>}</Campo>
      <label className="linha-flex"><input type="checkbox" checked={f.travado} onChange={(e) => por({ travado: e.target.checked })} />Travado para o agente</label>
    </Dialogo>
  )
}
