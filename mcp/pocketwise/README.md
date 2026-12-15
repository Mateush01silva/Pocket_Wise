# MCP do PocketWise

Servidor MCP para o Claude consultar suas finanças, ajudar no planejamento e
**criar lançamentos** no PocketWise com as mesmas regras do app. Funciona de
dois jeitos:

- **Remoto** (claude.ai na web, app do celular e Claude Desktop): conector
  em `https://www.pocketwise.com.br/api/mcp`, com login OAuth pelo próprio app.
- **Local** (Claude Code no seu computador): servidor stdio com `npm run mcp:login`.

Ele entra no Supabase **como você** (chave pública + seu login), então
tudo passa pelo RLS: o MCP só vê e grava o que você veria e gravaria no
app, sempre na **família ativa** (a mesma selecionada no app).

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `pocketwise_contexto` | Família ativa, categorias e subcategorias, cartões ativos (fechamento, vencimento e portadores) e contas ativas |
| `pocketwise_buscar_lancamentos` | Busca por período, tipo, categoria, cartão, texto e tag |
| `pocketwise_criar_lancamento` | Cria o lançamento. **Duas etapas**: primeiro devolve uma prévia, e só grava com `confirmar=true` |
| `pocketwise_editar_lancamento` | Ajusta um lançamento (valor, status, data, descrição, categoria, conta, portador, tags) ou, com `escopo` = `este_e_proximos` / `todos_do_grupo`, parcelas e recorrências de uma vez (valor, status, conta, categoria). Prévia com "antes → depois" e efeito no saldo, depois `confirmar=true` |
| `pocketwise_resumo_mes` | Receitas, despesas, saldo e gastos por categoria de um mês (mesma regra de competência dos envelopes) |
| `pocketwise_evolucao_mensal` | Receitas x despesas dos últimos N meses e as categorias que mais variaram |
| `pocketwise_faturas_cartoes` | Fatura atual de cada cartão, vencimento e limite usado |
| `pocketwise_patrimonio` | Saldos das contas e das caixinhas (objetivos) |
| `pocketwise_assinaturas` | Assinaturas/recorrências ativas e o custo mensal |
| `pocketwise_orcamento_mes` | Envelopes (orçado x gasto), receitas previstas, meta e disponível para orçar — de um mês (`mes`) ou de vários (`mes_inicio`/`mes_fim`) |
| `pocketwise_media_gastos_categoria` | Histórico de N meses por categoria/subcategoria: média, mediana, mín, máx, desvio-padrão, total por mês e tendência; exclui outliers, ids ou categorias (e lista o que excluiu); separa fixos x variáveis |
| `pocketwise_projecao_mes` | O que já está comprometido num mês futuro (parcelas, recorrências, assinaturas, pendentes) por categoria, contra o orçamento |
| `pocketwise_definir_orcamento` | Define envelopes de despesa num mês ou intervalo (lote) |
| `pocketwise_definir_receita_prevista` | Define as receitas previstas do orçamento (categorias de receita) |
| `pocketwise_copiar_orcamento` | Copia envelopes, receitas e meta de um mês para outros, com ajuste % opcional |
| `pocketwise_definir_meta_poupanca` | Meta de poupança em R$ ou % das receitas previstas, num mês ou intervalo |

Não há ferramenta de **exclusão**: excluir continua sendo feito no app.

Regras da edição (`edicao.ts`): não muda tipo, forma de pagamento, cartão
nem nº de parcelas (faça no app); mudar a data de compra no crédito recalcula
a fatura mantendo o deslocamento da parcela; em moeda estrangeira, ajustar o
valor em R$ recalcula a cotação. Em grupo (`escopo`), só valor, status, conta
e categoria, num único UPDATE (atômico); grupos em moeda estrangeira só um a
um. O saldo das contas é ajustado pelo trigger do banco.

### Orçamento (`orcamento.ts`, `estatisticas.ts`, `projecao.ts`)

Mesmas regras do app (`BudgetPlanningModal.tsx`, `budgetCalculations.ts`):

- Envelopes e receitas previstas ficam em `categorias_budget` (receitas =
  categorias do tipo receita), por **categoria principal** — o app não orça
  subcategorias. Meta em `orcamentos_mensais.meta_poupanca` (e
  `meta_poupanca_percentual`; com % o valor resultante é gravado, como no app).
