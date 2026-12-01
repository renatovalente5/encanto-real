/* O ÍNDICE DO CLIENTE (docs/ENCOMENDAS.md, §6): o que os cupões do catálogo precisam de saber de quem
 * encomenda — se é a primeira encomenda (`primeiraEncomenda` do BEMVINDO10 e do VOLTA10) e que cupões já
 * usou (`usados`). Sem contas de cliente: o email é a pessoa.
 *
 *   KV `cliente:<sha256 do email em minúsculas>` → { pagas: n, cupoes: ['FESTA5'], encomendas: [ids] }
 *
 * Acerta-se quando a primeira parte de uma encomenda fica paga (pagamento.js, confirmar; e o «paga» do
 * painel de uma por pagar). `encomendas` torna-o idempotente: o mesmo pagamento confirmado duas vezes (o
 * callback e a varredura) conta uma. O email nunca se guarda, só o resumo. Dura 3 anos depois da última
 * encomenda paga.
 *
 * Fica no KV (ler, mudar, gravar): duas primeiras encomendas do MESMO email pagas no mesmo segundo podiam
 * contar uma só (memória kv-ler-mudar-gravar-perde-escritas). O pior que daí vem é um cupão de primeira
 * encomenda usado duas vezes pela mesma pessoa — não vale um objecto durável. */

export const TTL_INDICE = 3 * 365 * 86400;
const VAZIO = Object.freeze({ pagas: 0, cupoes: Object.freeze([]), encomendas: Object.freeze([]) });

export const emailDoIndice = (email) => String(email || '').trim().toLowerCase();

export async function resumoDoEmail(email) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(emailDoIndice(email)));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const chaveDoIndice = async (email) => `cliente:${await resumoDoEmail(email)}`;

/* O índice de um email (vazio quando não há, ou quando não se lê: um cupão de primeira encomenda passa,
   antes isso do que recusar a encomenda de uma cliente). */
export async function lerIndice(env, email) {
  if (!emailDoIndice(email)) return { ...VAZIO };
  let bruto = null;
  try { bruto = await env.ORDERS.get(await chaveDoIndice(email)); } catch (e) { console.error('o índice do cliente não se leu:', e.message); }
  if (!bruto) return { ...VAZIO };
  try {
    const x = JSON.parse(bruto);
    return {
      pagas: Math.max(0, Number(x.pagas) || 0),
      cupoes: Array.isArray(x.cupoes) ? x.cupoes.filter((c) => typeof c === 'string') : [],
      encomendas: Array.isArray(x.encomendas) ? x.encomendas.filter((c) => typeof c === 'string') : [],
    };
  } catch { return { ...VAZIO }; }
}

/* Conta uma encomenda paga (e o cupão dela, se o desconto foi do cupão). Idempotente. */
export async function contarNoIndice(env, enc) {
  const email = enc && enc.cliente && enc.cliente.email;
  if (!email) return null;
  const i = await lerIndice(env, email);
  if (i.encomendas.includes(enc.encomenda)) return { ...i, ja: true };
  const novo = {
    pagas: i.pagas + 1,
    cupoes: enc.cupao && !i.cupoes.includes(enc.cupao) ? [...i.cupoes, enc.cupao] : i.cupoes,
    encomendas: [...i.encomendas, enc.encomenda].slice(-50),
  };
  await env.ORDERS.put(await chaveDoIndice(email), JSON.stringify(novo), { expirationTtl: TTL_INDICE });
  return novo;
}
