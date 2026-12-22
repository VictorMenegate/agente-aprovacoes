import type { Db } from './db.ts'

export function criarTabelas(db: Db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  ligado INTEGER NOT NULL CHECK (ligado IN (0, 1)),
  versao INTEGER NOT NULL,
  regua TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS produto (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  custo INTEGER NOT NULL CHECK (custo >= 0),
  estoque INTEGER NOT NULL CHECK (estoque >= 0),
  vendas30 INTEGER NOT NULL CHECK (vendas30 >= 0),
  visitas30 INTEGER NOT NULL CHECK (visitas30 >= 0),
  concorrente INTEGER CHECK (concorrente > 0),
  atributos TEXT NOT NULL,
  travado INTEGER NOT NULL DEFAULT 0 CHECK (travado IN (0, 1)),
  preco_manual_em TEXT
);
CREATE TABLE IF NOT EXISTS rodada (
  id INTEGER PRIMARY KEY,
  em TEXT NOT NULL,
  por TEXT NOT NULL,
  planejador TEXT NOT NULL,
  lidos INTEGER NOT NULL,
  automaticas INTEGER NOT NULL,
  na_fila INTEGER NOT NULL,
  barradas INTEGER NOT NULL,
  repetidas INTEGER NOT NULL,
  descartadas INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS proposta (
  id INTEGER PRIMARY KEY,
  rodada_id INTEGER REFERENCES rodada(id),
  produto_id INTEGER NOT NULL REFERENCES produto(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('preco', 'titulo', 'situacao')),
  de TEXT NOT NULL,
  para TEXT NOT NULL,
  para_sugerido TEXT NOT NULL,
  motivo TEXT NOT NULL,
  evidencias TEXT NOT NULL,
  zona TEXT NOT NULL CHECK (zona IN ('verde', 'amarela', 'vermelha')),
  conferencias TEXT NOT NULL,
  origem TEXT NOT NULL CHECK (origem IN ('agente', 'desfazer')),
  desfaz_id INTEGER REFERENCES proposta(id),
  estado TEXT NOT NULL CHECK (estado IN ('proposta', 'barrada', 'aprovada', 'enviando', 'executada', 'falhou', 'rejeitada', 'expirada', 'desfeita')),
  criada_em TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  decidida_em TEXT,
  decidida_por TEXT,
  motivo_rejeicao TEXT,
  executada_em TEXT,
  aprovacoes INTEGER NOT NULL DEFAULT 0,
  CHECK ((origem = 'desfazer') = (desfaz_id IS NOT NULL)),
  CHECK ((zona = 'vermelha') = (estado = 'barrada'))
);
CREATE UNIQUE INDEX IF NOT EXISTS proposta_aberta ON proposta (produto_id, tipo) WHERE estado IN ('proposta', 'aprovada', 'enviando', 'falhou');
CREATE UNIQUE INDEX IF NOT EXISTS proposta_desfaz ON proposta (desfaz_id) WHERE desfaz_id IS NOT NULL AND estado <> 'rejeitada';
CREATE INDEX IF NOT EXISTS proposta_estado ON proposta (estado, criada_em);
CREATE INDEX IF NOT EXISTS proposta_produto ON proposta (produto_id, tipo, criada_em);
CREATE TABLE IF NOT EXISTS envio (
  proposta_id INTEGER PRIMARY KEY REFERENCES proposta(id),
  chave TEXT NOT NULL UNIQUE,
  antes TEXT,
  tentativas INTEGER NOT NULL DEFAULT 0,
  proximo_em TEXT NOT NULL,
  posse INTEGER NOT NULL DEFAULT 0,
  reivindicado_em TEXT,
  enviada_em TEXT,
  erro TEXT
);
CREATE INDEX IF NOT EXISTS envio_proximo ON envio (proximo_em);
CREATE INDEX IF NOT EXISTS envio_enviada ON envio (enviada_em);
CREATE TABLE IF NOT EXISTS auditoria (
  seq INTEGER PRIMARY KEY,
  em TEXT NOT NULL,
  ator TEXT NOT NULL,
  evento TEXT NOT NULL,
  proposta_id INTEGER REFERENCES proposta(id),
  dados TEXT NOT NULL,
  anterior TEXT,
  hash TEXT
);
CREATE INDEX IF NOT EXISTS auditoria_proposta ON auditoria (proposta_id);
CREATE INDEX IF NOT EXISTS auditoria_sem_selo ON auditoria (seq) WHERE hash IS NULL;
CREATE TRIGGER IF NOT EXISTS auditoria_sem_apagar BEFORE DELETE ON auditoria
BEGIN SELECT RAISE(ABORT, 'auditoria não se apaga'); END;
CREATE TRIGGER IF NOT EXISTS auditoria_sem_alterar BEFORE UPDATE ON auditoria
WHEN OLD.hash IS NOT NULL OR NEW.seq <> OLD.seq OR NEW.em <> OLD.em OR NEW.ator <> OLD.ator OR NEW.evento <> OLD.evento
  OR NEW.proposta_id IS NOT OLD.proposta_id OR NEW.dados <> OLD.dados
BEGIN SELECT RAISE(ABORT, 'auditoria não se altera'); END;

-- O canal simulado. O resto do sistema só chega aqui pela interface Canal.
CREATE TABLE IF NOT EXISTS canal_anuncio (
  sku TEXT PRIMARY KEY,
  titulo TEXT NOT NULL,
  preco INTEGER NOT NULL CHECK (preco > 0),
  situacao TEXT NOT NULL CHECK (situacao IN ('ativo', 'pausado'))
);
CREATE TABLE IF NOT EXISTS canal_recibo (chave TEXT PRIMARY KEY, sku TEXT NOT NULL, em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS canal_modo (id INTEGER PRIMARY KEY CHECK (id = 1), modo TEXT NOT NULL CHECK (modo IN ('normal', 'recusa', 'perde')));
`)
}
