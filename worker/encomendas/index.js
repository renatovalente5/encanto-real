/* ENCANTO REAL — O WORKER DAS ENCOMENDAS (encanto-real-encomendas, encomendas.encantoreal.pt). O contrato
 * está em docs/ENCOMENDAS.md; o site (src/scripts/finalizar.js e as páginas /pagar/ e /obrigado/) e o
 * painel (~/Websites/encanto-real-painel) foram escritos contra ele. Vem do Worker das encomendas da LF
 * Mobile (no ar com a ifthenpay desde 20 nov 2026), sem as contas, os cupões num objecto e os portes pelo
 * peso, e com as partes do pagamento (o sinal e o resto) e a agenda das peças alugadas.
 *
 *   POST /checkout            o finalizar: refaz as contas com o catálogo publicado e as regras do site
 *                             (src/scripts/regras.js), segura as peças alugadas nas datas, grava a encomenda
 *                             e pede o primeiro pagamento (T ou S) à ifthenpay (MB WAY, Multibanco, cartão).
 *   GET  /encomenda?e=&c=     o que as páginas /pagar/ e /obrigado/ mostram (sem dados pessoais); com uma
 *                             parte à espera de pagamento, pergunta à ifthenpay (pagamento.js, verNaPagina).
 *   POST /pagar               a página pede (outra vez, por outro método, ou o resto) o pagamento de uma
 *                             parte: { e, c, parte, metodo, telemovel? }.
 *   GET  /metodos             o modo e os métodos ligados (o finalizar mostra só esses).
 *   GET  /ocupacao?de=&ate=   as unidades seguras de cada peça em cada dia (o calendário do site).
 *   GET  /ifthenpay/callback  a campainha da ifthenpay (sem assinatura: confirma-se sempre com ela).
 *   /painel/…                 as rotas do painel, com o PAINEL_SEGREDO (painel.js).
 *   cron, de 10 em 10 min     a varredura dos pagamentos por confirmar e das encomendas expiradas.
 *   cron, às 8h (UTC)         os lembretes do resto (ao cliente, 3 dias antes; ao dono, no dia a seguir).
 *
 * Sem dependências npm: fetch puro. SEGREDOS (wrangler secret put; nunca no repositório): PAINEL_SEGREDO,
 * IFTHENPAY_ACCOUNTS, IFTHENPAY_BACKOFFICE_KEY, IFTHENPAY_ANTIPHISHING_KEY. As vars estão no wrangler.toml
 * (§11 do contrato). */

import { json, lerCorpoJson } from './http.js';
import { lerCatalogo, modoDe, avisoDe, PAUSA_POR_OMISSAO, siteUrl, stockDe, festasFechadas, FESTAS_BREVEMENTE, produtosPorId } from './catalogo.js';
import { pecaDeFesta } from '../../src/scripts/regras.js';
import { validarPedido, ErroDoPedido, diaValido, diaCurtoPT } from './pedido.js';
import { criarEncomenda, idLivre, novaChave, lerEncomenda, gravarEncomenda, vistaPublica, iguais, RE_ID, RE_CHAVE, agoraISO, hojeLisboa, letraAPagar, primeiraParte } from './encomenda.js';
import { metodosLigados, telemovelMbway, estadoMbway, MBWAY_SEGUNDOS } from './ifthenpay.js';
import {
  novasPartes, pedirERegistar, mandarAvisos, confirmar, verNaPagina, vistaDasPartes, vistaDoPagamento, urlDePagar,
  referenciaViva, podePedirMais, diasDaReferencia, callback, varrer, lembrar,
} from './pagamento.js';
import { reservarPecas, libertarPecas, lerOcupacao, dadosDaReserva, seguraAte, nomesDaFalta, ocupacaoParaOSite } from './agenda.js';
import { lerIndice } from './clientes.js';
import { rotaPainel } from './painel.js';
import { diasEntre } from './prazos.js';

const DESLIGADOS = 'Os pagamentos no site ainda não estão ligados.';

