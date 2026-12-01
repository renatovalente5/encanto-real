/* AS PEÇAS ALUGADAS NAS DATAS (docs/ENCOMENDAS.md, §0 e §6): o que o resto do Worker pede à agenda (o
 * objecto `Agenda`, em objecto.js, um só para a loja). Cada encomenda com alugueres tem lá a sua reserva:
 * as peças, de levantar a devolver (janelaAluguer), e até quando ficam seguras sem pagamento.
 *
 *   · o /checkout RESERVA antes de pedir o pagamento (sem unidades bastantes num dos dias: 409
 *     «disponibilidade»), seguras até ao prazo do primeiro pagamento (mais a margem da varredura);
 *   · um pedido de pagamento novo (outra referência) alarga o prazo; a primeira parte paga FIRMA a reserva
 *     (segura_ate: null); expirar, anular, reembolsar e devolver LIBERTAM as peças.
 *
 * Tudo passa por acertarAgenda(enc): põe a reserva como a encomenda está, com a versão que se acabou de
 * gravar (o objecto ignora um pedido mais velho do que o último que lá chegou). As peças de uma encomenda
 * paga ficam SEMPRE na agenda: se a reserva caducou e alguém ficou com as peças entretanto (um pagamento
 * confirmado tarde, ou o dono a marcar «paga» uma que expirou), segura-se na mesma — a agenda mostra o dia
 * com peças a mais e o histórico da encomenda di-lo, para o dono resolver. */

import { pedirAoObjecto } from './objecto.js';
import { lerCatalogo, stockDe, componentesDe } from './catalogo.js';
import { temAlugueres, primeiraParte, alterarEncomenda, anotarHistorico } from './encomenda.js';
import { MARGEM_AGENDA_MINUTOS } from './prazos.js';

export const NOME_AGENDA = 'loja';
const pedirAgenda = (env, corpo) => pedirAoObjecto(env, 'AGENDA', NOME_AGENDA, corpo);

/* Os estados em que as peças ficam presas (pagas, ou já fora), e os que as soltam. «pendente» segura-as
   até ao prazo do pagamento. */
export const PRENDEM = Object.freeze(['reservada', 'paga', 'pronta', 'enviada', 'entregue']);
export const SOLTAM = Object.freeze(['expirou', 'anulada', 'reembolsada', 'devolvida']);

/* As peças alugadas de uma encomenda, somadas por peça (duas cores do mesmo arco são dois arcos), com as
   peças dos cenários (componentesDe, gravadas na linha no /checkout). */
export function itensAlugados(enc) {
  const m = new Map();
  const juntar = (id, nome, qtd) => {
    const x = m.get(id) || { id, qtd: 0, nome };
    x.qtd += qtd;
    m.set(id, x);
  };
  for (const l of enc.linhas || []) {
    if (l.modo !== 'aluguer') continue;
    juntar(l.id, l.nome, l.qtd);
    for (const c of l.componentes || []) if (c && typeof c.id === 'string' && c.qtd > 0) juntar(c.id, c.nome || c.id, c.qtd * l.qtd);
  }
  return [...m.values()];
}

/* A ocupação que o calendário do site vê (GET /ocupacao): a de um cenário passa a ser a que o deixa com as
   unidades que ainda se montam — o mínimo entre o stock dele e as peças livres de que é feito. O site faz
   `stock − ocupadas` (regras.js, disponiveis) e não sabe das peças: assim acerta sem mudar. As peças avulsas
   já contam os cenários (as reservas dos cenários levam as peças). */
export function ocupacaoParaOSite(cat, ocupacao, de, ate) {
  const porId = Object.fromEntries((cat.produtos || []).filter((p) => p && p.id).map((p) => [p.id, p]));
  const out = Object.fromEntries(Object.entries(ocupacao || {}).map(([id, dias]) => [id, { ...dias }]));
  const st = (id) => Math.max(0, Number(porId[id] && porId[id].aluguer && porId[id].aluguer.stock) || 0);
  for (const p of cat.produtos || []) {
    const comps = p && p.aluguer ? componentesDe(p, porId) : [];
    if (!comps.length) continue;
    const dias = new Set([p.id, ...comps.map((c) => c.id)].flatMap((id) => Object.keys((ocupacao || {})[id] || {})).filter((d) => d >= de && d <= ate));
    for (const dia of dias) {
      const livresProprio = st(p.id) - (((ocupacao || {})[p.id] || {})[dia] || 0);
      const livresPecas = Math.min(...comps.map((c) => Math.floor((st(c.id) - (((ocupacao || {})[c.id] || {})[dia] || 0)) / c.qtd)));
      const ocupadas = st(p.id) - Math.max(0, Math.min(livresProprio, livresPecas));
      if (ocupadas > 0) (out[p.id] ||= {})[dia] = ocupadas;
    }
  }
  return out;
}

/* Até quando a agenda segura as peças de uma encomenda por pagar: o prazo do pagamento e a margem
   (prazos.js, MARGEM_AGENDA_MINUTOS). */
