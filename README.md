# Agente com Aprovações

Um agente lê o catálogo de uma loja e propõe mudanças de preço, título e situação dos anúncios. Uma régua separa o que ele faz sozinho, o que pergunta e o que nunca faz.

![Fila de decisão: o preço antes e depois, onde ele cai entre as zonas verde, amarela e vermelha, a evidência e o parecer da régua](docs/inicio.png)

A loja, os produtos, os preços e as pessoas são fictícios. O canal de venda é um simulador local e não há chamada a nenhum serviço externo nem a modelo de linguagem.

## O que faz

- **Fila de decisão** com a diferença, a evidência e o parecer da régua. Pelo teclado: `↑` `↓` trocam, `A` aprova, `E` edita, `R` rejeita, `Z` volta atrás.
- **Três zonas**: verde executa sozinha, amarela pede aprovação, vermelha fica registrada e não sai do lugar, nem com edição.
- **Limites**: margem mínima, variação de preço, termos proibidos, produto travado, automáticas por dia e envios por dia.
- **Interruptor geral**, que segura também o que já foi aprovado.
- **Execuções** com novas tentativas, desfazer e um seletor que faz o canal simulado cair ou perder a resposta.
- **Régua** editável, com a prévia de como ficaria a fila atual.
- **Auditoria** encadeada por hash e conferida no navegador. Dá para simular uma fraude e ver onde a corrente rompe.
- **Catálogo** editável, para mudar custo, estoque ou preço por fora e ver o agente reagir.

![Execuções, com o motivo de cada barrada e de cada falha](docs/execucoes.png)

## Como rodar

Precisa de Node 22.18 ou mais novo e pnpm.

```sh
pnpm install
pnpm build
pnpm start      # http://localhost:3000
```

Para desenvolver, `pnpm dev` abre a interface em http://localhost:5173 com a API na porta 3000. O banco é um arquivo SQLite (`app.db`), criado com dados de exemplo na primeira vez.

### Demo no navegador

`pnpm build:demo` gera `dist-demo/`, uma página estática em que a mesma API roda dentro do navegador, sobre SQLite em WebAssembly. Recarregar a página volta aos dados de exemplo.

## Decisões técnicas

**Quem sugere não decide.** O planejador é uma interface de um método, hoje atendida por regras fixas, e o retorno dele é tratado como texto de estranho: passa por validação de formato, só cita o nome dos fatos (o valor da evidência sai do banco) e não informa zona. A régua, em `src/core/regua.ts`, é quem classifica. Trocar as regras por um modelo de linguagem não aumenta o que o agente pode fazer. O texto do motivo, porém, continua sendo de quem sugeriu.

**A régua vale duas vezes.** Entre a aprovação e o envio o custo pode subir, a régua pode mudar e alguém pode mexer no anúncio. O executor lê o anúncio de novo e refaz a avaliação. Se virou vermelha, falha com o motivo; se era automática e virou amarela, volta para a fila. A variação de preço conta desde a última decisão humana (ou de sete dias atrás), para que várias reduções pequenas não passem sozinhas.

**Repetir sem aplicar duas vezes.** Aprovar grava a proposta e o envio na mesma transação. O executor assume o trabalho trocando `aprovada` por `enviando` numa única instrução, e só quem conseguiu a troca envia. Cada aprovação tem uma chave, repetida em todas as tentativas; quando a resposta se perde, a tentativa seguinte pergunta ao canal pelo recibo dessa chave antes de qualquer coisa. Se o processo cai no meio, a posse vence em um minuto e o dono antigo não consegue mais concluir. Isso depende de o canal aceitar chave de idempotência e informar o recibo.

**Desfazer é uma proposta ao contrário.** Usa o estado capturado antes do envio e sai pela mesma caixa de saída. É recusado se alguém mudou o anúncio depois, para não apagar a mudança mais nova. Como é ordem de uma pessoa para restaurar o que já existiu, não passa pela régua, não gasta teto e funciona com o agente desligado.

**O fato entra na transação, o hash logo depois.** O Web Crypto é assíncrono e a transação do SQLite não. A linha de auditoria é gravada junto com o fato, sem hash, e selada em seguida; gatilhos no banco recusam alterar ou apagar linhas. O hash só depende do conteúdo, então duas selagens simultâneas chegam ao mesmo valor.

### O que ele não resolve

- A corrente mostra adulteração, não impede. Quem controla o banco pode apagar o fim ou recalcular tudo; só um hash guardado fora daqui, que a tela aceita, revela isso.
- Entre ler o anúncio e gravar há um instante em que outra pessoa pode mudá-lo. Fechar essa janela exigiria escrita condicional no canal.
- Não há login: o nome de quem decide é escolhido numa lista.
- A varredura é manual e o planejador de regras é simples de propósito. Ele não prevê venda.
- O executor foi feito para um processo só. Os tetos são contados no banco, mas não testei com vários processos.
- O dia dos tetos vira à meia-noite de Brasília, fixo no código.

## Estrutura

```
src/core/     regras puras: régua, planejador, estados, auditoria e diferença de texto
src/server/   esquema, rodada, decisões, executor, canal simulado e rotas (Hono + SQLite)
src/web/      telas em React; a edição na fila usa a mesma régua da API
src/demo/     adaptador de banco para o navegador
tests/        regras e API
```

## Testes

`pnpm check` roda tipos, testes e build. Os testes da API usam relógio e canal trocados para cobrir concorrência, resposta perdida, queda no meio do envio e mudança de régua. `CHROMIUM=/caminho/do/chromium pnpm captura` refaz as imagens de `docs/` e falha se houver erro no console ou rolagem lateral.

## Licença

MIT
