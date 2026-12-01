/* O PAGAMENTO NO SITE PELA IFTHENPAY, POR PARTES (docs/ENCOMENDAS.md, §4): o que liga uma encomenda aos
 * pagamentos que a ifthenpay recebe. Vem da LF Mobile (lfmobile/worker/encomendas/pagamento.js, no ar desde
 * 20 nov 2026), com uma diferença: lá a encomenda tinha UM pagamento (`enc.pagamento`); aqui tem PARTES, cada
 * uma com o seu pagamento, o seu id na ifthenpay e o seu valor:
 *   · `pagamento: "total"` → { T }: o total;
 *   · `pagamento: "sinal"` → { S, R }: o sinal (50 % do aluguer) ao reservar, e o resto até 7 dias antes da
 *     festa (`ate`, restoAte). A R nasce sem pedidos: o primeiro é o cliente a pagar o resto na /pagar/.
 * O cliente fica no site: a referência Multibanco e a espera do MB WAY mostram-se na página /pagar/; só o
 * cartão sai para o formulário alojado da ifthenpay.
 *
 * QUEM DECIDE QUE UMA PARTE ESTÁ PAGA É A IFTHENPAY, perguntada aqui (confirmar → /v2/payments/read pelo id
 * da parte, com o valor da parte conferido). Três coisas empurram essa pergunta, e todas passam por
 * confirmar(): o callback (uma campainha sem assinatura), a página de pagamento (enquanto o cliente olha) e a
 * varredura (de 10 em 10 minutos, para as que ninguém está a ver: a loja não depende dos callbacks estarem
 * activos no backoffice deles). Cada mudança grava-se no objecto da encomenda com a versão
 * (alterarEncomenda): um pagamento nunca apaga uma anulação nem uma nota, e vice-versa.
 *
 * Os estados (§4): T paga → «paga»; S paga → «reservada»; R paga (com a S paga) → «paga». A primeira parte
 * paga firma as peças na agenda (agenda.js) e conta a encomenda no índice do cliente (clientes.js).
 *
 * Cada parte:
 *   { id: 'ER261201K2Q9M7S'           o orderId na ifthenpay (ifthenpay.js, idDePagamento)
 *     cents                            o valor desta parte
 *     ate?: 'AAAA-MM-DD'               (só a R) até quando se paga o resto
 *     metodo: 'MBWAY'|'MB'|'CCARD'     o do último pedido
 *     prazo: ISO                       até quando se espera este pagamento (prazos.js); na T e na S, depois
 *                                      disto a encomenda expira
 *     pedidos: [{ metodo, em, requestId?, erro? }]
 *     multibanco: { entidade, referencia, expira, requestId, pedido_em }
 *     mbway: { requestId, pedido_em, estado? }      cartao: { requestId, pedido_em }
 *     pago_em, pago_cents, metodo_pago, requestId_pago, referencia_pago, recebido_cents, pagamentos
 *     a_mao?: { em, por }              o dono marcou a encomenda «paga» no painel sem esta parte paga no site
 *     reembolsado_cents, reembolsos: [{ em, cents, como, por }], reembolso: { em, cents, estado } }
 */

import {
  lerEncomenda, alterarEncomenda, mudarEstado, anotarHistorico, agoraISO, hojeLisboa,
  letrasDe, primeiraParte, saldada, letraAPagar, temAlugueres,
} from './encomenda.js';
import { siteUrl } from './catalogo.js';
import { avisar, falhou, podeAvisarCliente, TRAVADO, eur, diaPT } from './email.js';
import * as I from './ifthenpay.js';
import { PRAZO_MINUTOS, MBWAY_MINUTOS, MBWAY_FOLGA_MINUTOS, CARTAO_MINUTOS, DIAS_MULTIBANCO, MAX_PEDIDOS, diasMultibanco, somarDiasISO } from './prazos.js';
import { acertarAgenda, recuperarPecas } from './agenda.js';
import { contarNoIndice } from './clientes.js';
import { restoAte } from '../../src/scripts/regras.js';

export const nomeDoMetodo = (m) => I.NOMES[m] || m || '—';
export const NOME_PARTE = Object.freeze({ T: 'o total', S: 'o sinal', R: 'o resto' });
const ROTULO_PAGO = Object.freeze({ T: 'Pago', S: 'Sinal pago', R: 'Resto pago' });

/* O que o pagamento de cada parte faz à encomenda: de que estados a tira, para onde, e o aviso que manda.
   Num estado que não está em `de` (o dono anulou-a, ou marcou-a paga à mão), o pagamento fica no histórico e
   o dono é avisado (paga-fora). */
const DESTINO = Object.freeze({
  T: Object.freeze({ de: ['pendente', 'expirou'], para: 'paga', aviso: 'confirmada' }),
  S: Object.freeze({ de: ['pendente', 'expirou'], para: 'reservada', aviso: 'reservada' }),
  R: Object.freeze({ de: ['reservada'], para: 'paga', aviso: 'resto' }),
});
/* Os avisos ao cliente de uma encomenda sem nada pago, com o travão por endereço (email.js). */
const TRAVADOS = Object.freeze(['multibanco', 'expirou']);

