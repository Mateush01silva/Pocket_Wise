// ARQUIVO GERADO por `npm run mcp:bundle` a partir de mcp/pocketwise/ — não edite à mão.

// mcp/pocketwise/dados.ts
import { endOfMonth as endOfMonth2, format as format3, parseISO } from "date-fns";

// src/lib/financialCalculations.ts
import { startOfMonth, endOfMonth, subMonths, format as format2, isBefore, addMonths } from "date-fns";

// src/utils/date.ts
import { format, isValid } from "date-fns";
import { ptBR } from "date-fns/locale";

// src/lib/financialCalculations.ts
function getRetiradasCaixinhasParaMes(transacoesCaixinhas, caixinhas, mesReferencia) {
  const retiradasDoMes = transacoesCaixinhas.filter((t) => {
    if (t.tipo !== "retirada" || !t.destino_mes_referencia) return false;
    return t.destino_mes_referencia.startsWith(mesReferencia);
  });
  const retiradas = retiradasDoMes.map((t) => {
    const caixinha = caixinhas.find((c) => c.id === t.caixinha_id);
    return {
      id: t.id,
      caixinha_id: t.caixinha_id,
      caixinha_nome: caixinha?.nome || "Caixinha",
      caixinha_icone: caixinha?.icone || null,
      valor: t.valor,
      descricao: t.descricao
    };
  });
  const totalRetiradas = retiradas.reduce((sum, r) => sum + r.valor, 0);
  return { retiradas, totalRetiradas };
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
    sb.from("categorias").select("id, nome, tipo, categoria_pai_id, despesa_fixa").eq("family_id", familyId).order("nome"),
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
var HEADER_ORIGEM = { "x-pocketwise-origem": "mcp" };
async function carregarEstadosMeses(sb, familyId, meses) {
  if (meses.length === 0) return [];
  const { data: orcs, error } = await sb.from("orcamentos_mensais").select("id, mes_referencia, meta_poupanca, meta_poupanca_percentual, status").eq("family_id", familyId).in(
    "mes_referencia",
    meses.map((m) => `${m}-01`)
  );
  if (error) throw new Error(`Erro ao buscar or\xE7amentos: ${error.message}`);
  const orcamentos = (orcs ?? []).map((o) => ({
    ...o,
    meta_poupanca: Number(o.meta_poupanca ?? 0),
    meta_poupanca_percentual: o.meta_poupanca_percentual == null ? null : Number(o.meta_poupanca_percentual)
  }));
  const ids = orcamentos.map((o) => o.id);
  const envelopes = ids.length ? await buscarTodos(
    () => sb.from("categorias_budget").select("id, orcamento_id, categoria_id, valor_orcado, prioridade").in("orcamento_id", ids).order("id", { ascending: true })
  ) : [];
  const retiradas = await retiradasCaixinhasPorMes(sb, familyId, meses);
  return meses.map((anoMes2) => {
    const orcamento = orcamentos.find((o) => o.mes_referencia.slice(0, 7) === anoMes2) ?? null;
    return {
      anoMes: anoMes2,
      orcamento,
      envelopes: orcamento ? envelopes.filter((e) => e.orcamento_id === orcamento.id).map((e) => ({ id: e.id, categoria_id: e.categoria_id, valor_orcado: Number(e.valor_orcado), prioridade: e.prioridade })) : [],
      retiradasCaixinhas: retiradas.get(anoMes2) ?? 0
    };
  });
}
async function retiradasCaixinhasPorMes(sb, familyId, meses) {
  const resultado = /* @__PURE__ */ new Map();
  const { data: caixas, error } = await sb.from("caixinhas").select("id, nome, icone").eq("family_id", familyId);
  if (error) throw new Error(`Erro ao buscar caixinhas: ${error.message}`);
  const caixinhas = caixas ?? [];
  if (caixinhas.length === 0) return resultado;
  const ordenados = [...meses].sort();
  const transacoes = await buscarTodos(
    () => sb.from("transacoes_caixinhas").select("*").in(
      "caixinha_id",
      caixinhas.map((c) => c.id)
    ).eq("tipo", "retirada").gte("destino_mes_referencia", `${ordenados[0]}-01`).lte("destino_mes_referencia", format3(endOfMonth2(parseISO(`${ordenados[ordenados.length - 1]}-01`)), "yyyy-MM-dd")).order("id", { ascending: true })
  );
  for (const m of meses) {
    resultado.set(m, getRetiradasCaixinhasParaMes(transacoes, caixinhas, m).totalRetiradas);
  }
  return resultado;
}
async function gravarPlanoOrcamento(sb, fam, plano) {
  let envelopes = 0;
  let orcamentosCriados = 0;
  let meses = 0;
  for (const m of plano.meses) {
    if (m.alteracoes.length === 0 && !m.meta) continue;
    meses++;
    let orcamentoId = m.orcamentoId;
    if (!orcamentoId) {
      const meta = m.meta ?? { meta_poupanca: 0, meta_poupanca_percentual: null };
      const { data, error } = await sb.from("orcamentos_mensais").upsert(
        {
          family_id: fam.familyId,
          criado_por: fam.userId,
          mes_referencia: `${m.anoMes}-01`,
          meta_poupanca: meta.meta_poupanca,
          meta_poupanca_percentual: meta.meta_poupanca_percentual,
          dia_inicio_ciclo: 1,
          metodo_calculo: "conservador",
          status: "ativo"
        },
        { onConflict: "family_id,mes_referencia", ignoreDuplicates: true }
      ).select("id");
      if (error) throw new Error(`Erro ao criar o or\xE7amento de ${m.anoMes}: ${error.message}`);
      orcamentoId = (data ?? [])[0]?.id ?? null;
      if (!orcamentoId) {
        throw new Error(`O or\xE7amento de ${m.anoMes} foi criado por outra pessoa agora h\xE1 pouco. Pe\xE7a a pr\xE9via de novo.`);
      }
      orcamentosCriados++;
    } else if (m.meta) {
      const { error } = await sb.from("orcamentos_mensais").update(m.meta).eq("family_id", fam.familyId).eq("id", orcamentoId);
      if (error) throw new Error(`Erro ao gravar a meta de ${m.anoMes}: ${error.message}`);
    }
    if (m.upserts.length) {
      const { error } = await sb.from("categorias_budget").upsert(
        m.upserts.map((u) => ({
          orcamento_id: orcamentoId,
          categoria_id: u.categoria_id,
          valor_orcado: u.valor_orcado,
          prioridade: u.prioridade
        })),
        { onConflict: "orcamento_id,categoria_id" }
      );
      if (error) throw new Error(`Erro ao gravar os envelopes de ${m.anoMes}: ${error.message}`);
      envelopes += m.upserts.length;
    }
  }
  return { meses, envelopes, orcamentosCriados };
}

// mcp/pocketwise/remoto.ts
import { createClient } from "@supabase/supabase-js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

// mcp/pocketwise/ferramentas.ts
import { z as z2 } from "zod";
import { format as format12, parseISO as parseISO10, subDays } from "date-fns";

// src/lib/duplicadosUtils.ts
import { format as format4, parseISO as parseISO2 } from "date-fns";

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
    format4(parseISO2(l.data), "dd/MM/yyyy"),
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

// mcp/pocketwise/edicao.ts
import { addMonths as addMonths4, format as format7, parseISO as parseISO5 } from "date-fns";

// src/lib/faturaUtils.ts
import { addDays, addMonths as addMonths2, format as format5, parseISO as parseISO3, startOfDay, startOfMonth as startOfMonth2 } from "date-fns";
function toDate(data) {
  return typeof data === "string" ? parseISO3(data) : data;
}
function calcularMesFechamento(dataCompra, diaFechamento) {
  const data = toDate(dataCompra);
  return data.getDate() > diaFechamento ? addMonths2(startOfMonth2(data), 1) : startOfMonth2(data);
}
function calcularMesFatura(dataCompra, cartao) {
  const mesFechamento = calcularMesFechamento(dataCompra, cartao.dia_fechamento);
  return cartao.dia_vencimento <= cartao.dia_fechamento ? addMonths2(mesFechamento, 1) : mesFechamento;
}
function calcularDataVencimentoFatura(dataCompra, cartao) {
  const mesFatura = calcularMesFatura(dataCompra, cartao);
  const dataVencimento = new Date(mesFatura.getFullYear(), mesFatura.getMonth(), cartao.dia_vencimento);
  return format5(dataVencimento, "yyyy-MM-dd");
}
function getDataFechamentoFatura(mesFatura, cartao) {
  const mesFechamento = cartao.dia_vencimento <= cartao.dia_fechamento ? addMonths2(startOfMonth2(mesFatura), -1) : startOfMonth2(mesFatura);
  return new Date(mesFechamento.getFullYear(), mesFechamento.getMonth(), cartao.dia_fechamento);
}
function isFaturaFechada(mesFatura, cartao, hoje = /* @__PURE__ */ new Date()) {
  return startOfDay(hoje).getTime() > getDataFechamentoFatura(mesFatura, cartao).getTime();
}
function calcularFaturaAtual(cartao, hoje = /* @__PURE__ */ new Date()) {
  return calcularMesFatura(hoje, cartao);
}
function getMesFaturaLancamento(lancamento, cartao) {
  return lancamento.data_vencimento_fatura ? startOfMonth2(parseISO3(lancamento.data_vencimento_fatura)) : calcularMesFatura(lancamento.data, cartao);
}
function valorAssinadoFatura(lancamento) {
  return lancamento.tipo === "receita" ? -lancamento.valor : lancamento.valor;
}
function consomeLimiteCartao(lancamento, hoje = /* @__PURE__ */ new Date()) {
  if (lancamento.forma_pagamento !== "credito" || lancamento.status !== "projetado") {
    return false;
  }
  if (lancamento.parcela_total && lancamento.parcela_total > 1) return true;
  return lancamento.data <= format5(hoje, "yyyy-MM-dd");
}

// mcp/pocketwise/planejamento.ts
import { addMonths as addMonths3, format as format6, isValid as isValid2, parseISO as parseISO4 } from "date-fns";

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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !isValid2(parseISO4(data)) || format6(parseISO4(data), "yyyy-MM-dd") !== data) {
    throw new ErroValidacao(`Data inv\xE1lida "${data}". Use o formato AAAA-MM-DD.`);
  }
}
function resolverCategoria(pedido, ctx) {
  const principais = ctx.categorias.filter((c) => c.tipo === pedido.tipo && !c.categoria_pai_id);
  const idsPrincipais = new Set(principais.map((c) => c.id));
  const subs = ctx.categorias.filter((c) => c.categoria_pai_id && idsPrincipais.has(c.categoria_pai_id));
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
      const dataMes = format6(addMonths3(parseISO4(pedido.data), i), "yyyy-MM-dd");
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
        data_vencimento_fatura: format6(addMonths3(parseISO4(primeiroVencimento), i - 1), "yyyy-MM-dd")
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
var dataBr = (d) => format6(parseISO4(d), "dd/MM/yyyy");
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
        const venc = deslocamento > 0 ? format7(addMonths4(parseISO5(base), deslocamento), "yyyy-MM-dd") : base;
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
  for (const [contaId, d] of efeitoSaldo(atual, mudancas)) {
    avisos.push(`Saldo da conta ${nomeConta(contaId)}: ${d > 0 ? "+" : "\u2212"}${brl2(Math.abs(d))} (ajustado automaticamente).`);
  }
  if (atual.grupo_parcelas_id) {
    const qual = atual.parcela_total ? `parcela ${atual.parcela_atual}/${atual.parcela_total}` : "este m\xEAs da recorr\xEAncia";
    avisos.push(`S\xF3 este lan\xE7amento (${qual}) ser\xE1 alterado; os demais do grupo continuam iguais.`);
  }
  return { mudancas, alteracoes, avisos };
}
function efeitoSaldo(atual, mudancas) {
  const sinal = atual.tipo === "receita" ? 1 : -1;
  const antesConta = atual.status === "pago" && atual.conta_id ? atual.conta_id : null;
  const depoisStatus = mudancas.status ?? atual.status;
  const depoisContaId = mudancas.conta_id !== void 0 ? mudancas.conta_id : atual.conta_id;
  const depoisConta = depoisStatus === "pago" && depoisContaId ? depoisContaId : null;
  const depoisValor = mudancas.valor ?? atual.valor;
  const efeitos = /* @__PURE__ */ new Map();
  if (antesConta) efeitos.set(antesConta, (efeitos.get(antesConta) ?? 0) - sinal * atual.valor);
  if (depoisConta) efeitos.set(depoisConta, (efeitos.get(depoisConta) ?? 0) + sinal * depoisValor);
  for (const [k, v] of efeitos) {
    const r = arredondar2(v);
    if (r === 0) efeitos.delete(k);
    else efeitos.set(k, r);
  }
  return efeitos;
}
var ESCOPOS = ["apenas_este", "este_e_proximos", "todos_do_grupo"];
var CAMPOS_GRUPO = ["valor", "status", "conta", "categoria", "subcategoria"];
var ordem = (l) => `${String(l.parcela_atual ?? 0).padStart(3, "0")}|${l.data}|${l.id}`;
function selecionarEscopo(grupo, alvo, escopo) {
  if (escopo === "apenas_este") return [alvo];
  const ordenado = [...grupo].sort((a, b) => ordem(a).localeCompare(ordem(b)));
  if (escopo === "todos_do_grupo") return ordenado;
  const k = ordem(alvo);
  return ordenado.filter((l) => ordem(l) >= k);
}
function planejarEdicaoGrupo(grupo, alvo, pedido, escopo, ctx, hoje) {
  if (!alvo.grupo_parcelas_id) {
    throw new ErroValidacao('Este lan\xE7amento n\xE3o faz parte de parcelas/recorr\xEAncia: use escopo "apenas_este".');
  }
  const proibidos = Object.entries(pedido).filter(([k, v]) => v !== void 0 && !CAMPOS_GRUPO.includes(k)).map(([k]) => k);
  if (proibidos.length) {
    throw new ErroValidacao(
      `No escopo "${escopo}" s\xF3 d\xE1 para alterar ${CAMPOS_GRUPO.join(", ")}. Para ${proibidos.join(", ")}, edite um lan\xE7amento por vez (escopo "apenas_este").`
    );
  }
  if (pedido.valor != null && grupo.some((l) => l.moeda_original)) {
    throw new ErroValidacao('Grupo em moeda estrangeira: ajuste o valor um lan\xE7amento por vez (escopo "apenas_este").');
  }
  const selecionados = selecionarEscopo(grupo, alvo, escopo);
  const ids = [];
  let mudancas = {};
  const saldo = /* @__PURE__ */ new Map();
  const antigos = { valor: /* @__PURE__ */ new Set(), status: /* @__PURE__ */ new Set(), conta: /* @__PURE__ */ new Set(), cat: /* @__PURE__ */ new Set() };
  let futurosPagos = 0;
  for (const l of selecionados) {
    let plano;
    try {
      plano = planejarEdicao(l, pedido, ctx);
    } catch (e) {
      if (e instanceof ErroValidacao && e.message.startsWith("Nada a alterar")) continue;
      throw e;
    }
    ids.push(l.id);
    mudancas = { ...mudancas, ...plano.mudancas };
    if (plano.mudancas.valor !== void 0) antigos.valor.add(l.valor);
    if (plano.mudancas.status !== void 0) antigos.status.add(l.status);
    if (plano.mudancas.conta_id !== void 0) antigos.conta.add(l.conta_id);
    if (plano.mudancas.categoria_id !== void 0) antigos.cat.add(`${l.categoria_id}|${l.subcategoria_id}`);
    if (plano.mudancas.status === "pago" && l.data > hoje) futurosPagos++;
    for (const [conta, d] of efeitoSaldo(l, plano.mudancas)) saldo.set(conta, arredondar2((saldo.get(conta) ?? 0) + d));
  }
  if (ids.length === 0) {
    throw new ErroValidacao("Nada a alterar: os lan\xE7amentos selecionados j\xE1 t\xEAm esses valores.");
  }
  const nomeCat = (id) => id ? ctx.categorias.find((c) => c.id === id)?.nome ?? "?" : "\u2014";
  const nomeConta = (id) => id ? ctx.contas.find((c) => c.id === id)?.nome ?? "?" : "nenhuma";
  const lista2 = (s, f) => [...s].map(f).join(" / ");
  const alteracoes = [];
  if (mudancas.valor !== void 0) alteracoes.push(`valor: ${lista2(antigos.valor, brl2)} \u2192 ${brl2(mudancas.valor)}`);
  if (mudancas.status !== void 0) alteracoes.push(`status: ${lista2(antigos.status, String)} \u2192 ${mudancas.status}`);
  if (mudancas.conta_id !== void 0) alteracoes.push(`conta: ${lista2(antigos.conta, nomeConta)} \u2192 ${nomeConta(mudancas.conta_id)}`);
  if (mudancas.categoria_id !== void 0) {
    const rot = (c, sc) => [nomeCat(c), sc ? nomeCat(sc) : null].filter(Boolean).join(" \u203A ");
    alteracoes.push(
      `categoria: ${lista2(antigos.cat, (x) => {
        const [c, sc] = x.split("|");
        return rot(c, sc === "null" ? null : sc);
      })} \u2192 ${rot(mudancas.categoria_id, mudancas.subcategoria_id ?? null)}`
    );
  }
  const avisos = [];
  const selecionadosOrdenados = selecionados.filter((l) => ids.includes(l.id));
  const primeiro = selecionadosOrdenados[0];
  const ultimo = selecionadosOrdenados[selecionadosOrdenados.length - 1];
  const faixa = alvo.parcela_total ? `parcelas ${primeiro.parcela_atual} a ${ultimo.parcela_atual} de ${alvo.parcela_total}` : `de ${primeiro.data} a ${ultimo.data}`;
  avisos.push(`${ids.length} lan\xE7amento(s) do grupo ser\xE3o alterados (${faixa}), de uma vez s\xF3.`);
  if (futurosPagos > 0) {
    avisos.push(`${futurosPagos} deles t\xEAm data futura e ficar\xE3o "pago" \u2014 confirme que \xE9 isso mesmo.`);
  }
  for (const [conta, d] of saldo) {
    avisos.push(`Saldo da conta ${nomeConta(conta)}: ${d > 0 ? "+" : "\u2212"}${brl2(Math.abs(d))} no total (ajustado automaticamente).`);
  }
  return { ids, mudancas, alteracoes, avisos, totalSelecionados: selecionados.length };
}
function descreverEdicaoGrupo(plano) {
  const linhas = ["Altera\xE7\xF5es (iguais para todos):", ...plano.alteracoes.map((a) => `  \u2022 ${a}`)];
  if (plano.avisos.length) linhas.push("", ...plano.avisos.map((a) => `\u26A0\uFE0F ${a}`));
  return linhas.join("\n");
}
function descreverEdicao(plano) {
  const linhas = ["Altera\xE7\xF5es:", ...plano.alteracoes.map((a) => `  \u2022 ${a}`)];
  if (plano.avisos.length) linhas.push("", ...plano.avisos.map((a) => `\u26A0\uFE0F ${a}`));
  return linhas.join("\n");
}