/* ---------------------------------------------------------------- CORS
   Só as origens de ALLOWED_ORIGINS (https://encantoreal.pt). O site local (http://localhost:4321) só com
   ENCOMENDAS_LOCAL=1 (o .dev.vars do wrangler dev): uma origem local posta por engano nas vars da Cloudflare
   não vale. Um pedido SEM Origin (o curl, um servidor) não é um pedido entre origens: segue sem cabeçalhos
   CORS. Um pedido com uma origem desconhecida, 403. */
const ORIGEM_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
function origensDe(env) {
  const local = env.ENCOMENDAS_LOCAL === '1';
  const lista = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter((o) => o && (local || !ORIGEM_LOCAL.test(o)));
  if (local) lista.push('http://localhost:4321');
  return lista;
}
function corsDe(request, env) {
  const origem = request.headers.get('Origin');
  if (!origem) return {};
  if (!origensDe(env).includes(origem)) return null;
  return {
    'Access-Control-Allow-Origin': origem,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/* ---------------------------------------------------------------- o travão do /checkout e do /pagar
   Primeiro o da Cloudflare (o binding TRAVAO_CHECKOUT, 5 por minuto por IP, contado em todas as
   localizações); se o binding faltar ou falhar, vale o de memória, que só trava este isolate. Cada
   /checkout aceite grava no KV e cada /pagar pode mandar um MB WAY ao telemóvel de alguém. */
const batidas = new Map();
function travadoEmMemoria(ip, agora = Date.now()) {
  const r = batidas.get(ip);
  if (!r || agora - r.inicio > 60_000) { batidas.set(ip, { inicio: agora, n: 1 }); return false; }
  r.n += 1;
  if (batidas.size > 5000) batidas.clear();
  return r.n > 10;
}
async function travado(env, ip) {
  if (env.TRAVAO_CHECKOUT && typeof env.TRAVAO_CHECKOUT.limit === 'function') {
    try {
      const { success } = await env.TRAVAO_CHECKOUT.limit({ key: `checkout:${ip}` });
      if (!success) return true;
    } catch (e) {
      console.error('travão da Cloudflare falhou (vale o de memória):', e.message);
    }
  }
  return travadoEmMemoria(ip);
}

/* ---------------------------------------------------------------- o método de pagamento
   → { metodo, telemovel } ou { erro: o corpo do 400 }. O MB WAY pede um telemóvel português, conferido
   ANTES de gravar (um número mal escrito é o erro mais frequente de um formulário). */
function escolherMetodo(bruto, telefone, ligados) {
  const metodo = typeof bruto === 'string' ? bruto.trim().toUpperCase() : '';
  if (!ligados.includes(metodo)) return { erro: { erro: 'Escolha como quer pagar.', campo: 'metodo', metodos: ligados } };
  if (metodo !== 'MBWAY') return { metodo, telemovel: null };
  const telemovel = telemovelMbway(telefone);
  if (!telemovel) return { erro: { erro: 'Para pagar por MB WAY, escreva um número de telemóvel português (9 algarismos, a começar por 9).', campo: 'telemovel' } };
  return { metodo, telemovel };
}

/* ---------------------------------------------------------------- POST /checkout */

async function checkout(request, env, cors) {
  const ip = request.headers.get('CF-Connecting-IP') || 'desconhecido';
  if (await travado(env, ip)) return json({ erro: 'Demasiadas tentativas. Aguarde um minuto e tente outra vez.' }, 429, cors);
  const { corpo, resposta } = await lerCorpoJson(request, cors);
  if (resposta) return resposta;

  // Uma tentativa repetida (a resposta perdeu-se e a pessoa carregou outra vez) devolve a MESMA encomenda:
  // o finalizar manda um identificador por tentativa («pedido»), que muda quando o carrinho ou os dados
  // mudam. Sem ele, segue como sempre.
  const idem = typeof corpo.pedido === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(corpo.pedido) ? `idem:${corpo.pedido}` : null;
  if (idem) {
    const ja = await env.ORDERS.get(idem);
    if (ja) { try { return json(JSON.parse(ja), 200, cors); } catch (_) { /* estragada: segue como nova */ } }
  }

  let cat;
  try {
    cat = await lerCatalogo(env);
  } catch (e) {
    console.error('catálogo por ler:', e.message);
    return json({ erro: 'Não conseguimos confirmar os preços agora. Tente daqui a um minuto.' }, 503, cors);
  }
  // Sem pagamentos ligados (o modo do catálogo, ou nenhum método com chave e a chave de backoffice que os
  // confirma: ifthenpay.js, metodosLigados), não há encomendas pelo site.
  const ligados = metodosLigados(env);
  const modo = modoDe(cat, env);
  // em pausa, nada de encomendas novas: a frase é o aviso do dono (o site mostra-o antes, isto é a guarda)
  if (modo === 'pausa') return json({ erro: avisoDe(cat) || PAUSA_POR_OMISSAO, campo: 'pausa' }, 503, cors);
  if (modo !== 'online' || !ligados.length) return json({ erro: DESLIGADOS }, 503, cors);
  // as festas ainda não (catalogo.js, festasFechadas): só os Personalizados comprados. Conta cada peça que a loja
  // conhece; uma que já não existe segue para o validarPedido, que diz isso mesmo.
  if (festasFechadas(cat)) {
    const porId = produtosPorId(cat);
    const itens = Array.isArray(corpo.itens) ? corpo.itens : [];
    if (itens.some((it) => it && typeof it.id === 'string' && pecaDeFesta(it, porId))) {
      return json({ erro: FESTAS_BREVEMENTE, campo: 'itens' }, 400, cors);
    }
  }

  const hoje = hojeLisboa();
  // O índice do cliente (a primeira encomenda e os cupões já usados), só quando há cupão.
  const email = String((corpo.cliente && corpo.cliente.email) || '').trim().toLowerCase();
  const indice = typeof corpo.cupao === 'string' && corpo.cupao.trim() && email ? await lerIndice(env, email) : null;
  let pedido;
  try {
    pedido = validarPedido(corpo, cat, { hoje, indice });
  } catch (e) {
    if (e instanceof ErroDoPedido) return json(e.campo ? { erro: e.message, campo: e.campo } : { erro: e.message }, e.status, cors);
    throw e;
  }
  const r = escolherMetodo(corpo.metodo, corpo.telemovel || pedido.cliente.telefone, ligados);
  if (r.erro) return json(r.erro, 400, cors);
  // O que o site mostrou tem de ser o que se cobra: se um preço mudou entretanto, o finalizar vai buscar o
  // catálogo outra vez e redesenha (campo «precos»). O 409 leva também os totais de cá: um cupão de primeira
  // encomenda (ou de clientes) vale pelo índice do cliente, que o site não vê — sem eles, o finalizar
  // refazia as mesmas contas e batia outra vez no 409.
  const c = pedido.contas;
  if (!Number.isInteger(corpo.total_cents)) return json({ erro: 'Pedido inválido: falta o total.' }, 400, cors);
  const agoraMostrado = corpo.agora_cents === undefined && pedido.pagamento === 'total' ? corpo.total_cents : corpo.agora_cents;
  if (c.total_cents !== corpo.total_cents || c.agora_cents !== agoraMostrado) {
    return json({ erro: 'Os preços mudaram entretanto. Veja o total outra vez e carregue em Pagar.', campo: 'precos', total_cents: c.total_cents, agora_cents: c.agora_cents }, 409, cors);
  }

  const em = agoraISO();
  const id = await idLivre(env, hoje);
  const partes = novasPartes(id, pedido, { metodo: r.metodo, em });
  const primeira = primeiraParte({ partes });
  const enc = criarEncomenda({ id, chave: novaChave(), pedido, partes, termosPagina: `${siteUrl(env)}/termos/`, em });

  // As peças alugadas seguram-se nas datas ANTES de pedir o pagamento (agenda.js): dois clientes com a
  // última unidade ao mesmo tempo — um passa, o outro recebe o que falta.
  const dados = enc.festa && enc.linhas.some((l) => l.modo === 'aluguer') ? dadosDaReserva(enc) : null;
  if (dados) {
    let res;
    try {
      res = await reservarPecas(env, dados, { segura_ate: seguraAte(partes[primeira].prazo), stock: stockDe(cat, dados.itens.map((x) => x.id)), versao: 0 });
    } catch (e) {
      console.error('agenda por ler', id, e.message);
      return json({ erro: 'Não conseguimos confirmar as datas agora. Tente daqui a um minuto.' }, 503, cors);
    }
    if (!res.ok) {
      const nomes = nomesDaFalta(res.falta, dados.itens);
      return json({
        erro: `Já não há ${nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} nem ${nomes[nomes.length - 1]}` : nomes[0] || 'peças livres'} para ${diaCurtoPT(enc.festa.data)}. Escolha outra data ou outra peça.`,
        campo: 'disponibilidade',
        falta: res.falta || [],
      }, 409, cors);
    }
  }

  // A encomenda primeiro, o pagamento depois: um MB WAY chega logo ao telemóvel, e uma referência conta logo
  // na ifthenpay — têm de ter uma encomenda à espera (o callback e a varredura encontram-na pelo id do
  // pagamento, que vem do número). Se a ifthenpay não criar o pagamento, a encomenda fica à espera, e a
  // página de pagamento diz porquê e deixa tentar outra vez.
  try {
    await gravarEncomenda(env, enc, { em });
  } catch (e) {
    console.error('ENCOMENDA NÃO GRAVADA', id, e.message);
    if (dados) { try { await libertarPecas(env, id, 0); } catch (e2) { console.error('peças por libertar', id, e2.message); } }
    return json({ erro: 'Não foi possível registar a encomenda agora. Tente daqui a pouco ou fale connosco.' }, 503, cors);
  }
  const { enc: comPedido, pedido: p } = await pedirERegistar(env, enc, primeira, { metodo: r.metodo, telemovel: r.telemovel, hoje });
  // A referência Multibanco também vai por email (é a cópia que o cliente leva), antes de responder: num
  // waitUntil um erro não se vê. Com o travão por endereço.
  if (p.multibanco) await mandarAvisos(env, id, [`multibanco:${primeira}`], comPedido);
  const resp = { encomenda: id, chave: enc.chave, estado: 'pendente', total_cents: c.total_cents, agora_cents: c.agora_cents, parte: primeira, metodo: r.metodo, proxima: p.url || urlDePagar(env, enc), sai: Boolean(p.url) };
  if (idem) { try { await env.ORDERS.put(idem, JSON.stringify(resp), { expirationTtl: 86400 }); } catch (e) { console.error('tentativa por gravar', id, e.message); } }
  return json(resp, 200, cors);
}

/* ---------------------------------------------------------------- GET /encomenda */

async function encomenda(url, env, cors) {
  const e = url.searchParams.get('e'), c = url.searchParams.get('c') || '';
  if (!e) return json({ erro: 'Falta o número da encomenda.' }, 400, cors);
  if (!RE_ID.test(e) || !RE_CHAVE.test(c)) return json({ erro: 'Encomenda não encontrada.' }, 404, cors);
  let enc = await lerEncomenda(env, e);
  if (!enc || !iguais(enc.chave, c)) return json({ erro: 'Encomenda não encontrada.' }, 404, cors);
  // Com uma parte à espera de pagamento, a página pergunta à ifthenpay por aqui (com travão por encomenda).
  enc = await verNaPagina(env, enc);
  return json({ ...vistaPublica(enc), ...vistaDasPartes(enc) }, 200, cors);
}

/* ---------------------------------------------------------------- POST /pagar
   A página de pagamento pede outra vez (o MB WAY recusado ou expirado, o cartão que não se concluiu), por
   outro método, ou o resto: { e, c, parte, metodo, telemovel? } → { proxima, sai, pagamento } (ou { estado,
   … } quando já está paga). Só a parte do `a_pagar`; a T e a S dentro do prazo; até MAX_PEDIDOS pedidos por
   parte (cada MB WAY chega ao telemóvel de alguém). Antes, pergunta-se à ifthenpay se já está paga: um MB WAY
   aceite à última hora não se cobra duas vezes. */
const ERRO_DO_PEDIDO = {
  MBWAY: 'Não conseguimos enviar o pedido MB WAY. Confirme que o número tem MB WAY, ou escolha outra forma de pagar.',
  MB: 'Não conseguimos gerar a referência Multibanco agora. Tente outra vez daqui a um minuto, ou escolha outra forma de pagar.',
  CCARD: 'Não conseguimos abrir o pagamento com cartão agora. Tente outra vez daqui a um minuto, ou escolha outra forma de pagar.',
};
async function pagar(request, env, cors) {
  const ip = request.headers.get('CF-Connecting-IP') || 'desconhecido';
  if (await travado(env, ip)) return json({ erro: 'Demasiadas tentativas. Aguarde um minuto e tente outra vez.' }, 429, cors);
  const { corpo, resposta } = await lerCorpoJson(request, cors);
  if (resposta) return resposta;
  const e = String(corpo.e || ''), c = String(corpo.c || '');
  const naoHa = () => json({ erro: 'Encomenda não encontrada.' }, 404, cors);
  if (!RE_ID.test(e) || !RE_CHAVE.test(c)) return naoHa();
  let cat;
  try { cat = await lerCatalogo(env); } catch (err) { console.error('catálogo por ler:', err.message); return json({ erro: 'Não conseguimos confirmar o pagamento agora. Tente daqui a um minuto.' }, 503, cors); }
  const ligados = metodosLigados(env);
  // em pausa, uma encomenda que já existe continua a pagar-se (o resto de uma reserva, outro pedido)
  if (!['online', 'pausa'].includes(modoDe(cat, env)) || !ligados.length) return json({ erro: DESLIGADOS }, 503, cors);
  const enc = await lerEncomenda(env, e);
  if (!enc || !iguais(enc.chave, c)) return naoHa();
  const r = escolherMetodo(corpo.metodo, corpo.telemovel || (enc.cliente || {}).telefone, ligados);
  if (r.erro) return json(r.erro, 400, cors);
  const letra = typeof corpo.parte === 'string' ? corpo.parte.trim().toUpperCase() : '';
  const aPagar = letraAPagar(enc);
  if (!aPagar) return json({ erro: enc.estado === 'paga' ? 'Esta encomenda já está paga.' : 'Esta encomenda já não espera pagamento.', estado: enc.estado }, 409, cors);
  if (letra !== aPagar) return json({ erro: 'Essa parte não está por pagar agora. Veja a encomenda outra vez.', estado: enc.estado, a_pagar: aPagar }, 409, cors);
  const p = enc.partes[letra];
  if (letra !== 'R' && Date.now() >= Date.parse(p.prazo)) return json({ erro: 'O prazo para pagar esta encomenda acabou. Faça a encomenda outra vez.', estado: enc.estado }, 409, cors);
  if (!podePedirMais(p)) return json({ erro: 'Já pediu este pagamento muitas vezes. Fale connosco pelo telefone ou por email.' }, 409, cors);
  const pronta = (x) => json({ estado: x.estado, proxima: urlDePagar(env, enc), sai: false, pagamento: vistaDoPagamento(x, letra) }, 200, cors);
  try {
    const conf = await confirmar(env, e, letra);
    if (conf.pago) return pronta(conf.enc || enc);
  } catch (err) {
    console.warn('/pagar: a confirmação falhou em', e, letra, '—', err && err.message);
    return json({ erro: 'Não conseguimos confirmar o pagamento agora. Tente daqui a um minuto.' }, 503, cors);
  }
  // A referência que ainda vale é a mesma (uma referência nova não anula a outra: o cliente podia pagar as
  // duas).
  if (r.metodo === 'MB' && referenciaViva(p)) return json({ proxima: urlDePagar(env, enc), sai: false, pagamento: vistaDoPagamento(enc, letra) }, 200, cors);
  // Um pedido MB WAY ainda à espera na app: dois ao mesmo tempo podiam ser pagos os dois.
  if (r.metodo === 'MBWAY' && p.mbway && !p.mbway.estado && Date.now() - Date.parse(p.mbway.pedido_em) < MBWAY_SEGUNDOS * 1000) {
    let estado = 'pendente';
    try { estado = (await estadoMbway(env, { requestId: p.mbway.requestId })).estado; } catch (err) { console.warn('/pagar: o estado do MB WAY falhou em', e, err && err.message); }
    if (estado === 'pendente') return json({ erro: 'O pedido anterior ainda está na app MB WAY: aceite-o ou recuse-o primeiro.' }, 409, cors);
    // aceite na app: a parte fica paga já (pagamento.js, confirmar), e nunca sai outro pedido (seria um
    // segundo pagamento)
    if (estado === 'pago') {
      const conf = await confirmar(env, e, letra, { mbwayAceite: p.mbway.requestId }).catch((err) => { console.warn('/pagar: a confirmação do MB WAY aceite falhou em', e, '—', err && err.message); return null; });
      if (conf && conf.pago) return pronta(conf.enc || enc);
      return json({ erro: 'O pagamento MB WAY foi aceite: estamos a confirmá-lo. Aguarde uns segundos.' }, 409, cors);
    }
  }
  // O Multibanco nunca vale para lá do dia antes de levantar (num primeiro pagamento) nem do `ate` (no resto).
  if (r.metodo === 'MB' && diasDaReferencia(enc, letra) < 0) return json({ erro: 'Já não há tempo para pagar por Multibanco. Escolha MB WAY ou cartão.', campo: 'metodo' }, 409, cors);
  const { enc: depois, pedido } = await pedirERegistar(env, enc, letra, { ...r, hoje: hojeLisboa() });
  if (pedido.erro) return json({ erro: ERRO_DO_PEDIDO[r.metodo] }, 502, cors);
  if (pedido.multibanco) await mandarAvisos(env, e, [`multibanco:${letra}`], depois);
  return json({ proxima: pedido.url || urlDePagar(env, enc), sai: Boolean(pedido.url), pagamento: vistaDoPagamento(depois, letra) }, 200, cors);
}

/* ---------------------------------------------------------------- GET /metodos */

async function metodos(env, cors) {
  let cat;
  try { cat = await lerCatalogo(env); } catch (e) { console.error('catálogo por ler:', e.message); return json({ erro: 'Não conseguimos ler a loja agora. Tente daqui a um minuto.' }, 503, cors); }
  const modo = modoDe(cat, env);
  // em pausa os métodos continuam (a /pagar/ das encomendas que já existem usa-os); o finalizar vê o `modo` e o `aviso`
  return json({ modo, metodos: modo === 'online' || modo === 'pausa' ? metodosLigados(env) : [], ...(modo === 'pausa' ? { aviso: avisoDe(cat) || PAUSA_POR_OMISSAO } : {}) }, 200, cors);
}

/* ---------------------------------------------------------------- GET /ocupacao
   As unidades seguras de cada peça em cada dia (só os dias com alguma), sem dizer de quem. O calendário do
   site passa-as ao `disponiveis(prod, dia, ocupadas)`. Cache de 60 s (a do browser e a da Cloudflare, pela
   Cache API: um pico de visitas ao calendário não acorda a agenda a cada pedido). */
const CABECALHOS_OCUPACAO = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' };
async function ocupacao(url, env, cors, ctx) {
  const de = url.searchParams.get('de') || '', ate = url.searchParams.get('ate') || '';
  if (!diaValido(de) || !diaValido(ate) || de > ate || diasEntre(de, ate) > 400) return json({ erro: 'Peça de uma data a outra (AAAA-MM-DD), até 400 dias.' }, 400, cors);
  const cache = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  const chave = new Request(`https://cache.encomendas.encantoreal.interno/ocupacao?de=${de}&ate=${ate}`);
  if (cache) {
    try {
      const guardada = await cache.match(chave);
      if (guardada) return new Response(await guardada.text(), { status: 200, headers: { ...CABECALHOS_OCUPACAO, ...cors } });
    } catch (e) { console.warn('cache da ocupação:', e.message); }
  }
  const [{ ocupacao: o }, cat] = await Promise.all([lerOcupacao(env, de, ate), lerCatalogo(env)]);
  // os cenários com as peças de que são feitos (agenda.js, ocupacaoParaOSite)
  const corpo = JSON.stringify({ v: 1, ocupacao: ocupacaoParaOSite(cat, o, de, ate) });
  if (cache) {
    const guardar = cache.put(chave, new Response(corpo, { headers: CABECALHOS_OCUPACAO })).catch((e) => console.warn('cache da ocupação:', e.message));
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(guardar); else await guardar;
  }
  return new Response(corpo, { status: 200, headers: { ...CABECALHOS_OCUPACAO, ...cors } });
}

/* ---------------------------------------------------------------- o encaminhador */

// os objectos duráveis (wrangler.toml): as encomendas (ENCOMENDA, Encomenda), a agenda das peças (AGENDA,
// Agenda) e o travão dos emails (CONTADOR, Contador)
export { Encomenda, Agenda, Contador } from './objecto.js';
// O que o painel da R-Digital lê: só totais (resumo.js).
export { Resumo } from './resumo.js';

const PUBLICAS = ['/checkout', '/encomenda', '/pagar', '/metodos', '/ocupacao'];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const caminho = url.pathname.replace(/\/+$/, '') || '/';
    try {
      // a ifthenpay não é um browser: sem CORS, sem Origin, sem travão (um 403/429 provocava as 13
      // repetições deles sem proveito)
      if (caminho === '/ifthenpay/callback') return request.method === 'GET' ? await callback(url, env, ctx) : new Response('método', { status: 405 });
      if (caminho === '/painel' || caminho.startsWith('/painel/')) return await rotaPainel(request, env, url, caminho);

      const cors = corsDe(request, env);
      if (!cors) return json({ erro: 'Origem não autorizada.' }, 403);
      if (request.method === 'OPTIONS') return PUBLICAS.includes(caminho) ? new Response(null, { status: 204, headers: cors }) : json({ erro: 'Rota desconhecida.' }, 404, cors);
      const so = (metodo, fn) => (request.method === metodo ? fn() : json({ erro: 'Método não permitido.' }, 405, cors));
      if (caminho === '/checkout') return await so('POST', () => checkout(request, env, cors));
      if (caminho === '/encomenda') return await so('GET', () => encomenda(url, env, cors));
      if (caminho === '/pagar') return await so('POST', () => pagar(request, env, cors));
      if (caminho === '/metodos') return await so('GET', () => metodos(env, cors));
      if (caminho === '/ocupacao') return await so('GET', () => ocupacao(url, env, cors, ctx));
      if (caminho === '/') return json({ ok: true, servico: 'encanto-real-encomendas' }, 200, cors);
      return json({ erro: 'Rota desconhecida.' }, 404, cors);
    } catch (e) {
      console.error('erro não previsto', caminho, e && e.stack ? e.stack : e);
      return json({ erro: 'Não conseguimos tratar o pedido agora. Tente outra vez daqui a pouco.' }, 500);
    }
  },

  // Os crons (wrangler.toml): de 10 em 10 minutos a varredura dos pagamentos por confirmar; às 8h (UTC) os
  // lembretes do resto. Um erro aqui não se vê em lado nenhum a não ser no registo: diz-se alto.
  async scheduled(evento, env, ctx) {
    const tarefa = evento && evento.cron === '0 8 * * *'
      ? lembrar(env).then((r) => console.log('lembretes:', JSON.stringify(r))).catch((e) => console.error('OS LEMBRETES REBENTARAM:', e && e.stack ? e.stack : e))
      : varrer(env).then((r) => console.log('varredura:', JSON.stringify(r))).catch((e) => console.error('A VARREDURA REBENTOU:', e && e.stack ? e.stack : e));
    ctx.waitUntil(tarefa);
  },
};