/* ---------------------------------------------------------------- criar */

/* As partes de uma encomenda nova (o pedido de pedido.js). A primeira espera PRAZO_MINUTOS antes de
   qualquer pedido (um MB WAY que a ifthenpay não criou deixa tempo para outro método). */
export function novasPartes(numero, { pagamento, contas, festa }, { metodo, em = agoraISO() }) {
  const prazo = new Date(Date.parse(em) + PRAZO_MINUTOS * 60000).toISOString();
  const nova = (letra, cents, extra = {}) => ({ id: I.idDePagamento(numero, letra), cents, metodo: null, prazo: null, pedidos: [], ...extra });
  if (pagamento === 'sinal') {
    return {
      S: nova('S', contas.agora_cents, { metodo, prazo }),
      R: nova('R', contas.total_cents - contas.agora_cents, { ate: festa.ate_resto || restoAte(festa.data) }),
    };
  }
  return { T: nova('T', contas.total_cents, { metodo, prazo }) };
}

/* Até quando uma referência pode ser paga: até ao fim do dia em que expira (em Lisboa, uma hora à frente
   do UTC no verão) e mais doze horas para o aviso chegar. Sem data, os dias que se pediram mais um. */
export function fimDaReferencia(expira, em) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(expira || ''))) return Date.parse(`${expira}T23:59:59Z`) + 13 * 3600000;
  return Date.parse(em) + (DIAS_MULTIBANCO + 1) * 86400000;
}
export const referenciaViva = (p, agora = Date.now()) => Boolean(p && p.multibanco && p.multibanco.referencia && agora < fimDaReferencia(p.multibanco.expira, p.multibanco.pedido_em));

export const urlDePagar = (env, enc, extra = '') => `${siteUrl(env)}/pagar/?e=${encodeURIComponent(enc.encomenda)}&c=${encodeURIComponent(enc.chave)}${extra}`;
export const urlDaEncomenda = (env, enc) => `${siteUrl(env)}/obrigado/?e=${encodeURIComponent(enc.encomenda)}&c=${encodeURIComponent(enc.chave)}`;

/* Os dias da referência de uma parte (prazos.js): nunca para lá do dia antes de levantar (num primeiro
   pagamento) nem do `ate` (no resto). Negativo: já não há tempo para uma referência. */
export const diasDaReferencia = (enc, letra, hoje = hojeLisboa()) => diasMultibanco({ hoje, parte: letra, levantar: enc.festa ? enc.festa.levantar : null, ate: enc.partes[letra].ate || null });

/* Pede o pagamento de uma parte à ifthenpay (só rede: não grava). → o pedido, para registarPedido; com
   `erro` quando a ifthenpay não o criou (a encomenda fica à espera, e a página de pagamento deixa tentar
   outra vez). */
export async function pedirAIfthenpay(env, enc, letra, { metodo, telemovel, hoje = hojeLisboa() }) {
  const em = agoraISO();
  const p = enc.partes[letra];
  const descricao = `${env.STORE_NAME || 'Encanto Real'} ${enc.encomenda}${letra === 'S' ? ' (sinal)' : letra === 'R' ? ' (resto)' : ''}`;
  try {
    if (metodo === 'MBWAY') {
      const r = await I.criarMbway(env, { id: p.id, cents: p.cents, telemovel, descricao });
      return { metodo, em, requestId: r.requestId };
    }
    if (metodo === 'MB') {
      const dias = diasDaReferencia(enc, letra, hoje);
      if (dias < 0) throw new Error('já não há tempo para uma referência');
      const r = await I.criarMultibanco(env, { id: p.id, cents: p.cents, descricao, dias });
      return { metodo, em, requestId: r.requestId, multibanco: { entidade: r.entidade, referencia: r.referencia, expira: r.expira } };
    }
    if (metodo === 'CCARD') {
      // a ifthenpay volta a /pagar/ (que pergunta o estado e sabe mostrar as três respostas) e junta id,
      // amount e requestId ao endereço; o `cartao` diz à página como correu
      const r = await I.criarCartao(env, { id: p.id, cents: p.cents, urls: { sucesso: urlDePagar(env, enc, '&cartao=ok'), erro: urlDePagar(env, enc, '&cartao=erro'), cancelado: urlDePagar(env, enc, '&cartao=cancelado') } });
      return { metodo, em, requestId: r.requestId, url: r.url };
    }
    throw new Error(`método desconhecido: ${metodo}`);
  } catch (e) {
    console.error('A IFTHENPAY NÃO CRIOU O PAGAMENTO', enc.encomenda, letra, metodo, e.estado ?? '', e.message);
    return { metodo, em, erro: e && e.ifthenpay ? `ifthenpay ${e.estado}` : 'sem resposta' };
  }
}

