/* AS ROTAS DO PAINEL (docs/ENCOMENDAS.md, §9): o painel (~/Websites/encanto-real-painel,
 * backoffice.encantoreal.pt) nunca lê o KV; fala com estas rotas com `Authorization: Bearer
 * <PAINEL_SEGREDO>` (o mesmo segredo nos dois Workers). Sem o segredo, 401; sem CORS (é servidor a
 * servidor). O desenho é o da LF Mobile (lfmobile/worker/encomendas/painel.js), por parte e com a agenda.
 *
 *   GET  /painel/saude                     (?sondar=1: pergunta à ifthenpay se a chave de backoffice serve)
 *   GET  /painel/encomendas?estado=&desde=&ate=&q=&pagina=
 *   GET  /painel/encomendas/<id>
 *   GET  /painel/exportar?cursor=          todas, inteiras, lote a lote (o ficheiro que a loja descarrega)
 *   POST /painel/encomendas/<id>/estado    { estado, nota?, por, avisar? }
 *   POST /painel/encomendas/<id>/nota      { texto, por }
 *   POST /painel/encomendas/<id>/reembolso { parte?, cents?, por, nota?, manual?, repetir?, avisar? }
 *   GET  /painel/agenda?de=&ate=           o que sai e volta em cada dia
 */

import { json, lerCorpoJson } from './http.js';
import {
  lerEncomenda, alterarEncomenda, mudarEstado, anotarHistorico, razaoParaNao, resumoDeMetadados, RE_ID,
  iguais, agoraISO, hojeLisboa, letrasDe,
} from './encomenda.js';
import { lerCatalogo, modoDe } from './catalogo.js';
import { avisar, eur } from './email.js';
import { limpar, diaValido } from './pedido.js';
import { notaAoSairDeEspera, marcarAMao, NOME_PARTE } from './pagamento.js';
import { acertarAgenda, lerReservas } from './agenda.js';
import { contarNoIndice } from './clientes.js';
import { chavesPorMetodo, metodosLigados, lerPagamento, reembolsar, REEMBOLSAVEL } from './ifthenpay.js';
import { diasEntre, somarDiasISO } from './prazos.js';

const POR_PAGINA = 200;
/* As transições do painel que avisam o cliente (§10); «entregue» e «devolvida» não mandam nada. O «paga»
   manda a confirmação (ou, de uma reservada, o «está tudo pago»), só ao cliente. */
const AVISAM = ['paga', 'pronta', 'enviada', 'anulada'];

export async function rotaPainel(request, env, url, caminho) {
  if (!env.PAINEL_SEGREDO) return json({ erro: 'O painel não está ligado: falta o PAINEL_SEGREDO no Worker.' }, 503);
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get('Authorization') || '');
  if (!m || !iguais(m[1].trim(), env.PAINEL_SEGREDO)) return json({ erro: 'Não autorizado.' }, 401);

  const resto = caminho.slice('/painel'.length);
  if (resto === '/saude') return request.method === 'GET' ? saude(env, url.searchParams.get('sondar') === '1') : json({ erro: 'Método não permitido.' }, 405);
  if (resto === '/encomendas') return request.method === 'GET' ? listar(env, url) : json({ erro: 'Método não permitido.' }, 405);
  if (resto === '/exportar') return request.method === 'GET' ? exportar(env, url) : json({ erro: 'Método não permitido.' }, 405);
  if (resto === '/agenda') return request.method === 'GET' ? agenda(env, url) : json({ erro: 'Método não permitido.' }, 405);
  const r = /^\/encomendas\/([^/]+)(?:\/(estado|nota|reembolso))?$/.exec(resto);
  if (!r) return json({ erro: 'Rota desconhecida.' }, 404);
  const id = r[1];
  if (!RE_ID.test(id)) return json({ erro: 'Encomenda não encontrada.' }, 404);
  if (!r[2]) {
    if (request.method !== 'GET') return json({ erro: 'Método não permitido.' }, 405);
    const enc = await lerEncomenda(env, id);
    return enc ? json(enc) : json({ erro: 'Encomenda não encontrada.' }, 404);
  }
  if (request.method !== 'POST') return json({ erro: 'Método não permitido.' }, 405);
  return r[2] === 'estado' ? mudar(request, env, id) : r[2] === 'reembolso' ? devolver(request, env, id) : anotar(request, env, id);
}

