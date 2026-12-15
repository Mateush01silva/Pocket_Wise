# PocketWise — guia para o Claude Code

SaaS B2C de finanças pessoais/familiares (pt-BR). Vários membros de uma
**família** editam os mesmos dados. Responda e escreva textos de UI em
português do Brasil.

## Comandos

```bash
npm install          # dependências
npm run dev          # Vite dev server
npm run build        # tsc -b && vite build  (use para checar tipos)
npm run lint         # ESLint
npm run mcp:test     # testes do MCP pocketwise (mcp/pocketwise)
```

Não há suíte de testes automatizados: valide mudanças com `npm run build`
e `npm run lint`. Para mudanças visuais, rode o app (`npm run dev`).

## Stack

React 19 + TypeScript + Vite 7, TailwindCSS 3 (dark mode), Zustand,
React Router 7, Recharts, date-fns, Sonner (toasts), lucide-react,
vite-plugin-pwa (push notifications). Backend: Supabase (Postgres + Auth +
RLS + Edge Functions em Deno). Pagamentos: Asaas. Deploy: Vercel (SPA).

## Estrutura

```
src/
  pages/          páginas (rotas); pages/consultor/ = módulo do consultor financeiro
  components/     modais e widgets de features; ui/ = design system; layout/
  store/          stores Zustand (use<Entidade>Store.ts), exportadas em store/index.ts
  services/       acesso a dados — database.ts é o serviço principal do Supabase
  lib/            regras de negócio puras: financialCalculations, budgetCalculations,
                  caixinhasCalculations, faturaUtils, moedas, defaultCategories
  hooks/          hooks (permissões, plano, IA, push)
  contexts/       AuthContext
  utils/          currency.ts, date.ts
  types/          database.ts (tipos do Supabase), index.ts
supabase/
  migrations/     SQL numerado NNN_descricao.sql (fonte da verdade do schema)
  functions/      Edge Functions (Deno): asaas-webhook, create-checkout,
                  send-push, assistente-financeiro, posso-comprar-ia, ...
  scripts/        scripts SQL utilitários
database/         SQL legado/diagnóstico, seeds (seed_demo_account.sql)
```

Vocabulário do domínio: `lancamentos` (transações), `categorias`, `cartoes`
(cartões de crédito, com `portadores` em jsonb), fatura, parcelas,
`contas_bancarias`, `caixinhas` (cofrinhos/objetivos), envelopes/orçamentos,
`assinaturas` (recorrências), `families` / `family_members`, Pocks
(gamificação), consultor (acesso de consultor a famílias clientes).

## Regras importantes

### Dados e Supabase
- **Escopo por família**: quase toda tabela de dados tem `family_id`. Toda
  query, insert e policy RLS precisa respeitar a família ativa (um usuário
  pode participar de várias — ver `FamilySwitcher` e migration 016).
- **Limite de 1.000 linhas** do PostgREST: ao buscar listas potencialmente
  grandes (ex.: lançamentos), pagine com `.range()` como em
  `src/services/database.ts`. Nunca assuma que um único `select` traz tudo.
- **Saldos são mantidos por trigger** (`atualizar_saldo_conta`, ver
  migrations 071/073). Não recalcule nem atualize `saldo_atual` manualmente
  no frontend; cuidado com dupla dedução ao mexer em lançamentos pagos.
- Parcelas são criadas pela RPC `criar_grupo_parcelas` (migrations 077/081);
  ao adicionar colunas em `lancamentos`, atualize também essa RPC.
- `lancamentos.valor` é sempre em R$. Moeda estrangeira usa
  `moeda_original`, `valor_original` e `cotacao` (fixa no lançamento).
- `VITE_USE_LOCAL_STORAGE=true` faz o app rodar sem Supabase
  (`supabase` client fica `null`); mantenha esse caminho funcionando onde já existe.

### Migrations
- Nova migration = próximo número livre em `supabase/migrations/`
  (`NNN_descricao_em_snake_case.sql`), com cabeçalho comentado explicando o porquê.
- Escreva SQL idempotente: `IF NOT EXISTS`, `CREATE OR REPLACE`,
  `DROP POLICY IF EXISTS` antes de `CREATE POLICY`.
- Toda tabela nova: `ENABLE ROW LEVEL SECURITY` + policies por `family_id`
  (via `family_members`) — RLS quebrada já gerou vários `fix_*` no histórico.
- Funções `SECURITY DEFINER` devem fixar `SET search_path = public`.
- As migrations são aplicadas manualmente no SQL Editor do Supabase; após
  criar uma, diga ao usuário qual arquivo aplicar.

### Datas, moeda e idioma
- "Hoje" em `YYYY-MM-DD`: use `hojeLocal()` de `src/utils/date.ts`. Nunca
  `new Date().toISOString().split('T')[0]` — é UTC e após 21h já é amanhã.