/* O pedido na parte (puro: repete-se dentro de alterarEncomenda). O prazo só cresce. */
export function registarPedido(p, pedido) {
  p.pedidos = [...(p.pedidos || []), { metodo: pedido.metodo, em: pedido.em, ...(pedido.requestId ? { requestId: pedido.requestId } : {}), ...(pedido.erro ? { erro: pedido.erro } : {}) }];
  if (pedido.erro) return;
  p.metodo = pedido.metodo;
  const t = Date.parse(pedido.em);
  let prazo = Date.parse(p.prazo) || t;
  if (pedido.metodo === 'MB') {
    p.multibanco = { ...pedido.multibanco, requestId: pedido.requestId || null, pedido_em: pedido.em };
    prazo = Math.max(prazo, fimDaReferencia(pedido.multibanco.expira, pedido.em));
  } else if (pedido.metodo === 'MBWAY') {
    p.mbway = { requestId: pedido.requestId, pedido_em: pedido.em };
    prazo = Math.max(prazo, t + (MBWAY_MINUTOS + MBWAY_FOLGA_MINUTOS) * 60000);
  } else if (pedido.metodo === 'CCARD') {
    p.cartao = { requestId: pedido.requestId || null, pedido_em: pedido.em };
    prazo = Math.max(prazo, t + CARTAO_MINUTOS * 60000);
  }
  p.prazo = new Date(prazo).toISOString();
}

export const pedidosFeitos = (p) => ((p && p.pedidos) || []).length;
export const podePedirMais = (p) => pedidosFeitos(p) < MAX_PEDIDOS;

/* Pedir e registar: a rede primeiro, a escrita depois (com a versão), e a agenda a seguir (um pedido novo
   alarga o prazo das peças seguras). → { enc, pedido }. Uma escrita que falhe depois de a ifthenpay criar o
   pagamento não o perde: o id do pagamento vem do número da encomenda, e confirmar() encontra-o na mesma. */
export async function pedirERegistar(env, enc, letra, { metodo, telemovel, hoje }) {
  const pedido = await pedirAIfthenpay(env, enc, letra, { metodo, telemovel, hoje });
  const marca = `multibanco:${letra}`;
  const r = await alterarEncomenda(env, enc.encomenda, (x) => {
    if (!x.partes || !x.partes[letra]) return { parar: true };
    registarPedido(x.partes[letra], pedido);
    // uma referência nova vai por email outra vez (a da anterior já não vale)
    if (pedido.multibanco && x.avisos && x.avisos[marca]) { const { [marca]: _fora, ...resto } = x.avisos; x.avisos = resto; }
    return {};
  });
  if (r.enc) await acertarAgenda(env, r.enc);
  return { enc: r.enc || enc, pedido };
}

/* ---------------------------------------------------------------- confirmar */

/* Um pagamento da T ou da S numa encomenda «expirou»: as peças podem já ser de outra festa. Antes de a
   dar por paga, a agenda confere-as (agenda.js, recuperarPecas). */
const precisaDePecas = (x, letra) => x.estado === 'expirou' && letra !== 'R' && !x.partes[letra].pago_em && temAlugueres(x);

/* O pagamento confirmado na parte (puro). `pecas`: false quando a encomenda expirou e as peças já não estão
   livres (fica «expirou», e o dono é avisado). → { avisos, primeira } (quem decide se cada aviso ainda vai
   é mandarAvisos, pela marca enc.avisos; `primeira`: a primeira parte ficou paga agora). */
export function aplicarPagamento(x, letra, v, em, { pecas = null } = {}) {
  const p = x.partes[letra];
  const d = DESTINO[letra];
  const avisos = [];
  let primeira = false;
  if (!p.pago_em) {
    const semPecas = x.estado === 'expirou' && letra !== 'R' && pecas === false;
    if (d.de.includes(x.estado) && !semPecas) {
      mudarEstado(x, d.para, { por: 'ifthenpay', em, nota: `${ROTULO_PAGO[letra]} por ${nomeDoMetodo(v.metodo || p.metodo)}` });
      p.aviso = d.aviso;
      primeira = letra !== 'R';
    } else {
      // já não se esperava (o dono anulou-a, ou marcou-a paga à mão; ou expirou e as peças foram para outra
      // festa): nada de «confirmada» ao cliente nem ao dono; o dono é avisado para devolver, se não segue
      anotarHistorico(x, { por: 'ifthenpay', em, nota: `A ifthenpay recebeu ${eur(v.cents)} (${nomeDoMetodo(v.metodo)}) para ${NOME_PARTE[letra]} com a encomenda «${x.estado}»${semPecas ? ', e as peças já não estão livres nestas datas' : ''}: confirme e, se não segue, devolva o dinheiro.` });
      p.aviso = `paga-fora:${letra}`;
    }
    p.pago_em = em;
    p.pago_cents = v.cents;
    p.metodo_pago = v.metodo || p.metodo;
    if (v.requestId) p.requestId_pago = v.requestId;
    if (v.referencia) p.referencia_pago = v.referencia;
  }
  avisos.push(p.aviso || d.aviso);
  // Dois pagamentos para a mesma parte (pagou o MB WAY e depois a referência): o que está a mais devolve-se.
  // Diz-se no histórico a cada pagamento novo, e o dono é avisado uma vez.
  const antes = p.recebido_cents || 0;
  if (v.recebido_cents > antes) {
    p.recebido_cents = v.recebido_cents;
    p.pagamentos = v.n;
    if (v.recebido_cents > p.cents) {
      anotarHistorico(x, { por: 'ifthenpay', em, nota: `Recebidos ${v.n} pagamentos (${eur(v.recebido_cents)}) para ${NOME_PARTE[letra]} de ${eur(p.cents)}: devolva ${eur(v.recebido_cents - p.cents)} ao cliente.` });
      avisos.push(`pago-a-mais:${letra}`);
    }
  }
  return { avisos, primeira };
}

