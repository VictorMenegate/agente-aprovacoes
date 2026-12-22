import { useMemo, useState } from 'react'
import { Contexto, OPERADORES, useVivo, type Painel } from './comum.tsx'
import { api } from './kit/api.ts'
import { useRota } from './kit/rota.ts'
import { Botao, Casca, Topo, Vazio, tentar } from './kit/ui.tsx'
import { Auditoria } from './telas/Auditoria.tsx'
import { Catalogo } from './telas/Catalogo.tsx'
import { Execucoes } from './telas/Execucoes.tsx'
import { Fila } from './telas/Fila.tsx'
import { ReguaTela } from './telas/Regua.tsx'

const TELAS: Record<string, () => React.ReactNode> = { '/': Fila, '/execucoes': Execucoes, '/regua': ReguaTela, '/auditoria': Auditoria, '/catalogo': Catalogo }
const CHAVE = 'operador'

export function App() {
  const { caminho } = useRota()
  const { dados: painel, recarregar } = useVivo<Painel>('/api/painel')
  const [por, setPor] = useState(() => { const g = localStorage.getItem(CHAVE); return g && OPERADORES.includes(g) ? g : OPERADORES[0]! })
  const contexto = useMemo(() => ({ painel, por, recarregar }), [painel, por, recarregar])
  const Tela = TELAS[caminho]
  return (
    <Contexto value={contexto}>
      <Casca nome="Agente com Aprovações" itens={[
        { para: '/', rotulo: 'Fila', conta: painel?.naFila }, { para: '/execucoes', rotulo: 'Execuções', conta: painel?.falhas },
        { para: '/regua', rotulo: 'Régua' }, { para: '/auditoria', rotulo: 'Auditoria' }, { para: '/catalogo', rotulo: 'Catálogo' },
      ]} rodape={
        <select aria-label="Quem decide" value={por} onChange={(e) => { setPor(e.target.value); localStorage.setItem(CHAVE, e.target.value) }}>
          {OPERADORES.map((o) => <option key={o}>{o}</option>)}
        </select>}>
        {painel && !painel.ligado && (
          <div className="desligado" role="status"><b>Agente desligado</b><span>{painel.saindo ? `Aprovadas à espera: ${painel.saindo}` : 'Nada sai daqui'}</span>
            <Botao pequeno onClick={() => tentar(async () => { await api('/api/interruptor', 'POST', { ligado: true, por }); await recarregar() })}>Ligar</Botao></div>
        )}
        {Tela ? <Tela /> : <><Topo titulo="Página não encontrada" /><Vazio><a href="#/">Ir para a fila</a></Vazio></>}
      </Casca>
    </Contexto>
  )
}
