// ARQUIVO GERADO por `npm run mcp:bundle` a partir de mcp/pocketwise/ — não edite à mão.

// mcp/pocketwise/remoto.ts
import { createClient } from "@supabase/supabase-js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

// mcp/pocketwise/ferramentas.ts
import { z } from "zod";
import { format as format9, parseISO as parseISO7, subDays } from "date-fns";

// src/lib/duplicadosUtils.ts
import { format, parseISO } from "date-fns";

// src/utils/currency.ts
function formatCurrency(value) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(value);
}

// src/lib/duplicadosUtils.ts
function encontrarLancamentosParecidos(lancamentos, candidato) {
  const valorCentavos = Math.round(candidato.valor * 100);
  return lancamentos.filter(
    (l) => l.tipo === candidato.tipo && l.data === candidato.data && l.categoria_id === candidato.categoria_id && Math.round(l.valor * 100) === valorCentavos
  );
}
var FORMA_PAGAMENTO_LABELS = {
  dinheiro: "Dinheiro",
  debito: "D\xE9bito",
  credito: "Cr\xE9dito",
  pix: "PIX",
  transferencia: "Transfer\xEAncia",
  boleto: "Boleto"
};
function descreverLancamento(l) {
  const partes = [
    format(parseISO(l.data), "dd/MM/yyyy"),
    formatCurrency(l.valor),
    FORMA_PAGAMENTO_LABELS[l.forma_pagamento] || l.forma_pagamento
  ];
  if (l.parcela_atual && l.parcela_total && l.parcela_total > 1) {
    partes.push(`parcela ${l.parcela_atual}/${l.parcela_total}`);
  }
  if (l.observacao) {
    partes.push(`"${l.observacao}"`);
  }
  return partes.join(" \xB7 ");
}

// mcp/pocketwise/dados.ts
async function familiaAtiva({ sb, userId }) {
  const { data, error } = await sb.from("users").select("family_id").eq("id", userId).single();
  if (error) throw new Error(`Erro ao buscar a fam\xEDlia: ${error.message}`);
  const familyId = data?.family_id;
  if (!familyId) throw new Error("Usu\xE1rio sem fam\xEDlia ativa. Abra o app e selecione uma fam\xEDlia.");
  const { data: fam } = await sb.from("families").select("nome").eq("id", familyId).maybeSingle();
  return { userId, familyId, nome: fam?.nome ?? "(sem nome)" };
}
async function carregarContexto(sb, familyId) {
  const [cats, carts, contas] = await Promise.all([
    sb.from("categorias").select("id, nome, tipo, categoria_pai_id").eq("family_id", familyId).order("nome"),
    sb.from("cartoes").select("id, nome, dia_fechamento, dia_vencimento, ativo, portadores, limite").eq("family_id", familyId).order("nome"),
    sb.from("contas_bancarias").select("id, nome, ativo, saldo_atual, tipo").eq("family_id", familyId).order("nome")
  ]);
  for (const r of [cats, carts, contas]) {
    if (r.error) throw new Error(`Erro ao carregar dados da fam\xEDlia: ${r.error.message}`);
  }
  return {
    categorias: cats.data ?? [],
    cartoes: carts.data ?? [],
    contas: contas.data ?? []
  };
}
var PAGINA = 1e3;
async function buscarTodos(montar, limiteSeguranca = 2e4) {
  const todos = [];
  for (let de = 0; de < limiteSeguranca; de += PAGINA) {
    const { data, error } = await montar().range(de, de + PAGINA - 1);
    if (error) throw new Error(`Erro ao consultar: ${error.message}`);
    const linhas = data ?? [];
    todos.push(...linhas);
    if (linhas.length < PAGINA) break;
  }
  return todos;
}
function lancamentosDoPeriodo(sb, familyId, inicio, fim) {
  return buscarTodos(
    () => sb.from("lancamentos").select("*").eq("family_id", familyId).or(
      `and(data.gte.${inicio},data.lte.${fim}),and(data_vencimento_fatura.gte.${inicio},data_vencimento_fatura.lte.${fim})`
    ).order("data", { ascending: true }).order("id", { ascending: true })
  );
}
function creditoEmAberto(sb, familyId) {
  return buscarTodos(
    () => sb.from("lancamentos").select("*").eq("family_id", familyId).eq("forma_pagamento", "credito").neq("status", "pago").order("data", { ascending: true }).order("id", { ascending: true })
  );
}

// mcp/pocketwise/edicao.ts
import { addMonths as addMonths3, format as format4, parseISO as parseISO4 } from "date-fns";

// src/lib/faturaUtils.ts
import { addDays, addMonths, format as format2, parseISO as parseISO2, startOfDay, startOfMonth } from "date-fns";
function toDate(data) {
  return typeof data === "string" ? parseISO2(data) : data;
}
function calcularMesFechamento(dataCompra, diaFechamento) {
  const data = toDate(dataCompra);
  return data.getDate() > diaFechamento ? addMonths(startOfMonth(data), 1) : startOfMonth(data);
}
function calcularMesFatura(dataCompra, cartao) {
  const mesFechamento = calcularMesFechamento(dataCompra, cartao.dia_fechamento);
  return cartao.dia_vencimento <= cartao.dia_fechamento ? addMonths(mesFechamento, 1) : mesFechamento;
}
function calcularDataVencimentoFatura(dataCompra, cartao) {
  const mesFatura = calcularMesFatura(dataCompra, cartao);
  const dataVencimento = new Date(mesFatura.getFullYear(), mesFatura.getMonth(), cartao.dia_vencimento);
  return format2(dataVencimento, "yyyy-MM-dd");
}
function getDataFechamentoFatura(mesFatura, cartao) {
  const mesFechamento = cartao.dia_vencimento <= cartao.dia_fechamento ? addMonths(startOfMonth(mesFatura), -1) : startOfMonth(mesFatura);
  return new Date(mesFechamento.getFullYear(), mesFechamento.getMonth(), cartao.dia_fechamento);
}
function isFaturaFechada(mesFatura, cartao, hoje = /* @__PURE__ */ new Date()) {
  return startOfDay(hoje).getTime() > getDataFechamentoFatura(mesFatura, cartao).getTime();
}
function calcularFaturaAtual(cartao, hoje = /* @__PURE__ */ new Date()) {
  return calcularMesFatura(hoje, cartao);
}
function getMesFaturaLancamento(lancamento, cartao) {
  return lancamento.data_vencimento_fatura ? startOfMonth(parseISO2(lancamento.data_vencimento_fatura)) : calcularMesFatura(lancamento.data, cartao);
}
function valorAssinadoFatura(lancamento) {
  return lancamento.tipo === "receita" ? -lancamento.valor : lancamento.valor;
}
function consomeLimiteCartao(lancamento, hoje = /* @__PURE__ */ new Date()) {
  if (lancamento.forma_pagamento !== "credito" || lancamento.status !== "projetado") {
    return false;
  }
  if (lancamento.parcela_total && lancamento.parcela_total > 1) return true;
  return lancamento.data <= format2(hoje, "yyyy-MM-dd");
}

// mcp/pocketwise/planejamento.ts
import { addMonths as addMonths2, format as format3, isValid, parseISO as parseISO3 } from "date-fns";

// src/lib/moedas.ts
var MOEDAS = [
  { codigo: "EUR", nome: "Euro", simbolo: "\u20AC" },
  { codigo: "USD", nome: "D\xF3lar americano", simbolo: "US$" },
  { codigo: "GBP", nome: "Libra esterlina", simbolo: "\xA3" },
  { codigo: "ARS", nome: "Peso argentino", simbolo: "AR$" },
  { codigo: "CLP", nome: "Peso chileno", simbolo: "CLP$" },
  { codigo: "CAD", nome: "D\xF3lar canadense", simbolo: "CA$" },
  { codigo: "CHF", nome: "Franco su\xED\xE7o", simbolo: "CHF" },
  { codigo: "JPY", nome: "Iene", simbolo: "\xA5" }
];

// src/lib/lancamentoRegras.ts
function dividirEmParcelas(total, numeroParcelas) {
  const n = Math.max(1, Math.floor(numeroParcelas));
  const totalCentavos = Math.round(total * 100);
  const baseCentavos = Math.floor(totalCentavos / n);
  const restoCentavos = totalCentavos - baseCentavos * n;
  return Array.from(
    { length: n },
    (_, i) => (i === 0 ? baseCentavos + restoCentavos : baseCentavos) / 100
  );
}
function statusPadraoLancamento(formaPagamento, data, hoje) {
  if (formaPagamento === "credito") return "projetado";
  return data && data > hoje ? "pendente" : "pago";
}

// mcp/pocketwise/planejamento.ts
var FORMAS_PAGAMENTO = [
  "dinheiro",
  "debito",
  "credito",
  "pix",
  "transferencia",
  "boleto"
];
var STATUS = ["pago", "pendente", "projetado"];
var FORMAS_COM_CONTA_OBRIGATORIA = ["debito", "pix", "transferencia"];
var MAX_PARCELAS = 24;
var MAX_MESES_RECORRENCIA = 24;
var ErroValidacao = class extends Error {
};
function hojeBrasil(agora = /* @__PURE__ */ new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
}
function normalizar(texto2) {
  return texto2.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}