/* Manda os avisos que ainda não foram (a marca enc.avisos), cada um uma vez, e junta o resultado com uma
   escrita condicional. Com `reenviarFalhados` (o callback, que a ifthenpay repete), um aviso que falhou
   volta a ir — só a quem falhou. → { enc, falhou } */
export async function mandarAvisos(env, numero, avisos, enc, { origem = 'ifthenpay', reenviarFalhados = false } = {}) {
  let actual = enc;
  let algumFalhou = false;
  for (const aviso of avisos) {
    actual = (await lerEncomenda(env, numero)) || actual;
    const feito = actual.avisos && actual.avisos[aviso];
    let apenas = null;
    if (feito) {
      if (!reenviarFalhados || !falhou(feito)) continue;
      apenas = feito.cliente === 'falhou' && feito.dono !== 'falhou' ? 'cliente' : feito.dono === 'falhou' && feito.cliente !== 'falhou' ? 'dono' : null;
    }
    const extras = { origem, ...(apenas ? { apenas } : {}) };
    const nadaPago = !letrasDe(actual).some((l) => actual.partes[l].pago_em);
    if (TRAVADOS.includes(aviso.split(':')[0]) && nadaPago && !(await podeAvisarCliente(env, actual.cliente && actual.cliente.email))) extras.semCliente = TRAVADO;
    const resultado = await avisar(env, aviso, actual, extras);
    const junto = feito && apenas ? { ...feito, em: resultado.em, [apenas]: resultado[apenas] } : resultado;
    if (falhou(junto)) { algumFalhou = true; console.error('EMAIL NÃO ENVIADO', aviso, numero, JSON.stringify(junto)); }
    const r = await alterarEncomenda(env, numero, (x) => { x.avisos = { ...(x.avisos || {}), [aviso]: junto }; return {}; });
    if (r.enc) actual = r.enc;
  }
  return { enc: actual, falhou: algumFalhou };
}

/* Um pedido MB WAY feito para esta parte (o último ou um anterior: cada um pediu o valor dela). */
export function pedidoMbwayDaParte(p, requestId) {
  if (!p || !requestId) return false;
  return (p.mbway && p.mbway.requestId === requestId) || (p.pedidos || []).some((x) => x && x.metodo === 'MBWAY' && x.requestId === requestId);
}

/* PERGUNTAR À IFTHENPAY SE ESTA PARTE ESTÁ PAGA, e gravar o que ela disser. Nunca lança por não estar paga
   («ainda não pagou» é o normal de um Multibanco); lança se não se conseguir perguntar (quem chama decide:
   o callback pede que repitam, a varredura tenta na passagem seguinte). → { enc, pago, falhou }
   `mbwayAceite`: o requestId de um pedido MB WAY cujo estado quem chama ACABOU de perguntar à ifthenpay e
   veio «pago» (estadoMbway, com a nossa chave MB WAY). */
