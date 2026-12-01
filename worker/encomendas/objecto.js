/* OS OBJECTOS DURÁVEIS: o que tem de mudar num passo só, sem outro pedido a meio. O KV é eventualmente
 * consistente e não tem escrita condicional — lido noutro sítio, vem até 60 s atrasado, e dois pedidos ao
 * mesmo tempo lêem o mesmo e gravam um por cima do outro (memória kv-ler-mudar-gravar-perde-escritas; o
 * desenho da LF Mobile e da Franja Kids). Três classes:
 *   · Encomenda: cada encomenda tem um objecto (o nome é o id): a verdade dela, lida sempre a de agora.
 *     Cada escrita leva a versão que leu; se outra passou entretanto, o objecto recusa (conflito) e quem
 *     escreve volta a ler e a fazer (encomenda.js, alterarEncomenda). Com o KV, uma nota do painel logo a
 *     seguir a um pagamento voltava a pôr «pendente» por cima do «paga», e duas mudanças ao mesmo tempo
 *     davam 200 as duas (uma perdia-se). O KV fica com uma CÓPIA de cada versão, escrita aqui dentro e
 *     pela ordem das versões: é dela que se faz a lista do painel (os metadados). O objecto apaga-se
 *     TTL_ENCOMENDA depois da última escrita.
 *   · Agenda (NOVA, §6 do contrato): UM objecto para a loja (o nome é «loja») com a reserva de cada
 *     encomenda com alugueres: as peças, os dias (de levantar a devolver) e até quando ficam seguras sem
 *     pagamento (segura_ate; null = pagas). Conferir o stock e gravar a reserva é um passo só
 *     (blockConcurrencyWhile): dois clientes ao mesmo tempo nunca passam o stock de uma peça. Cada pedido
 *     leva a versão da encomenda que o motivou, e um pedido mais velho do que o último que chegou não muda
 *     nada (um «libertar» da varredura atrasado nunca apaga o «firmar» de um pagamento que veio depois).
 *   · Contador: quantos emails de encomendas por pagar recebeu hoje um endereço (o nome é o resumo do
 *     email, nunca o email): o travão de email.js, podeAvisarCliente.
 *
 * Na jurisdição da UE (os dados pessoais ficam na UE). O workerd local (o wrangler dev) não tem
 * jurisdições: só aí (ENCOMENDAS_LOCAL=1, no .dev.vars, nunca no wrangler.toml) vai sem ela — memória
 * do-jurisdicao-no-workerd. Na Cloudflare, uma recusa rebenta: nunca cai para fora da UE. */

import { chaveKV, metadadosDe, TTL_ENCOMENDA } from './encomenda.js';

/* O objecto de um nome, numa ligação (`binding`) do wrangler.toml. */
export function objecto(env, binding, nome) {
  const ns = env[binding];
  if (!ns) throw new Error(`sem a ligação ${binding}`);
  let eu;
  try {
    eu = ns.jurisdiction('eu');
  } catch (e) {
    if (env.ENCOMENDAS_LOCAL !== '1') throw e;
    return ns.get(ns.idFromName(nome));
  }
  return eu.get(eu.idFromName(nome));
}