var arredondar2 = (n) => Math.round(n * 100) / 100;
function resolver(itens, termo, oQue) {
  const exatoId = itens.find((i) => i.id === termo);
  if (exatoId) return exatoId;
  const alvo = normalizar(termo);
  const exatos = itens.filter((i) => normalizar(i.nome) === alvo);
  if (exatos.length === 1) return exatos[0];
  const parciais = exatos.length > 1 ? exatos : itens.filter((i) => normalizar(i.nome).includes(alvo));
  if (parciais.length === 1) return parciais[0];
  const opcoes = (parciais.length > 1 ? parciais : itens).map((i) => i.nome).join(", ");
  if (parciais.length > 1) {
    throw new ErroValidacao(`"${termo}" \xE9 amb\xEDguo para ${oQue}. Op\xE7\xF5es: ${opcoes}`);
  }
  throw new ErroValidacao(
    `${oQue} "${termo}" n\xE3o encontrado(a).` + (opcoes ? ` Op\xE7\xF5es: ${opcoes}` : " Nenhum(a) cadastrado(a).")
  );
}
function validarData(data) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !isValid(parseISO3(data)) || format3(parseISO3(data), "yyyy-MM-dd") !== data) {
    throw new ErroValidacao(`Data inv\xE1lida "${data}". Use o formato AAAA-MM-DD.`);
  }
}
function resolverCategoria(pedido, ctx) {
  const doTipo = ctx.categorias.filter((c) => c.tipo === pedido.tipo);
  const principais = doTipo.filter((c) => !c.categoria_pai_id);
  const subs = doTipo.filter((c) => c.categoria_pai_id);
  let categoria;
  let subcategoria = null;
  try {
    categoria = resolver(principais, pedido.categoria, `Categoria de ${pedido.tipo}`);
  } catch (erroPrincipal) {
    if (pedido.subcategoria) throw erroPrincipal;
    let sub;
    try {
      sub = resolver(subs, pedido.categoria, `Subcategoria de ${pedido.tipo}`);
    } catch {
      throw erroPrincipal;
    }
    const pai = principais.find((c) => c.id === sub.categoria_pai_id);
    if (!pai) throw erroPrincipal;
    categoria = pai;
    subcategoria = sub;
  }
  if (pedido.subcategoria) {
    const filhas = subs.filter((c) => c.categoria_pai_id === categoria.id);
    if (filhas.length === 0) {
      throw new ErroValidacao(`A categoria "${categoria.nome}" n\xE3o tem subcategorias.`);
    }
    subcategoria = resolver(filhas, pedido.subcategoria, `Subcategoria de "${categoria.nome}"`);
  }
  return { categoria, subcategoria };
}
function planejarLancamento(pedido, ctx, hoje = hojeBrasil(), novoId = () => crypto.randomUUID()) {
  const avisos = [];
  if (pedido.tipo !== "despesa" && pedido.tipo !== "receita") {
    throw new ErroValidacao('tipo deve ser "despesa" ou "receita".');
  }
  validarData(pedido.data);
  let valor;
  let moedaOriginal = null;
  let valorOriginal = null;
  let cotacao = null;
  if (pedido.moeda) {
    if (pedido.valor != null) {
      throw new ErroValidacao(
        'Informe "valor" (em R$) OU "moeda" (valor na moeda + cota\xE7\xE3o), n\xE3o os dois \u2014 em moeda estrangeira o valor em R$ \xE9 calculado.'
      );
    }
    const codigo = pedido.moeda.codigo.toUpperCase();
    if (!MOEDAS.some((m) => m.codigo === codigo)) {
      throw new ErroValidacao(`Moeda "${codigo}" n\xE3o suportada. Use: ${MOEDAS.map((m) => m.codigo).join(", ")}.`);
    }
    if (!(pedido.moeda.valor_original > 0) || !(pedido.moeda.cotacao > 0)) {
      throw new ErroValidacao("Informe o valor na moeda estrangeira e a cota\xE7\xE3o (ambos maiores que zero).");
    }
    moedaOriginal = codigo;
    valorOriginal = pedido.moeda.valor_original;
    cotacao = pedido.moeda.cotacao;
    valor = arredondar2(valorOriginal * cotacao);
  } else {
    if (pedido.valor == null) throw new ErroValidacao("Informe o valor.");
    valor = pedido.valor;
  }
  if (!(valor > 0)) throw new ErroValidacao("O valor deve ser maior que zero.");
  const { categoria, subcategoria } = resolverCategoria(pedido, ctx);
  const forma = pedido.forma_pagamento;
  if (!FORMAS_PAGAMENTO.includes(forma)) {
    throw new ErroValidacao(`forma_pagamento inv\xE1lida. Use: ${FORMAS_PAGAMENTO.join(", ")}.`);
  }
  let cartao = null;
  let portador = null;
  let conta = null;
  if (forma === "credito") {
    if (!pedido.cartao) throw new ErroValidacao("No cr\xE9dito \xE9 obrigat\xF3rio informar o cart\xE3o.");
    if (pedido.conta) {
      throw new ErroValidacao(
        "No cr\xE9dito n\xE3o se informa conta banc\xE1ria: a conta \xE9 escolhida ao pagar a fatura."
      );
    }
    cartao = resolver(
      ctx.cartoes.filter((c) => c.ativo),
      pedido.cartao,
      "Cart\xE3o de cr\xE9dito ativo"
    );
    const portadores = cartao.portadores ?? [];
    if (pedido.portador) {
      if (portadores.length === 0) {
        throw new ErroValidacao(`O cart\xE3o "${cartao.nome}" n\xE3o tem portadores cadastrados.`);
      }
      portador = resolver(portadores, pedido.portador, `Portador do cart\xE3o "${cartao.nome}"`);
    } else if (portadores.length > 0) {
      avisos.push(
        `O cart\xE3o "${cartao.nome}" tem portadores (${portadores.map((p) => p.nome).join(", ")}), mas nenhum foi informado.`
      );
    }
  } else {
    if (pedido.cartao || pedido.portador) {
      throw new ErroValidacao('Cart\xE3o e portador s\xF3 se aplicam \xE0 forma de pagamento "credito".');
    }
    if (FORMAS_COM_CONTA_OBRIGATORIA.includes(forma) && !pedido.conta) {
      throw new ErroValidacao("Selecione a conta banc\xE1ria para esta forma de pagamento (d\xE9bito, PIX e transfer\xEAncia).");
    }
    if (pedido.conta) {
      conta = resolver(
        ctx.contas.filter((c) => c.ativo),
        pedido.conta,
        "Conta banc\xE1ria ativa"
      );
    }
  }
  const parcelas = pedido.parcelas ?? 1;
  const meses = pedido.recorrente_meses ?? 1;
  if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > MAX_PARCELAS) {
    throw new ErroValidacao(`parcelas deve ser um inteiro de 1 a ${MAX_PARCELAS}.`);
  }
  if (!Number.isInteger(meses) || meses < 1 || meses > MAX_MESES_RECORRENCIA) {
    throw new ErroValidacao(`recorrente_meses deve ser um inteiro de 1 a ${MAX_MESES_RECORRENCIA}.`);
  }
  if (parcelas > 1 && forma !== "credito") {
    throw new ErroValidacao("Parcelamento s\xF3 existe no cr\xE9dito (com cart\xE3o).");
  }
  if (parcelas > 1 && meses > 1) {
    throw new ErroValidacao("Escolha parcelas OU recorr\xEAncia, n\xE3o os dois (no app a recorr\xEAncia ignora as parcelas).");
  }
  if (pedido.status && !STATUS.includes(pedido.status)) {
    throw new ErroValidacao(`status inv\xE1lido. Use: ${STATUS.join(", ")}.`);
  }
  const tags = Array.from(new Set((pedido.tags ?? []).map((t) => t.trim()).filter(Boolean)));
  const observacao = pedido.observacao?.trim() || void 0;
  const ehCredito = forma === "credito" && cartao !== null;
  const base = {
    tipo: pedido.tipo,
    categoria_id: categoria.id,
    subcategoria_id: subcategoria?.id ?? null,
    forma_pagamento: forma,
    cartao_id: cartao?.id ?? null,
    portador_id: portador?.id ?? null,
    conta_id: conta?.id ?? null,
    tags,
    moeda_original: moedaOriginal,
    cotacao
  };
  const linhas = [];
  let modo;
  if (meses > 1) {
    modo = "recorrente";
    if (pedido.status) {
      avisos.push(
        "Na recorr\xEAncia o status de cada m\xEAs \xE9 autom\xE1tico (igual ao app); o status informado foi ignorado."
      );
    }
    const grupoId = novoId();
    for (let i = 0; i < meses; i++) {
      const dataMes = format3(addMonths2(parseISO3(pedido.data), i), "yyyy-MM-dd");
      const status = ehCredito ? dataMes <= hoje ? "projetado" : "pendente" : dataMes <= hoje ? "pago" : "pendente";
      linhas.push({
        ...base,
        valor,
        valor_original: valorOriginal,
        data: dataMes,
        observacao: `${observacao || ""} (Recorrente ${i + 1}/${meses})`.trim(),
        status,
        parcela_atual: null,
        parcela_total: null,
        grupo_parcelas_id: grupoId,
        data_vencimento_fatura: ehCredito ? calcularDataVencimentoFatura(dataMes, cartao) : null
      });
    }
  } else if (ehCredito && parcelas > 1) {
    modo = "parcelado";
    if (pedido.status && pedido.status !== "projetado") {
      avisos.push('Parcelas sempre nascem como "projetado" (igual ao app); o status informado foi ignorado.');
    }
    const grupoId = novoId();
    const primeiroVencimento = calcularDataVencimentoFatura(pedido.data, cartao);
    const valores = dividirEmParcelas(valor, parcelas);
    const originais = valorOriginal != null ? dividirEmParcelas(valorOriginal, parcelas) : null;
    for (let i = 1; i <= parcelas; i++) {
      linhas.push({
        ...base,
        valor: valores[i - 1],
        valor_original: originais ? originais[i - 1] : null,
        data: pedido.data,
        observacao: `Parcela ${i}/${parcelas}${observacao ? ` - ${observacao}` : ""}`,
        status: "projetado",
        parcela_atual: i,
        parcela_total: parcelas,
        grupo_parcelas_id: grupoId,
        data_vencimento_fatura: format3(addMonths2(parseISO3(primeiroVencimento), i - 1), "yyyy-MM-dd")
      });
    }
  } else {
    modo = "simples";
    const statusAuto = statusPadraoLancamento(forma, pedido.data, hoje);
    linhas.push({
      ...base,
      valor,
      valor_original: valorOriginal,
      data: pedido.data,
      observacao: observacao ?? null,
      status: pedido.status ?? statusAuto,
      parcela_atual: null,
      parcela_total: null,
      grupo_parcelas_id: null,
      data_vencimento_fatura: ehCredito ? calcularDataVencimentoFatura(pedido.data, cartao) : null
    });
    if (!ehCredito && pedido.status === "pago" && pedido.data > hoje) {
      avisos.push('Status "pago" com data futura: o saldo da conta j\xE1 ser\xE1 alterado agora.');
    }
  }
  if (!ehCredito && !conta && linhas.some((l) => l.status === "pago")) {
    avisos.push("Sem conta banc\xE1ria: o lan\xE7amento n\xE3o altera saldo de nenhuma conta.");
  }
  return {
    modo,
    linhas,
    valorTotal: valor,
    categoria,
    subcategoria,
    cartao,
    conta,
    portador,
    avisos
  };
}
var brl = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
var dataBr = (d) => format3(parseISO3(d), "dd/MM/yyyy");
function descreverPlano(plano) {
  const l0 = plano.linhas[0];
  const cab = [];
  const titulo = {
    simples: "Lan\xE7amento simples",
    parcelado: `Compra parcelada em ${plano.linhas.length}x`,
    recorrente: `Lan\xE7amento recorrente por ${plano.linhas.length} meses`
  }[plano.modo];
  cab.push(`${titulo} \u2014 ${l0.tipo === "despesa" ? "Despesa" : "Receita"} de ${brl(plano.valorTotal)}`);
  cab.push(
    `Categoria: ${plano.categoria.nome}${plano.subcategoria ? ` \u203A ${plano.subcategoria.nome}` : ""}`
  );
  cab.push(`Forma de pagamento: ${l0.forma_pagamento}`);
  if (plano.cartao) {
    cab.push(
      `Cart\xE3o: ${plano.cartao.nome} (fecha dia ${plano.cartao.dia_fechamento}, vence dia ${plano.cartao.dia_vencimento})`
    );
  }
  if (plano.portador) cab.push(`Portador: ${plano.portador.nome}`);
  if (plano.conta) cab.push(`Conta: ${plano.conta.nome}`);
  if (l0.moeda_original) {
    cab.push(`Moeda: ${l0.moeda_original} ${l0.valor_original} \xD7 cota\xE7\xE3o ${l0.cotacao}`);
  }
  if (l0.tags.length) cab.push(`Tags: ${l0.tags.join(", ")}`);
  const linhas = plano.linhas.map((l) => {
    const partes2 = [`${dataBr(l.data)}`, brl(l.valor), `status ${l.status}`];
    if (l.data_vencimento_fatura) partes2.push(`fatura venc. ${dataBr(l.data_vencimento_fatura)}`);
    if (l.observacao) partes2.push(`"${l.observacao}"`);
    return `  \u2022 ${partes2.join(" \xB7 ")}`;
  });
  const saldo = plano.linhas.filter((l) => l.conta_id && l.status === "pago").reduce((s, l) => s + (l.tipo === "receita" ? l.valor : -l.valor), 0);
  const partes = [...cab, "", "Linhas que ser\xE3o gravadas:", ...linhas];
  if (saldo !== 0 && plano.conta) {
    partes.push("", `Efeito no saldo de "${plano.conta.nome}" agora: ${saldo > 0 ? "+" : ""}${brl(saldo)}`);
  }
  if (plano.avisos.length) partes.push("", "Avisos:", ...plano.avisos.map((a) => `  \u26A0\uFE0F ${a}`));
  return partes.join("\n");
}