export async function confirmar(env, numero, letra, { origem = 'ifthenpay', reenviarFalhados = false, mbwayAceite = null } = {}) {
  const enc = await lerEncomenda(env, numero);
  const p0 = enc && enc.partes && enc.partes[letra];
  if (!p0 || !p0.id) return { enc, pago: false };
  let v = I.conferir(await I.lerPagamento(env, { orderId: p0.id }), { cents: p0.cents });
  // a segunda fonte, só do Multibanco (ifthenpay.js, listarMultibanco): uma falha a perguntar não derruba
  // a resposta que já temos
  if (!v.pago && p0.multibanco) {
    try {
      const v2 = I.conferir(I.pagosDaLista(await I.listarMultibanco(env, { orderId: p0.id })), { cents: p0.cents });
      if (v2.pago) { console.warn('pagamento visto pelo /multibanco/reference/list e NÃO pelo /v2/payments/read:', numero, letra); v = v2; }
    } catch (e) { console.warn('a lista do Multibanco falhou em', numero, letra, e.message); }
  }
  // O MB WAY ACEITE NA APP, antes de a lista de pagamentos o ter (20 nov 2026, o pagamento de prova da LF
  // Mobile: o estado do pedido disse «pago» às 19:13:45 e a lista só às 19:13:54; o cliente ficou à espera, e o
  // callback das 19:13:52 levou um 409, que a ifthenpay só repete 5 minutos depois). O estado vem da
  // ifthenpay, pedido com a nossa chave, e o pedido é desta parte e deste valor (pedirAIfthenpay pede o valor
  // da parte): vale como pago. Quando a lista o tiver, a varredura e o callback já não mudam nada.
  if (!v.pago && mbwayAceite && pedidoMbwayDaParte(p0, mbwayAceite)) {
    v = { pago: true, cents: p0.cents, metodo: 'MBWAY', requestId: mbwayAceite, referencia: p0.id, recebido_cents: p0.cents, n: 1 };
    console.log('MB WAY aceite na app, ainda fora da lista de pagamentos:', numero, letra);
  }
  if (!v.pago) return { enc, pago: false };
  const em = agoraISO();
  let pecas = null;
  let r = null;
  for (let volta = 0; volta < 3; volta++) {
    r = await alterarEncomenda(env, numero, (x) => {
      if (!x.partes || !x.partes[letra]) return { parar: true, avisos: [] };
      // expirou entretanto: as peças conferem-se FORA do objecto da encomenda, e depois volta-se aqui
      if (pecas === null && precisaDePecas(x, letra)) return { parar: true, verPecas: true };
      const antes = JSON.stringify(x);
      const a = aplicarPagamento(x, letra, v, em, { pecas });
      return JSON.stringify(x) !== antes ? a : { ...a, parar: true };
    }, { em });
    if (!r.verPecas) break;
    pecas = await recuperarPecas(env, r.enc);
  }
  if (!r.enc) return { enc: null, pago: true };
  if (r.verPecas) throw new Error(`as peças de ${numero} não se conferiram`);
  // as peças e o índice do cliente (fora do objecto, depois de gravar): a agenda fica como a encomenda
  if (!r.parar) await acertarAgenda(env, r.enc);
  if (r.primeira) {
    try { await contarNoIndice(env, r.enc); } catch (e) { console.error('o índice do cliente não se acertou', numero, e.message); }
  }
  const envio = await mandarAvisos(env, numero, r.avisos || [], r.enc, { origem, reenviarFalhados });
  return { enc: envio.enc, pago: true, falhou: envio.falhou };
}

/* Todas as partes desta encomenda à espera de um pagamento no site (com algum pedido feito e por pagar).
   → { enc, pagas } */
export async function confirmarEncomenda(env, numero) {
  let enc = await lerEncomenda(env, numero);
  let pagas = 0;
  for (const letra of letrasDe(enc || {})) {
    const p = enc.partes[letra];
    if (p.pago_em || !(p.pedidos || []).length) continue;
    const r = await confirmar(env, numero, letra);
    if (r.pago) pagas++;
    if (r.enc) enc = r.enc;
  }
  return { enc, pagas };
}

/* O PRAZO DO PRIMEIRO PAGAMENTO ACABOU: «expirou», as peças voltam, e o cliente é avisado (com o travão).
   Só se ainda estiver «pendente» e o prazo tiver passado (a de agora, no objecto). */
export async function expirar(env, numero, { agora = Date.now() } = {}) {
  const em = new Date(agora).toISOString();
  const r = await alterarEncomenda(env, numero, (x) => {
    const l = primeiraParte(x);
    const p = l && x.partes[l];
    if (x.estado !== 'pendente' || !p || p.pago_em || agora < Date.parse(p.prazo)) return { parar: true };
    mudarEstado(x, 'expirou', { por: 'ifthenpay', em, nota: 'O prazo para pagar acabou sem pagamento.' });
    return { mudou: true };
  }, { em });
  if (!r.mudou) return r.enc;
  await acertarAgenda(env, r.enc);
  return (await mandarAvisos(env, numero, ['expirou'], r.enc)).enc;
}

/* ---------------------------------------------------------------- a varredura (cron, de 10 em 10 min)
   Para as encomendas que ninguém está a ver: um Multibanco pago às duas da manhã, sem a página aberta e
   com o callback por activar. As candidatas saem dos metadados da lista (encomenda.js, metadadosDe: `prazo`
   só existe enquanto uma parte espera um pagamento no site): as «pendente», e as outras com um prazo ainda a
   correr (o resto pedido por Multibanco; uma anulada com uma referência ainda a valer — essas, para o dono
   saber se o cliente pagou na mesma). As mais recentes primeiro, VARRER_MAX por passagem. Passado o prazo
   da primeira parte, uma última pergunta e depois «expirou». */