export const seguraAte = (prazo) => new Date(Date.parse(prazo) + MARGEM_AGENDA_MINUTOS * 60000).toISOString();

export const dadosDaReserva = (enc) => ({ encomenda: enc.encomenda, itens: itensAlugados(enc), de: enc.festa.levantar, ate: enc.festa.devolver, festa: enc.festa.data, folga: Number(enc.festa.folga) || 0 });

export const reservarPecas = (env, dados, { segura_ate, stock = null, versao = 0, forcar = false }) => pedirAgenda(env, { op: 'reservar', ...dados, segura_ate, stock, versao, forcar });
export const libertarPecas = (env, encomenda, versao = 0) => pedirAgenda(env, { op: 'libertar', encomenda, versao });
export const lerOcupacao = (env, de, ate) => pedirAgenda(env, { op: 'ocupacao', de, ate });
export const lerReservas = (env, de, ate) => pedirAgenda(env, { op: 'reservas', de, ate });

/* O nome das peças que faltam, para a frase do 409 e para o histórico. */
export const nomesDaFalta = (falta, itens) => [...new Set((falta || []).map((f) => f.id))].map((id) => `«${((itens || []).find((x) => x.id === id) || {}).nome || id}»`);

/* PÔR A AGENDA COMO A ENCOMENDA ESTÁ (a versão que se acabou de gravar). Nunca lança: uma falha fica no
   registo (a encomenda já está gravada; o painel mostra a agenda). → o que o objecto respondeu. */
export async function acertarAgenda(env, enc, { cat = null } = {}) {
  if (!enc || !enc.festa || !temAlugueres(enc)) return { ok: true };
  const versao = Number(enc.versao) || 0;
  try {
    if (SOLTAM.includes(enc.estado)) return await libertarPecas(env, enc.encomenda, versao);
    if (enc.estado === 'pendente') {
      // à espera do primeiro pagamento: o prazo (que um pedido novo pode ter alargado) mais a margem. Uma
      // reserva já caducada não se volta a segurar sem conferir o stock: a varredura dá a encomenda por
      // expirada.
      const p = enc.partes && enc.partes[primeiraParte(enc)];
      if (!p || !p.prazo) return { ok: false };
      return await reservarPecas(env, dadosDaReserva(enc), { segura_ate: seguraAte(p.prazo), versao });
    }
    if (!PRENDEM.includes(enc.estado)) return { ok: true };
    const firme = await pedirAgenda(env, { op: 'firmar', encomenda: enc.encomenda, versao });
    if (firme.ok || firme.antiga) return firme;
    // A reserva caducou ou foi libertada: outra vez, se o stock chegar; senão, segura-se na mesma (está
    // paga) e o histórico di-lo.
    let stock = null;
    try { stock = stockDe(cat || (await lerCatalogo(env)), itensAlugados(enc).map((x) => x.id)); } catch (e) { console.error('agenda: o catálogo não se leu para conferir o stock de', enc.encomenda, e.message); }
    const dados = dadosDaReserva(enc);
    if (stock) {
      const r = await reservarPecas(env, dados, { segura_ate: null, stock, versao });
      if (r.ok || r.antiga) return r;
      const forcada = await reservarPecas(env, dados, { segura_ate: null, versao, forcar: true });
      const nomes = nomesDaFalta(r.falta, dados.itens).join(', ');
      console.error('AGENDA COM PEÇAS A MAIS', enc.encomenda, JSON.stringify(r.falta));
      await alterarEncomenda(env, enc.encomenda, (x) => { anotarHistorico(x, { por: 'agenda', nota: `As peças não estavam todas livres nestas datas (${nomes}): a encomenda ficou na agenda na mesma. Confirme a agenda.` }); return {}; });
      return { ...forcada, falta: r.falta };
    }
    const forcada = await reservarPecas(env, dados, { segura_ate: null, versao, forcar: true });
    await alterarEncomenda(env, enc.encomenda, (x) => { anotarHistorico(x, { por: 'agenda', nota: 'A encomenda voltou à agenda sem se conferir o stock (o catálogo não respondeu). Confirme a agenda.' }); return {}; });
    return forcada;
  } catch (e) {
    console.error('A AGENDA NÃO SE ACERTOU', enc.encomenda, enc.estado, e && e.message);
    return { ok: false, erro: e && e.message };
  }
}

/* Um pagamento que chega a uma encomenda «expirou» (o aviso atrasado): as peças voltam a ser dela SE
   ainda estiverem livres (firme, com o stock conferido). → true / false (sem peças, ou sem se saber: o
   dono decide). */
export async function recuperarPecas(env, enc) {
  if (!enc.festa || !temAlugueres(enc)) return true;
  try {
    const cat = await lerCatalogo(env);
    const dados = dadosDaReserva(enc);
    const r = await reservarPecas(env, dados, { segura_ate: null, stock: stockDe(cat, dados.itens.map((x) => x.id)), versao: Number(enc.versao) || 0 });
    return Boolean(r.ok);
  } catch (e) {
    console.error('agenda: não se conseguiu conferir as peças de', enc.encomenda, e && e.message);
    return false;
  }
}