// mcp/pocketwise/edicao.ts
var brl2 = (n) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
var arredondar4 = (n) => Math.round(n * 1e4) / 1e4;
function planejarEdicao(atual, pedido, ctx) {
  const mudancas = {};
  const alteracoes = [];
  const avisos = [];
  const nomeCat = (id) => id ? ctx.categorias.find((c) => c.id === id)?.nome ?? "?" : "\u2014";
  const nomeConta = (id) => id ? ctx.contas.find((c) => c.id === id)?.nome ?? "?" : "nenhuma";
  const cartao = atual.cartao_id ? ctx.cartoes.find((c) => c.id === atual.cartao_id) ?? null : null;
  const nomePortador = (id) => id ? cartao?.portadores?.find((p) => p.id === id)?.nome ?? "?" : "nenhum";
  const ehCredito = atual.forma_pagamento === "credito";
  if (pedido.valor != null && pedido.valor_original != null) {
    throw new ErroValidacao('Informe "valor" (em R$) OU "valor_original" (na moeda estrangeira), n\xE3o os dois.');
  }
  if (pedido.valor != null) {
    if (!(pedido.valor > 0)) throw new ErroValidacao("O valor deve ser maior que zero.");
    const novo = arredondar2(pedido.valor);
    if (novo !== atual.valor) {
      mudancas.valor = novo;
      alteracoes.push(`valor: ${brl2(atual.valor)} \u2192 ${brl2(novo)}`);
      if (atual.moeda_original && atual.valor_original) {
        const cot = arredondar4(novo / atual.valor_original);
        mudancas.cotacao = cot;
        alteracoes.push(`cota\xE7\xE3o ${atual.moeda_original}: ${atual.cotacao ?? "?"} \u2192 ${cot} (valor na moeda mantido: ${atual.valor_original})`);
      }
    }
  }
  if (pedido.valor_original != null) {
    if (!atual.moeda_original || !atual.cotacao) {
      throw new ErroValidacao('Este lan\xE7amento \xE9 em R$: use "valor" para ajustar.');
    }
    if (!(pedido.valor_original > 0)) throw new ErroValidacao("O valor na moeda deve ser maior que zero.");
    if (pedido.valor_original !== atual.valor_original) {
      const novoBrl = arredondar2(pedido.valor_original * atual.cotacao);
      mudancas.valor_original = pedido.valor_original;
      mudancas.valor = novoBrl;
      alteracoes.push(
        `valor em ${atual.moeda_original}: ${atual.valor_original} \u2192 ${pedido.valor_original} (em R$: ${brl2(atual.valor)} \u2192 ${brl2(novoBrl)}, cota\xE7\xE3o ${atual.cotacao})`
      );
    }
  }
  if (pedido.status != null) {
    if (!STATUS.includes(pedido.status)) {
      throw new ErroValidacao(`status inv\xE1lido. Use: ${STATUS.join(", ")}.`);
    }
    if (pedido.status !== atual.status) {
      mudancas.status = pedido.status;
      alteracoes.push(`status: ${atual.status} \u2192 ${pedido.status}`);
      if (ehCredito && pedido.status === "pago") {
        avisos.push(
          'Compras no cr\xE9dito normalmente ficam "projetado" e s\xE3o quitadas junto com a fatura (pagamento da fatura no app).'
        );
      }
    }
  }
  if (pedido.data != null) {
    validarData(pedido.data);
    if (pedido.data !== atual.data) {
      mudancas.data = pedido.data;
      alteracoes.push(`data: ${atual.data} \u2192 ${pedido.data}`);
      if (ehCredito && atual.cartao_id) {
        if (!cartao) throw new ErroValidacao("Cart\xE3o deste lan\xE7amento n\xE3o encontrado; ajuste a data pelo app.");
        const base = calcularDataVencimentoFatura(pedido.data, cartao);
        const deslocamento = atual.parcela_atual && atual.parcela_atual > 1 ? atual.parcela_atual - 1 : 0;
        const venc = deslocamento > 0 ? format4(addMonths3(parseISO4(base), deslocamento), "yyyy-MM-dd") : base;
        if (venc !== atual.data_vencimento_fatura) {
          mudancas.data_vencimento_fatura = venc;
          alteracoes.push(`fatura (vencimento): ${atual.data_vencimento_fatura ?? "\u2014"} \u2192 ${venc}`);
        }
      }
    }
  }
  if (pedido.observacao != null) {
    const nova = pedido.observacao.trim() || null;
    if (nova !== (atual.observacao ?? null)) {
      mudancas.observacao = nova;
      alteracoes.push(`descri\xE7\xE3o: "${atual.observacao ?? ""}" \u2192 "${nova ?? ""}"`);
    }
  }
  if (pedido.categoria != null || pedido.subcategoria != null) {
    let categoriaId;
    let subcategoriaId;
    if (pedido.categoria != null) {
      const r = resolverCategoria(
        { tipo: atual.tipo, categoria: pedido.categoria, subcategoria: pedido.subcategoria },
        ctx
      );
      categoriaId = r.categoria.id;
      subcategoriaId = r.subcategoria?.id ?? null;
    } else {
      if (!atual.categoria_id) throw new ErroValidacao("Informe tamb\xE9m a categoria.");
      const filhas = ctx.categorias.filter((c) => c.categoria_pai_id === atual.categoria_id);
      if (filhas.length === 0) {
        throw new ErroValidacao(`A categoria "${nomeCat(atual.categoria_id)}" n\xE3o tem subcategorias.`);
      }
      categoriaId = atual.categoria_id;
      subcategoriaId = resolver(filhas, pedido.subcategoria, `Subcategoria de "${nomeCat(atual.categoria_id)}"`).id;
    }
    if (categoriaId !== atual.categoria_id || subcategoriaId !== atual.subcategoria_id) {
      mudancas.categoria_id = categoriaId;
      mudancas.subcategoria_id = subcategoriaId;
      const rotulo = (c, s) => [nomeCat(c), s ? nomeCat(s) : null].filter(Boolean).join(" \u203A ");
      alteracoes.push(`categoria: ${rotulo(atual.categoria_id, atual.subcategoria_id)} \u2192 ${rotulo(categoriaId, subcategoriaId)}`);
    }
  }
  if (pedido.conta != null) {
    if (ehCredito) {
      throw new ErroValidacao("Compras no cr\xE9dito n\xE3o t\xEAm conta: a conta \xE9 escolhida ao pagar a fatura.");
    }
    const conta = resolver(
      ctx.contas.filter((c) => c.ativo),
      pedido.conta,
      "Conta banc\xE1ria ativa"
    );
    if (conta.id !== atual.conta_id) {
      mudancas.conta_id = conta.id;
      alteracoes.push(`conta: ${nomeConta(atual.conta_id)} \u2192 ${conta.nome}`);
    }
  }
  if (pedido.portador != null) {
    if (!ehCredito || !cartao) throw new ErroValidacao("Portador s\xF3 se aplica a compras no cart\xE3o de cr\xE9dito.");
    const portadores = cartao.portadores ?? [];
    if (portadores.length === 0) throw new ErroValidacao(`O cart\xE3o "${cartao.nome}" n\xE3o tem portadores cadastrados.`);
    const p = resolver(portadores, pedido.portador, `Portador do cart\xE3o "${cartao.nome}"`);
    if (p.id !== atual.portador_id) {
      mudancas.portador_id = p.id;
      alteracoes.push(`portador: ${nomePortador(atual.portador_id)} \u2192 ${p.nome}`);
    }
  }
  if (pedido.tags != null) {
    const novas = [...new Set(pedido.tags.map((t) => t.trim()).filter(Boolean))];
    const atuais = atual.tags ?? [];
    if (novas.join("\0") !== atuais.join("\0")) {
      mudancas.tags = novas;
      alteracoes.push(`tags: [${atuais.join(", ")}] \u2192 [${novas.join(", ")}]`);
    }
  }
  if (alteracoes.length === 0) {
    throw new ErroValidacao("Nada a alterar: os valores informados s\xE3o iguais aos atuais.");
  }
  const sinal = atual.tipo === "receita" ? 1 : -1;
  const antesConta = atual.status === "pago" && atual.conta_id ? atual.conta_id : null;
  const depoisStatus = mudancas.status ?? atual.status;
  const depoisContaId = mudancas.conta_id !== void 0 ? mudancas.conta_id : atual.conta_id;
  const depoisConta = depoisStatus === "pago" && depoisContaId ? depoisContaId : null;
  const depoisValor = mudancas.valor ?? atual.valor;
  const efeitos = /* @__PURE__ */ new Map();
  if (antesConta) efeitos.set(antesConta, (efeitos.get(antesConta) ?? 0) - sinal * atual.valor);
  if (depoisConta) efeitos.set(depoisConta, (efeitos.get(depoisConta) ?? 0) + sinal * depoisValor);
  for (const [contaId, delta] of efeitos) {
    const d = arredondar2(delta);
    if (d !== 0) {
      avisos.push(`Saldo da conta ${nomeConta(contaId)}: ${d > 0 ? "+" : "\u2212"}${brl2(Math.abs(d))} (ajustado automaticamente).`);
    }
  }
  if (atual.grupo_parcelas_id) {
    const qual = atual.parcela_total ? `parcela ${atual.parcela_atual}/${atual.parcela_total}` : "este m\xEAs da recorr\xEAncia";
    avisos.push(`S\xF3 este lan\xE7amento (${qual}) ser\xE1 alterado; os demais do grupo continuam iguais.`);
  }
  return { mudancas, alteracoes, avisos };
}
function descreverEdicao(plano) {
  const linhas = ["Altera\xE7\xF5es:", ...plano.alteracoes.map((a) => `  \u2022 ${a}`)];
  if (plano.avisos.length) linhas.push("", ...plano.avisos.map((a) => `\u26A0\uFE0F ${a}`));
  return linhas.join("\n");
}

