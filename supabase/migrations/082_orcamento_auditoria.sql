-- =====================================================================
-- 082 — Auditoria completa do orçamento (envelopes, receitas previstas e
--       meta de poupança), com autor e origem (app ou MCP do Claude)
-- =====================================================================
-- Por quê:
--   A 042 criou orcamento_ajustes_log, mas ela só registra ALTERAÇÕES de
--   valor_orcado, não grava QUEM alterou (ajustado_por ficava NULL) e não
--   cobre criação/remoção de envelopes nem a meta de poupança. Com o MCP do
--   PocketWise passando a montar o orçamento, precisamos saber quem mudou o
--   quê, quando e por onde.
--
-- O que muda (tudo ADITIVO — nenhum dado é apagado ou alterado):
--   1. Novas colunas em orcamento_ajustes_log:
--        acao   — 'criacao' | 'alteracao' | 'remocao' | 'meta_poupanca'
--        origem — 'app' | 'mcp' (lida do header HTTP x-pocketwise-origem,
--                 que o MCP envia; requisições do app ficam como 'app')
--        meta_poupanca_percentual_anterior / _novo (só para acao='meta_poupanca')
--      Linhas antigas ficam com acao='alteracao' e origem='app' (default).
--   2. categoria_id passa a aceitar NULL (linhas de meta de poupança não
--      têm categoria). Só relaxa a restrição; não altera dados.
--   3. O trigger de categorias_budget passa a registrar INSERT, UPDATE e
--      DELETE, preenchendo ajustado_por = auth.uid().
--   4. Novo trigger em orcamentos_mensais registra mudanças da meta.
--
-- Observação: o app hoje salva o orçamento apagando e recriando os
-- envelopes (substituir_existentes), então cada salvamento pelo app vai
-- gerar linhas de 'remocao' + 'criacao'. O app não lê esta tabela.
--
-- Exclusão em cascata: quando um orçamento inteiro é apagado, os envelopes
-- somem em cascata; o INSERT ... SELECT abaixo não encontra mais o
-- orçamento e simplesmente não registra nada (não quebra a exclusão).
--
-- Idempotente: pode ser executada mais de uma vez.
-- =====================================================================

-- 1) Colunas novas -----------------------------------------------------
ALTER TABLE orcamento_ajustes_log
  ADD COLUMN IF NOT EXISTS acao TEXT NOT NULL DEFAULT 'alteracao',
  ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'app',
  ADD COLUMN IF NOT EXISTS meta_poupanca_percentual_anterior NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS meta_poupanca_percentual_novo NUMERIC(5,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orcamento_ajustes_log_acao_check'
  ) THEN
    ALTER TABLE orcamento_ajustes_log
      ADD CONSTRAINT orcamento_ajustes_log_acao_check
      CHECK (acao IN ('criacao', 'alteracao', 'remocao', 'meta_poupanca'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orcamento_ajustes_log_origem_check'
  ) THEN
    ALTER TABLE orcamento_ajustes_log
      ADD CONSTRAINT orcamento_ajustes_log_origem_check
      CHECK (origem IN ('app', 'mcp'));
  END IF;
END $$;

-- 2) Meta de poupança não tem categoria ---------------------------------
ALTER TABLE orcamento_ajustes_log ALTER COLUMN categoria_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orcamento_ajustes_log_orcamento
  ON orcamento_ajustes_log(orcamento_id, ajustado_em DESC);

-- Origem da requisição: header enviado pelo MCP via PostgREST.
-- Qualquer valor diferente de 'mcp' (ou ausência do header) conta como 'app'.
CREATE OR REPLACE FUNCTION fn_origem_requisicao()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_headers TEXT;
BEGIN
  v_headers := current_setting('request.headers', true);
  IF v_headers IS NULL OR v_headers = '' THEN
    RETURN 'app';
  END IF;
  IF lower(coalesce(v_headers::json ->> 'x-pocketwise-origem', '')) = 'mcp' THEN
    RETURN 'mcp';
  END IF;
  RETURN 'app';
EXCEPTION WHEN others THEN
  RETURN 'app';
END;
$$;

-- 3) Envelopes e receitas previstas: INSERT / UPDATE / DELETE -----------
CREATE OR REPLACE FUNCTION fn_log_orcamento_ajuste()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO orcamento_ajustes_log (
      family_id, orcamento_id, categoria_id, valor_anterior, valor_novo,
      ajustado_por, acao, origem
    )
    SELECT om.family_id, NEW.orcamento_id, NEW.categoria_id, 0, NEW.valor_orcado,
           auth.uid(), 'criacao', fn_origem_requisicao()
    FROM orcamentos_mensais om
    WHERE om.id = NEW.orcamento_id;
    RETURN NEW;

  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.valor_orcado IS DISTINCT FROM NEW.valor_orcado THEN
      INSERT INTO orcamento_ajustes_log (
        family_id, orcamento_id, categoria_id, valor_anterior, valor_novo,
        ajustado_por, acao, origem
      )
      SELECT om.family_id, NEW.orcamento_id, NEW.categoria_id, OLD.valor_orcado, NEW.valor_orcado,
             auth.uid(), 'alteracao', fn_origem_requisicao()
      FROM orcamentos_mensais om
      WHERE om.id = NEW.orcamento_id;
    END IF;
    RETURN NEW;

  ELSE -- DELETE
    INSERT INTO orcamento_ajustes_log (
      family_id, orcamento_id, categoria_id, valor_anterior, valor_novo,
      ajustado_por, acao, origem
    )
    SELECT om.family_id, OLD.orcamento_id, OLD.categoria_id, OLD.valor_orcado, 0,
           auth.uid(), 'remocao', fn_origem_requisicao()
    FROM orcamentos_mensais om
    WHERE om.id = OLD.orcamento_id;
    RETURN OLD;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_orcamento_ajuste ON categorias_budget;
CREATE TRIGGER trg_log_orcamento_ajuste
  AFTER INSERT OR UPDATE OF valor_orcado OR DELETE ON categorias_budget
  FOR EACH ROW EXECUTE FUNCTION fn_log_orcamento_ajuste();

-- 4) Meta de poupança ----------------------------------------------------
CREATE OR REPLACE FUNCTION fn_log_meta_poupanca()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.meta_poupanca IS DISTINCT FROM NEW.meta_poupanca
     OR OLD.meta_poupanca_percentual IS DISTINCT FROM NEW.meta_poupanca_percentual THEN
    INSERT INTO orcamento_ajustes_log (
      family_id, orcamento_id, categoria_id, valor_anterior, valor_novo,
      meta_poupanca_percentual_anterior, meta_poupanca_percentual_novo,
      ajustado_por, acao, origem
    ) VALUES (
      NEW.family_id, NEW.id, NULL, OLD.meta_poupanca, NEW.meta_poupanca,
      OLD.meta_poupanca_percentual, NEW.meta_poupanca_percentual,
      auth.uid(), 'meta_poupanca', fn_origem_requisicao()
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_meta_poupanca ON orcamentos_mensais;
CREATE TRIGGER trg_log_meta_poupanca
  AFTER UPDATE OF meta_poupanca, meta_poupanca_percentual ON orcamentos_mensais
  FOR EACH ROW EXECUTE FUNCTION fn_log_meta_poupanca();
