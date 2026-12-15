-- =====================================================================
-- Verificação de isolamento por família (RLS) das tabelas usadas pelas
-- ferramentas de orçamento do MCP. SOMENTE LEITURA: roda dentro de uma
-- transação encerrada com ROLLBACK.
--
-- Como usar (SQL Editor do Supabase):
--   1. Troque o e-mail abaixo pelo da CONTA DEMO (database/seed_demo_account.sql).
--   2. Execute tudo. Cada linha do resultado deve vir com ok = true.
--
-- O que faz: assume o papel "authenticated" com o JWT do usuário demo
-- (como o MCP faz com o token OAuth) e conta, em cada tabela, quantas
-- linhas visíveis pertencem a OUTRA família. O esperado é zero.
-- =====================================================================
BEGIN;

DO $$
DECLARE
  v_email TEXT := 'tufo.henrique@hotmail.com';  -- conta demo
  v_uid UUID;
BEGIN
  SELECT id INTO v_uid FROM auth.users WHERE email = v_email;
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário % não encontrado', v_email;
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('verif.uid', v_uid::text, true);
END $$;

SET LOCAL ROLE authenticated;

WITH minha AS (
  SELECT family_id FROM users WHERE id = current_setting('verif.uid')::uuid
)
SELECT 'orcamentos_mensais' AS tabela,
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)) AS linhas_de_outra_familia,
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)) = 0 AS ok
FROM orcamentos_mensais
UNION ALL
SELECT 'categorias_budget',
       count(*) FILTER (WHERE om.family_id IS DISTINCT FROM (SELECT family_id FROM minha)),
       count(*) FILTER (WHERE om.family_id IS DISTINCT FROM (SELECT family_id FROM minha)) = 0
FROM categorias_budget cb
LEFT JOIN orcamentos_mensais om ON om.id = cb.orcamento_id
UNION ALL
SELECT 'orcamento_ajustes_log',
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)),
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)) = 0
FROM orcamento_ajustes_log
UNION ALL
SELECT 'lancamentos',
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)),
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)) = 0
FROM lancamentos
UNION ALL
SELECT 'categorias',
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)),
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)) = 0
FROM categorias
UNION ALL
SELECT 'assinaturas',
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)),
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)) = 0
FROM assinaturas
UNION ALL
SELECT 'caixinhas',
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)),
       count(*) FILTER (WHERE family_id <> (SELECT family_id FROM minha)) = 0
FROM caixinhas;

ROLLBACK;
