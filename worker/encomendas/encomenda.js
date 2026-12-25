/* A ENCOMENDA: a forma (docs/ENCOMENDAS.md, §4 e §6), os ids, a chave, os estados, as partes e as vistas.
 * A verdade de cada uma está no objecto dela (objecto.js, Encomenda); o KV fica com a cópia para a lista
 * do painel. O desenho é o da LF Mobile (lfmobile/worker/encomendas/encomenda.js).
 *
 * Chaves do namespace ORDERS (só este Worker escreve):
 *   order:<id>              a cópia da encomenda inteira, 400 dias (cada escrita renova o prazo), com os
 *                           metadados da lista do painel (metadadosDe)
 *   idem:<pedido>           a resposta do /checkout a uma tentativa, 1 dia (a tentativa repetida)
 *   cliente:<sha256>        o índice do cliente (clientes.js): as encomendas pagas e os cupões usados
 *
 * Cada escrita conta para a quota do KV: grava-se o menos possível, e nunca por pedidos que não dão em
 * nada.
 *
 * A encomenda:
 *   { v: 1, encomenda: 'ER-20261201-K2Q9M7', chave, estado,
 *     festa: { data, levantar, devolver, nome } | null,         (só com alugueres; janelaAluguer)
 *     entrega: { escolha, zona?, morada?, codigoPostal?, localidade?, janela? },   (escolha: … ou «correio»)
 *     linhas: [{ id, nome, modo, qtd, cor, cor_nome, tamanho, tamanho_nome, digito, texto,
 *                personalizacao?: [{ rotulo, valor }],             (o que se escreveu: docs/PERSONALIZADOS.md)
 *                unidade_cents, total_cents, caucao_cents, prazo_dias? }],
 *     subtotal_cents, desconto_cents, motivo_desconto, cupao, envio_cents, caucao_cents, total_cents,
 *     pagamento: 'total' | 'sinal', agora_cents,
 *     partes: { T } | { S, R }                                    (pagamento.js diz a forma de cada uma)
 *     cliente: { nome, email, telefone, nif? }, notas?,
 *     termos: { aceites_em, pagina }, historico: [{ em, estado, por, nota? }], notas_painel?, avisos?,
 *     criada_em, actualizada_em, versao }
 */

import { pedirAoObjecto } from './objecto.js';

export const TTL_ENCOMENDA = 400 * 86400;

/* Sem 0/O/1/I: os ids dizem-se ao telefone e escrevem-se à mão. */
export const ALFABETO = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const RE_ID = /^ER-\d{8}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;
export const RE_CHAVE = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{20}$/;

/* 256 = 8 × 32: o resto por 32 não enviesa nenhuma letra. */
export function aleatorio(n) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => ALFABETO[x % ALFABETO.length]).join('');
}
/* ER-AAAAMMDD-XXXXXX: a data (de Lisboa) à frente faz os ids ordenarem por dia no list(). */
export const novoId = (hoje) => `ER-${String(hoje).replace(/-/g, '')}-${aleatorio(6)}`;
export const novaChave = () => aleatorio(20);

/* Comparação em tempo constante: a chave de uma encomenda não se adivinha letra a letra pelo
   tempo de resposta. */