/* ---------------------------------------------------------------- saúde */

/* O que está ligado, nunca os valores. `pagamentos`: os métodos com chave (só contam com a chave de
   backoffice, que confirma os pagamentos), se há chave de backoffice, se o callback tem a chave
   anti-phishing, e o erro de uma IFTHENPAY_ACCOUNTS mal escrita. Com ?sondar=1, uma leitura de pagamentos
   de um id que não existe prova que a chave de backoffice serve («configurada» não é «funciona»: uma chave
   errada responde 200 com status 403 dentro). */
async function saude(env, sondar = false) {
  let contas = null;
  try { contas = Object.keys(chavesPorMetodo(env)); } catch (e) { contas = e.message; }
  const out = {
    ok: true,
    modo: null,
    pagamentos: {
      metodos: metodosLigados(env),
      contas: Array.isArray(contas) ? contas : [],
      ...(Array.isArray(contas) ? {} : { erro: contas }),
      backoffice: Boolean(env.IFTHENPAY_BACKOFFICE_KEY),
      callback: Boolean(env.IFTHENPAY_ANTIPHISHING_KEY),
    },
    // Há por onde mandar os emails (o binding EMAIL da Cloudflare). O painel lê isto para dizer ao dono se
    // o cliente recebe os emails.
    email: Boolean(env.EMAIL && typeof env.EMAIL.send === 'function'),
    dono: Boolean(env.STORE_EMAIL),
    catalogo: 'ok',
  };
  try {
    out.modo = modoDe(await lerCatalogo(env), env);
  } catch (e) {
    out.catalogo = e.message;
    out.modo = env.MODO === 'desligados' ? 'desligados' : null;
  }
  if (sondar && env.IFTHENPAY_BACKOFFICE_KEY) {
    try { await lerPagamento(env, { orderId: 'ER000000SONDA2T' }); out.pagamentos.sonda = 'ok'; } catch (e) { out.pagamentos.sonda = `falhou: ${String(e && e.estado ? e.estado : '')} ${String(e && e.message ? e.message : e).slice(0, 160)}`.trim(); }
  }
  return json(out);
}

/* ---------------------------------------------------------------- a lista */

/* Todas as chaves order:, com os metadados (o list() dá 1 000 de cada vez). A lista do painel faz-se SÓ
   dos metadados: ler cada encomenda esgotava os subpedidos de um pedido. */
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

/* Sem acentos nem maiúsculas, para a procura. */
export const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const soAlgarismos = (s) => String(s || '').replace(/\D/g, '');

export function corresponde(nome, m, texto) {
  const id = nome.replace(/^order:/, '');
  if (normalizar(id).includes(texto)) return true;
  if (!m) return false;
  if (normalizar(m.nome).includes(texto) || normalizar(m.email).includes(texto)) return true;
  const algarismos = soAlgarismos(texto);
  return algarismos.length >= 3 && soAlgarismos(m.telefone).includes(algarismos);
}

/* O dia (de Lisboa) de uma encomenda está no id: ER-AAAAMMDD-…. */
const diaDe = (nome) => { const r = /^order:ER-(\d{4})(\d{2})(\d{2})-/.exec(nome); return r ? `${r[1]}-${r[2]}-${r[3]}` : ''; };
const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;

async function listar(env, url) {
  const q = url.searchParams;
  const estado = q.get('estado') || '';
  const desde = RE_DIA.test(q.get('desde') || '') ? q.get('desde') : '';
  const ate = RE_DIA.test(q.get('ate') || '') ? q.get('ate') : '';
  const texto = normalizar(q.get('q'));
  const pagina = Math.max(1, parseInt(q.get('pagina') || '1', 10) || 1);

  let itens = (await todasAsChaves(env)).map((k) => ({ nome: k.name, m: k.metadata || null }));
  if (estado) itens = itens.filter((x) => x.m && x.m.estado === estado);
  if (desde) itens = itens.filter((x) => diaDe(x.nome) >= desde);
  if (ate) itens = itens.filter((x) => diaDe(x.nome) <= ate);
  if (texto) itens = itens.filter((x) => corresponde(x.nome, x.m, texto));
  // As mais recentes primeiro: pela hora de criação (o id só ordena por dia).
  itens.sort((a, b) => {
    const ca = (a.m && a.m.criada_em) || diaDe(a.nome), cb = (b.m && b.m.criada_em) || diaDe(b.nome);
    return cb < ca ? -1 : cb > ca ? 1 : (b.nome < a.nome ? -1 : 1);
  });
  const total = itens.length;
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const fatia = itens.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  return json({ encomendas: fatia.map((x) => resumoDeMetadados(x.nome, x.m)), pagina, paginas, total });
}

