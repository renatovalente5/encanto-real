/* OS PRAZOS DO PAGAMENTO NO SITE, num sítio só (docs/ENCOMENDAS.md, §4): o Worker usa-os (pagamento.js,
   agenda.js) e o site pode dizê-los (importa este ficheiro, que não depende de nada). Mudar um número aqui
   muda os dois. Os da LF Mobile (lfmobile/worker/encomendas/prazos.js), com o Multibanco preso às datas da
   festa. */

/* Quanto tempo uma encomenda fica à espera do primeiro pagamento quando ainda não há uma referência
   Multibanco: o MB WAY dá 4 minutos por pedido e o formulário do cartão meia hora; uma hora chega para
   tentar outra vez ou escolher outra forma (o mesmo da LF Mobile). As peças alugadas ficam seguras até lá
   (agenda.js); depois, a varredura dá a encomenda por expirada e as peças voltam. */
export const PRAZO_MINUTOS = 60;

/* Cada pedido alarga o prazo da parte (pagamento.js, registarPedido): o MB WAY 4 minutos na app e mais 2
   de folga para a confirmação chegar; o cartão, 30 minutos no formulário da ifthenpay. */
export const MBWAY_MINUTOS = 4;
export const MBWAY_FOLGA_MINUTOS = 2;
export const CARTAO_MINUTOS = 30;

/* Os dias de uma referência Multibanco (o expiryDays da ifthenpay): conta-se a partir de hoje, e a
   referência vale até ao fim do último dia. Nunca para lá do dia antes de levantar as peças (num primeiro
   pagamento: o dono tem de saber se as entrega) nem do dia até ao qual se paga o resto (`ate`, na parte R).
   Com a festa a 3 dias, a referência vale até ao dia seguinte. */
export const DIAS_MULTIBANCO = 2;

/* Quantas vezes se pode pedir o pagamento de cada parte (o primeiro e as tentativas na página de
   pagamento): cada MB WAY chega ao telemóvel de alguém, e quem encomenda pode escrever o de outra pessoa. */
export const MAX_PEDIDOS = 6;

/* A agenda segura as peças até ao prazo do pagamento MAIS esta margem: a varredura corre de 10 em 10
   minutos e pergunta à ifthenpay uma última vez antes de dar a encomenda por expirada (aí as peças voltam
   logo). Sem a margem, um pagamento feito a tempo mas confirmado dois minutos depois do prazo podia
   encontrar as peças já entregues a outra festa. */
export const MARGEM_AGENDA_MINUTOS = 15;

/* ---------------------------------------------------------------- as contas dos dias (AAAA-MM-DD, sem fuso) */

const meiaNoite = (s) => Date.parse(`${s}T00:00:00Z`);
export const diasEntre = (de, ate) => Math.round((meiaNoite(ate) - meiaNoite(de)) / 86400000);
export const somarDiasISO = (s, n) => new Date(meiaNoite(s) + n * 86400000).toISOString().slice(0, 10);

/* O último dia em que a referência de uma parte pode valer: o `ate` no resto; o dia antes de levantar num
   primeiro pagamento com alugueres; sem limite (null) numa encomenda só de compras. */
export function limiteMultibanco({ parte, levantar = null, ate = null }) {
  if (parte === 'R') return ate || null;
  return levantar ? somarDiasISO(levantar, -1) : null;
}

/* Os dias a pedir à ifthenpay (0 = só hoje). Negativo: já não há tempo para uma referência (quem chama
   recusa o Multibanco e deixa o MB WAY e o cartão). */
export function diasMultibanco({ hoje, parte, levantar = null, ate = null }) {
  const limite = limiteMultibanco({ parte, levantar, ate });
  return limite ? Math.min(DIAS_MULTIBANCO, diasEntre(hoje, limite)) : DIAS_MULTIBANCO;
}