- Datas `YYYY-MM-DD` devem ser lidas com `parseLocalDate()` de
  `src/utils/date.ts` — `new Date('YYYY-MM-DD')` gera bug de D-1 no Brasil (UTC-3).
- Formate valores com `formatCurrency()` de `src/utils/currency.ts` (BRL).
- Use `date-fns` com locale `ptBR`.

### Código
- Regras de cálculo ficam em `src/lib/` (funções puras), não dentro de componentes.
- Regras de lançamento: `src/lib/lancamentoRegras.ts` (`statusPadraoLancamento`,
  `dividirEmParcelas` — nunca divida valor por N direto, perde centavos) e
  `src/lib/faturaUtils.ts`. Grupos (parcelas e recorrências) são gravados de
  forma atômica via `db.lancamentos.createGrupoParcelas` (RPC).
- Reutilize os componentes de `src/components/ui/` (Button, Card, Modal,
  Input, Select, CurrencyInput, ConfirmDialog, Tabs).
- Feedback ao usuário via `toast` do Sonner.
- O app precisa funcionar bem no celular (PWA): confira responsividade.

### Segurança
- Nunca coloque secrets no frontend: só `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY` e `VITE_VAPID_PUBLIC_KEY` são públicas.
  Chaves do Asaas, VAPID privada e service role ficam como Supabase Secrets.
- Nunca execute SQL destrutivo (DELETE/UPDATE/DROP/TRUNCATE) em produção
  pelo MCP; para testes use a conta demo (`database/seed_demo_account.sql`).

## Ferramentas MCP

`.mcp.json` configura o MCP oficial do Supabase em modo **somente leitura**
(`read_only=true`), restrito às ferramentas de banco, logs, tipos e docs.
**Ele aponta para o projeto de PRODUÇÃO** (`ryqlnvtnlvriiuepheap`), com
dados financeiros reais de usuários:
- Use-o para inspecionar schema, policies, funções, logs e advisors
  (`get_advisors` para checar RLS/segurança) antes de escrever migrations,
  e `generate_typescript_types` para atualizar `src/types/database.ts`.
- Prefira consultas de metadados (`list_tables`, `information_schema`,
  `pg_policies`). Não liste nem exiba dados pessoais de usuários; se
  precisar de dados, filtre pela conta demo e use agregados.
- Nunca remova `read_only=true`. Mudanças de schema são feitas por arquivo
  de migration, aplicado pelo usuário.

### MCP próprio `pocketwise` (mcp/pocketwise/)

Cria e consulta lançamentos **como o usuário logado** (RLS, família ativa),
com as mesmas regras do app. Detalhes em `mcp/pocketwise/README.md`.
Login: `npm run mcp:login` (a senha não é salva). Se uma ferramenta disser
"sem login", peça ao usuário para rodar esse comando no terminal.
- Para lançar: `pocketwise_contexto` → `pocketwise_criar_lancamento` sem
  `confirmar` (prévia) → mostrar a prévia ao usuário → repetir com
  `confirmar=true`. Nunca use `ignorar_duplicados=true` sem o usuário pedir.
- Para ajustar: `pocketwise_buscar_lancamentos` (pegar o id) →
  `pocketwise_editar_lancamento` (prévia → `confirmar=true`; `escopo` para
  parcelas/recorrências). Não há exclusão pelo MCP, de propósito.
- Orçamento: `pocketwise_media_gastos_categoria` / `pocketwise_projecao_mes`
  antes de sugerir valores; escrita com `pocketwise_definir_receita_prevista`,
  `pocketwise_definir_orcamento`, `pocketwise_definir_meta_poupanca`,
  `pocketwise_copiar_orcamento` (todas em duas etapas). Regras em
  `mcp/pocketwise/orcamento.ts` — ao mudar o orçamento no app
  (`BudgetPlanningModal.tsx`, `budgetCalculations.ts`), atualize-as junto.
- Se faltar informação (forma de pagamento, cartão, portador, conta), pergunte.
- Também roda **remoto** (conector do claude.ai em `/api/mcp`, OAuth do
  Supabase, allowlist `MCP_EMAILS_PERMITIDOS`). `api/mcp.js` é gerado:
  depois de mudar arquivos de `mcp/pocketwise/`, rode `npm run mcp:bundle`.
- **Ao mudar regras de lançamento no app** (`TransactionModal.tsx`,
  `useTransacoesStore.ts`, `lancamentoRegras.ts`, `faturaUtils.ts`, RPC
  `criar_grupo_parcelas`),
  atualize `mcp/pocketwise/planejamento.ts` / `edicao.ts` e seus testes
  (`npm run mcp:test`) para os dois não divergirem.