// mcp/pocketwise/relatorios.ts
import { addMonths as addMonths5, format as format8, parseISO as parseISO6, startOfMonth as startOfMonth4 } from "date-fns";
import { ptBR as ptBR2 } from "date-fns/locale";

// src/lib/budgetCalculations.ts
import {
  startOfMonth as startOfMonth3,
  endOfMonth as endOfMonth2,
  parseISO as parseISO5,
  differenceInDays,
  format as format7
} from "date-fns";

// src/lib/financialCalculations.ts
import { startOfMonth as startOfMonth2, endOfMonth, subMonths, format as format6, isBefore, addMonths as addMonths4 } from "date-fns";

// src/utils/date.ts
import { format as format5, isValid as isValid2 } from "date-fns";
import { ptBR } from "date-fns/locale";

// src/lib/budgetCalculations.ts
function getMesEnvelope(lancamento) {
  if (lancamento.parcela_total && lancamento.parcela_total > 1 && lancamento.data_vencimento_fatura) {
    return lancamento.data_vencimento_fatura.substring(0, 7);
  }
  return lancamento.data.substring(0, 7);
}
function calcularGastoPorCategoria(lancamentos, categoriaId, mesReferencia) {
  const anoMes = mesReferencia.substring(0, 7);
  const total = lancamentos.filter((l) => {
    const lancamentoMes = getMesEnvelope(l);
    const statusValido = l.status === "pago" || l.status === "projetado";
    return l.tipo === "despesa" && l.categoria_id === categoriaId && lancamentoMes === anoMes && statusValido;
  }).reduce((sum, l) => sum + l.valor, 0);
  return Math.round(total * 100) / 100;
}
function gerarEnvelopesDigitais(categoriasBudget, lancamentos, categorias, mesReferencia) {
  const anoMes = mesReferencia.substring(0, 7);
  const categoriasBudgetDespesa = categoriasBudget.filter((catBudget) => {
    const categoria = categorias.find((c) => c.id === catBudget.categoria_id);
    return categoria?.tipo === "despesa";
  });
  return categoriasBudgetDespesa.map((catBudget) => {
    const categoria = categorias.find((c) => c.id === catBudget.categoria_id);
    const valorGasto = calcularGastoPorCategoria(lancamentos, catBudget.categoria_id, mesReferencia);
    const valorDisponivel = Math.round((catBudget.valor_orcado - valorGasto) * 100) / 100;
    const percentualUsado = catBudget.valor_orcado > 0 ? Math.round(valorGasto / catBudget.valor_orcado * 1e4) / 100 : 0;
    let status = "saudavel";
    if (percentualUsado > 100) status = "critico";
    else if (percentualUsado >= 80) status = "atencao";
    const ultimasTransacoes = lancamentos.filter((l) => {
      const mesTx = getMesEnvelope(l);
      return l.categoria_id === catBudget.categoria_id && l.tipo === "despesa" && mesTx === anoMes;
    }).sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime()).slice(0, 3);
    return {
      id: catBudget.id,
      // ID da CategoriaBudget para permitir edição
      categoria,
      valor_orcado: catBudget.valor_orcado,
      valor_gasto: valorGasto,
      valor_disponivel: valorDisponivel,
      percentual_usado: percentualUsado,
      status,
      prioridade: catBudget.prioridade,
      ultimas_transacoes: ultimasTransacoes
    };
  });
}

