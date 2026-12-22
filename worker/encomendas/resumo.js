/* O RESUMO PARA O PAINEL DA R-DIGITAL (r-digital-painel): quanto entrou em cada dia, e nada de quem comprou.
 * Só outro Worker da mesma conta lhe chega, por uma ligação de serviço com `entrypoint = "Resumo"`: da internet não se vê.
 * O que é igual em todas as lojas está no resumo-comum.js; aqui só o que é desta. */
import { chavesDe, deTeste, quandoFicou, totaisDasEncomendas } from './resumo-comum.js';
import { lerEncomenda, letrasDe } from './encomenda.js';

/* Cada parte (tudo, sinal, resto) é um recebimento. Uma recebida à mão (a_mao) não tem reembolsos registados: se a
   encomenda for anulada, o dinheiro voltou por fora. A caução não entra: não se paga no site. */
export function reduzir(enc, { ate }) {
  const entradas = [];
  const saidas = [];
  for (const p of letrasDe(enc).map((l) => enc.partes[l])) {
    if (p.pago_em) entradas.push({ em: p.pago_em, cents: p.pago_cents ?? p.cents });
    else if (p.a_mao) {
      entradas.push({ em: p.a_mao.em, cents: p.cents });
      if (enc.estado === 'anulada') saidas.push({ em: quandoFicou(enc, 'anulada'), cents: p.cents });
    }
    for (const r of p.reembolsos ?? []) saidas.push({ em: r.em, cents: r.cents });
  }
  return {
    criada: enc.criada_em, entradas, saidas,
    // as peças de uma festa que ainda não chegou não estão por tratar: esperam o dia
    por_tratar: ['paga', 'pronta'].includes(enc.estado) && (!enc.festa || enc.festa.data <= ate),
    estranha: ['anulada', 'expirou'].includes(enc.estado),
  };
}

export const Resumo = {
  // Os três argumentos têm de cá estar, mesmo sem uso: é pelo número deles que o Worker sabe que há de dar o env.
  async totais(janela, env, ctx) {
    return totaisDasEncomendas(janela, {
      listar: () => chavesDe(env.ORDERS),
      ler: (id) => lerEncomenda(env, id),
      reduzir: (enc) => (deTeste(enc.encomenda, enc, env) ? null : reduzir(enc, janela)),
    });
  },
};