// mcp/pocketwise/resposta.ts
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

// mcp/pocketwise/ferramentasOrcamento.ts
import { addMonths as addMonths7, format as format11, parseISO as parseISO9 } from "date-fns";
import { z } from "zod";

// src/lib/budgetCalculations.ts
import {
  startOfMonth as startOfMonth3,
  endOfMonth as endOfMonth3,
  parseISO as parseISO6,
  differenceInDays,
  format as format8
} from "date-fns";
function getMesEnvelope(lancamento) {
  if (lancamento.parcela_total && lancamento.parcela_total > 1 && lancamento.data_vencimento_fatura) {
    return lancamento.data_vencimento_fatura.substring(0, 7);
  }
  return lancamento.data.substring(0, 7);
}
function calcularGastoPorCategoria(lancamentos, categoriaId, mesReferencia) {
  const anoMes2 = mesReferencia.substring(0, 7);
  const total = lancamentos.filter((l) => {
    const lancamentoMes = getMesEnvelope(l);
    const statusValido = l.status === "pago" || l.status === "projetado";
    return l.tipo === "despesa" && l.categoria_id === categoriaId && lancamentoMes === anoMes2 && statusValido;
  }).reduce((sum, l) => sum + l.valor, 0);
  return Math.round(total * 100) / 100;
}
function gerarEnvelopesDigitais(categoriasBudget, lancamentos, categorias, mesReferencia) {
  const anoMes2 = mesReferencia.substring(0, 7);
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
      return l.categoria_id === catBudget.categoria_id && l.tipo === "despesa" && mesTx === anoMes2;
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

// mcp/pocketwise/estatisticas.ts
function media(v) {
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0;
}
function quantil(v, q) {
  if (v.length === 0) return 0;
  const o = [...v].sort((a, b) => a - b);
  const pos = (o.length - 1) * q;
  const base = Math.floor(pos);
  const resto = pos - base;
  return o[base + 1] !== void 0 ? o[base] + resto * (o[base + 1] - o[base]) : o[base];
}
var mediana = (v) => quantil(v, 0.5);
function desvioPadrao(v) {
  if (v.length < 2) return 0;
  const m = media(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}
function tendencia(serie, limiar = 0.05) {
  const n = serie.length;
  const m = media(serie);
  if (n < 3 || m <= 0) return { tendencia: "est\xE1vel", variacaoMensal: 0 };
  const mx = (n - 1) / 2;
  let num = 0;
  let den = 0;
  serie.forEach((y, x) => {
    num += (x - mx) * (y - m);
    den += (x - mx) ** 2;
  });
  const rel = num / den / m;
  return {
    tendencia: rel > limiar ? "subindo" : rel < -limiar ? "caindo" : "est\xE1vel",
    variacaoMensal: Math.round(rel * 1e3) / 10
  };
}
function outliersTukey(itens, modo) {
  if (modo === "nenhum" || itens.length < 4) return [];
  const valores = itens.map((i) => i.valor);
  const q1 = quantil(valores, 0.25);
  const q3 = quantil(valores, 0.75);
  const k = modo === "extremo" ? 3 : 1.5;
  const cerca = q3 + k * (q3 - q1);
  const med = mediana(valores);
  return itens.filter((i) => i.valor > cerca && i.valor > 2 * med);
}
var ehParcela = (l) => !!l.parcela_total && l.parcela_total > 1;
var ehFixo = (l) => !!l.assinatura_id || !!l.grupo_parcelas_id && !ehParcela(l);
function estatSerie(porMes) {
  const t = tendencia(porMes);
  return {
    porMes: porMes.map(arredondar2),
    total: arredondar2(porMes.reduce((s, x) => s + x, 0)),
    media: arredondar2(media(porMes)),
    mediana: arredondar2(mediana(porMes)),
    minimo: arredondar2(porMes.length ? Math.min(...porMes) : 0),
    maximo: arredondar2(porMes.length ? Math.max(...porMes) : 0),
    desvioPadrao: arredondar2(desvioPadrao(porMes)),
    tendencia: t.tendencia,
    variacaoMensal: t.variacaoMensal
  };
}
function mediaGastosPorCategoria(lancamentos, categorias, meses, opcoes = {}) {
  const idxMes = new Map(meses.map((m, i) => [m, i]));
  const cat = new Map(categorias.map((c) => [c.id, c]));
  const nomeCat = (id) => id ? cat.get(id)?.nome ?? "(categoria removida)" : "(sem categoria)";
  const excluirIds = new Set(opcoes.excluirIds ?? []);
  const excluirCats = new Set(opcoes.excluirCategoriaIds ?? []);
  const incluirParcelas = opcoes.incluirParcelas ?? true;
  const excluidos = [];
  const excluir = (l, motivo) => excluidos.push({
    id: l.id,
    data: l.data,
    valor: l.valor,
    categoria: [nomeCat(l.categoria_id), l.subcategoria_id ? nomeCat(l.subcategoria_id) : null].filter(Boolean).join(" \u203A "),
    descricao: l.observacao ?? "",
    motivo
  });
  let base = lancamentos.filter(
    (l) => l.tipo === "despesa" && (l.status === "pago" || l.status === "projetado") && idxMes.has(getMesEnvelope(l)) && (incluirParcelas || !ehParcela(l))
  );
  base = base.filter((l) => {
    if (excluirIds.has(l.id)) {
      excluir(l, "exclu\xEDdo por id");
      return false;
    }
    if (l.categoria_id && excluirCats.has(l.categoria_id) || l.subcategoria_id && excluirCats.has(l.subcategoria_id)) {
      excluir(l, "categoria exclu\xEDda");
      return false;
    }
    return true;
  });
  if (opcoes.outliers && opcoes.outliers !== "nenhum") {
    const grupos = /* @__PURE__ */ new Map();
    for (const l of base) {
      const k = l.categoria_id ?? "-";
      grupos.set(k, [...grupos.get(k) ?? [], l]);
    }
    const fora = /* @__PURE__ */ new Set();
    for (const itens of grupos.values()) {
      for (const o of outliersTukey(itens, opcoes.outliers)) {
        fora.add(o.id);
        excluir(o, `outlier (${opcoes.outliers}) \u2014 muito acima do padr\xE3o da categoria`);
      }
    }
    base = base.filter((l) => !fora.has(l.id));
  }
  const zeros = () => meses.map(() => 0);
  const porCat = /* @__PURE__ */ new Map();
  const total = zeros();
  const totFixos = zeros();
  const totVar = zeros();
  for (const l of base) {
    const i = idxMes.get(getMesEnvelope(l));
    const k = l.categoria_id ?? "-";
    if (!porCat.has(k)) porCat.set(k, { total: zeros(), fixos: zeros(), variaveis: zeros(), subs: /* @__PURE__ */ new Map() });
    const g = porCat.get(k);
    g.total[i] += l.valor;
    total[i] += l.valor;
    const fixo = ehFixo(l) || !!cat.get(l.categoria_id ?? "")?.despesa_fixa || !!cat.get(l.subcategoria_id ?? "")?.despesa_fixa;
    if (fixo) {
      g.fixos[i] += l.valor;
      totFixos[i] += l.valor;
    } else {
      g.variaveis[i] += l.valor;
      totVar[i] += l.valor;
    }
    const sk = l.subcategoria_id ?? "-";
    if (!g.subs.has(sk)) g.subs.set(sk, zeros());
    g.subs.get(sk)[i] += l.valor;
  }
  const linhas = [...porCat.entries()].map(([id, g]) => {
    const subs = [...g.subs.entries()].filter(([sk]) => g.subs.size > 1 || sk !== "-").map(([sk, serie]) => ({
      id: sk === "-" ? null : sk,
      nome: sk === "-" ? "(sem subcategoria)" : nomeCat(sk),
      stats: estatSerie(serie)
    })).sort((a, b) => b.stats.total - a.stats.total);
    return {
      id,
      nome: id === "-" ? "(sem categoria)" : nomeCat(id),
      stats: estatSerie(g.total),
      ...opcoes.separarFixos ? { fixos: estatSerie(g.fixos), variaveis: estatSerie(g.variaveis) } : {},
      subcategorias: subs
    };
  });
  linhas.sort((a, b) => b.stats.total - a.stats.total);
  return {
    meses,
    categorias: linhas,
    total: estatSerie(total),
    ...opcoes.separarFixos ? { totalFixos: estatSerie(totFixos), totalVariaveis: estatSerie(totVar) } : {},
    excluidos: excluidos.sort((a, b) => b.valor - a.valor)
  };
}
var brl3 = (n) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
var mesCurto = (anoMes2) => `${["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][Number(anoMes2.slice(5, 7)) - 1]}/${anoMes2.slice(2, 4)}`;
var seta = { subindo: "\u2191 subindo", "est\xE1vel": "\u2192 est\xE1vel", caindo: "\u2193 caindo" };
function linhaStats(s, meses, detalharMeses) {
  const base = `m\xE9dia ${brl3(s.media)} \xB7 mediana ${brl3(s.mediana)} \xB7 m\xEDn ${brl3(s.minimo)} \xB7 m\xE1x ${brl3(s.maximo)} \xB7 desvio ${brl3(s.desvioPadrao)} \xB7 ${seta[s.tendencia]}${s.tendencia !== "est\xE1vel" ? ` (${s.variacaoMensal > 0 ? "+" : ""}${s.variacaoMensal}%/m\xEAs)` : ""}`;
  if (!detalharMeses) return base;
  return `${base}
      por m\xEAs: ${s.porMes.map((v, i) => `${mesCurto(meses[i])} ${brl3(v)}`).join(" | ")}`;
}
function formatarMediaGastos(r) {
  const { meses } = r;
  const out = [
    `Gastos de ${mesCurto(meses[0])} a ${mesCurto(meses[meses.length - 1])} (${meses.length} meses; pagos + projetados, parcelas no m\xEAs da fatura; m\xEAs sem gasto = R$ 0)`,
    "",
    `TOTAL: ${linhaStats(r.total, meses, true)}`
  ];
  if (r.totalFixos && r.totalVariaveis) {
    out.push(`  Fixos (recorr\xEAncias, assinaturas e categorias "Despesa Fixa"): ${linhaStats(r.totalFixos, meses, false)}`);
    out.push(`  Vari\xE1veis: ${linhaStats(r.totalVariaveis, meses, false)}`);
  }
  out.push("", "Por categoria (maior gasto primeiro):");
  for (const c of r.categorias) {
    out.push(`\u2022 ${c.nome} \u2014 total ${brl3(c.stats.total)}`);
    out.push(`    ${linhaStats(c.stats, meses, true)}`);
    if (c.fixos && c.variaveis && c.fixos.total > 0) {
      out.push(`    fixos: m\xE9dia ${brl3(c.fixos.media)} \xB7 vari\xE1veis: m\xE9dia ${brl3(c.variaveis.media)}`);
    }
    for (const s of c.subcategorias) {
      out.push(`    \u25E6 ${s.nome}: ${linhaStats(s.stats, meses, false)}`);
    }
  }
  if (r.excluidos.length) {
    out.push("", `Exclu\xEDdos da an\xE1lise (${r.excluidos.length}):`);
    for (const e of r.excluidos) {
      out.push(`  - ${e.data} ${brl3(e.valor)} \xB7 ${e.categoria}${e.descricao ? ` \xB7 ${e.descricao}` : ""} \xB7 ${e.motivo} \xB7 id ${e.id}`);
    }
  }
  return out.join("\n");
}

// mcp/pocketwise/orcamento.ts
import { addMonths as addMonths5, format as format9, parseISO as parseISO7 } from "date-fns";
var MAX_MESES_ORCAMENTO = 24;
var PRIORIDADES = ["essencial", "importante", "desejavel"];
var brl4 = (n) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
var nomeMesCurto = (anoMes2) => {
  const nomes2 = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  return `${nomes2[Number(anoMes2.slice(5, 7)) - 1]}/${anoMes2.slice(0, 4)}`;
};
function validarAnoMes(anoMes2, campo = "m\xEAs") {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(anoMes2)) {
    throw new ErroValidacao(`${campo} inv\xE1lido "${anoMes2}". Use AAAA-MM (ex.: 2027-03).`);
  }
}
function mesesIntervalo(inicio, fim = inicio, max = MAX_MESES_ORCAMENTO) {
  validarAnoMes(inicio, "mes_inicio");
  validarAnoMes(fim, "mes_fim");
  if (fim < inicio) throw new ErroValidacao("mes_fim n\xE3o pode ser anterior a mes_inicio.");
  const meses = [];
  for (let d = parseISO7(`${inicio}-01`); format9(d, "yyyy-MM") <= fim; d = addMonths5(d, 1)) {
    meses.push(format9(d, "yyyy-MM"));
    if (meses.length > max) {
      throw new ErroValidacao(`Intervalo grande demais: no m\xE1ximo ${max} meses por pedido.`);
    }
  }
  return meses;
}
function validarValorReais(valor, rotulo) {
  if (!Number.isFinite(valor) || valor < 0) throw new ErroValidacao(`${rotulo}: o valor deve ser maior ou igual a zero.`);
  if (Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-6) {
    throw new ErroValidacao(`${rotulo}: use no m\xE1ximo 2 casas decimais (centavos).`);
  }
  return arredondar2(valor);
}
function metaEfetiva(meta, receitasPrevistas) {
  return meta.percentual ? arredondar2(receitasPrevistas * meta.percentual / 100) : arredondar2(meta.valor);
}
function totaisMes(envelopes, meta, retiradasCaixinhas, categorias) {
  const tipo = new Map(categorias.map((c) => [c.id, c.tipo]));
  const receitasPrevistas = arredondar2(
    envelopes.filter((e) => tipo.get(e.categoria_id) === "receita").reduce((s, e) => s + e.valor_orcado, 0)
  );
  const despesasOrcadas = arredondar2(
    envelopes.filter((e) => tipo.get(e.categoria_id) === "despesa").reduce((s, e) => s + e.valor_orcado, 0)
  );
  const metaPoupanca = metaEfetiva(meta, receitasPrevistas);
  return {
    receitasPrevistas,
    retiradasCaixinhas: arredondar2(retiradasCaixinhas),
    despesasOrcadas,
    metaPoupanca,
    disponivel: arredondar2(receitasPrevistas + retiradasCaixinhas - despesasOrcadas - metaPoupanca)
  };
}
function totaisDoEstado(estado, categorias) {
  return totaisMes(
    estado.envelopes,
    {
      valor: estado.orcamento?.meta_poupanca ?? 0,
      percentual: estado.orcamento?.meta_poupanca_percentual ?? null
    },
    estado.retiradasCaixinhas,
    categorias
  );
}
function resolverCategoriaOrcavel(termo, tipo, categorias) {
  const principais = categorias.filter((c) => c.tipo === tipo && !c.categoria_pai_id);
  try {
    return resolver(principais, termo, `Categoria de ${tipo}`);
  } catch (e) {
    const alvo = normalizar(termo);
    const sub = categorias.find((c) => c.categoria_pai_id && (c.id === termo || normalizar(c.nome) === alvo));
    if (sub) {
      const pai = categorias.find((c) => c.id === sub.categoria_pai_id);
      throw new ErroValidacao(
        `"${sub.nome}" \xE9 uma subcategoria${pai ? ` de "${pai.nome}"` : ""}. O or\xE7amento do app \xE9 feito s\xF3 por categoria principal${pai ? ` \u2014 use "${pai.nome}"` : ""}.`
      );
    }
    const outroTipo = categorias.find(
      (c) => c.tipo !== tipo && !c.categoria_pai_id && (c.id === termo || normalizar(c.nome) === alvo)
    );
    if (outroTipo) {
      throw new ErroValidacao(
        `"${outroTipo.nome}" \xE9 uma categoria de ${outroTipo.tipo}. ` + (tipo === "despesa" ? "Receitas previstas s\xE3o definidas com pocketwise_definir_receita_prevista." : "Envelopes de despesa s\xE3o definidos com pocketwise_definir_orcamento.")
      );
    }
    throw e;
  }
}
function planejarMudancas(estados, mudancas, categorias) {
  const porMes = new Map(estados.map((e) => [e.anoMes, e]));
  const nomeCat = new Map(categorias.map((c) => [c.id, c]));
  const meses = [];
  const desbalanceados = [];
  for (const mud of mudancas) {
    const estado = porMes.get(mud.anoMes);
    if (!estado) throw new Error(`Estado do m\xEAs ${mud.anoMes} n\xE3o carregado.`);
    if (estado.orcamento?.status === "fechado") {
      throw new ErroValidacao(
        `O or\xE7amento de ${nomeMesCurto(mud.anoMes)} est\xE1 FECHADO no app; ele n\xE3o pode ser alterado por aqui.`
      );
    }
    const atuais = new Map(estado.envelopes.map((e) => [e.categoria_id, e]));
    const finais = new Map(estado.envelopes.map((e) => [e.categoria_id, { ...e }]));
    const alteracoes = [];
    const upserts = [];
    const vistos = /* @__PURE__ */ new Set();
    for (const item of mud.itens) {
      if (vistos.has(item.categoria_id)) {
        throw new ErroValidacao(`A categoria "${nomeCat.get(item.categoria_id)?.nome}" aparece duas vezes no pedido.`);
      }
      vistos.add(item.categoria_id);
      const cat = nomeCat.get(item.categoria_id);
      if (!cat) throw new ErroValidacao(`Categoria ${item.categoria_id} n\xE3o encontrada.`);
      const atual = atuais.get(item.categoria_id);
      const prioridade = item.prioridade ?? atual?.prioridade ?? "importante";
      const novo = arredondar2(item.valor);
      if (atual && atual.valor_orcado === novo && atual.prioridade === prioridade) continue;
      alteracoes.push({
        categoria_id: item.categoria_id,
        nome: cat.nome,
        tipo: cat.tipo,
        anterior: atual ? atual.valor_orcado : null,
        novo,
        prioridade
      });
      const linha = { categoria_id: item.categoria_id, valor_orcado: novo, prioridade };
      upserts.push(linha);
      finais.set(item.categoria_id, linha);
    }
    const metaAntes = {
      valor: estado.orcamento?.meta_poupanca ?? 0,
      percentual: estado.orcamento?.meta_poupanca_percentual ?? null
    };
    const metaDepois = mud.meta ?? metaAntes;
    const antes = totaisDoEstado(estado, categorias);
    const depois = totaisMes([...finais.values()], metaDepois, estado.retiradasCaixinhas, categorias);
    const metaGravar = {
      meta_poupanca: depois.metaPoupanca,
      meta_poupanca_percentual: metaDepois.percentual
    };
    const metaMudou = metaGravar.meta_poupanca !== arredondar2(metaAntes.valor) || (metaGravar.meta_poupanca_percentual ?? null) !== (metaAntes.percentual ?? null);
    const plano = {
      anoMes: mud.anoMes,
      orcamentoId: estado.orcamento?.id ?? null,
      criarOrcamento: !estado.orcamento,
      alteracoes,
      upserts,
      meta: metaMudou ? metaGravar : null,
      metaAntes,
      antes,
      depois
    };
    if (alteracoes.length === 0 && !plano.meta) {
      plano.criarOrcamento = false;
    }
    if (depois.disponivel < -4e-3 && (alteracoes.length > 0 || plano.meta)) {
      desbalanceados.push(
        `${nomeMesCurto(mud.anoMes)}: receitas ${brl4(depois.receitasPrevistas)}` + (depois.retiradasCaixinhas ? ` + caixinhas ${brl4(depois.retiradasCaixinhas)}` : "") + ` < despesas ${brl4(depois.despesasOrcadas)} + poupan\xE7a ${brl4(depois.metaPoupanca)} (faltam ${brl4(-depois.disponivel)})`
      );
    }
    meses.push(plano);
  }
  if (desbalanceados.length) {
    throw new ErroValidacao(
      "O or\xE7amento ficaria desbalanceado (o app n\xE3o permite salvar assim: receitas devem ser \u2265 despesas + poupan\xE7a):\n" + desbalanceados.map((d) => `  \u2022 ${d}`).join("\n") + "\nAjuste os valores, defina/aumente as receitas previstas (pocketwise_definir_receita_prevista) ou reduza a meta de poupan\xE7a."
    );
  }
  return { meses, semMudancas: meses.every((m) => m.alteracoes.length === 0 && !m.meta) };
}
function mudancasDeCopia(origem, destinos, categorias, opcoes = {}) {
  if (!origem.orcamento) throw new ErroValidacao(`N\xE3o h\xE1 or\xE7amento em ${nomeMesCurto(origem.anoMes)} para copiar.`);
  if (destinos.includes(origem.anoMes)) {
    throw new ErroValidacao("O m\xEAs de origem n\xE3o pode estar entre os destinos.");
  }
  const ajuste = opcoes.ajustePercentual ?? 0;
  if (!Number.isFinite(ajuste) || ajuste <= -100 || ajuste > 500) {
    throw new ErroValidacao("ajuste_percentual deve estar entre -99,99 e 500.");
  }
  const tipo = new Map(categorias.map((c) => [c.id, c.tipo]));
  const incluirReceitas = opcoes.incluirReceitas ?? true;
  const fonte = origem.envelopes.filter(
    (e) => tipo.get(e.categoria_id) === "despesa" || incluirReceitas && tipo.get(e.categoria_id) === "receita"
  );
  if (fonte.length === 0) throw new ErroValidacao(`O or\xE7amento de ${nomeMesCurto(origem.anoMes)} n\xE3o tem envelopes.`);
  const fator = 1 + ajuste / 100;
  const itens = fonte.map((e) => ({
    categoria_id: e.categoria_id,
    valor: arredondar2(e.valor_orcado * fator),
    prioridade: e.prioridade
  }));
  const incluirMeta = opcoes.incluirMeta ?? true;
  const meta = incluirMeta ? origem.orcamento.meta_poupanca_percentual ? { valor: 0, percentual: origem.orcamento.meta_poupanca_percentual } : { valor: arredondar2(origem.orcamento.meta_poupanca * fator), percentual: null } : void 0;
  return destinos.map((anoMes2) => ({ anoMes: anoMes2, itens, meta }));
}
var seta2 = (a, b) => a === b ? brl4(b) : `${brl4(a)} \u2192 ${brl4(b)}`;
function descreverPlanoOrcamento(plano) {
  if (plano.semMudancas) return "Nada a alterar: os valores pedidos j\xE1 est\xE3o gravados.";
  const blocos = [];
  const soma = { antes: { r: 0, d: 0, disp: 0 }, depois: { r: 0, d: 0, disp: 0 } };
  for (const m of plano.meses) {
    soma.antes.r += m.antes.receitasPrevistas;
    soma.antes.d += m.antes.despesasOrcadas;
    soma.antes.disp += m.antes.disponivel;
    soma.depois.r += m.depois.receitasPrevistas;
    soma.depois.d += m.depois.despesasOrcadas;
    soma.depois.disp += m.depois.disponivel;
    if (m.alteracoes.length === 0 && !m.meta) {
      blocos.push(`${nomeMesCurto(m.anoMes)}: sem mudan\xE7as.`);
      continue;
    }
    const linhas = [`${nomeMesCurto(m.anoMes)}${m.criarOrcamento ? " (or\xE7amento novo)" : ""}:`];
    for (const a of m.alteracoes) {
      const rotulo = a.tipo === "receita" ? `${a.nome} (receita prevista)` : a.nome;
      const antes = a.anterior == null ? "n\xE3o or\xE7ado" : brl4(a.anterior);
      linhas.push(`  \u2022 ${rotulo}: ${antes} \u2192 ${brl4(a.novo)}${a.anterior == null ? ` \xB7 prioridade ${a.prioridade}` : ""}`);
    }
    if (m.meta) {
      const descr = (v, p) => p ? `${p}% (${brl4(v)})` : brl4(v);
      linhas.push(
        `  \u2022 Meta de poupan\xE7a: ${descr(m.metaAntes.valor, m.metaAntes.percentual)} \u2192 ${descr(m.meta.meta_poupanca, m.meta.meta_poupanca_percentual)}`
      );
    }
    linhas.push(
      `  Receitas previstas ${seta2(m.antes.receitasPrevistas, m.depois.receitasPrevistas)}` + (m.depois.retiradasCaixinhas ? ` (+ caixinhas ${brl4(m.depois.retiradasCaixinhas)})` : "") + ` \xB7 Despesas or\xE7adas ${seta2(m.antes.despesasOrcadas, m.depois.despesasOrcadas)} \xB7 Poupan\xE7a ${seta2(m.antes.metaPoupanca, m.depois.metaPoupanca)} \xB7 Dispon\xEDvel ${seta2(m.antes.disponivel, m.depois.disponivel)}`
    );
    blocos.push(linhas.join("\n"));
  }
  if (plano.meses.length > 1) {
    const r = (n) => arredondar2(n);
    blocos.push(
      `TOTAL ${plano.meses.length} meses \u2014 receitas previstas ${seta2(r(soma.antes.r), r(soma.depois.r))} \xB7 despesas or\xE7adas ${seta2(r(soma.antes.d), r(soma.depois.d))} \xB7 dispon\xEDvel ${seta2(r(soma.antes.disp), r(soma.depois.disp))}`
    );
  }
  return blocos.join("\n\n");
}

// mcp/pocketwise/projecao.ts
function classificar(l) {
  if (ehParcela(l)) return "parcela";
  if (l.assinatura_id) return "assinatura";
  if (ehFixo(l)) return "recorr\xEAncia";
  if (l.status === "pendente") return "pendente";
  return "realizado";
}
function assinaturaCobraNoMes(a, anoMes2) {
  if (!a.ativa) return false;
  const inicio = a.primeira_cobranca.slice(0, 7);
  if (anoMes2 < inicio) return false;
  if (a.ultima_cobranca && anoMes2 > a.ultima_cobranca.slice(0, 7)) return false;
  return a.frequencia === "anual" ? a.primeira_cobranca.slice(5, 7) === anoMes2.slice(5, 7) : true;
}
function projetarMes(lancamentos, assinaturas, categorias, anoMes2, envelopes) {
  const cat = new Map(categorias.map((c) => [c.id, c]));
  const doMes = lancamentos.filter((l) => getMesEnvelope(l) === anoMes2);
  const despesas = doMes.filter((l) => l.tipo === "despesa");
  const linhas = /* @__PURE__ */ new Map();
  const linha = (id) => {
    if (!linhas.has(id)) {
      linhas.set(id, {
        categoria_id: id,
        nome: cat.get(id)?.nome ?? "(sem categoria)",
        comprometido: 0,
        porTipo: {},
        orcado: null,
        itens: []
      });
    }
    return linhas.get(id);
  };
  const somar = (id, tipo, valor, descricao) => {
    const l = linha(id);
    l.comprometido += valor;
    l.porTipo[tipo] = (l.porTipo[tipo] ?? 0) + valor;
    l.itens.push({ tipo, valor, descricao });
  };
  for (const l of despesas) {
    const descricao = (l.observacao || "sem descri\xE7\xE3o") + (ehParcela(l) ? ` (${l.parcela_atual}/${l.parcela_total})` : "") + ` \xB7 ${l.status}`;
    somar(l.categoria_id ?? "-", classificar(l), l.valor, descricao);
  }
  const jaGeradas = new Set(despesas.filter((l) => l.assinatura_id).map((l) => l.assinatura_id));
  for (const a of assinaturas) {
    if (jaGeradas.has(a.id) || !assinaturaCobraNoMes(a, anoMes2)) continue;
    somar(a.categoria_id, "assinatura (prevista)", a.valor, `${a.nome} (${a.frequencia}, ainda n\xE3o lan\xE7ada)`);
  }
  if (envelopes) {
    for (const e of envelopes) {
      if (cat.get(e.categoria_id)?.tipo !== "despesa") continue;
      linha(e.categoria_id).orcado = e.valor_orcado;
    }
  }
  const resultado = [...linhas.values()].map((l) => ({
    ...l,
    comprometido: arredondar2(l.comprometido),
    porTipo: Object.fromEntries(Object.entries(l.porTipo).map(([k, v]) => [k, arredondar2(v)])),
    itens: l.itens.sort((a, b) => b.valor - a.valor)
  }));
  resultado.sort((a, b) => b.comprometido - a.comprometido);
  const porTipo = {};
  for (const l of resultado) {
    for (const [k, v] of Object.entries(l.porTipo)) {
      porTipo[k] = arredondar2((porTipo[k] ?? 0) + v);
    }
  }
  return {
    anoMes: anoMes2,
    categorias: resultado,
    totalComprometido: arredondar2(resultado.reduce((s, l) => s + l.comprometido, 0)),
    porTipo,
    receitasLancadas: arredondar2(doMes.filter((l) => l.tipo === "receita").reduce((s, l) => s + l.valor, 0)),
    totalOrcado: envelopes ? arredondar2(
      envelopes.filter((e) => cat.get(e.categoria_id)?.tipo === "despesa").reduce((s, e) => s + e.valor_orcado, 0)
    ) : null
  };
}
var brl5 = (n) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
function formatarProjecao(r, nomeMes2, detalhar = true) {
  const out = [
    `Proje\xE7\xE3o de ${nomeMes2} \u2014 j\xE1 comprometido: ${brl5(r.totalComprometido)}` + (r.totalOrcado != null ? ` de ${brl5(r.totalOrcado)} or\xE7ados (sobra ${brl5(arredondar2(r.totalOrcado - r.totalComprometido))})` : " (m\xEAs sem or\xE7amento)"),
    `Por tipo: ${Object.entries(r.porTipo).map(([k, v]) => `${k} ${brl5(v)}`).join(" \xB7 ") || "nada lan\xE7ado"}`,
    `Receitas j\xE1 lan\xE7adas no m\xEAs: ${brl5(r.receitasLancadas)}`,
    "",
    "Por categoria:"
  ];
  for (const l of r.categorias) {
    const comp = l.orcado != null ? ` / or\xE7ado ${brl5(l.orcado)} \u2192 ${l.comprometido > l.orcado ? `ESTOURA em ${brl5(arredondar2(l.comprometido - l.orcado))}` : `sobra ${brl5(arredondar2(l.orcado - l.comprometido))}`}` : "";
    out.push(`\u2022 ${l.nome}: ${brl5(l.comprometido)}${comp}`);
    if (detalhar) {
      for (const i of l.itens.slice(0, 8)) out.push(`    - ${i.tipo}: ${brl5(i.valor)} \xB7 ${i.descricao}`);
      if (l.itens.length > 8) out.push(`    - \u2026 mais ${l.itens.length - 8} item(ns)`);
    }
  }
  return out.join("\n");
}

// mcp/pocketwise/relatorios.ts
import { addMonths as addMonths6, format as format10, parseISO as parseISO8, startOfMonth as startOfMonth4 } from "date-fns";
import { ptBR as ptBR2 } from "date-fns/locale";
var r2 = (n) => Math.round(n * 100) / 100;
var brl6 = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
var pct = (parte, todo) => todo > 0 ? `${Math.round(parte / todo * 1e3) / 10}%` : "\u2014";
var dataBr2 = (d) => format10(parseISO8(d), "dd/MM/yyyy");
var nomeMes = (anoMes2) => format10(parseISO8(`${anoMes2}-01`), "MMMM 'de' yyyy", { locale: ptBR2 });
var efetivado = (l) => l.status === "pago" || l.status === "projetado";
function mesesAte(ultimo, quantidade) {
  const base = parseISO8(`${ultimo}-01`);
  return Array.from({ length: quantidade }, (_, i) => format10(addMonths6(base, i - quantidade + 1), "yyyy-MM"));
}
function limitesMeses(primeiro, ultimo) {
  const fim = format10(addMonths6(parseISO8(`${ultimo}-01`), 1), "yyyy-MM-dd");
  const fimReal = format10(new Date(parseISO8(fim).getTime() - 864e5), "yyyy-MM-dd");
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
  const partes = [dataBr2(l.data), brl6(l.valor), n.cat.get(l.categoria_id ?? "") ?? "Sem categoria"];
  if (l.observacao) partes.push(`"${l.observacao}"`);
  if (l.cartao_id) partes.push(`cart\xE3o ${n.cartao.get(l.cartao_id)?.nome ?? "?"}`);
  return partes.join(" \xB7 ");
}
function resumoMes(lancamentos, ctx, anoMes2) {
  const n = nomes(ctx);
  const doMes = lancamentos.filter((l) => getMesEnvelope(l) === anoMes2);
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
    anoMes: anoMes2,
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
    `Receitas: ${brl6(r.receitas)} \xB7 Despesas: ${brl6(r.despesas)} \xB7 Saldo do m\xEAs: ${brl6(r.saldo)}` + (r.receitas > 0 ? ` (taxa de poupan\xE7a ${pct(r.saldo, r.receitas)})` : ""),
    "",
    "Despesas por categoria:"
  ];
  for (const c of r.despesasPorCategoria) {
    linhas.push(`  - ${c.categoria}: ${brl6(c.total)} (${pct(c.total, r.despesas)})`);
    if (c.subcategorias.length > 1 || c.subcategorias[0] && c.subcategorias[0][0] !== "(sem subcategoria)") {
      for (const [sub, v] of c.subcategorias) linhas.push(`      \xB7 ${sub}: ${brl6(v)}`);
    }
  }
  if (r.receitasPorCategoria.length) {
    linhas.push("", "Receitas por categoria:", ...r.receitasPorCategoria.map(([c, v]) => `  - ${c}: ${brl6(v)}`));
  }
  linhas.push("", "Despesas por forma de pagamento:", ...r.porFormaPagamento.map(([f, v]) => `  - ${f}: ${brl6(v)}`));
  if (r.porCartao.length) {
    linhas.push("", "Despesas por cart\xE3o:");
    for (const c of r.porCartao) {
      linhas.push(`  - ${c.cartao}: ${brl6(c.total)}`);
      if (c.porPortador.length > 1) for (const [p, v] of c.porPortador) linhas.push(`      \xB7 ${p}: ${brl6(v)}`);
    }
  }
  if (r.porTag.length) linhas.push("", "Por tag:", ...r.porTag.map(([t, v]) => `  - ${t}: ${brl6(v)}`));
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
  const porMes = meses.map((anoMes2) => {
    const doMes = ok.filter((l) => getMesEnvelope(l) === anoMes2);
    const receitas = r2(doMes.filter((l) => l.tipo === "receita").reduce((s, l) => s + l.valor, 0));
    const despesas2 = r2(doMes.filter((l) => l.tipo === "despesa").reduce((s, l) => s + l.valor, 0));
    return { anoMes: anoMes2, receitas, despesas: despesas2, saldo: r2(receitas - despesas2) };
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
    `M\xE9dia mensal: receitas ${brl6(e.mediaReceitas)} \xB7 despesas ${brl6(e.mediaDespesas)}`,
    "",
    "M\xEAs a m\xEAs:",
    ...e.meses.map((m) => `  - ${m.anoMes}: receitas ${brl6(m.receitas)} \xB7 despesas ${brl6(m.despesas)} \xB7 saldo ${brl6(m.saldo)}`),
    "",
    `Principais categorias de despesa (valores por m\xEAs: ${e.meses.map((m) => m.anoMes).join(", ")}):`,
    ...e.categorias.map((c) => `  - ${c.categoria} (m\xE9dia ${brl6(c.media)}): ${c.porMes.map(brl6).join(" | ")}`),
    "",
    "Obs.: o m\xEAs atual pode estar incompleto."
  ];
  return linhas.join("\n");
}
function faturasCartoes(abertos, cartoes, hoje, mesesFuturos = 12) {
  return cartoes.filter((c) => c.ativo).map((cartao) => {
    const doCartao = abertos.filter((l) => l.cartao_id === cartao.id && l.status !== "pago");
    const atual = format10(calcularFaturaAtual(cartao, hoje), "yyyy-MM");
    const limiteMes = format10(addMonths6(startOfMonth4(hoje), mesesFuturos), "yyyy-MM");
    const porMes = /* @__PURE__ */ new Map();
    for (const l of doCartao) {
      const mes = format10(getMesFaturaLancamento(l, cartao), "yyyy-MM");
      if (mes > limiteMes) continue;
      const atualMes = porMes.get(mes) ?? { total: 0, itens: 0 };
      porMes.set(mes, { total: r2(atualMes.total + valorAssinadoFatura(l)), itens: atualMes.itens + 1 });
    }
    const faturas = [...porMes.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([anoMes2, v]) => ({
      anoMes: anoMes2,
      total: v.total,
      itens: v.itens,
      atual: anoMes2 === atual,
      fechada: isFaturaFechada(parseISO8(`${anoMes2}-01`), cartao, hoje)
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
      f.limite ? `  Limite: ${brl6(f.limite)} \xB7 usado ${brl6(f.limiteUsado)} (${pct(f.limiteUsado, f.limite)}) \xB7 dispon\xEDvel ${brl6(r2(f.limite - f.limiteUsado))}` : `  Limite comprometido: ${brl6(f.limiteUsado)} (limite n\xE3o cadastrado)`
    );
    if (f.faturas.length === 0) linhas.push("  Nenhuma fatura em aberto.");
    for (const ft of f.faturas) {
      const rotulo = ft.anoMes < f.faturaAtual ? "ANTERIOR, em aberto" : ft.atual ? "atual" : ft.fechada ? "fechada" : "futura";
      linhas.push(`  - vence em ${ft.anoMes}: ${brl6(ft.total)} (${ft.itens} itens, ${rotulo})`);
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
    `Contas banc\xE1rias (total ${brl6(totalContas)}):`,
    ...ativas.length ? ativas.map((c) => `  - ${c.nome}${c.tipo ? ` (${c.tipo})` : ""}: ${brl6(c.saldo_atual ?? 0)}`) : ["  (nenhuma)"],
    "",
    `Caixinhas, objetivos e investimentos (total ${brl6(totalCaix)}):`
  ];
  if (caix.length === 0) linhas.push("  (nenhuma)");
  for (const c of caix) {
    const valor = c.valor_mercado ?? c.saldo_atual;
    let extra = "";
    if (c.meta_valor) {
      extra = ` \xB7 meta ${brl6(c.meta_valor)} (${pct(valor, c.meta_valor)})`;
      if (c.prazo_data) {
        const mesesRest = Math.max(
          0,
          (parseISO8(c.prazo_data).getFullYear() - parseISO8(hoje).getFullYear()) * 12 + parseISO8(c.prazo_data).getMonth() - parseISO8(hoje).getMonth()
        );
        const falta = Math.max(0, c.meta_valor - valor);
        extra += ` \xB7 prazo ${dataBr2(c.prazo_data)}`;
        if (falta > 0) extra += mesesRest > 0 ? ` \xB7 faltam ${brl6(falta)} (~${brl6(r2(falta / mesesRest))}/m\xEAs)` : ` \xB7 faltam ${brl6(falta)} (prazo vencido)`;
      }
    }
    linhas.push(`  - ${c.nome} [${c.tipo}${c.status !== "ativa" ? `, ${c.status}` : ""}]: ${brl6(valor)}${extra}`);
  }
  linhas.push("", `Total (contas + caixinhas): ${brl6(r2(totalContas + totalCaix))}`);
  return linhas.join("\n");
}
function formatarAssinaturas(assinaturas, ctx) {
  const n = nomes(ctx);
  const ativas = assinaturas.filter((a) => a.ativa);
  if (ativas.length === 0) return "Nenhuma assinatura ativa.";
  const mensal = (a) => a.frequencia === "anual" ? a.valor / 12 : a.valor;
  const total = r2(ativas.reduce((s, a) => s + mensal(a), 0));
  return [
    `Assinaturas ativas: ${ativas.length} \xB7 custo mensal equivalente ${brl6(total)} \xB7 anual ${brl6(r2(total * 12))}`,
    ...[...ativas].sort((a, b) => mensal(b) - mensal(a)).map(
      (a) => `  - ${a.nome}: ${brl6(a.valor)}/${a.frequencia === "anual" ? "ano" : "m\xEAs"} \xB7 dia ${a.dia_cobranca} \xB7 ${n.cat.get(a.categoria_id) ?? "Sem categoria"}` + (a.cartao_id ? ` \xB7 cart\xE3o ${n.cartao.get(a.cartao_id)?.nome ?? "?"}` : "")
    )
  ].join("\n");
}
function formatarOrcamento(orcamento, categoriasBudget, lancamentos, categorias, anoMes2) {
  if (!orcamento) return `N\xE3o h\xE1 or\xE7amento cadastrado para ${nomeMes(anoMes2)}.`;
  const envelopes = gerarEnvelopesDigitais(
    categoriasBudget,
    lancamentos,
    categorias,
    `${anoMes2}-01`
  ).sort((a, b) => b.percentual_usado - a.percentual_usado);
  const orcado = r2(envelopes.reduce((s, e) => s + e.valor_orcado, 0));
  const gasto = r2(envelopes.reduce((s, e) => s + e.valor_gasto, 0));
  const rotulo = { saudavel: "ok", atencao: "ATEN\xC7\xC3O", critico: "ESTOURADO" };
  return [
    `Or\xE7amento de ${nomeMes(anoMes2)} (${orcamento.status}) \xB7 meta de poupan\xE7a ${brl6(orcamento.meta_poupanca)}`,
    `Total or\xE7ado ${brl6(orcado)} \xB7 gasto ${brl6(gasto)} (${pct(gasto, orcado)}) \xB7 dispon\xEDvel ${brl6(r2(orcado - gasto))}`,
    "",
    "Envelopes (do mais usado ao menos usado):",
    ...envelopes.map(
      (e) => `  - ${e.categoria.nome}: gasto ${brl6(e.valor_gasto)} de ${brl6(e.valor_orcado)} (${e.percentual_usado}%) \xB7 dispon\xEDvel ${brl6(e.valor_disponivel)} \xB7 ${rotulo[e.status] ?? e.status} \xB7 prioridade ${e.prioridade}`
    )
  ].join("\n");
}

// mcp/pocketwise/ferramentasOrcamento.ts
var LEITURA = { readOnlyHint: true, openWorldHint: false };
var ESCRITA = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
var anoMes = z.string().regex(/^\d{4}-\d{2}$/, "Use AAAA-MM");
var confirmar = z.boolean().optional().describe("true = grava. Omitido/false = s\xF3 pr\xE9via (nada \xE9 gravado).");
var intervalo = {
  mes_inicio: anoMes.describe("Primeiro m\xEAs AAAA-MM"),
  mes_fim: anoMes.optional().describe("\xDAltimo m\xEAs AAAA-MM (padr\xE3o: igual a mes_inicio; m\xE1x. 24 meses)")
};
var itensSchema = z.array(
  z.object({
    categoria: z.string().min(1).describe("Nome ou id da categoria PRINCIPAL"),
    valor: z.number().min(0).describe("Valor em R$ (at\xE9 2 casas)"),
    prioridade: z.enum(PRIORIDADES).optional().describe("S\xF3 para envelopes novos ou para mudar")
  })
).min(1).max(60);
var mesAtual = () => hojeBrasil().slice(0, 7);
var mesSeguinte = (m) => format11(addMonths7(parseISO9(`${m}-01`), 1), "yyyy-MM");
async function contexto(obterSessao) {
  const sessao = await obterSessao();
  const fam = await familiaAtiva(sessao);
  const ctx = await carregarContexto(sessao.sb, fam.familyId);
  return { sessao, fam, ctx };
}
async function aplicarOrcamento(sessao, fam, ctx, meses, montar, gravar, titulo) {
  const estados = await carregarEstadosMeses(sessao.sb, fam.familyId, meses);
  const plano = planejarMudancas(estados, montar(estados), ctx.categorias);
  const previa = descreverPlanoOrcamento(plano);
  if (!gravar) {
    return texto(
      `PR\xC9VIA (nada foi gravado) \u2014 ${titulo} \u2014 fam\xEDlia ${fam.nome}

${previa}` + (plano.semMudancas ? "" : "\n\nPara gravar, chame novamente com os mesmos par\xE2metros e confirmar=true.")
    );
  }
  if (plano.semMudancas) {
    return texto(`\u2705 Nada a gravar: o or\xE7amento j\xE1 est\xE1 como pedido (fam\xEDlia ${fam.nome}).`);
  }
  const r = await gravarPlanoOrcamento(sessao.sb, fam, plano);
  return texto(
    `\u2705 Gravado \u2014 ${titulo} \u2014 fam\xEDlia ${fam.nome}: ${r.meses} m\xEAs(es), ${r.envelopes} envelope(s)` + (r.orcamentosCriados ? `, ${r.orcamentosCriados} or\xE7amento(s) novo(s)` : "") + `.

${previa}`
  );
}
function itensResolvidos(itens, tipo, ctx) {
  return itens.map((i) => {
    const cat = resolverCategoriaOrcavel(i.categoria, tipo, ctx.categorias);
    return {
      categoria_id: cat.id,
      valor: validarValorReais(i.valor, cat.nome),
      prioridade: i.prioridade
    };
  });
}
function registrarFerramentasOrcamento(server, obterSessao) {
  server.registerTool(
    "pocketwise_orcamento_mes",
    {
      title: "Or\xE7amento do m\xEAs (ou de v\xE1rios meses)",
      description: 'Envelopes do or\xE7amento: valor or\xE7ado, gasto, dispon\xEDvel e situa\xE7\xE3o de cada categoria, receitas previstas, meta de poupan\xE7a e quanto sobra para or\xE7ar. Use "mes" para um m\xEAs ou mes_inicio/mes_fim para v\xE1rios (m\xE1x. 24).',
      inputSchema: {
        mes: anoMes.optional().describe("M\xEAs AAAA-MM (padr\xE3o: m\xEAs atual)"),
        mes_inicio: anoMes.optional(),
        mes_fim: anoMes.optional()
      },
      annotations: LEITURA
    },
    (args) => executar(async () => {
      const { sessao, fam, ctx } = await contexto(obterSessao);
      const inicio = args.mes_inicio ?? args.mes ?? mesAtual();
      const meses = mesesIntervalo(inicio, args.mes_fim ?? (args.mes_inicio ? args.mes_inicio : inicio));
      const estados = await carregarEstadosMeses(sessao.sb, fam.familyId, meses);
      const { inicio: d0, fim: d1 } = limitesMeses(meses[0], meses[meses.length - 1]);
      const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, d0, d1);
      const blocos = estados.map((e) => {
        const orc = e.orcamento ? { mes_referencia: e.orcamento.mes_referencia, meta_poupanca: e.orcamento.meta_poupanca, status: e.orcamento.status } : null;
        const budgets = e.envelopes.map((x) => ({ ...x, orcamento_id: e.orcamento?.id ?? "" }));
        let txt = formatarOrcamento(orc, budgets, lancs, ctx.categorias, e.anoMes);
        if (e.orcamento) {
          const t = totaisDoEstado(e, ctx.categorias);
          txt += `
Receitas previstas ${brl6(t.receitasPrevistas)}` + (t.retiradasCaixinhas ? ` + caixinhas ${brl6(t.retiradasCaixinhas)}` : "") + ` \xB7 despesas or\xE7adas ${brl6(t.despesasOrcadas)} \xB7 poupan\xE7a ${brl6(t.metaPoupanca)}` + (e.orcamento.meta_poupanca_percentual ? ` (${e.orcamento.meta_poupanca_percentual}%)` : "") + ` \xB7 dispon\xEDvel para or\xE7ar ${brl6(t.disponivel)}`;
        }
        return txt;
      });
      return texto(`Fam\xEDlia ${fam.nome}

${blocos.join("\n\n")}`);
    })
  );
  server.registerTool(
    "pocketwise_definir_orcamento",
    {
      title: "Definir envelopes do or\xE7amento",
      description: "Define o valor or\xE7ado de categorias de DESPESA (envelopes) em um m\xEAs ou intervalo (mes_inicio..mes_fim, m\xE1x. 24). Aceita lote: itens=[{categoria, valor}]. S\xF3 categorias principais (o app n\xE3o or\xE7a subcategorias). O valor informado SUBSTITUI o atual (n\xE3o soma); categorias fora da lista ficam como est\xE3o. DUAS ETAPAS: sem confirmar devolve a pr\xE9via (antes \u2192 depois, total or\xE7ado, receitas previstas e dispon\xEDvel); mostre ao usu\xE1rio e repita com confirmar=true. Como no app, \xE9 recusado se receitas previstas + caixinhas < despesas + poupan\xE7a. Antes de sugerir valores, consulte pocketwise_media_gastos_categoria e pocketwise_projecao_mes.",
      inputSchema: { ...intervalo, itens: itensSchema, confirmar },
      annotations: ESCRITA
    },
    (args) => executar(async () => {
      const { sessao, fam, ctx } = await contexto(obterSessao);
      const meses = mesesIntervalo(args.mes_inicio, args.mes_fim);
      const itens = itensResolvidos(args.itens, "despesa", ctx);
      return aplicarOrcamento(
        sessao,
        fam,
        ctx,
        meses,
        () => meses.map((m) => ({ anoMes: m, itens })),
        !!args.confirmar,
        "envelopes"
      );
    })
  );
  server.registerTool(
    "pocketwise_definir_receita_prevista",
    {
      title: "Definir receitas previstas do or\xE7amento",
      description: 'Define as receitas previstas do or\xE7amento (categorias de RECEITA, ex.: Sal\xE1rio) em um m\xEAs ou intervalo. No app elas ficam junto dos envelopes e formam a base do "dispon\xEDvel para or\xE7ar". Lote: itens=[{categoria, valor}]. Valor SUBSTITUI o atual. DUAS ETAPAS (pr\xE9via \u2192 confirmar=true). Se a meta de poupan\xE7a for em %, ela \xE9 recalculada.',
      inputSchema: { ...intervalo, itens: itensSchema, confirmar },
      annotations: ESCRITA
    },
    (args) => executar(async () => {
      const { sessao, fam, ctx } = await contexto(obterSessao);
      const meses = mesesIntervalo(args.mes_inicio, args.mes_fim);
      const itens = itensResolvidos(args.itens, "receita", ctx);
      return aplicarOrcamento(
        sessao,
        fam,
        ctx,
        meses,
        () => meses.map((m) => ({ anoMes: m, itens })),
        !!args.confirmar,
        "receitas previstas"
      );
    })
  );
  server.registerTool(
    "pocketwise_copiar_orcamento",
    {
      title: "Copiar or\xE7amento para outros meses",
      description: "Copia envelopes (e, por padr\xE3o, receitas previstas e meta de poupan\xE7a) de mes_origem para os meses de mes_inicio..mes_fim, com ajuste_percentual opcional (ex.: 5 = +5%, -10 = \u221210%). Destino = origem \xD7 (1 + ajuste): repetir n\xE3o acumula. Categorias que s\xF3 existem no destino ficam intactas (nada \xE9 apagado). DUAS ETAPAS (pr\xE9via \u2192 confirmar=true).",
      inputSchema: {
        mes_origem: anoMes.describe("M\xEAs AAAA-MM de onde copiar"),
        ...intervalo,
        ajuste_percentual: z.number().optional().describe("Ajuste em % sobre os valores da origem (padr\xE3o 0)"),
        incluir_receitas: z.boolean().optional().describe("Copiar receitas previstas (padr\xE3o true)"),
        incluir_meta: z.boolean().optional().describe("Copiar a meta de poupan\xE7a (padr\xE3o true)"),
        confirmar
      },
      annotations: ESCRITA
    },
    (args) => executar(async () => {
      const { sessao, fam, ctx } = await contexto(obterSessao);
      validarAnoMes(args.mes_origem, "mes_origem");
      const destinos = mesesIntervalo(args.mes_inicio, args.mes_fim);
      const [origem] = await carregarEstadosMeses(sessao.sb, fam.familyId, [args.mes_origem]);
      const mudancas = mudancasDeCopia(origem, destinos, ctx.categorias, {
        ajustePercentual: args.ajuste_percentual,
        incluirReceitas: args.incluir_receitas,
        incluirMeta: args.incluir_meta
      });
      const ajuste = args.ajuste_percentual ? ` com ajuste de ${args.ajuste_percentual > 0 ? "+" : ""}${args.ajuste_percentual}%` : "";
      return aplicarOrcamento(
        sessao,
        fam,
        ctx,
        destinos,
        () => mudancas,
        !!args.confirmar,
        `c\xF3pia de ${nomeMesCurto(args.mes_origem)}${ajuste}`
      );
    })
  );
  server.registerTool(
    "pocketwise_definir_meta_poupanca",
    {
      title: "Definir meta de poupan\xE7a",
      description: "Define a meta de poupan\xE7a do or\xE7amento em um m\xEAs ou intervalo: valor fixo em R$ (valor) OU percentual das receitas previstas (percentual) \u2014 informe s\xF3 um. DUAS ETAPAS (pr\xE9via \u2192 confirmar=true). Recusado se deixar o or\xE7amento desbalanceado (regra do app).",
      inputSchema: {
        ...intervalo,
        valor: z.number().min(0).optional().describe("Meta em R$"),
        percentual: z.number().gt(0).max(100).optional().describe("Meta em % das receitas previstas"),
        confirmar
      },
      annotations: ESCRITA
    },
    (args) => executar(async () => {
      if (args.valor == null === (args.percentual == null)) {
        throw new ErroValidacao('Informe a meta em "valor" (R$) OU em "percentual", n\xE3o os dois (nem nenhum).');
      }
      if (args.percentual != null && Math.abs(args.percentual * 100 - Math.round(args.percentual * 100)) > 1e-6) {
        throw new ErroValidacao("percentual: use no m\xE1ximo 2 casas decimais.");
      }
      const meta = args.valor != null ? { valor: validarValorReais(args.valor, "Meta de poupan\xE7a"), percentual: null } : { valor: 0, percentual: arredondar2(args.percentual) };
      const { sessao, fam, ctx } = await contexto(obterSessao);
      const meses = mesesIntervalo(args.mes_inicio, args.mes_fim);
      return aplicarOrcamento(
        sessao,
        fam,
        ctx,
        meses,
        () => meses.map((m) => ({ anoMes: m, itens: [], meta })),
        !!args.confirmar,
        "meta de poupan\xE7a"
      );
    })
  );
  server.registerTool(
    "pocketwise_media_gastos_categoria",
    {
      title: "M\xE9dia de gastos por categoria",
      description: 'Hist\xF3rico dos \xFAltimos N meses completos (padr\xE3o 6, m\xE1x. 24) por categoria e subcategoria: m\xE9dia, mediana, m\xEDnimo, m\xE1ximo, desvio-padr\xE3o, total por m\xEAs e tend\xEAncia (subindo/est\xE1vel/caindo). Mesmo crit\xE9rio dos envelopes (pagos + projetados; parcelas no m\xEAs da fatura; m\xEAs sem gasto = 0). Op\xE7\xF5es: excluir_outliers ("moderado"/"extremo", ex.: quita\xE7\xF5es pontuais), excluir_lancamentos (ids), excluir_categorias, separar_fixos (recorr\xEAncias/assinaturas x vari\xE1veis), incluir_parcelas. Os exclu\xEDdos s\xE3o listados. Use antes de sugerir valores de envelope \u2014 prefira a mediana quando houver meses at\xEDpicos.',
      inputSchema: {
        meses: z.number().int().min(1).max(24).optional().describe("Quantidade de meses (padr\xE3o 6)"),
        incluir_mes_atual: z.boolean().optional().describe("Incluir o m\xEAs corrente, ainda incompleto (padr\xE3o false)"),
        categoria: z.string().optional().describe("Analisar s\xF3 esta categoria (nome ou id)"),
        excluir_outliers: z.enum(["nenhum", "moderado", "extremo"]).optional().describe('Exclui lan\xE7amentos muito acima do padr\xE3o da categoria (padr\xE3o "nenhum")'),
        excluir_lancamentos: z.array(z.string()).optional().describe("ids de lan\xE7amentos a ignorar"),
        excluir_categorias: z.array(z.string()).optional().describe("Categorias ou subcategorias a ignorar"),
        separar_fixos: z.boolean().optional().describe("Separar gastos fixos (recorr\xEAncias, assinaturas e categorias marcadas como Despesa Fixa) dos vari\xE1veis"),
        incluir_parcelas: z.boolean().optional().describe("Incluir parcelas de cart\xE3o (padr\xE3o true)")
      },
      annotations: LEITURA
    },
    (args) => executar(async () => {
      const { sessao, fam, ctx } = await contexto(obterSessao);
      const ultimo = args.incluir_mes_atual ? mesAtual() : format11(addMonths7(parseISO9(`${mesAtual()}-01`), -1), "yyyy-MM");
      const meses = mesesAte(ultimo, args.meses ?? 6);
      const { inicio, fim } = limitesMeses(meses[0], meses[meses.length - 1]);
      const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim);
      const excluirCategoriaIds = (args.excluir_categorias ?? []).map(
        (c) => resolver(ctx.categorias, c, "Categoria a excluir").id
      );
      const r = mediaGastosPorCategoria(lancs, ctx.categorias, meses, {
        excluirIds: args.excluir_lancamentos,
        excluirCategoriaIds,
        outliers: args.excluir_outliers ?? "nenhum",
        separarFixos: args.separar_fixos,
        incluirParcelas: args.incluir_parcelas
      });
      if (args.categoria) {
        const alvo = resolver(
          ctx.categorias.filter((c) => !c.categoria_pai_id),
          args.categoria,
          "Categoria"
        );
        r.categorias = r.categorias.filter((c) => c.id === alvo.id);
        if (r.categorias.length === 0) return texto(`Sem gastos em "${alvo.nome}" no per\xEDodo.`);
      }
      return texto(`Fam\xEDlia ${fam.nome}

${formatarMediaGastos(r)}`);
    })
  );
  server.registerTool(
    "pocketwise_projecao_mes",
    {
      title: "Proje\xE7\xE3o de um m\xEAs",
      description: "O que j\xE1 est\xE1 comprometido num m\xEAs (padr\xE3o: o pr\xF3ximo) por categoria: parcelas de cart\xE3o, recorr\xEAncias, assinaturas (inclusive as ainda n\xE3o lan\xE7adas), pendentes e o que j\xE1 foi gasto \u2014 comparado com o or\xE7amento do m\xEAs, se existir. Use para planejar meses futuros e checar se os envelopes cobrem os compromissos.",
      inputSchema: {
        mes: anoMes.optional().describe("M\xEAs AAAA-MM (padr\xE3o: pr\xF3ximo m\xEAs)"),
        detalhar: z.boolean().optional().describe("Listar os itens de cada categoria (padr\xE3o true)")
      },
      annotations: LEITURA
    },
    (args) => executar(async () => {
      const { sessao, fam, ctx } = await contexto(obterSessao);
      const mes = args.mes ?? mesSeguinte(mesAtual());
      validarAnoMes(mes);
      const { inicio, fim } = limitesMeses(mes, mes);
      const [lancs, estados, assin] = await Promise.all([
        lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim),
        carregarEstadosMeses(sessao.sb, fam.familyId, [mes]),
        sessao.sb.from("assinaturas").select("id, nome, valor, frequencia, categoria_id, primeira_cobranca, ultima_cobranca, ativa").eq("family_id", fam.familyId).eq("ativa", true)
      ]);
      if (assin.error) throw new Error(`Erro ao buscar assinaturas: ${assin.error.message}`);
      const estado = estados[0];
      const r = projetarMes(
        lancs,
        (assin.data ?? []).map((a) => ({ ...a, valor: Number(a.valor) })),
        ctx.categorias,
        mes,
        estado.orcamento ? estado.envelopes : null
      );
      return texto(`Fam\xEDlia ${fam.nome}

${formatarProjecao(r, nomeMes(mes), args.detalhar ?? true)}`);
    })
  );
}

// mcp/pocketwise/ferramentas.ts
var INSTRUCOES_SERVIDOR = 'Ferramentas do PocketWise: finan\xE7as da fam\xEDlia ativa do usu\xE1rio (pt-BR, valores em R$). AN\xC1LISE: consulte os dados antes de opinar (pocketwise_resumo_mes, pocketwise_evolucao_mensal, pocketwise_faturas_cartoes, pocketwise_patrimonio, pocketwise_assinaturas, pocketwise_orcamento_mes) e baseie-se nos n\xFAmeros. OR\xC7AMENTO: antes de sugerir valores de envelope, consulte pocketwise_media_gastos_categoria (prefira a mediana; use excluir_outliers ou excluir_lancamentos para gastos pontuais, como quita\xE7\xF5es) e, para meses futuros, pocketwise_projecao_mes (parcelas, recorr\xEAncias e assinaturas j\xE1 comprometidas). Para montar o or\xE7amento: pocketwise_definir_receita_prevista primeiro, depois pocketwise_definir_orcamento (envelopes), pocketwise_definir_meta_poupanca ou pocketwise_copiar_orcamento. O app s\xF3 or\xE7a categorias principais e n\xE3o aceita or\xE7amento desbalanceado (receitas previstas + caixinhas \u2265 despesas + poupan\xE7a). LAN\xC7AMENTOS: antes de lan\xE7ar, use pocketwise_contexto (categorias, cart\xF5es com portadores e contas). Para ajustar um lan\xE7amento, ache o id com pocketwise_buscar_lancamentos e use pocketwise_editar_lancamento (em parcelas/recorr\xEAncias, escopo "este_e_proximos" ou "todos_do_grupo"). Excluir lan\xE7amentos n\xE3o \xE9 poss\xEDvel por aqui: oriente o usu\xE1rio a fazer no app. TODA ferramenta que grava funciona em duas etapas: chame SEM confirmar para obter a pr\xE9via (antes \u2192 depois), mostre-a ao usu\xE1rio e s\xF3 ent\xE3o repita com confirmar=true. Nunca confirme poss\xEDveis duplicados sem o usu\xE1rio pedir. Se faltar informa\xE7\xE3o (forma de pagamento, cart\xE3o, conta, categoria, meses), pergunte em vez de supor.';
var LEITURA2 = { readOnlyHint: true, openWorldHint: false };
var mesSchema = z2.string().regex(/^\d{4}-\d{2}$/, "Use AAAA-MM").optional().describe("M\xEAs no formato AAAA-MM (padr\xE3o: m\xEAs atual)");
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
        data_inicio: z2.string().optional().describe("AAAA-MM-DD (padr\xE3o: 30 dias atr\xE1s)"),
        data_fim: z2.string().optional().describe("AAAA-MM-DD (padr\xE3o: hoje + 1 ano, para incluir futuros)"),
        tipo: z2.enum(["despesa", "receita"]).optional(),
        categoria: z2.string().optional().describe("Nome ou id da categoria"),
        cartao: z2.string().optional().describe("Nome ou id do cart\xE3o"),
        texto: z2.string().optional().describe("Trecho da observa\xE7\xE3o"),
        tag: z2.string().optional(),
        limite: z2.number().int().min(1).max(200).optional().describe("M\xE1ximo de resultados (padr\xE3o 50)")
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    (args) => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const hoje = hojeBrasil();
      const inicio = args.data_inicio ?? format12(subDays(/* @__PURE__ */ new Date(`${hoje}T00:00:00`), 30), "yyyy-MM-dd");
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
        tipo: z2.enum(["despesa", "receita"]),
        valor: z2.number().positive().optional().describe("Valor TOTAL em R$ (na compra parcelada, o total da compra). Omita se usar moeda."),
        data: z2.string().describe("Data da compra/transa\xE7\xE3o AAAA-MM-DD"),
        categoria: z2.string().describe("Nome ou id da categoria principal (ou de uma subcategoria)"),
        subcategoria: z2.string().optional(),
        forma_pagamento: z2.enum(FORMAS_PAGAMENTO),
        cartao: z2.string().optional().describe("Nome ou id do cart\xE3o (obrigat\xF3rio no cr\xE9dito)"),
        portador: z2.string().optional().describe("Quem usou o cart\xE3o (titular ou adicional)"),
        conta: z2.string().optional().describe("Nome ou id da conta (obrigat\xF3rio em d\xE9bito/PIX/transfer\xEAncia; proibido no cr\xE9dito)"),
        status: z2.enum(STATUS).optional().describe("Omita para usar a regra autom\xE1tica do app"),
        parcelas: z2.number().int().min(1).max(MAX_PARCELAS).optional(),
        recorrente_meses: z2.number().int().min(1).max(MAX_MESES_RECORRENCIA).optional(),
        moeda: z2.object({
          codigo: z2.string().describe("EUR, USD, GBP, ARS, CLP, CAD, CHF, JPY"),
          valor_original: z2.number().positive(),
          cotacao: z2.number().positive().describe("R$ por 1 unidade da moeda")
        }).optional(),
        tags: z2.array(z2.string()).optional(),
        observacao: z2.string().optional().describe('Descri\xE7\xE3o do lan\xE7amento (ex.: "Mercado Extra")'),
        confirmar: z2.boolean().optional().describe("true = grava. Omitido/false = s\xF3 pr\xE9via."),
        ignorar_duplicados: z2.boolean().optional().describe("true = grava mesmo havendo lan\xE7amento parecido (use s\xF3 se o usu\xE1rio confirmar)")
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    (args) => executar(async () => {
      const { confirmar: confirmar2, ignorar_duplicados, ...resto } = args;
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
      if (!confirmar2) {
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
      description: 'Ajusta UM lan\xE7amento existente (pegue o id em pocketwise_buscar_lancamentos). DUAS ETAPAS: sem confirmar=true s\xF3 devolve a pr\xE9via (antes \u2192 depois, efeito no saldo); mostre ao usu\xE1rio e chame de novo com confirmar=true. Informe s\xF3 os campos que mudam. Uso t\xEDpico: lan\xE7amento pendente que foi pago com valor diferente \u2192 valor + status "pago". Mudar a data de compra no cr\xE9dito recalcula a fatura. Em parcelas/recorr\xEAncias use escopo: "apenas_este" (padr\xE3o), "este_e_proximos" ou "todos_do_grupo" \u2014 no grupo s\xF3 valor, status, conta e categoria/subcategoria, gravados de uma vez. N\xE3o muda tipo, forma de pagamento, cart\xE3o nem n\xBA de parcelas, e n\xE3o exclui \u2014 isso \xE9 feito no app.',
      inputSchema: {
        id: z2.string().uuid().describe("id do lan\xE7amento (de pocketwise_buscar_lancamentos)"),
        valor: z2.number().positive().optional().describe("Novo valor em R$"),
        valor_original: z2.number().positive().optional().describe("S\xF3 para lan\xE7amento em moeda estrangeira: novo valor na moeda (R$ recalculado pela cota\xE7\xE3o)"),
        status: z2.enum(STATUS).optional(),
        data: z2.string().optional().describe("Nova data AAAA-MM-DD"),
        observacao: z2.string().optional().describe("Nova descri\xE7\xE3o"),
        categoria: z2.string().optional().describe("Nova categoria (nome ou id; pode ser uma subcategoria)"),
        subcategoria: z2.string().optional(),
        conta: z2.string().optional().describe("Nova conta (n\xE3o se aplica a cr\xE9dito)"),
        portador: z2.string().optional().describe("Novo portador do cart\xE3o (s\xF3 cr\xE9dito)"),
        tags: z2.array(z2.string()).optional().describe("Substitui a lista de tags"),
        escopo: z2.enum(ESCOPOS).optional().describe("Parcelas/recorr\xEAncias: apenas_este (padr\xE3o), este_e_proximos ou todos_do_grupo"),
        confirmar: z2.boolean().optional().describe("true = grava. Omitido/false = s\xF3 pr\xE9via.")
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
    },
    (args) => executar(async () => {
      const { id, confirmar: confirmar2, escopo, ...pedido } = args;
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const { data: achado, error: errBusca } = await sessao.sb.from("lancamentos").select("*").eq("family_id", fam.familyId).eq("id", id).maybeSingle();
      if (errBusca) throw new Error(`Erro ao buscar o lan\xE7amento: ${errBusca.message}`);
      if (!achado) {
        return erro(`Lan\xE7amento ${id} n\xE3o encontrado na fam\xEDlia ${fam.nome}. Use pocketwise_buscar_lancamentos para achar o id.`);
      }
      const atual = achado;
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const cabecalho = `Lan\xE7amento: [${atual.tipo}] ${descreverLancamento(atual)} \xB7 status ${atual.status}`;
      if (escopo && escopo !== "apenas_este") {
        return editarGrupo(sessao.sb, fam, ctx, atual, pedido, escopo, !!confirmar2, cabecalho);
      }
      let plano;
      try {
        plano = planejarEdicao(atual, pedido, ctx);
      } catch (e) {
        if (confirmar2 && e instanceof ErroValidacao && e.message.startsWith("Nada a alterar")) {
          return texto(`\u2705 Nada a gravar: o lan\xE7amento j\xE1 est\xE1 com esses valores.

${cabecalho}`);
        }
        throw e;
      }
      if (!confirmar2) {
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
      annotations: LEITURA2
    },
    (args) => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const anoMes2 = args.mes ?? hojeBrasil().slice(0, 7);
      const { inicio, fim } = limitesMeses(anoMes2, anoMes2);
      const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim);
      return texto(`Fam\xEDlia ${fam.nome}
${formatarResumoMes(resumoMes(lancs, ctx, anoMes2), ctx)}`);
    })
  );
  server.registerTool(
    "pocketwise_evolucao_mensal",
    {
      title: "Evolu\xE7\xE3o mensal",
      description: "Receitas, despesas e saldo m\xEAs a m\xEAs e a evolu\xE7\xE3o das principais categorias de despesa, para identificar tend\xEAncias, sazonalidade e onde cortar.",
      inputSchema: {
        meses: z2.number().int().min(2).max(24).optional().describe("Quantidade de meses (padr\xE3o 6)"),
        ate: mesSchema.describe("\xDAltimo m\xEAs AAAA-MM (padr\xE3o: m\xEAs atual)")
      },
      annotations: LEITURA2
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
      annotations: LEITURA2
    },
    () => executar(async () => {
      const sessao = await obterSessao();
      const fam = await familiaAtiva(sessao);
      const ctx = await carregarContexto(sessao.sb, fam.familyId);
      const abertos = await creditoEmAberto(sessao.sb, fam.familyId);
      const hoje = parseISO10(hojeBrasil());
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
      annotations: LEITURA2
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
      annotations: LEITURA2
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
  registrarFerramentasOrcamento(server, obterSessao);
}
async function editarGrupo(sb, fam, ctx, atual, pedido, escopo, confirmar2, cabecalho) {
  if (!atual.grupo_parcelas_id) {
    throw new ErroValidacao('Este lan\xE7amento n\xE3o faz parte de parcelas/recorr\xEAncia: use escopo "apenas_este".');
  }
  const { data, error } = await sb.from("lancamentos").select("*").eq("family_id", fam.familyId).eq("grupo_parcelas_id", atual.grupo_parcelas_id);
  if (error) throw new Error(`Erro ao buscar o grupo: ${error.message}`);
  const grupo = data ?? [];
  let plano;
  try {
    plano = planejarEdicaoGrupo(grupo, atual, pedido, escopo, ctx, hojeBrasil());
  } catch (e) {
    if (confirmar2 && e instanceof ErroValidacao && e.message.startsWith("Nada a alterar")) {
      return texto(`\u2705 Nada a gravar: os lan\xE7amentos do grupo j\xE1 est\xE3o com esses valores.

${cabecalho}`);
    }
    throw e;
  }
  if (!confirmar2) {
    return texto(
      `PR\xC9VIA (nada foi gravado) \u2014 fam\xEDlia ${fam.nome}

${cabecalho}
Escopo: ${escopo}

${descreverEdicaoGrupo(plano)}

Para gravar, chame novamente com confirmar=true (e o mesmo escopo).`
    );
  }
  const { data: gravados, error: errGrava } = await sb.from("lancamentos").update(plano.mudancas).eq("family_id", fam.familyId).in("id", plano.ids).select("id");
  if (errGrava) throw new Error(`Erro ao gravar: ${errGrava.message}`);
  const n = (gravados ?? []).length;
  return texto(
    `\u2705 ${n} lan\xE7amento(s) atualizados na fam\xEDlia ${fam.nome}.

${cabecalho}
Escopo: ${escopo}

${descreverEdicaoGrupo(plano)}` + (n !== plano.ids.length ? `

\u26A0\uFE0F Esperava ${plano.ids.length}; confira no app.` : "")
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
    global: { headers: { Authorization: `Bearer ${token}`, ...HEADER_ORIGEM } },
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