export const VARRER_MAX = 25;
async function todasAsChaves(env) {
  const chaves = [];
  let cursor;
  do {
    const r = await env.ORDERS.list({ prefix: 'order:', cursor, limit: 1000 });
    chaves.push(...(r.keys || []));
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return chaves;
}
export async function varrer(env, agora = Date.now()) {
  if (!env.IFTHENPAY_BACKOFFICE_KEY) return { visitadas: 0, motivo: 'sem a chave de backoffice' };
  const candidatas = (await todasAsChaves(env)).filter((k) => {
    const m = k.metadata;
    if (!m || !m.prazo) return false;
    return m.estado === 'pendente' || agora < Date.parse(m.prazo);
  }).sort((a, b) => String(b.metadata.criada_em || '').localeCompare(String(a.metadata.criada_em || '')));
  const fatia = candidatas.slice(0, VARRER_MAX);
  let pagas = 0, expiradas = 0, falhas = 0;
  for (const k of fatia) {
    const numero = k.name.replace(/^order:/, '');
    try {
      const r = await confirmarEncomenda(env, numero);
      if (r.pagas) { pagas++; continue; }
      const p = r.enc && r.enc.estado === 'pendente' && r.enc.partes[primeiraParte(r.enc)];
      if (p && agora >= Date.parse(p.prazo)) {
        const depois = await expirar(env, numero, { agora });
        if (depois && depois.estado === 'expirou') expiradas++;
      }
    } catch (e) {
      falhas++;
      console.warn('varredura: falhou em', numero, '—', e && e.message);
    }
  }
  if (candidatas.length > VARRER_MAX) console.warn(`varredura: ${candidatas.length} candidatas e só ${VARRER_MAX} por passagem`);
  return { candidatas: candidatas.length, visitadas: fatia.length, pagas, expiradas, falhas };
}

/* ---------------------------------------------------------------- os lembretes do resto (cron, 8h UTC)
   Uma vez cada (§7): 3 dias antes do `ate`, ao cliente («Falta pagar o resto até …», com a ligação); no dia
   a seguir ao `ate`, sem o resto pago, ao dono («O resto da ER-… não foi pago»). Nada se anula sozinho: o
   dono decide. As candidatas saem dos metadados (`ate` e as marcas `l`); só se lê a encomenda quando é dia.
   O lembrete não vai a quem pagou o sinal já dentro desses 3 dias (o email da reserva acabou de dizer até
   quando). Antes de avisar, pergunta-se à ifthenpay pelo resto (um pagamento que o callback não trouxe). */
export async function lembrar(env, hoje = hojeLisboa()) {
  let lembretes = 0, atrasos = 0, falhas = 0;
  for (const k of await todasAsChaves(env)) {
    const m = k.metadata;
    if (!m || m.estado !== 'reservada' || !m.ate) continue;
    const marcas = m.l || '';
    const querLembrete = !marcas.includes('r') && hoje >= somarDiasISO(m.ate, -3) && hoje <= m.ate;
    const querAtraso = !marcas.includes('a') && hoje > m.ate;
    if (!querLembrete && !querAtraso) continue;
    const numero = k.name.replace(/^order:/, '');
    try {
      let enc = await lerEncomenda(env, numero);
      if (!enc || enc.estado !== 'reservada' || !enc.partes.R || saldada(enc.partes.R)) continue;
      if ((enc.partes.R.pedidos || []).length && env.IFTHENPAY_BACKOFFICE_KEY) {
        const c = await confirmar(env, numero, 'R');
        if (c.pago) continue;
        if (c.enc) enc = c.enc;
      }
      const av = enc.avisos || {};
      const S = enc.partes.S;
      const sinalAntes = S && S.pago_em && hojeLisboa(new Date(S.pago_em)) < somarDiasISO(enc.partes.R.ate, -3);
      if (querLembrete && !av.lembrete && sinalAntes) { await mandarAvisos(env, numero, ['lembrete'], enc, { origem: 'lembrete' }); lembretes++; }
      if (querAtraso && !av.atraso) { await mandarAvisos(env, numero, ['atraso'], enc, { origem: 'lembrete' }); atrasos++; }
    } catch (e) {
      falhas++;
      console.warn('lembretes: falhou em', numero, '—', e && e.message);
    }
  }
  return { lembretes, atrasos, falhas };
}

/* ---------------------------------------------------------------- o callback
   GET /ifthenpay/callback?key=[ANTI_PHISHING_KEY]&orderId=[ORDER_ID]&amount=[AMOUNT]&requestId=[REQUEST_ID]
   (o mesmo endereço para o Multibanco, o MB WAY e o cartão; registado POR MÉTODO no backoffice deles). Do
   `orderId` sai a encomenda e a parte. Uma campainha: confere-se a chave e depois pergunta-se à ifthenpay
   (confirmar). Só um 200 pára as 13 tentativas deles: 200 a tudo o que está tratado; 409 quando ela ainda
   não confirma (que repitam); 500 quando um email ficou por mandar; 503 quando não se conseguiu perguntar. */
export async function callback(url, env, ctx) {
  const c = I.lerCallback(url.searchParams);
  if (!I.chaveConfere(c.chave, env.IFTHENPAY_ANTIPHISHING_KEY || '')) {
    const bruta = url.searchParams.get('key') ?? url.searchParams.get('anti_phishing_key');
    // a causa no registo (nunca a chave): é isto que se lê para saber o que corrigir
    console.warn('callback recusado:', !env.IFTHENPAY_ANTIPHISHING_KEY ? 'o Worker não tem a chave anti-phishing'
      : bruta === null ? 'sem chave' : /^\[[A-Za-z_]+\]$/.test(bruta) ? `a ifthenpay não substituiu o marcador ${bruta}` : 'a chave não confere');
    return new Response('no', { status: 403 });
  }
  if (!c.orderId) {
    // a chave conferiu (alguém que a sabe diz que ALGUMA coisa foi paga), mas o modelo registado não serve
    // este método: corre-se a varredura agora, e o aviso fica alto para o modelo ser corrigido
    console.error('CALLBACK SEM IDENTIFICADOR — o endereço registado na ifthenpay não serve este método:', ['orderId', 'order_id', 'id'].map((n) => `${n}=${url.searchParams.get(n) ?? '(ausente)'}`).join(' '));
    const v = varrer(env).then((r) => console.log('varredura pelo callback:', JSON.stringify(r))).catch((e) => console.error('varredura pelo callback falhou:', e && e.message));
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(v); else await v;
    return new Response('ok');
  }
  const id = I.numeroDoPagamento(c.orderId);
  if (!id) { console.warn('callback de um pagamento que não é desta loja:', c.orderId); return new Response('ok'); }
  const enc = await lerEncomenda(env, id.numero);
  const p = enc && enc.partes && enc.partes[id.parte];
  if (!p) { console.warn('callback para uma encomenda (ou parte) desconhecida:', id.numero, id.parte); return new Response('ok'); }
  let r;
  try {
    r = await confirmar(env, id.numero, id.parte, { reenviarFalhados: true });
    // Um MB WAY que a lista ainda não tem: pergunta-se o estado DESTE pedido (o requestId do callback só serve
    // para perguntar, e só se for um pedido MB WAY desta parte; quem diz «pago» é a ifthenpay). Sem isto, o 409
    // fazia a ifthenpay repetir 5 minutos depois, e quem fechou a página esperava por ela (ou pela varredura).
    if (!r.pago && c.requestId && pedidoMbwayDaParte(p, c.requestId) && (await I.estadoMbway(env, { requestId: c.requestId })).estado === 'pago') {
      r = await confirmar(env, id.numero, id.parte, { reenviarFalhados: true, mbwayAceite: c.requestId });
    }
  } catch (e) {
    console.error('callback: a ifthenpay não respondeu à confirmação de', id.numero, id.parte, '—', e && e.message);
    return new Response('por confirmar', { status: 503 });
  }
  if (!r.pago) { console.warn('callback diz pago, a ifthenpay não confirma:', id.numero, id.parte); return new Response('por confirmar', { status: 409 }); }
  if (r.falhou) return new Response('emails por enviar', { status: 500 });
  return new Response('ok');
}

/* ---------------------------------------------------------------- a página de pagamento
   O que a página /pagar/ pergunta (GET /encomenda), de 1,5 em 1,5 s no MB WAY e mais devagar nos outros:
   aqui pergunta-se à ifthenpay no máximo a esse ritmo, por encomenda e parte (o travão vive em memória, não
   no KV; a documentação deles avisa que o abuso da API pode trancar a conta). O MB WAY tem uma pergunta
   própria e mais barata (o estado do pedido: aceite, recusado, expirado); com «pago», a parte fica paga
   logo (confirmar, mbwayAceite), sem esperar pela lista de pagamentos. */
export const ULTIMA_PERGUNTA = new Map();
function podePerguntar(chave, ms, agora = Date.now()) {
  if (agora - (ULTIMA_PERGUNTA.get(chave) || 0) < ms) return false;
  ULTIMA_PERGUNTA.set(chave, agora);
  if (ULTIMA_PERGUNTA.size > 500) for (const [k, t] of ULTIMA_PERGUNTA) if (agora - t > 3600000) ULTIMA_PERGUNTA.delete(k);
  return true;
}

export async function verNaPagina(env, enc) {
  const letra = letraAPagar(enc);
  if (!letra || !env.IFTHENPAY_BACKOFFICE_KEY) return enc;
  const p = enc.partes[letra];
  if (p.pago_em || !(p.pedidos || []).length) return enc;
  const numero = enc.encomenda;
  try {
    if (p.metodo === 'MBWAY' && p.mbway && p.mbway.requestId && !p.mbway.estado) {
      if (!podePerguntar(`mbway:${numero}:${letra}`, 1500)) return enc;
      const s = await I.estadoMbway(env, { requestId: p.mbway.requestId });
      if (s.estado === 'pago') {
        const r = await confirmar(env, numero, letra, { mbwayAceite: p.mbway.requestId });
        if (r.enc) enc = r.enc;
      } else if (s.estado === 'recusado' || s.estado === 'expirado') {
        // o fim deste pedido grava-se (uma vez): a página mostra-o, e um pedido novo pode sair
        const pedido = p.mbway.requestId;
        const r = await alterarEncomenda(env, numero, (x) => {
          const q = x.partes && x.partes[letra];
          if (!q || !q.mbway || q.mbway.requestId !== pedido || q.mbway.estado) return { parar: true };
          q.mbway = { ...q.mbway, estado: s.estado };
          return {};
        });
        if (r.enc) enc = r.enc;
      }
      return enc;
    }
    const cartaoRecente = p.metodo === 'CCARD' && p.cartao && Date.now() - Date.parse(p.cartao.pedido_em) < 15 * 60000;
    if (!podePerguntar(`pag:${numero}:${letra}`, cartaoRecente ? 3000 : 15000)) return enc;
    const r = await confirmar(env, numero, letra);
    return r.enc || enc;
  } catch (e) {
    // uma falha a perguntar não parte a página: a confirmação chega pela varredura
    console.warn('página de pagamento: a pergunta à ifthenpay falhou em', numero, letra, '—', e && e.message);
    return enc;
  }
}

/* ---------------------------------------------------------------- o dono tira a encomenda da espera
   (anula-a, ou marca-a paga à mão). A ifthenpay não tem como anular uma referência nem um pedido MB WAY
   (este expira sozinho em 4 minutos): diz-se no histórico até quando cada referência vale, e a varredura
   continua a olhar por ela — se o cliente a pagar, o dono recebe o aviso para devolver. → a frase, ou null. */
export function notaAoSairDeEspera(enc, agora = Date.now()) {
  const vivas = letrasDe(enc).filter((l) => !enc.partes[l].pago_em && referenciaViva(enc.partes[l], agora));
  if (!vivas.length) return null;
  return vivas.map((l) => {
    const mb = enc.partes[l].multibanco;
    const ate = mb.expira ? new Date(`${mb.expira}T12:00:00Z`).toLocaleDateString('pt-PT', { timeZone: 'Europe/Lisbon' }) : null;
    return `A referência Multibanco d${NOME_PARTE[l]} continua a valer${ate ? ` até ${ate}` : ''} (a ifthenpay não a deixa anular): se o cliente a pagar, recebe um email para lhe devolver o dinheiro.`;
  }).join(' ');
}

/* O «paga» do painel: as partes por pagar ficam recebidas à mão (a página e a lista deixam de dizer que
   falta pagar). */
export function marcarAMao(x, { em, por }) {
  for (const l of letrasDe(x)) if (!saldada(x.partes[l])) x.partes[l].a_mao = { em, por };
}

/* ---------------------------------------------------------------- o que a página mostra (sem segredos)
   A vista do pagamento de cada parte, sem os requestId (é com eles que se pergunta à ifthenpay e se
   reembolsa); null numa parte sem pedidos (a R antes de o cliente pagar o resto). */
export function vistaDoPagamento(enc, letra, agora = Date.now()) {
  const p = enc.partes && enc.partes[letra];
  if (!p || (!(p.pedidos || []).length && !p.pago_em)) return null;
  const aPagar = letraAPagar(enc) === letra;
  const dentroDoPrazo = letra === 'R' || (p.prazo && agora < Date.parse(p.prazo));
  const ultimo = (p.pedidos || [])[(p.pedidos || []).length - 1];
  return {
    metodo: p.metodo || null,
    prazo: p.prazo || null,
    pode_pedir: Boolean(aPagar && dentroDoPrazo && podePedirMais(p)),
    ...(!saldada(p) && referenciaViva(p, agora) ? { multibanco: { entidade: p.multibanco.entidade, referencia: p.multibanco.referencia, expira: p.multibanco.expira || null } } : {}),
    ...(p.mbway ? { mbway: { pedido_em: p.mbway.pedido_em, estado: p.mbway.estado || null } } : {}),
    ...(ultimo && ultimo.erro ? { ultimo_falhou: ultimo.metodo } : {}),
    ...(p.pago_em ? { metodo_pago: p.metodo_pago || null } : {}),
  };
}

/* As partes e a que se pode pagar agora (§5). */
export function vistaDasPartes(enc, agora = Date.now()) {
  const partes = letrasDe(enc).map((l) => {
    const p = enc.partes[l];
    return { parte: l, cents: p.cents, paga: saldada(p), ...(l === 'R' ? { ate: p.ate || null } : {}), pagamento: vistaDoPagamento(enc, l, agora) };
  });
  const l = letraAPagar(enc);
  return { partes, a_pagar: l ? { parte: l, cents: enc.partes[l].cents, ate: l === 'R' ? enc.partes.R.ate || null : null } : null };
}

/* O dia até ao qual se paga o resto, por extenso (os emails e o painel). */
export const ateDoResto = (enc) => (enc.partes && enc.partes.R && enc.partes.R.ate ? diaPT(enc.partes.R.ate) : null);