/* TODAS AS ENCOMENDAS, INTEIRAS, para o ficheiro que a loja descarrega no painel. Vão em lotes, pela ordem dos números: o
   plano gratuito dá 10 ms de CPU a cada pedido. Cada uma lê-se do objeto dela, por isso é a de agora, e não a da lista. O
   `cursor` é o do KV, e vem a null no último lote. Uma que se apagou entre a lista e a leitura salta-se; uma que não se
   consegue ler falha o lote inteiro: um ficheiro com encomendas a menos, sem ninguém o saber, era pior do que nenhum. */
const POR_LOTE = 40;
async function exportar(env, url) {
  const r = await env.ORDERS.list({ prefix: 'order:', cursor: url.searchParams.get('cursor') || undefined, limit: POR_LOTE });
  const lidas = await Promise.all(r.keys.map((k) => lerEncomenda(env, k.name.slice('order:'.length))));
  return json({ encomendas: lidas.filter(Boolean), cursor: r.list_complete ? null : r.cursor });
}

/* ---------------------------------------------------------------- a agenda
   O que sai e volta em cada dia: as reservas da agenda (as que contam: pagas, ou seguras à espera do
   pagamento) que tocam [de, ate], com o estado, o cliente e a entrega dos metadados da lista (sem ler cada
   encomenda). Por omissão, de hoje a 60 dias; no máximo 400. */
async function agenda(env, url) {
  const q = url.searchParams;
  const de = q.get('de') || hojeLisboa();
  const ate = q.get('ate') || somarDiasISO(de, 60);
  if (!diaValido(de) || !diaValido(ate) || de > ate || diasEntre(de, ate) > 400) return json({ erro: 'Peça de uma data a outra (AAAA-MM-DD), até 400 dias.' }, 400);
  const [{ reservas }, chaves] = await Promise.all([lerReservas(env, de, ate), todasAsChaves(env)]);
  const meta = new Map(chaves.map((k) => [k.name.replace(/^order:/, ''), k.metadata || {}]));
  return json({
    de, ate,
    reservas: reservas.map((r) => {
      const m = meta.get(r.encomenda) || {};
      return {
        encomenda: r.encomenda,
        estado: m.estado || null,
        cliente: { nome: m.nome || '', telefone: m.telefone || '' },
        de: r.de, festa: r.festa, ate: r.ate,
        entrega: m.entrega || null,
        itens: (r.itens || []).map((it) => ({ id: it.id, nome: it.nome || it.id, qtd: it.qtd })),
        segura_ate: r.segura_ate ?? null,
      };
    }),
  });
}

/* ---------------------------------------------------------------- mudar o estado
   Sem perder outra escrita (alterarEncomenda), e por esta ordem (a da LF Mobile): primeiro GRAVA-SE o estado
   novo (um pagamento que a ifthenpay confirme a seguir encontra a encomenda já anulada, ou paga, e fica só no
   histórico, com o aviso ao dono); depois a agenda (as peças presas ou soltas) e o índice do cliente; por
   fim, o email, cujo resultado se junta às marcas com outra escrita condicional. Se a encomenda mudou entre
   a leitura e a escrita (outro aparelho, um pagamento que chegou), a mudança não se faz: 409 — quem pediu
   decidiu sobre outro estado. */