// mcp/pocketwise/relatorios.ts
var r2 = (n) => Math.round(n * 100) / 100;
var brl3 = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
var pct = (parte, todo) => todo > 0 ? `${Math.round(parte / todo * 1e3) / 10}%` : "\u2014";
var dataBr2 = (d) => format8(parseISO6(d), "dd/MM/yyyy");
var nomeMes = (anoMes) => format8(parseISO6(`${anoMes}-01`), "MMMM 'de' yyyy", { locale: ptBR2 });
var efetivado = (l) => l.status === "pago" || l.status === "projetado";
function mesesAte(ultimo, quantidade) {
  const base = parseISO6(`${ultimo}-01`);
  return Array.from({ length: quantidade }, (_, i) => format8(addMonths5(base, i - quantidade + 1), "yyyy-MM"));
}
function limitesMeses(primeiro, ultimo) {
  const fim = format8(addMonths5(parseISO6(`${ultimo}-01`), 1), "yyyy-MM-dd");
  const fimReal = format8(new Date(parseISO6(fim).getTime() - 864e5), "yyyy-MM-dd");
  return { inicio: `${primeiro}-01`, fim: fimReal };
}
function nomes(ctx) {
  const cat = new Map(ctx.categorias.map((c) => [c.id, c.nome]));
  const cartao = new Map(ctx.cartoes.map((c) => [c.id, c]));
  const conta = new Map(ctx.contas.map((c) => [c.id, c.nome]));
  return { cat, cartao, conta };
}
function somarPor(itens, chave) {
  const m = /* @__PURE__ */ new Map();
  for (const l of itens) m.set(chave(l), r2((m.get(chave(l)) ?? 0) + l.valor));
  return m;
}
var ordenar = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]);
function descreverItem(l, ctx) {
  const n = nomes(ctx);
  const partes = [dataBr2(l.data), brl3(l.valor), n.cat.get(l.categoria_id ?? "") ?? "Sem categoria"];
  if (l.observacao) partes.push(`"${l.observacao}"`);
  if (l.cartao_id) partes.push(`cart\xE3o ${n.cartao.get(l.cartao_id)?.nome ?? "?"}`);
  return partes.join(" \xB7 ");
}
function resumoMes(lancamentos, ctx, anoMes) {
  const n = nomes(ctx);
  const doMes = lancamentos.filter((l) => getMesEnvelope(l) === anoMes);
  const ok = doMes.filter(efetivado);
  const despesas = ok.filter((l) => l.tipo === "despesa");
  const receitas = ok.filter((l) => l.tipo === "receita");
  const totalD = r2(despesas.reduce((s, l) => s + l.valor, 0));
  const totalR = r2(receitas.reduce((s, l) => s + l.valor, 0));
  const porCat = somarPor(despesas, (l) => l.categoria_id ?? "");
  const despesasPorCategoria = ordenar(porCat).map(([catId, total]) => {
    const subs = somarPor(
      despesas.filter((l) => (l.categoria_id ?? "") === catId),
      (l) => l.subcategoria_id ? n.cat.get(l.subcategoria_id) ?? "?" : "(sem subcategoria)"
    );
    return { categoria: n.cat.get(catId) ?? "Sem categoria", total, subcategorias: ordenar(subs) };
  });
  const credito = despesas.filter((l) => l.forma_pagamento === "credito" && l.cartao_id);
  const porCartao = ordenar(somarPor(credito, (l) => l.cartao_id)).map(([id, total]) => {
    const cartao = n.cartao.get(id);
    const portadores = new Map((cartao?.portadores ?? []).map((p) => [p.id, p.nome]));
    const porPortador = ordenar(
      somarPor(
        credito.filter((l) => l.cartao_id === id),
        (l) => l.portador_id ? portadores.get(l.portador_id) ?? "?" : "(n\xE3o informado)"
      )
    );
    return { cartao: cartao?.nome ?? "?", total, porPortador };
  });
  const porTag = /* @__PURE__ */ new Map();
  for (const l of despesas) for (const t of l.tags ?? []) porTag.set(t, r2((porTag.get(t) ?? 0) + l.valor));
  return {
    anoMes,
    receitas: totalR,
    despesas: totalD,
    saldo: r2(totalR - totalD),
    despesasPorCategoria,
    receitasPorCategoria: ordenar(somarPor(receitas, (l) => n.cat.get(l.categoria_id ?? "") ?? "Sem categoria")),
    porFormaPagamento: ordenar(somarPor(despesas, (l) => l.forma_pagamento)),
    porCartao,
    porTag: ordenar(porTag),
    maioresDespesas: [...despesas].sort((a, b) => b.valor - a.valor).slice(0, 10),
    pendentes: doMes.filter((l) => l.status === "pendente").sort((a, b) => a.data.localeCompare(b.data)),
    quantidade: doMes.length
  };
}
function formatarResumoMes(r, ctx) {
  const linhas = [
    `Resumo de ${nomeMes(r.anoMes)} (${r.quantidade} lan\xE7amentos)`,
    `Receitas: ${brl3(r.receitas)} \xB7 Despesas: ${brl3(r.despesas)} \xB7 Saldo do m\xEAs: ${brl3(r.saldo)}` + (r.receitas > 0 ? ` (taxa de poupan\xE7a ${pct(r.saldo, r.receitas)})` : ""),
    "",
    "Despesas por categoria:"
  ];
  for (const c of r.despesasPorCategoria) {
    linhas.push(`  - ${c.categoria}: ${brl3(c.total)} (${pct(c.total, r.despesas)})`);
    if (c.subcategorias.length > 1 || c.subcategorias[0] && c.subcategorias[0][0] !== "(sem subcategoria)") {
      for (const [sub, v] of c.subcategorias) linhas.push(`      \xB7 ${sub}: ${brl3(v)}`);
    }
  }
  if (r.receitasPorCategoria.length) {
    linhas.push("", "Receitas por categoria:", ...r.receitasPorCategoria.map(([c, v]) => `  - ${c}: ${brl3(v)}`));
  }
  linhas.push("", "Despesas por forma de pagamento:", ...r.porFormaPagamento.map(([f, v]) => `  - ${f}: ${brl3(v)}`));
  if (r.porCartao.length) {
    linhas.push("", "Despesas por cart\xE3o:");
    for (const c of r.porCartao) {
      linhas.push(`  - ${c.cartao}: ${brl3(c.total)}`);
      if (c.porPortador.length > 1) for (const [p, v] of c.porPortador) linhas.push(`      \xB7 ${p}: ${brl3(v)}`);
    }
  }
  if (r.porTag.length) linhas.push("", "Por tag:", ...r.porTag.map(([t, v]) => `  - ${t}: ${brl3(v)}`));
  if (r.maioresDespesas.length) {
    linhas.push("", "Maiores despesas:", ...r.maioresDespesas.map((l) => `  - ${descreverItem(l, ctx)}`));
  }
  if (r.pendentes.length) {
    linhas.push("", "Pendentes no m\xEAs (ainda n\xE3o efetivados):");
    linhas.push(...r.pendentes.map((l) => `  - [${l.tipo}] ${descreverItem(l, ctx)}`));
  }
  linhas.push(
    "",
    "Crit\xE9rio (igual aos envelopes do app): status pago/projetado; parcelas contam no m\xEAs do vencimento da fatura."
  );
  return linhas.join("\n");
}
function evolucaoMensal(lancamentos, ctx, meses) {
  const n = nomes(ctx);
  const ok = lancamentos.filter(efetivado);
  const porMes = meses.map((anoMes) => {
    const doMes = ok.filter((l) => getMesEnvelope(l) === anoMes);
    const receitas = r2(doMes.filter((l) => l.tipo === "receita").reduce((s, l) => s + l.valor, 0));
    const despesas2 = r2(doMes.filter((l) => l.tipo === "despesa").reduce((s, l) => s + l.valor, 0));
    return { anoMes, receitas, despesas: despesas2, saldo: r2(receitas - despesas2) };
  });
  const despesas = ok.filter((l) => l.tipo === "despesa" && meses.includes(getMesEnvelope(l)));
  const totaisCat = ordenar(somarPor(despesas, (l) => l.categoria_id ?? ""));
  const categorias = totaisCat.slice(0, 10).map(([catId, total]) => ({
    categoria: n.cat.get(catId) ?? "Sem categoria",
    porMes: meses.map(
      (m) => r2(despesas.filter((l) => (l.categoria_id ?? "") === catId && getMesEnvelope(l) === m).reduce((s, l) => s + l.valor, 0))
    ),
    media: r2(total / meses.length)
  }));
  return {
    meses: porMes,
    categorias,
    mediaDespesas: r2(porMes.reduce((s, m) => s + m.despesas, 0) / meses.length),
    mediaReceitas: r2(porMes.reduce((s, m) => s + m.receitas, 0) / meses.length)
  };
}
function formatarEvolucao(e) {
  const linhas = [
    `Evolu\xE7\xE3o dos \xFAltimos ${e.meses.length} meses`,
    `M\xE9dia mensal: receitas ${brl3(e.mediaReceitas)} \xB7 despesas ${brl3(e.mediaDespesas)}`,
    "",
    "M\xEAs a m\xEAs:",
    ...e.meses.map((m) => `  - ${m.anoMes}: receitas ${brl3(m.receitas)} \xB7 despesas ${brl3(m.despesas)} \xB7 saldo ${brl3(m.saldo)}`),
    "",
    `Principais categorias de despesa (valores por m\xEAs: ${e.meses.map((m) => m.anoMes).join(", ")}):`,
    ...e.categorias.map((c) => `  - ${c.categoria} (m\xE9dia ${brl3(c.media)}): ${c.porMes.map(brl3).join(" | ")}`),
    "",
    "Obs.: o m\xEAs atual pode estar incompleto."
  ];
  return linhas.join("\n");
}
function faturasCartoes(abertos, cartoes, hoje, mesesFuturos = 12) {
  return cartoes.filter((c) => c.ativo).map((cartao) => {
    const doCartao = abertos.filter((l) => l.cartao_id === cartao.id && l.status !== "pago");
    const atual = format8(calcularFaturaAtual(cartao, hoje), "yyyy-MM");
    const limiteMes = format8(addMonths5(startOfMonth4(hoje), mesesFuturos), "yyyy-MM");
    const porMes = /* @__PURE__ */ new Map();
    for (const l of doCartao) {
      const mes = format8(getMesFaturaLancamento(l, cartao), "yyyy-MM");
      if (mes > limiteMes) continue;
      const atualMes = porMes.get(mes) ?? { total: 0, itens: 0 };
      porMes.set(mes, { total: r2(atualMes.total + valorAssinadoFatura(l)), itens: atualMes.itens + 1 });
    }
    const faturas = [...porMes.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([anoMes, v]) => ({
      anoMes,
      total: v.total,
      itens: v.itens,
      atual: anoMes === atual,
      fechada: isFaturaFechada(parseISO6(`${anoMes}-01`), cartao, hoje)
    }));
    const limiteUsado = r2(
      doCartao.filter((l) => consomeLimiteCartao(l, hoje)).reduce((s, l) => s + valorAssinadoFatura(l), 0)
    );
    return { cartao, limite: cartao.limite ?? null, limiteUsado, faturaAtual: atual, faturas };
  });
}
function formatarFaturas(fs) {
  if (fs.length === 0) return "Nenhum cart\xE3o de cr\xE9dito ativo.";
  const linhas = [];
  for (const f of fs) {
    linhas.push(
      `${f.cartao.nome} (fecha dia ${f.cartao.dia_fechamento}, vence dia ${f.cartao.dia_vencimento})`,
      f.limite ? `  Limite: ${brl3(f.limite)} \xB7 usado ${brl3(f.limiteUsado)} (${pct(f.limiteUsado, f.limite)}) \xB7 dispon\xEDvel ${brl3(r2(f.limite - f.limiteUsado))}` : `  Limite comprometido: ${brl3(f.limiteUsado)} (limite n\xE3o cadastrado)`
    );
    if (f.faturas.length === 0) linhas.push("  Nenhuma fatura em aberto.");
    for (const ft of f.faturas) {
      const rotulo = ft.anoMes < f.faturaAtual ? "ANTERIOR, em aberto" : ft.atual ? "atual" : ft.fechada ? "fechada" : "futura";
      linhas.push(`  - vence em ${ft.anoMes}: ${brl3(ft.total)} (${ft.itens} itens, ${rotulo})`);
    }
    linhas.push("");
  }
  linhas.push("Valores das faturas consideram s\xF3 itens ainda n\xE3o pagos; estornos/cr\xE9ditos abatem o total.");
  return linhas.join("\n");
}
function formatarPatrimonio(contas, caixinhas, hoje) {
  const ativas = contas.filter((c) => c.ativo);
  const totalContas = r2(ativas.reduce((s, c) => s + (c.saldo_atual ?? 0), 0));
  const caix = caixinhas.filter((c) => c.status !== "concluida");
  const totalCaix = r2(caix.reduce((s, c) => s + (c.valor_mercado ?? c.saldo_atual), 0));
  const linhas = [
    `Contas banc\xE1rias (total ${brl3(totalContas)}):`,
    ...ativas.length ? ativas.map((c) => `  - ${c.nome}${c.tipo ? ` (${c.tipo})` : ""}: ${brl3(c.saldo_atual ?? 0)}`) : ["  (nenhuma)"],
    "",
    `Caixinhas, objetivos e investimentos (total ${brl3(totalCaix)}):`
  ];
  if (caix.length === 0) linhas.push("  (nenhuma)");
  for (const c of caix) {
    const valor = c.valor_mercado ?? c.saldo_atual;
    let extra = "";
    if (c.meta_valor) {
      extra = ` \xB7 meta ${brl3(c.meta_valor)} (${pct(valor, c.meta_valor)})`;
      if (c.prazo_data) {
        const mesesRest = Math.max(
          0,
          (parseISO6(c.prazo_data).getFullYear() - parseISO6(hoje).getFullYear()) * 12 + parseISO6(c.prazo_data).getMonth() - parseISO6(hoje).getMonth()
        );
        const falta = Math.max(0, c.meta_valor - valor);
        extra += ` \xB7 prazo ${dataBr2(c.prazo_data)}`;
        if (falta > 0) extra += mesesRest > 0 ? ` \xB7 faltam ${brl3(falta)} (~${brl3(r2(falta / mesesRest))}/m\xEAs)` : ` \xB7 faltam ${brl3(falta)} (prazo vencido)`;
      }
    }
    linhas.push(`  - ${c.nome} [${c.tipo}${c.status !== "ativa" ? `, ${c.status}` : ""}]: ${brl3(valor)}${extra}`);
  }
  linhas.push("", `Total (contas + caixinhas): ${brl3(r2(totalContas + totalCaix))}`);
  return linhas.join("\n");
}
function formatarAssinaturas(assinaturas, ctx) {
  const n = nomes(ctx);
  const ativas = assinaturas.filter((a) => a.ativa);
  if (ativas.length === 0) return "Nenhuma assinatura ativa.";
  const mensal = (a) => a.frequencia === "anual" ? a.valor / 12 : a.valor;
  const total = r2(ativas.reduce((s, a) => s + mensal(a), 0));
  return [
    `Assinaturas ativas: ${ativas.length} \xB7 custo mensal equivalente ${brl3(total)} \xB7 anual ${brl3(r2(total * 12))}`,
    ...[...ativas].sort((a, b) => mensal(b) - mensal(a)).map(
      (a) => `  - ${a.nome}: ${brl3(a.valor)}/${a.frequencia === "anual" ? "ano" : "m\xEAs"} \xB7 dia ${a.dia_cobranca} \xB7 ${n.cat.get(a.categoria_id) ?? "Sem categoria"}` + (a.cartao_id ? ` \xB7 cart\xE3o ${n.cartao.get(a.cartao_id)?.nome ?? "?"}` : "")
    )
  ].join("\n");
}
function formatarOrcamento(orcamento, categoriasBudget, lancamentos, categorias, anoMes) {
  if (!orcamento) return `N\xE3o h\xE1 or\xE7amento cadastrado para ${nomeMes(anoMes)}.`;
  const envelopes = gerarEnvelopesDigitais(
    categoriasBudget,
    lancamentos,
    categorias,
    `${anoMes}-01`
  ).sort((a, b) => b.percentual_usado - a.percentual_usado);
  const orcado = r2(envelopes.reduce((s, e) => s + e.valor_orcado, 0));
  const gasto = r2(envelopes.reduce((s, e) => s + e.valor_gasto, 0));
  const rotulo = { saudavel: "ok", atencao: "ATEN\xC7\xC3O", critico: "ESTOURADO" };
  return [
    `Or\xE7amento de ${nomeMes(anoMes)} (${orcamento.status}) \xB7 meta de poupan\xE7a ${brl3(orcamento.meta_poupanca)}`,
    `Total or\xE7ado ${brl3(orcado)} \xB7 gasto ${brl3(gasto)} (${pct(gasto, orcado)}) \xB7 dispon\xEDvel ${brl3(r2(orcado - gasto))}`,
    "",
    "Envelopes (do mais usado ao menos usado):",
    ...envelopes.map(
      (e) => `  - ${e.categoria.nome}: gasto ${brl3(e.valor_gasto)} de ${brl3(e.valor_orcado)} (${e.percentual_usado}%) \xB7 dispon\xEDvel ${brl3(e.valor_disponivel)} \xB7 ${rotulo[e.status] ?? e.status} \xB7 prioridade ${e.prioridade}`
    )
  ].join("\n");
}

