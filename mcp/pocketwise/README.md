# MCP do PocketWise

Servidor MCP (stdio) para o Claude Code consultar e **criar lançamentos**
no PocketWise com as mesmas regras do app.

Ele entra no Supabase **como você** (chave pública + seu login), então
tudo passa pelo RLS: o MCP só vê e grava o que você veria e gravaria no
app, sempre na **família ativa** (a mesma selecionada no app).

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `pocketwise_contexto` | Família ativa, categorias e subcategorias, cartões ativos (fechamento, vencimento e portadores) e contas ativas |
| `pocketwise_buscar_lancamentos` | Busca por período, tipo, categoria, cartão, texto e tag |
| `pocketwise_criar_lancamento` | Cria o lançamento. **Duas etapas**: primeiro devolve uma prévia, e só grava com `confirmar=true` |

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

## Configuração (uma vez)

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
npm run mcp:test   # testes da lógica de planejamento + checagem de tipos
npm run mcp        # sobe o servidor (stdio) manualmente
npm run mcp:login  # login (e-mail/senha; --token para Google; --sair)
```

A lógica fica em `planejamento.ts` (pura e testada), e o acesso ao banco em
`server.ts` e `supabase.ts`. Se as regras de lançamento mudarem no app,
atualize `planejamento.ts` e os testes junto.
