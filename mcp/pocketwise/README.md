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

Fonte: `TransactionModal.tsx` e `useTransacoesStore.ts`. O cálculo de fatura
reaproveita `src/lib/faturaUtils.ts`, e a checagem de duplicados usa
`src/lib/duplicadosUtils.ts`.

- **Forma de pagamento**
  - Crédito exige um cartão ativo e não aceita conta.
  - Débito, PIX e transferência exigem uma conta ativa.
  - Em dinheiro e boleto a conta é opcional.
- **Portador**: é opcional e precisa ser um dos portadores do cartão escolhido.
- **Status padrão**
  - Crédito: `projetado`.
  - Demais formas: `pago` se a data já chegou e `pendente` se é futura.
  - Um `status` informado tem prioridade no lançamento simples.
- **Fatura** (`data_vencimento_fatura`)
  - A compra feita depois do dia de fechamento vai para a fatura seguinte.
  - Cartões que vencem antes do fechamento vencem no mês seguinte ao fechamento.
- **Parcelas** (2 a 24, só no crédito)
  - O valor é dividido igualmente.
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
2. Crie o arquivo `.env.mcp.local` na **raiz** do repositório. Ele já está
   no `.gitignore` e nunca deve ser commitado. Escolha uma das opções:

   **Opção A: login com e-mail e senha**
   ```
   POCKETWISE_EMAIL=seu@email.com
   POCKETWISE_PASSWORD=sua-senha
   ```

   **Opção B: conta que entra com Google**
   ```
   POCKETWISE_REFRESH_TOKEN=...
   ```
   Para obter o token:
   1. Abra o app numa **janela anônima** e faça login.
   2. Abra o DevTools e vá em Application → Local Storage.
   3. Na chave `sb-ryqlnvtnlvriiuepheap-auth-token`, copie o valor de `refresh_token`.
   4. **Feche a janela sem fazer logout.**

   Use uma janela separada porque o token é de uso único: depois que o MCP o
   usar, aquela sessão do navegador perde a validade. A alternativa é definir
   uma senha pelo "Esqueci minha senha" e usar a opção A.

3. As variáveis `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` são lidas de
   `.env.local` ou `.env`, as mesmas do app.
4. No Claude Code, abra o projeto e aprove o servidor `pocketwise` do
   `.mcp.json`. Rode `/mcp` para conferir se ele está conectado.

Depois do primeiro login, a sessão fica salva em
`~/.config/pocketwise-mcp/session.json` (permissão 600) e é renovada
automaticamente. Para sair, apague esse arquivo.

## Exemplos de pedido ao Claude

- "Lança 89,90 no Nubank, a Ana usou, mercado, hoje"
- "Comprei uma TV de 3.000 em 10x no cartão XP, portador Mateus"
- "Aluguel de 2.500 por PIX na conta Itaú, todo dia 5, pelos próximos 12 meses"
- "Jantar de 45 euros a 6,15 no Nubank, tag Viagem Europa 2026"

## Desenvolvimento

```bash
npm run mcp:test   # testes da lógica de planejamento + checagem de tipos
npm run mcp        # sobe o servidor (stdio) manualmente
```

A lógica fica em `planejamento.ts` (pura e testada), e o acesso ao banco em
`server.ts` e `supabase.ts`. Se as regras de lançamento mudarem no app,
atualize `planejamento.ts` e os testes junto.