export function iguais(a, b) {
  const x = String(a ?? ''), y = String(b ?? '');
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

export const primeiroNome = (nome) => String(nome || '').trim().split(/\s+/)[0] || '';
export const agoraISO = () => new Date().toISOString();

/* A data de hoje em Lisboa («AAAA-MM-DD»): o Worker corre em UTC, e é o dia de Lisboa que decide a data
   mínima da festa, a validade dos cupões e se ainda há tempo para o sinal. */
export const hojeLisboa = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/* ---------------------------------------------------------------- as partes */

/* A ordem das partes: o total, ou o sinal e o resto. */
export const letrasDe = (enc) => ['T', 'S', 'R'].filter((l) => enc && enc.partes && enc.partes[l]);
/* A primeira parte (a que se paga ao encomendar): T ou S. */
export const primeiraParte = (enc) => (enc && enc.partes ? (enc.partes.T ? 'T' : enc.partes.S ? 'S' : null) : null);
/* Saldada: paga no site (pago_em) ou recebida à mão pelo dono (a_mao, o «paga» do painel). */
export const saldada = (p) => Boolean(p && (p.pago_em || p.a_mao));
export const temAlugueres = (enc) => (enc.linhas || []).some((l) => l.modo === 'aluguer');
export const temCompras = (enc) => (enc.linhas || []).some((l) => l.modo === 'compra');

/* A parte que o cliente pode pagar agora (§5, `a_pagar`): a T ou a S com a encomenda «pendente»; a R com
   «reservada»; senão nenhuma. */
export function letraAPagar(enc) {
  if (!enc || !enc.partes) return null;
  const primeira = primeiraParte(enc);
  if (enc.estado === 'pendente' && primeira && !saldada(enc.partes[primeira])) return primeira;
  if (enc.estado === 'reservada' && enc.partes.R && !saldada(enc.partes.R)) return 'R';
  return null;
}

/* O que falta pagar (só enquanto se espera: «pendente» e «reservada»). */
export const faltaCents = (enc) => (['pendente', 'reservada'].includes(enc.estado) ? letrasDe(enc).filter((l) => !saldada(enc.partes[l])).reduce((s, l) => s + (enc.partes[l].cents || 0), 0) : 0);

/* ---------------------------------------------------------------- estados (§4) */

export const ESTADOS = Object.freeze(['pendente', 'reservada', 'paga', 'pronta', 'enviada', 'entregue', 'devolvida', 'anulada', 'reembolsada', 'expirou']);

/* As transições que o painel pode pedir (a coluna «quem» do §4). As do pagamento no site são do Worker
   (pagamento.js: reservada, paga, expirou; e reembolsada, pela rota do reembolso). Os finais (devolvida,
   anulada, reembolsada, e entregue sem alugueres) não mudam mais. */
export const TRANSICOES_PAINEL = Object.freeze({
  pendente: ['paga', 'anulada'],
  reservada: ['paga', 'anulada'],
  paga: ['pronta', 'enviada', 'entregue', 'anulada'],
  pronta: ['entregue', 'anulada'],
  enviada: ['entregue', 'anulada'],
  entregue: ['devolvida'],
  expirou: ['paga', 'anulada'],
  devolvida: [],
  anulada: [],
  reembolsada: [],
});

/* As transições que fazem sentido para ESTA encomenda: «pronta» só no levantamento, «enviada» só pela
   transportadora ou pelo correio (os Personalizados), «devolvida» só com peças alugadas. */
export const SEGUE_PELO_CORREIO = Object.freeze(['transportadora', 'correio']);
function cabe(enc, estado) {
  const escolha = (enc.entrega || {}).escolha;
  if (estado === 'pronta') return escolha === 'levantamento';
  if (estado === 'enviada') return SEGUE_PELO_CORREIO.includes(escolha);
  if (estado === 'devolvida') return temAlugueres(enc);
  return true;
}

/* A razão de uma transição do painel não se poder fazer, ou null quando pode. */
export function razaoParaNao(enc, novo) {
  if (!ESTADOS.includes(novo)) return 'Esse estado não existe.';
  if (novo === 'pronta' && !cabe(enc, novo)) return 'Só uma encomenda para levantar em Esposende fica «pronta».';
  if (novo === 'enviada' && !cabe(enc, novo)) return 'Só uma encomenda que segue pela transportadora ou pelo correio se marca «enviada».';
  if (novo === 'devolvida' && !cabe(enc, novo)) return 'Só uma encomenda com peças alugadas se marca «devolvida».';
  if (enc.estado === novo) return `A encomenda já está «${novo}».`;
  const permitidas = (TRANSICOES_PAINEL[enc.estado] || []).filter((e) => cabe(enc, e));
  if (!permitidas.includes(novo)) {
    return permitidas.length
      ? `De «${enc.estado}» só se passa a ${permitidas.map((e) => `«${e}»`).join(', ')}.`
      : `Uma encomenda «${enc.estado}» não muda mais de estado.`;
  }
  return null;
}

/* Muda o estado e acrescenta a linha ao histórico (`por`: site, ifthenpay, ou o email de quem marcou no
   painel; `nota` opcional). */
export function mudarEstado(enc, estado, { por, nota = '', em = agoraISO() } = {}) {
  enc.estado = estado;
  const linha = { em, estado, por: por || 'painel' };
  if (nota) linha.nota = nota;
  enc.historico = [...(enc.historico || []), linha];
  enc.actualizada_em = em;
  return enc;
}

/* Uma linha no histórico sem mudar o estado. */
export function anotarHistorico(enc, { por, nota, em = agoraISO() }) {
  enc.historico = [...(enc.historico || []), { em, estado: enc.estado, por: por || 'painel', nota }];
}

/* ---------------------------------------------------------------- a encomenda nova */

/* A encomenda nova, com a forma de cima. `pedido` vem de pedido.js (validarPedido); `partes`, de
   pagamento.js (novasPartes). */
export function criarEncomenda({ id, chave, pedido, partes, termosPagina, em = agoraISO() }) {
  const c = pedido.contas;
  return {
    v: 1,
    encomenda: id,
    chave,
    estado: 'pendente',
    festa: pedido.festa,
    entrega: pedido.entrega,
    linhas: c.linhas,
    subtotal_cents: c.subtotal_cents,
    desconto_cents: c.desconto_cents,
    motivo_desconto: c.motivo_desconto,
    cupao: c.cupao,
    envio_cents: c.envio_cents,
    caucao_cents: c.caucao_cents,
    total_cents: c.total_cents,
    pagamento: pedido.pagamento,
    agora_cents: c.agora_cents,
    partes,
    cliente: pedido.cliente,
    ...(pedido.notas ? { notas: pedido.notas } : {}),
    termos: { aceites_em: em, pagina: termosPagina },
    historico: [{ em, estado: 'pendente', por: 'site' }],
    criada_em: em,
    actualizada_em: em,
  };
}

/* ---------------------------------------------------------------- KV */

export const chaveKV = (id) => `order:${id}`;

/* A encomenda como está AGORA: a do objecto dela (objecto.js, Encomenda). Traz `versao`, que a escrita
   seguinte leva. (A Encanto Real nasce com o objecto: não há encomendas de antes dele para ler do KV.) */
export async function lerEncomenda(env, id) {
  const { enc } = await pedirAoObjecto(env, 'ENCOMENDA', id, { op: 'ler' });
  return enc || null;
}

/* Os metadados da chave: o que a lista do painel, a varredura e os lembretes precisam SEM ler cada
   encomenda (uma leitura por encomenda esgotava os subpedidos de um pedido do Worker). Cabe em 1 024
   bytes: corta-se o que for preciso e diz-se quantas linhas ficaram de fora. */
const corte = (s, n) => String(s || '').slice(0, n);
export function metadadosDe(enc) {
  const c = enc.cliente || {};
  const R = enc.partes && enc.partes.R;
  const base = {
    estado: enc.estado,
    entrega: (enc.entrega || {}).escolha || null,
    total_cents: enc.total_cents,
    agora_cents: enc.agora_cents,
    falta_cents: faltaCents(enc),
    criada_em: enc.criada_em,
    actualizada_em: enc.actualizada_em,
    nome: corte(c.nome, 60),
    telefone: corte(c.telefone, 20),
    email: corte(c.email, 80),
    festa: enc.festa ? enc.festa.data : null,
  };
  // o dia até ao qual se paga o resto (a lista mostra-o; os lembretes escolhem por ele)
  if (R && !saldada(R) && ['pendente', 'reservada'].includes(enc.estado) && R.ate) base.ate = R.ate;
  // Enquanto uma parte espera um pagamento no site: a varredura (pagamento.js, varrer) escolhe por aqui as
  // que tem de perguntar à ifthenpay, sem abrir cada encomenda.
  const prazos = letrasDe(enc).map((l) => enc.partes[l]).filter((p) => !p.pago_em && p.prazo).map((p) => p.prazo);
  if (prazos.length) base.prazo = prazos.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
  // os lembretes que já foram (pagamento.js, lembrar): r o do resto ao cliente, a o do atraso ao dono
  const av = enc.avisos || {};
  const l = `${av.lembrete ? 'r' : ''}${av.atraso ? 'a' : ''}`;
  if (l) base.l = l;
  // o limite do KV é em BYTES: um nome com acentos, noutra escrita ou com emojis ocupa mais do que os
  // caracteres que tem (a 1 018 bytes, uma encomenda ficava por gravar)
  const bytes = (x) => new TextEncoder().encode(JSON.stringify(x)).length;
  // a peça e a cor no fim, para o painel mostrar a imagem de cada linha (as gravadas até 25 dez 2026 não as têm)
  const linhas = (enc.linhas || []).map((x) => [corte(x.nome, 50), x.qtd, x.modo === 'aluguer' ? 'a' : 'c', x.id || null, ...(x.cor ? [x.cor] : [])]);
  let m = { ...base, linhas };
  while (bytes(m) > 1000 && linhas.length) {
    linhas.pop();
    m = { ...base, linhas, mais: (enc.linhas || []).length - linhas.length };
  }
  if (bytes(m) > 1000) m = { ...m, nome: corte(c.nome, 20), email: corte(c.email, 40) };
  return m;
}

/* Outra escrita passou entre a leitura e esta escrita: volta-se a ler e a fazer (alterarEncomenda). */
export class Conflito extends Error {
  constructor(id) { super(`a encomenda ${id} mudou entretanto`); this.name = 'Conflito'; }
}

/* Grava a encomenda SE ninguém a mudou desde que se leu (a `versao` que trouxe; uma nova vai com 0).
   O objecto copia-a para o KV. Lança Conflito quando outra escrita passou primeiro. */
export async function gravarEncomenda(env, enc, { em = agoraISO() } = {}) {
  enc.actualizada_em = em;
  const r = await pedirAoObjecto(env, 'ENCOMENDA', enc.encomenda, { op: 'gravar', enc, versao: Number(enc.versao) || 0 });
  if (r.conflito) throw new Conflito(enc.encomenda);
  enc.versao = r.enc.versao;
  return enc;
}

/* LER, MUDAR E GRAVAR SEM PERDER A ESCRITA DE OUTRO: `fn(enc)` muda a encomenda (a de agora) e devolve
   o que quiser; com `{ parar: true }` não se grava nada. Se outra escrita passou entretanto, lê-se
   outra vez e repete-se o `fn` (até 6 vezes). → { enc, ...o que o fn devolveu }; { enc: null } se a
   encomenda não existe. O `fn` pode repetir-se: não manda emails nem mexe em nada fora dela. */
export async function alterarEncomenda(env, id, fn, { em } = {}) {
  for (let tentativa = 0; tentativa < 6; tentativa++) {
    const enc = await lerEncomenda(env, id);
    if (!enc) return { enc: null };
    const r = (await fn(enc)) || {};
    if (r.parar) return { ...r, enc };
    try {
      await gravarEncomenda(env, enc, { em: em || agoraISO() });
      return { ...r, enc };
    } catch (e) {
      if (!(e instanceof Conflito)) throw e;
    }
  }
  throw new Error(`a encomenda ${id} não se gravou: escritas ao mesmo tempo de mais`);
}

/* Um id que ainda não existe (uma colisão em 2^30 por dia é improvável, mas uma leitura custa
   pouco e evita gravar por cima de uma encomenda de outra pessoa). */
export async function idLivre(env, hoje) {
  for (let i = 0; i < 5; i++) {
    const id = novoId(hoje);
    if (!(await lerEncomenda(env, id))) return id;
  }
  throw new Error('não se arranjou um id livre');
}

/* ---------------------------------------------------------------- vistas */

/* O que o site lê (§5), sem as partes (pagamento.js, vistaDasPartes, junta-as): só o que a pessoa já
   sabe. Sem email, telefone, morada nem chave. */
export function vistaPublica(enc) {
  return {
    encomenda: enc.encomenda,
    estado: enc.estado,
    criada_em: enc.criada_em,
    festa: enc.festa ? { data: enc.festa.data, levantar: enc.festa.levantar, devolver: enc.festa.devolver, nome: enc.festa.nome || null } : null,
    entrega: (enc.entrega || {}).escolha || null,
    // (a personalização de uma peça personalizada: o cliente já a sabe, foi ele que a escreveu)
    linhas: (enc.linhas || []).map((l) => ({ id: l.id, cor_id: l.cor || null, nome: l.nome, modo: l.modo, qtd: l.qtd, cor: l.cor_nome || null, tamanho: l.tamanho_nome || null, digito: l.digito ?? null, texto: l.texto || null, ...(Array.isArray(l.personalizacao) && l.personalizacao.length ? { personalizacao: l.personalizacao } : {}), total_cents: l.total_cents })),
    subtotal_cents: enc.subtotal_cents,
    desconto_cents: enc.desconto_cents,
    motivo_desconto: enc.motivo_desconto || null,
    cupao: enc.cupao || null,
    envio_cents: enc.envio_cents,
    caucao_cents: enc.caucao_cents,
    total_cents: enc.total_cents,
    cliente: { nome: primeiroNome((enc.cliente || {}).nome) },
  };
}

/* O resumo da lista do painel (§9), feito dos metadados da chave. */
export function resumoDeMetadados(nome, m) {
  const id = nome.replace(/^order:/, '');
  if (!m) return { encomenda: id };
  const r = {
    encomenda: id,
    estado: m.estado,
    total_cents: m.total_cents,
    agora_cents: m.agora_cents,
    cliente: { nome: m.nome || '', telefone: m.telefone || '' },
    festa: m.festa || null,
    entrega: m.entrega || null,
    criada_em: m.criada_em,
    actualizada_em: m.actualizada_em,
    linhas: (m.linhas || []).map(([n, qtd, modo, idPeca, cor]) => ({ nome: n, qtd, modo: modo === 'a' ? 'aluguer' : 'compra', id: idPeca || null, cor: cor || null })),
    falta_cents: m.falta_cents || 0,
    ate: m.ate || null,
  };
  if (m.mais) r.linhas_a_mais = m.mais;
  return r;
}