- **Disponível** = receitas previstas + retiradas de caixinhas destinadas ao
  mês − envelopes − meta. Negativo é **recusado** (o app também não salva).
- Mês com orçamento `fechado` não é alterado.
- Valores sempre **absolutos** (o pedido substitui; cópia = origem × (1+%)),
  gravados com upsert pela chave única — repetir a chamada não duplica nem
  soma. Categorias fora do pedido ficam como estão; nada é apagado.
- Gasto do mês (médias e projeção) = critério dos envelopes: pagos +
  projetados, parcelas no mês da fatura (`getMesEnvelope`); mês sem gasto = 0.
  Tendência pela regressão linear (±5% da média por mês). Outliers por Tukey
  (Q3 + 1,5×IQR "moderado" ou 3×IQR "extremo", e > 2× a mediana).
  Fixos = recorrências, assinaturas e categorias marcadas "Despesa Fixa".
- Auditoria: as gravações levam o header `x-pocketwise-origem: mcp`; com a
  migration `082_orcamento_auditoria.sql` aplicada, `orcamento_ajustes_log`
  registra criação/alteração/remoção de envelopes e mudanças da meta, com
  `ajustado_por` e `origem` (app ou mcp).

## Regras replicadas do app

Fonte: `TransactionModal.tsx` e `useTransacoesStore.ts`. O MCP importa as
regras direto do app: `src/lib/lancamentoRegras.ts` (status padrão e divisão
em parcelas), `src/lib/faturaUtils.ts` (fatura) e `src/lib/duplicadosUtils.ts`
(duplicados).

- **Forma de pagamento**
  - Crédito exige um cartão ativo e não aceita conta.
  - Débito, PIX e transferência exigem uma conta ativa.
  - Em dinheiro e boleto a conta é opcional.
- **Portador**: é opcional e precisa ser um dos portadores do cartão escolhido.
- **Status padrão** (`statusPadraoLancamento`, o mesmo do app)
  - Crédito: `projetado`.
  - Demais formas: `pago` se a data já chegou e `pendente` se é futura.
  - Um `status` informado tem prioridade no lançamento simples.
- **Fatura** (`data_vencimento_fatura`)
  - A compra feita depois do dia de fechamento vai para a fatura seguinte.
  - Cartões que vencem antes do fechamento vencem no mês seguinte ao fechamento.
- **Parcelas** (2 a 24, só no crédito)
  - O valor é dividido em centavos, e a diferença vai para a 1ª parcela
    (`dividirEmParcelas`), então a soma é sempre exatamente o total.
  - Todas nascem como `projetado` e mantêm a data da compra.
  - O vencimento avança 1 mês por parcela.
  - A observação fica `Parcela i/n - …`.
  - O grupo é gravado de uma vez (atomicamente) pela RPC `criar_grupo_parcelas`.
- **Recorrência** (2 a 24 meses)
  - Cria 1 lançamento por mês, com a observação `… (Recorrente i/n)`.
  - Status: no crédito, `projetado` até hoje e `pendente` depois; nas demais formas, `pago` até hoje e `pendente` depois.
  - Também é gravada atomicamente pela mesma RPC.
- **Moeda estrangeira**
  - Valor em R$ = valor na moeda × cotação, arredondado aos centavos.
  - Nas parcelas, o valor original também é dividido.
- **Duplicados**: o MCP procura lançamentos com o mesmo tipo, data, valor e
  categoria. Se encontrar, só grava com `ignorar_duplicados=true`.
- **Saldo das contas**: o MCP não mexe nele. O trigger `atualizar_saldo_conta`
  do banco atualiza o saldo quando o lançamento é `pago` e tem conta.
- **Datas**: "hoje" é calculado no fuso de Brasília.

## Conector remoto (claude.ai, celular, Desktop)

Arquitetura: a função `api/mcp.js` da Vercel (gerada de `vercel.ts` por
`npm run mcp:bundle`) recebe o token OAuth emitido pelo **servidor OAuth
2.1 do Supabase Auth**. O token é o JWT do próprio usuário, então o RLS vale
igual ao app. Só os e-mails em `MCP_EMAILS_PERMITIDOS` passam; os demais
recebem 403. A tela de consentimento é `/oauth/consent` e os acessos
autorizados podem ser revogados em **Configurações → Apps conectados**.