async function mudar(request, env, id) {
  const { corpo, resposta } = await lerCorpoJson(request);
  if (resposta) return resposta;
  const novo = typeof corpo.estado === 'string' ? corpo.estado : '';
  const por = limpar(corpo.por, 160) || 'painel';
  const nota = limpar(corpo.nota, 1000, { linhas: true });
  const em = agoraISO();
  let visto = null;   // o estado da 1.ª leitura: foi sobre esse que se decidiu
  let antes = null;
  const r = await alterarEncomenda(env, id, (enc) => {
    if (visto === null) visto = enc.estado;
    else if (enc.estado !== visto) return { razao: `A encomenda mudou entretanto: está «${enc.estado}». Veja-a outra vez antes de a mudar.`, parar: true };
    const razao = razaoParaNao(enc, novo);
    if (razao) return { razao, parar: true };
    antes = enc.estado;
    mudarEstado(enc, novo, { por, nota, em });
    // «paga» no painel: o dono recebeu o que faltava à mão
    if (novo === 'paga') marcarAMao(enc, { em, por });
    return {};
  }, { em });
  if (!r.enc) return json({ erro: 'Encomenda não encontrada.' }, 404);
  if (r.razao) return json({ erro: r.razao }, 409);

  // As peças: presas numa paga (mesmo que tenham ido para outra festa entretanto: o dono decidiu, e a
  // agenda mostra-o), soltas numa anulada ou devolvida.
  await acertarAgenda(env, r.enc);
  // A primeira encomenda paga deste cliente (à mão): conta no índice (os cupões de primeira encomenda).
  if (novo === 'paga' && ['pendente', 'expirou'].includes(antes)) {
    try { await contarNoIndice(env, r.enc); } catch (e) { console.error('o índice do cliente não se acertou', id, e.message); }
  }
  // Saiu da espera (anulada, ou paga à mão) com uma referência Multibanco ainda a valer: a ifthenpay não a
  // deixa anular. Fica dito no histórico; a varredura continua a olhar por ela.
  if (['pendente', 'reservada'].includes(antes)) {
    const nota2 = notaAoSairDeEspera(r.enc);
    if (nota2) await alterarEncomenda(env, id, (x) => { anotarHistorico(x, { por: 'painel', nota: nota2 }); return {}; });
  }
  // O email (com a encomenda já no estado novo). Um email que falhe não desfaz a mudança (o dono pediu-a):
  // fica registado em `avisos`, e o painel mostra-o.
  if (corpo.avisar !== false && AVISAM.includes(novo)) {
    const aviso = novo === 'paga' ? (antes === 'reservada' ? 'resto' : 'confirmada') : novo;
    let cat = null;
    if (novo === 'pronta') { try { cat = await lerCatalogo(env); } catch (e) { console.error('catálogo por ler para o email «pronta»:', e.message); } }
    const enc = (await lerEncomenda(env, id)) || r.enc;
    const resultado = await avisar(env, aviso, enc, { cat, nota, origem: 'painel' });
    await alterarEncomenda(env, id, (x) => { x.avisos = { ...(x.avisos || {}), [aviso]: resultado }; return {}; }, { em });
  }
  return json((await lerEncomenda(env, id)) || r.enc);
}

/* ---------------------------------------------------------------- uma nota */

async function anotar(request, env, id) {
  const { corpo, resposta } = await lerCorpoJson(request);
  if (resposta) return resposta;
  const texto = limpar(corpo.texto, 1000, { linhas: true });
  if (!texto) return json({ erro: 'Escreva a nota.', campo: 'texto' }, 400);
  const por = limpar(corpo.por, 160) || 'painel';
  const em = agoraISO();
  // a nota junta-se à encomenda de AGORA (com o KV, gravada por cima de uma leitura atrasada, apagava um pagamento)
  const r = await alterarEncomenda(env, id, (enc) => { enc.notas_painel = [...(enc.notas_painel || []), { em, por, texto }]; return {}; }, { em });
  if (!r.enc) return json({ erro: 'Encomenda não encontrada.' }, 404);
  return json(r.enc);
}

/* ---------------------------------------------------------------- devolver um pagamento do site, por parte
   POST /painel/encomendas/<id>/reembolso { parte?, cents?, por, nota?, manual?, repetir?, avisar? } → a
   encomenda. Só das partes pagas no site (pela ifthenpay). `parte`: T, S ou R; sem ela, a única parte paga
   que tem alguma coisa por devolver (com duas, 400 a pedir qual). `cents` por omissão: o que falta devolver
   dessa parte.
   · MB WAY e cartão: pela API da ifthenpay (ifthenpay.js, reembolsar). Antes de pedir, TRANCA-SE (grava-se o
     reembolso «a pedir» na parte): a API não tem chave de idempotência, e dois cliques (ou dois aparelhos)
     devolviam duas vezes. Se não se souber se saiu (a rede caiu a meio), fica «por confirmar» e não se
     repete às cegas: o dono vê na área de cliente da ifthenpay e regista-o à mão (manual) ou manda repetir
     (repetir).
   · Multibanco: a API não o faz. Devolve-se por transferência (pede-se o IBAN ao cliente) e regista-se aqui
     com `manual: true`.
   Devolvido tudo o que se pagou no site (todas as partes), a encomenda fica «reembolsada», as peças voltam
   e o cliente recebe o email (salvo avisar: false); uma parte fica no histórico. */