/* Um pedido ao objecto: o corpo em JSON, a resposta em JSON. Uma resposta que não é 2xx lança. */
export async function pedirAoObjecto(env, binding, nome, corpo) {
  const r = await objecto(env, binding, nome).fetch('https://objecto.interno/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
  if (!r.ok) throw new Error(`o objecto ${binding} respondeu ${r.status}`);
  return r.json();
}

export const respostaJson = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

/* A cópia no KV de uma versão da encomenda (com os metadados da lista do painel). */
export async function espelhar(env, enc) {
  await env.ORDERS.put(chaveKV(enc.encomenda), JSON.stringify(enc), { expirationTtl: TTL_ENCOMENDA, metadata: metadadosDe(enc) });
}

/* ---------------------------------------------------------------- Encomenda */

export class Encomenda {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    let corpo;
    try { corpo = await request.json(); } catch { return respostaJson({ erro: 'pedido' }, 400); }
    const s = this.ctx.storage;
    if (corpo.op === 'ler') return respostaJson({ enc: (await s.get('enc')) ?? null });
    if (corpo.op !== 'gravar' || !corpo.enc || typeof corpo.enc !== 'object') return respostaJson({ erro: 'operação' }, 400);
    /* Conferir a versão, gravar e copiar para o KV são um passo só: nenhum outro pedido entra a meio
       (sem isto, a cópia de uma versão antiga podia chegar ao KV depois da nova). */
    let resposta;
    await this.ctx.blockConcurrencyWhile(async () => {
      const actual = (await s.get('enc')) ?? null;
      const agora = actual ? Number(actual.versao) || 0 : 0;
      if ((Number(corpo.versao) || 0) !== agora) { resposta = { conflito: true, enc: actual }; return; }
      const novo = { ...corpo.enc, versao: agora + 1 };
      await s.put('enc', novo);
      await s.setAlarm(Date.now() + TTL_ENCOMENDA * 1000);
      let kv = true;
      try { await espelhar(this.env, novo); } catch (e) { kv = false; console.error('CÓPIA NO KV POR GRAVAR', novo.encomenda, e.message); }
      resposta = { enc: novo, kv };
    });
    return respostaJson(resposta);
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

/* ---------------------------------------------------------------- Agenda
   Uma reserva (`r:<encomenda>`): { encomenda, itens: [{ id, qtd, nome }], de: levantar, ate: devolver,
   festa, segura_ate: ISO | null, versao, em }. Uma libertada fica como marca ({ livre: true, versao }) uns
   dias, para a ordem das versões valer também depois de libertar. Os dias são de calendário (AAAA-MM-DD),
   os dois incluídos. Uma reserva conta enquanto segura_ate for null ou estiver no futuro. */

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const meiaNoite = (s) => Date.parse(`${s}T00:00:00Z`);
const somarDias = (s, n) => new Date(meiaNoite(s) + n * 86400000).toISOString().slice(0, 10);

/* Os dias de [de, ate], os dois incluídos (no máximo 800: nunca um ciclo sem fim por uma data má). */
export function diasDe(de, ate) {
  const out = [];
  for (let t = meiaNoite(de), fim = meiaNoite(ate); t <= fim && out.length < 800; t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export const reservaConta = (r, agora = Date.now()) => Boolean(r) && !r.livre && (r.segura_ate === null || r.segura_ate === undefined || Date.parse(r.segura_ate) > agora);

/* As unidades seguras de cada peça em cada dia de [de, ate] (só os dias com alguma), sem a reserva de
   `exceto` (a da própria encomenda, quando se confere outra vez). → { <id>: { <dia>: n } } */
/* A FOLGA ENTRE ALUGUERES (entregas.aluguer.folgaDias, 1 dez 2026): as peças ficam presas `folga` dias
   depois de voltarem, para a limpeza e os arranjos — os Termos prometem-no. O `ate` de uma reserva continua a
   ser o dia de devolver (é o que o painel mostra); a folga só conta para a ocupação e para o que falta. */
const folgaDe = (r) => Math.max(0, Math.min(7, Number(r && r.folga) | 0));
export const fimComFolga = (r) => somarDias(r.ate, folgaDe(r));

export function ocupacaoDe(reservas, de, ate, agora = Date.now(), { exceto = null } = {}) {
  const out = {};
  for (const r of reservas) {
    const fim = fimComFolga(r);
    if (!reservaConta(r, agora) || r.encomenda === exceto || fim < de || r.de > ate) continue;
    for (const dia of diasDe(r.de > de ? r.de : de, fim < ate ? fim : ate)) {
      for (const it of r.itens || []) {
        if (!it || typeof it.id !== 'string' || !(it.qtd > 0)) continue;
        const peca = (out[it.id] ||= {});
        peca[dia] = (peca[dia] || 0) + it.qtd;
      }
    }
  }
  return out;
}

/* O que falta para uma reserva caber: [{ id, dia, livres }] (vazio: cabe). As linhas da mesma peça somam-se
   (duas cores do mesmo arco são dois arcos). */
export function faltasPara({ itens, de, ate, folga = 0 }, ocupacao, stock) {
  const pedido = new Map();
  for (const it of itens) pedido.set(it.id, (pedido.get(it.id) || 0) + it.qtd);
  const falta = [];
  const fim = fimComFolga({ ate, folga });
  for (const [id, qtd] of pedido) {
    const st = Math.max(0, Number(stock && stock[id]) || 0);
    for (const dia of diasDe(de, fim)) {
      const livres = Math.max(0, st - ((ocupacao[id] || {})[dia] || 0));
      if (qtd > livres) falta.push({ id, dia, livres });
    }
  }
  return falta;
}

function itensValidos(itens) {
  return Array.isArray(itens) && itens.length > 0 && itens.length <= 60 && itens.every((it) => it && typeof it.id === 'string' && Number.isInteger(it.qtd) && it.qtd > 0);
}

export class Agenda {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async todas() {
    return [...(await this.ctx.storage.list({ prefix: 'r:' })).values()];
  }

  async fetch(request) {
    let corpo;
    try { corpo = await request.json(); } catch { return respostaJson({ erro: 'pedido' }, 400); }
    const op = corpo && corpo.op;

    // as leituras: a ocupação (o calendário do site) e as reservas (a agenda do painel)
    if (op === 'ocupacao' || op === 'reservas') {
      if (!RE_DIA.test(String(corpo.de)) || !RE_DIA.test(String(corpo.ate)) || corpo.de > corpo.ate) return respostaJson({ erro: 'datas' }, 400);
      const agora = Date.now();
      const todas = await this.todas();
      if (op === 'ocupacao') return respostaJson({ ocupacao: ocupacaoDe(todas, corpo.de, corpo.ate, agora) });
      const reservas = todas
        .filter((r) => reservaConta(r, agora) && !(r.ate < corpo.de || r.de > corpo.ate))
        .sort((a, b) => (a.de < b.de ? -1 : a.de > b.de ? 1 : a.encomenda < b.encomenda ? -1 : 1))
        .map((r) => ({ encomenda: r.encomenda, itens: r.itens, de: r.de, ate: r.ate, festa: r.festa || null, segura_ate: r.segura_ate ?? null }));
      return respostaJson({ reservas });
    }

    if (!['reservar', 'firmar', 'libertar'].includes(op) || typeof corpo.encomenda !== 'string' || !corpo.encomenda) return respostaJson({ erro: 'operação' }, 400);
    if (op === 'reservar' && (!itensValidos(corpo.itens) || !RE_DIA.test(String(corpo.de)) || !RE_DIA.test(String(corpo.ate)) || corpo.de > corpo.ate
      || !(corpo.segura_ate === null || Number.isFinite(Date.parse(corpo.segura_ate))))) return respostaJson({ erro: 'reserva' }, 400);

    /* Ler, conferir e gravar num passo só: nenhum outro pedido entra a meio (dois clientes ao mesmo tempo
       com a última unidade: um passa, o outro recebe o que falta). */
    let resposta;
    await this.ctx.blockConcurrencyWhile(async () => {
      const s = this.ctx.storage;
      const chave = `r:${corpo.encomenda}`;
      const actual = (await s.get(chave)) ?? null;
      const versao = Number(corpo.versao) || 0;
      // um pedido de uma versão da encomenda mais velha do que a última que aqui chegou: já não manda
      if (actual && (Number(actual.versao) || 0) > versao) { resposta = { ok: true, antiga: true }; return; }
      const agora = Date.now();
      const em = new Date(agora).toISOString();
      const viva = reservaConta(actual, agora);

      if (op === 'libertar') {
        await s.put(chave, { encomenda: corpo.encomenda, livre: true, versao, em, ...(actual && actual.ate ? { ate: actual.ate } : {}) });
        resposta = { ok: true, existia: viva };
        await this.arrumar(agora);
        return;
      }
      if (op === 'firmar') {
        if (!viva) { resposta = { ok: false, perdida: true }; return; }
        await s.put(chave, { ...actual, segura_ate: null, versao, em });
        resposta = { ok: true };
        return;
      }
      // reservar: a reserva dela ainda segura as peças → muda só até quando (nunca encurta; null = firme)
      if (viva) {
        const segura = actual.segura_ate === null || corpo.segura_ate === null ? null
          : (Date.parse(corpo.segura_ate) > Date.parse(actual.segura_ate) ? corpo.segura_ate : actual.segura_ate);
        await s.put(chave, { ...actual, segura_ate: segura, versao, em });
        resposta = { ok: true };
        return;
      }
      // nova (ou caducada, ou libertada): só se o stock chegar, salvo `forcar` (o dono decidiu, no painel)
      if (!corpo.forcar) {
        if (!corpo.stock || typeof corpo.stock !== 'object') { resposta = { ok: false, semStock: true }; return; }
        const falta = faltasPara(corpo, ocupacaoDe(await this.todas(), corpo.de, fimComFolga(corpo), agora, { exceto: corpo.encomenda }), corpo.stock);
        if (falta.length) { resposta = { ok: false, falta }; return; }
      }
      const itens = corpo.itens.map((it) => ({ id: it.id, qtd: it.qtd, ...(typeof it.nome === 'string' ? { nome: it.nome.slice(0, 80) } : {}) }));
      await s.put(chave, { encomenda: corpo.encomenda, itens, de: corpo.de, ate: corpo.ate, folga: folgaDe(corpo), festa: RE_DIA.test(String(corpo.festa)) ? corpo.festa : null, segura_ate: corpo.segura_ate, versao, em });
      resposta = { ok: true, nova: true };
      await this.arrumar(agora);
    });
    return respostaJson(resposta);
  }

  /* As marcas de libertadas com mais de 2 dias, e as reservas que acabaram há mais de 120 dias, saem (a
     encomenda fica com tudo; a agenda só precisa do que ainda pode contar). */
  async arrumar(agora) {
    const s = this.ctx.storage;
    const limite = somarDias(new Date(agora).toISOString().slice(0, 10), -120);
    const velhas = [];
    for (const [k, r] of await s.list({ prefix: 'r:' })) {
      if ((r.livre && Date.parse(r.em) < agora - 2 * 86400000) || (r.ate && r.ate < limite)) velhas.push(k);
    }
    for (const k of velhas) await s.delete(k);
  }
}

/* ---------------------------------------------------------------- Contador
   O contador de um endereço: { max } → { ok, n }. Conta o dia (UTC); passado o máximo, recusa sem
   contar. Apaga-se dois dias depois da última conta. */
export class Contador {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch(request) {
    let corpo;
    try { corpo = await request.json(); } catch { return respostaJson({ erro: 'pedido' }, 400); }
    const max = Number(corpo.max) || 0;
    const dia = new Date().toISOString().slice(0, 10);
    let resposta;
    await this.ctx.blockConcurrencyWhile(async () => {
      const c = (await this.ctx.storage.get('c')) ?? { dia, n: 0 };
      const n = c.dia === dia ? c.n : 0;
      if (n >= max) { resposta = { ok: false, n }; return; }
      await this.ctx.storage.put('c', { dia, n: n + 1 });
      await this.ctx.storage.setAlarm(Date.now() + 2 * 86400 * 1000);
      resposta = { ok: true, n: n + 1 };
    });
    return respostaJson(resposta);
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