Ativação (uma vez):

1. **Supabase** → Authentication → OAuth Server: ative o servidor, defina o
   *Authorization path* como `/oauth/consent` (Site URL
   `https://www.pocketwise.com.br`) e ative **Dynamic Client Registration**.
2. **Supabase** → Authentication → URL Configuration: inclua
   `https://www.pocketwise.com.br/**` em *Redirect URLs* (login com Google volta
   para a tela de consentimento).
3. **Vercel** → Settings → Environment Variables (Production):
   `MCP_EMAILS_PERMITIDOS=seu@email.com` (vários separados por vírgula).
   `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` já existentes são usados.
4. Faça o deploy (merge na branch de produção).
5. **claude.ai** → Configurações → Conectores → *Adicionar conector
   personalizado* → URL `https://www.pocketwise.com.br/api/mcp` → Conectar.
   Entre no PocketWise e aprove. O conector passa a valer também no app do
   celular e no Claude Desktop.

Use sempre o endereço com `www`: o domínio sem `www` redireciona, e o
redirecionamento atrapalha o conector.

Teste rápido (só funciona depois do deploy em produção): `https://www.pocketwise.com.br/.well-known/oauth-protected-resource`
deve responder um JSON com `authorization_servers`.

## Configuração local (Claude Code, uma vez)

1. Instale as dependências na raiz: `npm install`.
2. Faça login no terminal, na raiz do repositório:
   ```bash
   npm run mcp:login
   ```
   Digite o e-mail e a senha. A senha **não fica salva**: só a sessão vai para
   `~/.config/pocketwise-mcp/session.json` (permissão 600), e ela é renovada
   automaticamente.

   **Se você entra no app com Google**, use `npm run mcp:login -- --token` e
   cole um refresh token. Para obtê-lo:
   1. Abra o app numa **janela anônima** e faça login.
   2. Abra o DevTools e vá em Application → Local Storage.
   3. Na chave `sb-ryqlnvtnlvriiuepheap-auth-token`, copie o valor de `refresh_token`.
   4. **Feche a janela sem fazer logout.**

   Use uma janela separada porque o token é de uso único. A alternativa é
   definir uma senha pelo "Esqueci minha senha" e usar o login normal.
3. No Claude Code, abra o projeto, aprove o servidor `pocketwise` do
   `.mcp.json` e confira com `/mcp`.

Para sair: `npm run mcp:login -- --sair`.

As variáveis `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` são lidas de
`.env.local` ou `.env`, as mesmas do app.

**Alternativa sem login interativo** (por exemplo, em automações): crie o
arquivo `.env.mcp.local` na raiz, que já está no `.gitignore`, com
`POCKETWISE_EMAIL` e `POCKETWISE_PASSWORD`, ou com `POCKETWISE_REFRESH_TOKEN`.

## Exemplos de pedido ao Claude

- "Lança 89,90 no Nubank, a Ana usou, mercado, hoje"
- "Comprei uma TV de 3.000 em 10x no cartão XP, portador Mateus"
- "Aluguel de 2.500 por PIX na conta Itaú, todo dia 5, pelos próximos 12 meses"
- "Jantar de 45 euros a 6,15 no Nubank, tag Viagem Europa 2026"

## Desenvolvimento

```bash
npm run mcp:test   # testes + checagem de tipos + confere se api/mcp.js está atualizado
npm run mcp:bundle # regera api/mcp.js (função da Vercel) após mudar o MCP
npm run mcp        # sobe o servidor (stdio) manualmente
npm run mcp:login  # login (e-mail/senha; --token para Google; --sair)
```

Testes: lógica pura (`*.test.ts`) e integração das ferramentas contra um
Supabase falso em memória (`supabaseFalso.ts`, sem RLS simulada — o filtro de
família precisa estar no código). O isolamento real por RLS pode ser conferido
com `supabase/scripts/verificar_isolamento_orcamento.sql` (só leitura, conta demo).

A lógica fica em `planejamento.ts` e `relatorios.ts` (puras e testadas); as
ferramentas em `ferramentas.ts`, o acesso ao banco em `dados.ts`; o modo
local em `server.ts`/`supabase.ts` e o remoto em `remoto.ts`/`vercel.ts`. Se as regras de lançamento mudarem no app,
atualize `planejamento.ts` e os testes junto.