// mcp/pocketwise/ferramentas.ts
var INSTRUCOES_SERVIDOR = "Ferramentas do PocketWise: finan\xE7as da fam\xEDlia ativa do usu\xE1rio (pt-BR, valores em R$). Para an\xE1lises e conselhos, consulte os dados antes de opinar (pocketwise_resumo_mes, pocketwise_evolucao_mensal, pocketwise_faturas_cartoes, pocketwise_patrimonio, pocketwise_assinaturas, pocketwise_orcamento_mes) e baseie-se nos n\xFAmeros. Antes de lan\xE7ar, use pocketwise_contexto para conhecer categorias, cart\xF5es (com portadores) e contas. pocketwise_criar_lancamento funciona em duas etapas: primeiro chame SEM confirmar para obter a pr\xE9via, mostre-a ao usu\xE1rio e s\xF3 ent\xE3o chame com confirmar=true. Nunca confirme poss\xEDveis duplicados sem o usu\xE1rio pedir. Para ajustar um lan\xE7amento (ex.: valor real ao marcar como pago), ache o id com pocketwise_buscar_lancamentos e use pocketwise_editar_lancamento, tamb\xE9m em duas etapas (pr\xE9via \u2192 confirmar=true). Excluir lan\xE7amentos n\xE3o \xE9 poss\xEDvel por aqui: oriente o usu\xE1rio a fazer no app. Se faltar informa\xE7\xE3o (forma de pagamento, cart\xE3o, conta, categoria), pergunte em vez de supor.";
var texto = (t) => ({ content: [{ type: "text", text: t }] });
var erro = (t) => ({ content: [{ type: "text", text: t }], isError: true });
async function executar(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ErroValidacao) return erro(`N\xE3o foi poss\xEDvel concluir: ${e.message}`);
    console.error("[pocketwise-mcp]", e);
    return erro(e instanceof Error ? e.message : String(e));
  }
}
var LEITURA = { readOnlyHint: true, openWorldHint: false };
var mesSchema = z.string().regex(/^\d{4}-\d{2}$/, "Use AAAA-MM").optional().describe("M\xEAs no formato AAAA-MM (padr\xE3o: m\xEAs atual)");
function registrarFerramentas(server, obterSessao) {
  server.registerTool(
    "pocketwise_contexto",
    {
      title: "Contexto da fam\xEDlia",
      description: "Lista a fam\xEDlia ativa, as categorias (com subcategorias) por tipo, os cart\xF5es de cr\xE9dito ativos (dia de fechamento/vencimento e portadores) e as contas banc\xE1rias ativas. Use antes de lan\xE7ar.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    () => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const arvore = (tipo) => ctx.categorias.filter((c) => c.tipo === tipo && !c.categoria_pai_id).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((c) => {
        const subs = ctx.categorias.filter((s) => s.categoria_pai_id === c.id).map((s) => s.nome).sort((a, b) => a.localeCompare(b, "pt-BR"));
        return `  - ${c.nome}${subs.length ? ` (subcategorias: ${subs.join(", ")})` : ""}`;
      });
      const cartoes = ctx.cartoes.filter((c) => c.ativo).map((c) => {
        const ports = (c.portadores ?? []).map((p) => p.nome);
        return `  - ${c.nome}: fecha dia ${c.dia_fechamento}, vence dia ${c.dia_vencimento}${ports.length ? `; portadores: ${ports.join(", ")}` : ""}`;
      });
      const contas = ctx.contas.filter((c) => c.ativo).map((c) => `  - ${c.nome}`);
      return texto(
        [
          `Fam\xEDlia ativa: ${fam.nome}`,
          `Hoje (Bras\xEDlia): ${hojeBrasil()}`,
          "",
          "Categorias de DESPESA:",
          ...arvore("despesa"),
          "",
          "Categorias de RECEITA:",
          ...arvore("receita"),
          "",
          "Cart\xF5es de cr\xE9dito ativos:",
          ...cartoes.length ? cartoes : ["  (nenhum)"],
          "",
          "Contas banc\xE1rias ativas:",
          ...contas.length ? contas : ["  (nenhuma)"],
          "",
          `Formas de pagamento: ${FORMAS_PAGAMENTO.join(", ")}. Conta obrigat\xF3ria em d\xE9bito, PIX e transfer\xEAncia; cr\xE9dito exige cart\xE3o.`
        ].join("\n")
      );
    })
  );
  server.registerTool(
    "pocketwise_buscar_lancamentos",
    {
      title: "Buscar lan\xE7amentos",
      description: "Busca lan\xE7amentos da fam\xEDlia ativa por per\xEDodo e filtros opcionais (categoria, cart\xE3o, texto na observa\xE7\xE3o, tag). Padr\xE3o: \xFAltimos 30 dias.",
      inputSchema: {
        data_inicio: z.string().optional().describe("AAAA-MM-DD (padr\xE3o: 30 dias atr\xE1s)"),
        data_fim: z.string().optional().describe("AAAA-MM-DD (padr\xE3o: hoje + 1 ano, para incluir futuros)"),
        tipo: z.enum(["despesa", "receita"]).optional(),
        categoria: z.string().optional().describe("Nome ou id da categoria"),
        cartao: z.string().optional().describe("Nome ou id do cart\xE3o"),
        texto: z.string().optional().describe("Trecho da observa\xE7\xE3o"),
        tag: z.string().optional(),
        limite: z.number().int().min(1).max(200).optional().describe("M\xE1ximo de resultados (padr\xE3o 50)")
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    (args) => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const hoje = hojeBrasil();
      const inicio = args.data_inicio ?? format9(subDays(/* @__PURE__ */ new Date(`${hoje}T00:00:00`), 30), "yyyy-MM-dd");
      const fim = args.data_fim ?? `${Number(hoje.slice(0, 4)) + 1}${hoje.slice(4)}`;
      let q = sessao.sb.from("lancamentos").select("*").eq("family_id", fam.familyId).gte("data", inicio).lte("data", fim).order("data", { ascending: false }).limit(args.limite ?? 50);
      if (args.tipo) q = q.eq("tipo", args.tipo);
      if (args.categoria) {
        const cat = resolver(ctx.categorias, args.categoria, "Categoria");
        q = cat.categoria_pai_id ? q.eq("subcategoria_id", cat.id) : q.eq("categoria_id", cat.id);
      }
      if (args.cartao) q = q.eq("cartao_id", resolver(ctx.cartoes, args.cartao, "Cart\xE3o").id);
      if (args.texto) q = q.ilike("observacao", `%${args.texto}%`);
      if (args.tag) q = q.contains("tags", [args.tag]);
      const { data, error } = await q;
      if (error) throw new Error(`Erro ao buscar lan\xE7amentos: ${error.message}`);
      const linhas = data ?? [];
      if (linhas.length === 0) return texto(`Nenhum lan\xE7amento entre ${inicio} e ${fim} com esses filtros.`);
      const nomeCat = new Map(ctx.categorias.map((c) => [c.id, c.nome]));
      const nomeCartao = new Map(ctx.cartoes.map((c) => [c.id, c.nome]));
      const nomeConta = new Map(ctx.contas.map((c) => [c.id, c.nome]));
      const out = linhas.map((l) => {
        const cat = [nomeCat.get(l.categoria_id ?? ""), l.subcategoria_id ? nomeCat.get(l.subcategoria_id) : null].filter(Boolean).join(" \u203A ");
        const onde = l.cartao_id ? `cart\xE3o ${nomeCartao.get(l.cartao_id) ?? "?"}` : l.conta_id ? `conta ${nomeConta.get(l.conta_id) ?? "?"}` : null;
        return [
          `\u2022 [${l.tipo}] ${descreverLancamento(l)}`,
          `    ${[cat, onde, `status ${l.status}`, l.tags?.length ? `tags: ${l.tags.join(", ")}` : null, `id ${l.id}`].filter(Boolean).join(" \xB7 ")}`
        ].join("\n");
      });
      return texto(`${linhas.length} lan\xE7amento(s) de ${inicio} a ${fim} (fam\xEDlia ${fam.nome}):
${out.join("\n")}`);
    })
  );
  server.registerTool(
    "pocketwise_criar_lancamento",
    {
      title: "Criar lan\xE7amento",
      description: 'Cria um lan\xE7amento na fam\xEDlia ativa seguindo as regras do app. DUAS ETAPAS: sem confirmar=true s\xF3 devolve a pr\xE9via (nada \xE9 gravado); mostre ao usu\xE1rio e chame de novo com confirmar=true. Regras: cr\xE9dito exige cart\xE3o (portador opcional, deve ser do cart\xE3o) e n\xE3o aceita conta; d\xE9bito/PIX/transfer\xEAncia exigem conta; parcelas (2\u201324) s\xF3 no cr\xE9dito, divididas igualmente, todas "projetado", fatura avan\xE7a 1 m\xEAs por parcela; recorr\xEAncia (2\u201324 meses) cria 1 lan\xE7amento por m\xEAs com status pela data; status padr\xE3o: cr\xE9dito=projetado, demais = pago at\xE9 hoje / pendente se futuro. Saldo das contas \xE9 atualizado pelo banco para lan\xE7amentos "pago" com conta.',
      inputSchema: {
        tipo: z.enum(["despesa", "receita"]),
        valor: z.number().positive().optional().describe("Valor TOTAL em R$ (na compra parcelada, o total da compra). Omita se usar moeda."),
        data: z.string().describe("Data da compra/transa\xE7\xE3o AAAA-MM-DD"),
        categoria: z.string().describe("Nome ou id da categoria principal (ou de uma subcategoria)"),
        subcategoria: z.string().optional(),
        forma_pagamento: z.enum(FORMAS_PAGAMENTO),
        cartao: z.string().optional().describe("Nome ou id do cart\xE3o (obrigat\xF3rio no cr\xE9dito)"),
        portador: z.string().optional().describe("Quem usou o cart\xE3o (titular ou adicional)"),
        conta: z.string().optional().describe("Nome ou id da conta (obrigat\xF3rio em d\xE9bito/PIX/transfer\xEAncia; proibido no cr\xE9dito)"),
        status: z.enum(STATUS).optional().describe("Omita para usar a regra autom\xE1tica do app"),
        parcelas: z.number().int().min(1).max(MAX_PARCELAS).optional(),
        recorrente_meses: z.number().int().min(1).max(MAX_MESES_RECORRENCIA).optional(),
        moeda: z.object({
          codigo: z.string().describe("EUR, USD, GBP, ARS, CLP, CAD, CHF, JPY"),
          valor_original: z.number().positive(),
          cotacao: z.number().positive().describe("R$ por 1 unidade da moeda")
        }).optional(),
        tags: z.array(z.string()).optional(),
        observacao: z.string().optional().describe('Descri\xE7\xE3o do lan\xE7amento (ex.: "Mercado Extra")'),
        confirmar: z.boolean().optional().describe("true = grava. Omitido/false = s\xF3 pr\xE9via."),
        ignorar_duplicados: z.boolean().optional().describe("true = grava mesmo havendo lan\xE7amento parecido (use s\xF3 se o usu\xE1rio confirmar)")
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    (args) => executar(async () => {
      const { confirmar, ignorar_duplicados, ...resto } = args;
      const pedido = resto;
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const plano = planejarLancamento(pedido, ctx);
      const previa = descreverPlano(plano);
      const l0 = plano.linhas[0];
      const { data: candidatos, error: errDup } = await sessao.sb.from("lancamentos").select("*").eq("family_id", fam.familyId).eq("tipo", l0.tipo).eq("data", pedido.data).eq("categoria_id", l0.categoria_id);
      if (errDup) throw new Error(`Erro ao checar duplicados: ${errDup.message}`);
      const duplicados = encontrarLancamentosParecidos(candidatos ?? [], {
        tipo: l0.tipo,
        data: pedido.data,
        valor: plano.valorTotal,
        categoria_id: l0.categoria_id
      });
      const textoDup = duplicados.length ? `

\u26A0\uFE0F Poss\xEDvel duplicado \u2014 j\xE1 existe(m) ${duplicados.length} lan\xE7amento(s) com mesma data, valor e categoria:
` + duplicados.slice(0, 3).map((d) => `  \u2022 ${descreverLancamento(d)}`).join("\n") : "";
      if (!confirmar) {
        return texto(
          `PR\xC9VIA (nada foi gravado) \u2014 fam\xEDlia ${fam.nome}

${previa}${textoDup}

Para gravar, chame novamente com confirmar=true` + (duplicados.length ? " e ignorar_duplicados=true (somente se o usu\xE1rio confirmar que n\xE3o \xE9 duplicado)." : ".")
        );
      }
      if (duplicados.length && !ignorar_duplicados) {
        return erro(
          `Nada foi gravado.${textoDup}

Se o usu\xE1rio confirmar que n\xE3o \xE9 duplicado, repita com ignorar_duplicados=true.`
        );
      }
      const sb = sessao.sb;
      let criados;
      if (plano.modo === "simples") {
        const { data, error } = await sb.from("lancamentos").insert({ ...l0, family_id: fam.familyId, criado_por: fam.userId }).select().single();
        if (error) throw new Error(`Erro ao gravar: ${error.message}`);
        criados = [data];
      } else {
        const { data, error } = await sb.rpc("criar_grupo_parcelas", { p_parcelas: plano.linhas });
        if (error) throw new Error(`Erro ao gravar: ${error.message}`);
        criados = data ?? [];
      }
      return texto(
        `\u2705 Gravado: ${criados.length} lan\xE7amento(s) na fam\xEDlia ${fam.nome}.

${previa}

IDs: ${criados.map((c) => c.id).join(", ")}`
      );
    })
  );
  server.registerTool(
    "pocketwise_editar_lancamento",
    {
      title: "Editar lan\xE7amento",
      description: 'Ajusta UM lan\xE7amento existente (pegue o id em pocketwise_buscar_lancamentos). DUAS ETAPAS: sem confirmar=true s\xF3 devolve a pr\xE9via (antes \u2192 depois, efeito no saldo); mostre ao usu\xE1rio e chame de novo com confirmar=true. Informe s\xF3 os campos que mudam. Uso t\xEDpico: lan\xE7amento pendente que foi pago com valor diferente \u2192 valor + status "pago". Mudar a data de compra no cr\xE9dito recalcula a fatura. Em parcelas/recorr\xEAncias altera s\xF3 o lan\xE7amento escolhido. N\xE3o muda tipo, forma de pagamento, cart\xE3o nem n\xBA de parcelas, e n\xE3o exclui \u2014 isso \xE9 feito no app.',
      inputSchema: {
        id: z.string().uuid().describe("id do lan\xE7amento (de pocketwise_buscar_lancamentos)"),
        valor: z.number().positive().optional().describe("Novo valor em R$"),
        valor_original: z.number().positive().optional().describe("S\xF3 para lan\xE7amento em moeda estrangeira: novo valor na moeda (R$ recalculado pela cota\xE7\xE3o)"),
        status: z.enum(STATUS).optional(),
        data: z.string().optional().describe("Nova data AAAA-MM-DD"),
        observacao: z.string().optional().describe("Nova descri\xE7\xE3o"),
        categoria: z.string().optional().describe("Nova categoria (nome ou id; pode ser uma subcategoria)"),
        subcategoria: z.string().optional(),
        conta: z.string().optional().describe("Nova conta (n\xE3o se aplica a cr\xE9dito)"),
        portador: z.string().optional().describe("Novo portador do cart\xE3o (s\xF3 cr\xE9dito)"),
        tags: z.array(z.string()).optional().describe("Substitui a lista de tags"),
        confirmar: z.boolean().optional().describe("true = grava. Omitido/false = s\xF3 pr\xE9via.")
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
    },
    (args) => executar(async () => {
      const { id, confirmar, ...pedido } = args;
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const { data: achado, error: errBusca } = await sessao.sb.from("lancamentos").select("*").eq("family_id", fam.familyId).eq("id", id).maybeSingle();
      if (errBusca) throw new Error(`Erro ao buscar o lan\xE7amento: ${errBusca.message}`);
      if (!achado) {
        return erro(`Lan\xE7amento ${id} n\xE3o encontrado na fam\xEDlia ${fam.nome}. Use pocketwise_buscar_lancamentos para achar o id.`);
      }
      const atual = achado;
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const plano = planejarEdicao(atual, pedido, ctx);
      const cabecalho = `Lan\xE7amento: [${atual.tipo}] ${descreverLancamento(atual)} \xB7 status ${atual.status}`;
      if (!confirmar) {
        return texto(
          `PR\xC9VIA (nada foi gravado) \u2014 fam\xEDlia ${fam.nome}

${cabecalho}

${descreverEdicao(plano)}

Para gravar, chame novamente com confirmar=true.`
        );
      }
      const { data, error } = await sessao.sb.from("lancamentos").update(plano.mudancas).eq("family_id", fam.familyId).eq("id", id).select().maybeSingle();
      if (error) throw new Error(`Erro ao gravar: ${error.message}`);
      if (!data) throw new Error("Nada foi alterado (sem permiss\xE3o para editar este lan\xE7amento).");
      return texto(
        `\u2705 Lan\xE7amento atualizado na fam\xEDlia ${fam.nome}.

${cabecalho}

${descreverEdicao(plano)}

Agora: [${data.tipo}] ${descreverLancamento(data)} \xB7 status ${data.status}`
      );
    })
  );
  server.registerTool(
    "pocketwise_resumo_mes",
    {
      title: "Resumo do m\xEAs",
      description: "Receitas, despesas e saldo de um m\xEAs, com despesas por categoria/subcategoria, forma de pagamento, cart\xE3o (e portador), tags, maiores gastos e pend\xEAncias. Mesmo crit\xE9rio dos envelopes do app.",
      inputSchema: { mes: mesSchema },
      annotations: LEITURA
    },
    (args) => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const anoMes = args.mes ?? hojeBrasil().slice(0, 7);
      const { inicio, fim } = limitesMeses(anoMes, anoMes);
      const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim);
      return texto(`Fam\xEDlia ${fam.nome}
${formatarResumoMes(resumoMes(lancs, ctx, anoMes), ctx)}`);
    })
  );
  server.registerTool(
    "pocketwise_evolucao_mensal",
    {
      title: "Evolu\xE7\xE3o mensal",
      description: "Receitas, despesas e saldo m\xEAs a m\xEAs e a evolu\xE7\xE3o das principais categorias de despesa, para identificar tend\xEAncias, sazonalidade e onde cortar.",
      inputSchema: {
        meses: z.number().int().min(2).max(24).optional().describe("Quantidade de meses (padr\xE3o 6)"),
        ate: mesSchema.describe("\xDAltimo m\xEAs AAAA-MM (padr\xE3o: m\xEAs atual)")
      },
      annotations: LEITURA
    },
    (args) => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const meses = mesesAte(args.ate ?? hojeBrasil().slice(0, 7), args.meses ?? 6);
      const { inicio, fim } = limitesMeses(meses[0], meses[meses.length - 1]);
      const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim);
      return texto(`Fam\xEDlia ${fam.nome}
${formatarEvolucao(evolucaoMensal(lancs, ctx, meses))}`);
    })
  );
  server.registerTool(
    "pocketwise_faturas_cartoes",
    {
      title: "Faturas dos cart\xF5es",
      description: "Para cada cart\xE3o ativo: limite usado/dispon\xEDvel e as faturas em aberto (atual, futuras e anteriores n\xE3o pagas) com valor por m\xEAs de vencimento, incluindo parcelas futuras.",
      inputSchema: {},
      annotations: LEITURA
    },
    () => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const abertos = await creditoEmAberto(sessao.sb, fam.familyId);
      const hoje = parseISO7(hojeBrasil());
      return texto(`Fam\xEDlia ${fam.nome}

${formatarFaturas(faturasCartoes(abertos, ctx.cartoes, hoje))}`);
    })
  );
  server.registerTool(
    "pocketwise_patrimonio",
    {
      title: "Saldos e caixinhas",
      description: "Saldo de cada conta banc\xE1ria e das caixinhas (objetivos, reserva de emerg\xEAncia, investimentos), com progresso das metas e quanto falta por m\xEAs para atingi-las no prazo.",
      inputSchema: {},
      annotations: LEITURA
    },
    () => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const { data, error } = await sessao.sb.from("caixinhas").select("nome, tipo, status, saldo_atual, meta_valor, prazo_data, valor_mercado").eq("family_id", fam.familyId).order("nome");
      if (error) throw new Error(`Erro ao buscar caixinhas: ${error.message}`);
      return texto(
        `Fam\xEDlia ${fam.nome}

${formatarPatrimonio(ctx.contas, data ?? [], hojeBrasil())}`
      );
    })
  );
  server.registerTool(
    "pocketwise_assinaturas",
    {
      title: "Assinaturas",
      description: "Assinaturas/recorr\xEAncias ativas (streaming, apps, servi\xE7os) com custo mensal e anual equivalente.",
      inputSchema: {},
      annotations: LEITURA
    },
    () => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const { data, error } = await sessao.sb.from("assinaturas").select("nome, valor, frequencia, dia_cobranca, categoria_id, cartao_id, ativa").eq("family_id", fam.familyId);
      if (error) throw new Error(`Erro ao buscar assinaturas: ${error.message}`);
      return texto(`Fam\xEDlia ${fam.nome}

${formatarAssinaturas(data ?? [], ctx)}`);
    })
  );
  server.registerTool(
    "pocketwise_orcamento_mes",
    {
      title: "Or\xE7amento do m\xEAs",
      description: "Envelopes do or\xE7amento de um m\xEAs: valor or\xE7ado, gasto, dispon\xEDvel e situa\xE7\xE3o de cada categoria, e a meta de poupan\xE7a.",
      inputSchema: { mes: mesSchema },
      annotations: LEITURA
    },
    (args) => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const anoMes = args.mes ?? hojeBrasil().slice(0, 7);
      const { data: orc, error } = await sessao.sb.from("orcamentos_mensais").select("id, mes_referencia, meta_poupanca, status").eq("family_id", fam.familyId).eq("mes_referencia", `${anoMes}-01`).maybeSingle();
      if (error) throw new Error(`Erro ao buscar or\xE7amento: ${error.message}`);
      let budgets = [];
      if (orc) {
        const r = await sessao.sb.from("categorias_budget").select("*").eq("orcamento_id", orc.id);
        if (r.error) throw new Error(`Erro ao buscar envelopes: ${r.error.message}`);
        budgets = r.data ?? [];
      }
      const { inicio, fim } = limitesMeses(anoMes, anoMes);
      const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim);
      return texto(
        `Fam\xEDlia ${fam.nome}

${formatarOrcamento(orc, budgets, lancs, ctx.categorias, anoMes)}`
      );
    })
  );
}