const PODE_DEVOLVER = ['reservada', 'paga', 'pronta', 'enviada', 'entregue', 'devolvida', 'anulada', 'expirou'];
const porDevolver = (x) => Math.max(0, (x.pago_cents || x.cents) - (x.reembolsado_cents || 0));
/* Tudo devolvido: o que se pagou no site, todo; e nenhuma parte recebida à mão (o dono marcou-a «paga» e o
   cliente pagou também no site: devolver esse pagamento a mais não desfaz a encomenda, que continua paga). */
const tudoDevolvido = (enc) => {
  const partes = letrasDe(enc).map((l) => enc.partes[l]);
  return !partes.some((x) => x.a_mao) && partes.filter((x) => x.pago_em).every((x) => porDevolver(x) === 0);
};

async function devolver(request, env, id) {
  const { corpo, resposta } = await lerCorpoJson(request);
  if (resposta) return resposta;
  const por = limpar(corpo.por, 160) || 'painel';
  const nota = limpar(corpo.nota, 1000, { linhas: true });
  const manual = corpo.manual === true;
  const enc0 = await lerEncomenda(env, id);
  if (!enc0) return json({ erro: 'Encomenda não encontrada.' }, 404);
  const pagas = letrasDe(enc0).filter((l) => enc0.partes[l].pago_em);
  if (!pagas.length) return json({ erro: 'Esta encomenda não foi paga no site: a devolução faz-se à parte (e a encomenda anula-se).' }, 409);
  let letra = typeof corpo.parte === 'string' ? corpo.parte.trim().toUpperCase() : '';
  if (letra) {
    if (!enc0.partes[letra]) return json({ erro: 'Esta encomenda não tem essa parte.', campo: 'parte' }, 400);
    if (!enc0.partes[letra].pago_em) return json({ erro: `${NOME_PARTE[letra].charAt(0).toUpperCase()}${NOME_PARTE[letra].slice(1)} não foi pago no site: a devolução faz-se à parte.` }, 409);
  } else {
    const comFalta = pagas.filter((l) => porDevolver(enc0.partes[l]) > 0);
    if (comFalta.length > 1) return json({ erro: 'Diga que parte devolver: S (o sinal) ou R (o resto).', campo: 'parte' }, 400);
    letra = comFalta[0] || pagas[0];
  }
  if (!PODE_DEVOLVER.includes(enc0.estado)) return json({ erro: `Uma encomenda «${enc0.estado}» não se devolve.` }, 409);
  const p0 = enc0.partes[letra];
  const falta = porDevolver(p0);
  const cents = corpo.cents === undefined || corpo.cents === null ? falta : corpo.cents;
  if (!Number.isInteger(cents) || cents <= 0 || cents > falta) return json({ erro: falta ? `O valor tem de ser entre 0,01 € e ${eur(falta)}.` : 'Já foi tudo devolvido.', campo: 'cents' }, 400);
  const metodo = p0.metodo_pago || p0.metodo;
  if (!manual && !REEMBOLSAVEL.includes(metodo)) return json({ erro: 'Um pagamento por Multibanco devolve-se por transferência bancária: peça o IBAN ao cliente, faça a transferência e registe-a aqui como feita à mão.' }, 409);
  const em = agoraISO();

  if (!manual) {
    // a tranca, na mesma escrita que confere que não há outro a meio
    const t = await alterarEncomenda(env, id, (x) => {
      const p = x.partes[letra];
      if (p.reembolso && p.reembolso.estado === 'a pedir') return { parar: true, erro: 'Já está um reembolso a ser pedido. Veja a encomenda outra vez daqui a um minuto.' };
      if (p.reembolso && p.reembolso.estado === 'por confirmar' && corpo.repetir !== true) return { parar: true, erro: `O reembolso de ${eur(p.reembolso.cents)} pedido a ${new Date(p.reembolso.em).toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon' })} ficou por confirmar: veja na área de cliente da ifthenpay se saiu. Se saiu, registe-o como feito à mão; se não, peça outra vez.` };
      if (porDevolver(p) < cents) return { parar: true, erro: 'O valor a devolver mudou entretanto. Veja a encomenda outra vez.' };
      p.reembolso = { em, cents, estado: 'a pedir', por };
      return {};
    }, { em });
    if (t.erro) return json({ erro: t.erro }, 409);
    try {
      await reembolsar(env, { requestId: p0.requestId_pago || ultimoRequestId(p0, metodo), cents, metodo });
    } catch (e) {
      if (e && e.recusado) {
        await alterarEncomenda(env, id, (x) => { delete x.partes[letra].reembolso; anotarHistorico(x, { por, nota: `A ifthenpay recusou o reembolso de ${eur(cents)} (${NOME_PARTE[letra]})${e.motivo ? `: ${e.motivo}` : ''}.` }); return {}; });
        return json({ erro: e.semSaldo ? 'A ifthenpay ainda não tem saldo para este reembolso (o saldo junta-se a partir das 20h do dia anterior). Tente mais tarde.' : `A ifthenpay recusou o reembolso${e.motivo ? `: ${e.motivo}` : ''}.` }, 409);
      }
      console.error('REEMBOLSO POR CONFIRMAR', id, letra, cents, e && e.message);
      const r = await alterarEncomenda(env, id, (x) => { x.partes[letra].reembolso = { em, cents, estado: 'por confirmar', por }; anotarHistorico(x, { por, nota: `Pedido o reembolso de ${eur(cents)} (${NOME_PARTE[letra]}) à ifthenpay, sem resposta: confirme na área de cliente dela antes de pedir outra vez.` }); return {}; });
      return json({ erro: 'Não sabemos se o reembolso saiu (a ifthenpay não respondeu). Veja na área de cliente da ifthenpay antes de pedir outra vez.', encomenda: r.enc }, 502);
    }
  }

  // devolvido (pela API, ou à mão): soma-se, e com tudo devolvido a encomenda fica «reembolsada»
  const r = await alterarEncomenda(env, id, (x) => {
    const p = x.partes[letra];
    if (manual) {
      // à mão, as mesmas guardas da tranca: nada a meio, e o valor ainda por devolver
      if (p.reembolso && p.reembolso.estado === 'a pedir') return { parar: true, erro: 'Está um reembolso a ser pedido à ifthenpay. Veja a encomenda outra vez daqui a um minuto.' };
      if (porDevolver(p) < cents) return { parar: true, erro: 'O valor a devolver mudou entretanto. Veja a encomenda outra vez.' };
    }
    delete p.reembolso;
    p.reembolsado_cents = (p.reembolsado_cents || 0) + cents;
    p.reembolsos = [...(p.reembolsos || []), { em, cents, como: manual ? 'à mão' : 'ifthenpay', por }];
    const tudo = tudoDevolvido(x);
    const frase = `${manual ? 'Devolvidos à mão' : 'Devolvidos pela ifthenpay'} ${eur(cents)} d${NOME_PARTE[letra]}${porDevolver(p) ? ` (de ${eur(p.pago_cents || p.cents)})` : ''}.${nota ? ` ${nota}` : ''}`;
    if (tudo && x.estado !== 'reembolsada') mudarEstado(x, 'reembolsada', { por, em, nota: frase });
    else anotarHistorico(x, { por, em, nota: frase });
    return { tudo };
  }, { em });
  if (r.erro) return json({ erro: r.erro }, 409);
  if (r.tudo) {
    await acertarAgenda(env, r.enc);
    if (corpo.avisar !== false) {
      const resultado = await avisar(env, 'reembolsada', r.enc, { origem: 'painel' });
      await alterarEncomenda(env, id, (x) => { x.avisos = { ...(x.avisos || {}), reembolsada: resultado }; return {}; });
    }
  }
  return json((await lerEncomenda(env, id)) || r.enc);
}

/* O pagamento a devolver: o requestId que a leitura de pagamentos deu (o do pagamento), ou o do último
   pedido desse método (o MB WAY e o cartão dão-no ao criar). */
function ultimoRequestId(p, metodo) {
  const x = [...(p.pedidos || [])].reverse().find((q) => q.metodo === metodo && q.requestId && !q.erro);
  return x ? x.requestId : null;
}
