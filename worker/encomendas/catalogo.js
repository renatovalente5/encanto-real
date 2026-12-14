/* O CATÁLOGO PUBLICADO (`/assets/catalogo.json`, feito pelo build do site): as peças, os preços, a caução, o
 * stock do aluguer, as entregas, os cupões e o modo dos pagamentos. Lê-se de CATALOGO_URL (por omissão
 * SITE_URL/assets/catalogo.json) com a cache da Cloudflare a 60 s no máximo: um preço mudado no painel vale
 * no Worker daí a um minuto, e um pico de pedidos não martela o site. Um .json não entra na cache por
 * omissão, daí o cacheEverything (o mesmo da LF Mobile).
 *
 * O site é um Worker da mesma zona (encanto-real-site, na rota encantoreal.pt/*, desde 14 dez 2026): a partir de
 * encomendas.encantoreal.pt, um fetch() para lá nunca chega a um Worker de rota (iria à origem dos registos A). Por
 * isso, com a ligação de serviço SITE, o catálogo pede-se por ela (direto ao Worker do site, sem cache: são só
 * ficheiros); sem ela (os testes antigos, um wrangler dev), pela rede, como antes. */

export const CACHE = Object.freeze({ cf: Object.freeze({ cacheTtl: 60, cacheEverything: true }) });

export const siteUrl = (env) => String(env.SITE_URL || '').replace(/\/+$/, '');
export const urlDoCatalogo = (env) => String(env.CATALOGO_URL || `${siteUrl(env)}/assets/catalogo.json`);

export async function lerCatalogo(env) {
  const url = urlDoCatalogo(env);
  const r = env.SITE ? await env.SITE.fetch(new Request(url)) : await fetch(url, CACHE);
  if (!r.ok) throw new Error(`catálogo ${url}: HTTP ${r.status}`);
  const cat = await r.json();
  if (!cat || typeof cat !== 'object' || !Array.isArray(cat.produtos) || !cat.entregas || !Array.isArray(cat.entregas.zonas)) {
    throw new Error(`catálogo ${url}: sem a forma esperada`);
  }
  return cat;
}

/* O modo vem do catálogo (content/site.json → pagamentos.modo, que o build copia); sem `pagamentos` é
   «desligados». A var MODO só o pode forçar para «desligados», como travão de emergência — nunca o
   contrário. */
export const modoDe = (cat, env) => {
  if (env.MODO === 'desligados') return 'desligados';
  const m = cat && cat.pagamentos && cat.pagamentos.modo;
  return m === 'online' || m === 'pausa' ? m : 'desligados';
};
/* A PAUSA (1 dez 2026, o Renato: «para o caso do cliente ir de férias ou ter alguma coisa em baixo»): o interruptor do
   painel põe `pagamentos.modo = "pausa"` e, se quiser, um `aviso` para os clientes. Em pausa não há encomendas novas
   (o /checkout responde 503 com o aviso); as que já existem continuam a pagar-se (o resto de uma reserva, um pedido
   outra vez). «desligados» fica só para a pré-visualização de antes de abrir. O aviso: uma linha, até 200 letras. */
export const PAUSA_POR_OMISSAO = 'Os pagamentos no site estão em pausa. Tente daqui a uns dias, ou fale connosco.';
export const avisoDe = (cat) => {
  const a = cat && cat.pagamentos && typeof cat.pagamentos.aviso === 'string' ? cat.pagamentos.aviso.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  return a || null;
};

/* AS FESTAS AINDA NÃO (14 dez 2026; a Elizangela: «Os personalizados, as peças pequenas dá pra deixar pra comprar…
   Só os painéis de festas que ainda não consigo», e do aluguer: «Nem a locação»). Com `pagamentos.festas =
   "brevemente"` só se encomendam os Personalizados comprados: uma peça de festa, alugada ou comprada, é recusada no
   /checkout. O site já o diz antes (a ficha, o «Monta», o carrinho e o finalizar); isto é a guarda. */
export { FESTAS_BREVEMENTE } from '../../src/scripts/regras.js';
export const festasFechadas = (cat) => Boolean(cat && cat.pagamentos && cat.pagamentos.festas === 'brevemente');

/* As peças por id, como o site as dá ao `calcular` (src/scripts/estado.js, catalogo: c.porId). */
export const produtosPorId = (cat) => Object.fromEntries((cat.produtos || []).filter((p) => p && typeof p.id === 'string').map((p) => [p.id, p]));

/* O stock do aluguer de cada peça (aluguer.stock), só das que se pedem. */
export function stockDe(cat, ids) {
  const porId = produtosPorId(cat);
  return Object.fromEntries([...new Set(ids)].map((id) => [id, Math.max(0, Number((porId[id] && porId[id].aluguer && porId[id].aluguer.stock) || 0) | 0)]));
}

/* OS CENÁRIOS SÃO FEITOS DAS MESMAS PEÇAS (1 dez 2026): o «Cenário Encanto» e o «Cenário Amor» levam o mesmo
   Arco Triplo Real do stock. Um cenário alugado segura-se a si (o stock dele é um tecto) E às peças de que é
   feito, uma de cada por componente — o tamanho não conta, o stock é por peça. Só contam as peças que se
   alugam (com aluguer.stock): uma que não se aluga não prende o cenário. → [{ id, nome, qtd }] por unidade. */
export function componentesDe(p, porId) {
  const m = new Map();
  for (const c of (p && Array.isArray(p.componentes) ? p.componentes : [])) {
    const q = c && porId[c.id];
    if (!q || !q.aluguer || !(Number(q.aluguer.stock) > 0)) continue;
    const x = m.get(q.id) || { id: q.id, nome: q.nome, qtd: 0 };
    x.qtd += Math.max(1, Number(c.qtd) | 0 || 1);
    m.set(q.id, x);
  }
  return [...m.values()];
}