// mcp/pocketwise/remoto.ts
var lista = (v) => (v ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
var PADRAO_URL = true ? "https://ryqlnvtnlvriiuepheap.supabase.co" : void 0;
var PADRAO_ANON = true ? "sb_publishable_HuS7Ed76NSWhvIBD1wHASA_rXAUYVV0" : void 0;
function configDoAmbiente(env = process.env, padrao = { url: PADRAO_URL, anonKey: PADRAO_ANON }) {
  const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL || padrao.url;
  const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || padrao.anonKey;
  if (!supabaseUrl || !anonKey) {
    throw new Error("Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no ambiente.");
  }
  return {
    supabaseUrl: supabaseUrl.replace(/\/$/, ""),
    anonKey,
    emailsPermitidos: lista(env.MCP_EMAILS_PERMITIDOS),
    idsPermitidos: lista(env.MCP_IDS_PERMITIDOS),
    urlPublica: env.MCP_URL_PUBLICA
  };
}
var validarTokenSupabase = async (token, cfg) => {
  const resp = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
    headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}` }
  });
  if (!resp.ok) return null;
  const u = await resp.json();
  return u.id ? { id: u.id, email: u.email ?? null } : null;
};
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id"
};
function json(corpo, status = 200, extra = {}) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "Content-Type": "application/json", ...CORS, ...extra }
  });
}
function comCors(resp) {
  const headers = new Headers(resp.headers);
  for (const [k, v] of Object.entries(CORS)) if (!headers.has(k)) headers.set(k, v);
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers });
}
function origemPublica(req, cfg) {
  if (cfg.urlPublica) return new URL(cfg.urlPublica).origin;
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}
function metadadosRecurso(req, cfg) {
  const origem = origemPublica(req, cfg);
  return {
    resource: cfg.urlPublica ?? `${origem}/api/mcp`,
    authorization_servers: [`${cfg.supabaseUrl}/auth/v1`],
    bearer_methods_supported: ["header"],
    resource_name: "PocketWise",
    resource_documentation: `${origem}/`
  };
}
function ehMetadados(req) {
  const url = new URL(req.url);
  return url.pathname.includes("/.well-known/oauth-protected-resource") || url.searchParams.has("wellknown");
}
function naoAutorizado(req, cfg, descricao) {
  const meta = `${origemPublica(req, cfg)}/.well-known/oauth-protected-resource`;
  return json({ error: "invalid_token", error_description: descricao }, 401, {
    "WWW-Authenticate": `Bearer resource_metadata="${meta}", error="invalid_token", error_description="${descricao}"`
  });
}
function permitido(u, cfg) {
  return cfg.idsPermitidos.includes(u.id.toLowerCase()) || u.email != null && cfg.emailsPermitidos.includes(u.email.toLowerCase());
}
async function tratarRequisicao(req, cfg, validarToken = validarTokenSupabase) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (ehMetadados(req)) {
    return json(metadadosRecurso(req, cfg), 200, { "Cache-Control": "public, max-age=3600" });
  }
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  if (!token) return naoAutorizado(req, cfg, "Autentica\xE7\xE3o necess\xE1ria");
  const usuario = await validarToken(token, cfg);
  if (!usuario) return naoAutorizado(req, cfg, "Token inv\xE1lido ou expirado");
  if (!permitido(usuario, cfg)) {
    return json(
      {
        error: "insufficient_scope",
        error_description: "O conector do PocketWise ainda n\xE3o est\xE1 liberado para esta conta."
      },
      403
    );
  }
  const sb = createClient(cfg.supabaseUrl, cfg.anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const server = new McpServer({ name: "pocketwise", version: "1.1.0" }, { instructions: INSTRUCOES_SERVIDOR });
  registrarFerramentas(server, async () => ({ sb, userId: usuario.id }));
  const transporte = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: void 0,
    // sem estado
    enableJsonResponse: true
  });
  await server.connect(transporte);
  try {
    const resp = await transporte.handleRequest(req, {
      authInfo: { token, clientId: "claude", scopes: [], extra: { userId: usuario.id } }
    });
    return comCors(resp);
  } finally {
    void server.close().catch(() => {
    });
  }
}

// mcp/pocketwise/vercel.ts
async function handler(req) {
  try {
    return await tratarRequisicao(req, configDoAmbiente());
  } catch (e) {
    console.error("[pocketwise-mcp]", e);
    return new Response(JSON.stringify({ error: "server_error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}
var GET = handler;
var POST = handler;
var DELETE = handler;
var OPTIONS = handler;
export {
  DELETE,
  GET,
  OPTIONS,
  POST
};
