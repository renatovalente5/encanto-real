// A prova dos pagamentos no site (docs/ENCOMENDAS.md, o lado do site), sem o Worker:
//   node scripts/provar-pagamentos.mjs [--motor=chromium|webkit] [--largura=390|1440] [--so=<parte do nome>] [--capturas=<pasta>]
// Constrói o site com os pagamentos ligados (--pagamentos=online, em .cache/pagamentos: o content/site.json não muda) e
// a pré-visualização de sempre (em .cache/pagamentos-pre), serve-os do disco (scripts/servir.mjs) e faz de Worker com
// page.route (GET /metodos, /ocupacao e /encomenda, POST /checkout e /pagar, com o CORS). No Chromium e no WebKit, a
// 390 e a 1440 px:
// - finalizar → POST /checkout (o corpo: as linhas do carrinho como o calcular as recebe, os cêntimos do calcular, o
//   «pedido») → /pagar/ com o pedido MB WAY à espera (de 1,5 em 1,5 s) → paga → /obrigado/?e=&c= com a encomenda;
// - a referência Multibanco (de 20 em 20 s); o cartão (cartao=ok, cartao=erro, outro método pelo POST /pagar, sai: true);
// - o sinal → reservada → pagar o resto (POST /pagar com a parte R) → paga, e a /obrigado/ da reserva;
// - 409 «precos» (o catálogo outra vez, por cima da cache); o 409 com os totais do Worker que as contas daqui não
//   alcançam (o VOLTA10 de quem já encomendou: «O total certo é…», e o envio seguinte leva-os, sem ciclo de 409);
//   409 «disponibilidade» (o calendário com o dia esgotado e outra data); 400 nos campos (email, telemóvel do MB WAY,
//   cupão), 429, sem rede e 503 (o mesmo «pedido» ao repetir);
// - expirou, anulada, recusado no MB WAY, o tempo do MB WAY acabado, uma encomenda que não existe;
// - a ocupação a sério na ficha e na loja (e sem ela, nada bloqueia);
// - a pré-visualização: o «Pagar» abre a janela de sempre e nada vai ao Worker;
// - os Personalizados (docs/PERSONALIZADOS.md): a ficha do enfeite (só a fotografia, sem 3D; só «Comprar»; o nome e o
//   ano, obrigatórios e o ano só com algarismos) → o carrinho com os extras → o finalizar sem entrega nem montagem → o POST /checkout com os
//   `extras` → a /pagar/ com o que vai escrito → a /obrigado/; o envio por correio quando o catálogo tem o preço (e
//   que sai, e a escolha volta ao levantamento, quando entra uma peça de festa); a procura nas duas linhas
//   (/procurar/), o carrinho vazio com as duas lojas e a /loja/personalizados/ de antes (com o #tema).
// Em cada página: sem transbordo horizontal e sem erros na consola (os «Failed to load resource» dos erros que este
// Worker de faz-de-conta dá de propósito não contam). No Chromium, o CLS da /pagar/.
// As capturas dos estados da /pagar/ a 390 px vão para --capturas (por omissão .cache/provas-pagamentos).
import { spawnSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { servir, ORIGEM } from './servir.mjs';
import { calcular, cents, iso, somarDias, deIso, janelaAluguer, restoAte, dataLonga, dataCurta } from '../src/scripts/regras.js';

const RAIZ = resolve(fileURLToPath(import.meta.url), '../..');
const arg = (n, padrao) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').split('=')[1] ?? padrao;
const MOTORES = arg('motor', null) ? [arg('motor')] : ['chromium', 'webkit'];
const LARGURAS = arg('largura', null) ? [Number(arg('largura'))] : [390, 1440];
const CAPTURAS = resolve(RAIZ, arg('capturas', '.cache/provas-pagamentos'));
const SO = arg('so', '');
const API = 'https://encomendas.encantoreal.pt';
const CORS = { 'access-control-allow-origin': ORIGEM, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'Origin' };
const E = 'ER-20261201-K2Q9M7';
const C = 'K2Q9M7ABCDEFGHJKLMNP';

let falhas = 0;
let provas = 0;
let onde = '';
const prova = (ok, m) => { provas++; if (!ok) { falhas++; console.log(`FALHA [${onde}] ${m}`); } return ok; };

// ------------------------------------------------------------------ as duas construções
// a pré-visualização força «desligados»: o content/site.json diz o modo de agora (desde 1 dez 2026, «online»). As
// festas abertas à força: estas provas são as do aluguer e da compra (desde 14 dez 2026 o conteúdo diz «brevemente», e
// isso prova-se em scripts/provar-festas.mjs).
for (const [saida, extra] of [['.cache/pagamentos', ['--pagamentos=online']], ['.cache/pagamentos-pre', ['--pagamentos=desligados']]]) {
  const r = spawnSync('node', ['src/build.mjs', `--saida=${saida}`, '--festas=abertas', ...extra], { cwd: RAIZ, encoding: 'utf8' });
  if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(1); }
  console.log(r.stdout.trim());
}
await mkdir(CAPTURAS, { recursive: true });

// ------------------------------------------------------------------ os dados: um sábado daqui a 3 semanas, um arco
const cat = JSON.parse(await readFile(join(RAIZ, '.cache/pagamentos/assets/catalogo.json'), 'utf8'));
const HA_PERSONALIZADOS = (cat.produtos || []).some((p) => p.categoria === 'personalizados' && Array.isArray(p.fotos) && p.fotos.length);
cat.porId = Object.fromEntries(cat.produtos.map((p) => [p.id, p]));
const HOJE = iso(new Date());
let FESTA = somarDias(HOJE, 21);
while (deIso(FESTA).getDay() !== 6) FESTA = somarDias(FESTA, 1);
const OUTRA = somarDias(FESTA, 7);
const JANELA = janelaAluguer(FESTA);
const ATE = restoAte(FESTA);
const ARCO = { id: 'arco-triplo-real', modo: 'aluguer', cor: 'branco', tamanho: null, texto: null, digito: null, qtd: 1 };
const contas = (itens, { festa = FESTA, pagamento = 'total', codigo = null, catalogo = cat, primeiraEncomenda = true } = {}) => calcular(itens, { produtosPorId: catalogo.porId, entregas: catalogo.entregas, cupoes: catalogo.cupoes, codigo, festa, entrega: { modo: 'levantamento' }, pagamento, hoje: HOJE, primeiraEncomenda });
const R_TOTAL = contas([ARCO]);
const R_SINAL = contas([ARCO], { pagamento: 'sinal' });
const euros = (c) => `${(c / 100).toFixed(2).replace('.', ',')} €`;

// ------------------------------------------------------------------ o Worker de faz-de-conta
function vista(estado, { partes, a_pagar = null, total = 4500 } = {}) {
  return {
    encomenda: E, estado, criada_em: new Date().toISOString(),
    festa: { data: FESTA, levantar: JANELA.levantar, devolver: JANELA.devolver, nome: 'Aniversário da Rita' },
    entrega: 'levantamento',
    linhas: [{ nome: 'Arco Triplo Real', modo: 'aluguer', qtd: 1, cor: 'Branco', texto: null, total_cents: 4500 }],
    subtotal_cents: total, desconto_cents: 0, envio_cents: 0, caucao_cents: 4000, total_cents: total,
    partes, a_pagar, cliente: { nome: 'Ana' },
  };
}
const prazo = (min) => new Date(Date.now() + min * 60e3).toISOString();
const pgMbway = (desde = Date.now() - 5000, estado = null) => ({ metodo: 'MBWAY', prazo: prazo(6), pode_pedir: true, multibanco: null, mbway: { pedido_em: new Date(desde).toISOString(), estado }, ultimo_falhou: null, metodo_pago: null });
const pgMb = () => ({ metodo: 'MB', prazo: prazo(2 * 1440), pode_pedir: true, multibanco: { entidade: '12345', referencia: '123456789', expira: somarDias(HOJE, 2) }, mbway: null, ultimo_falhou: null, metodo_pago: null });
const pgCartao = () => ({ metodo: 'CCARD', prazo: prazo(30), pode_pedir: true, multibanco: null, mbway: null, ultimo_falhou: null, metodo_pago: null });
const pago = (m) => ({ metodo: m, prazo: null, pode_pedir: false, multibanco: null, mbway: null, ultimo_falhou: null, metodo_pago: m });
const pendenteT = (pg) => vista('pendente', { partes: [{ parte: 'T', cents: 4500, paga: false, pagamento: pg }], a_pagar: { parte: 'T', cents: 4500 } });
const pagaT = (m = 'MBWAY') => vista('paga', { partes: [{ parte: 'T', cents: 4500, paga: true, pagamento: pago(m) }] });
const sinalPendente = (pg) => vista('pendente', { partes: [{ parte: 'S', cents: 2250, paga: false, pagamento: pg }, { parte: 'R', cents: 2250, paga: false, ate: ATE, pagamento: null }], a_pagar: { parte: 'S', cents: 2250 } });
const reservada = (pgResto = null) => vista('reservada', { partes: [{ parte: 'S', cents: 2250, paga: true, pagamento: pago('MB') }, { parte: 'R', cents: 2250, paga: false, ate: ATE, pagamento: pgResto }], a_pagar: { parte: 'R', cents: 2250, ate: ATE } });
const tudoPago = () => vista('paga', { partes: [{ parte: 'S', cents: 2250, paga: true, pagamento: pago('MB') }, { parte: 'R', cents: 2250, paga: true, ate: ATE, pagamento: pago('MBWAY') }] });
// um personalizado comprado: o enfeite (só fotografia, sem cores) com o nome e o ano (a `personalizacao` da linha), sem
// festa, pela transportadora ou pelo correio
const PERS = { id: 'enfeite-meu-primeiro-natal', modo: 'compra', cor: 'base', tamanho: null, digito: null, texto: 'Amália', extras: { ano: '2025' }, qtd: 1 };
const PERS_CORPO = { id: 'enfeite-meu-primeiro-natal', modo: 'compra', cor: 'base', tamanho: null, texto: 'Amália', digito: null, extras: { ano: '2025' }, qtd: 1 };
const PERSONALIZACAO = [{ rotulo: 'O nome', valor: 'Amália' }, { rotulo: 'O ano', valor: '2025' }];
function vistaPers(estado, { entrega = 'transportadora', envio = 1900, pg = null } = {}) {
  const total = 900 + envio;
  return {
    encomenda: E, estado, criada_em: new Date().toISOString(), festa: null, entrega,
    linhas: [{ id: 'enfeite-meu-primeiro-natal', cor_id: 'base', nome: 'Enfeite Meu Primeiro Natal', modo: 'compra', qtd: 1, cor: null, tamanho: null, digito: null, texto: 'Amália', personalizacao: PERSONALIZACAO, total_cents: 900 }],
    subtotal_cents: 900, desconto_cents: 0, envio_cents: envio, caucao_cents: 0, total_cents: total,
    partes: [{ parte: 'T', cents: total, paga: estado !== 'pendente', pagamento: estado === 'pendente' ? pg : pago('MBWAY') }],
    a_pagar: estado === 'pendente' ? { parte: 'T', cents: total } : null, cliente: { nome: 'Ana' },
  };
}
const ESTADOS = {
  'pers-mbway': () => vistaPers('pendente', { pg: pgMbway() }), 'pers-paga': () => vistaPers('paga'),
  mbway: () => pendenteT(pgMbway()), mb: () => pendenteT(pgMb()), cartao: () => pendenteT(pgCartao()), paga: () => pagaT(),
  'sinal-mb': () => sinalPendente(pgMb()), reservada: () => reservada(), 'resto-mbway': () => reservada(pgMbway()), 'tudo-pago': () => tudoPago(),
  expirou: () => vista('expirou', { partes: [{ parte: 'T', cents: 4500, paga: false, pagamento: { ...pgMb(), pode_pedir: false } }] }),
  anulada: () => vista('anulada', { partes: [{ parte: 'T', cents: 4500, paga: false, pagamento: null }] }),
  recusado: () => pendenteT(pgMbway(Date.now() - 30e3, 'recusado')),
  'mbway-tempo': () => pendenteT(pgMbway(Date.now() - 250e3)),
};
const ok = (json) => ({ status: 200, json });
const checkoutOk = (corpo) => ok({ encomenda: E, chave: C, estado: 'pendente', total_cents: corpo.total_cents, agora_cents: corpo.agora_cents, parte: corpo.pagamento === 'sinal' ? 'S' : 'T', metodo: corpo.metodo, proxima: `${ORIGEM}/pagar/?e=${E}&c=${C}`, sai: false });

async function ligarWorker(ctx, w) {
  Object.assign(w, { pedidos: [], metodos: ['MBWAY', 'MB', 'CCARD'], ocupacao: {}, estado: 'mbway', ...w });
  await ctx.route(`${API}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    let corpo = null;
    try { corpo = req.method() === 'POST' ? req.postDataJSON() : null; } catch { corpo = '?'; }
    const p = { metodo: req.method(), caminho: url.pathname, q: Object.fromEntries(url.searchParams), corpo };
    w.pedidos.push(p);
    let res = { status: 404, json: { erro: 'Não existe.' } };
    if (url.pathname === '/metodos') res = ok({ modo: 'online', metodos: w.metodos });
    else if (url.pathname === '/ocupacao') res = w.ocupacaoFalha ? { status: 500, json: {} } : ok({ v: 1, ocupacao: w.ocupacao });
    else if (url.pathname === '/encomenda') res = p.q.e === E && p.q.c === C ? ok(ESTADOS[w.estado]()) : { status: 404, json: { erro: 'Não existe.' } };
    else if (url.pathname === '/checkout') res = (w.checkout || checkoutOk)(corpo, p);
    else if (url.pathname === '/pagar') res = w.pagar ? w.pagar(corpo, p) : { status: 503, json: { erro: 'Os pagamentos no site ainda não estão ligados.' } };
    if (res.abortar) return route.abort('internetdisconnected');
    await route.fulfill({ status: res.status, headers: CORS, contentType: 'application/json', body: JSON.stringify(res.json) });
  });
}
const contar = (w, caminho) => w.pedidos.filter((p) => p.caminho === caminho).length;
const ultimo = (w, caminho) => w.pedidos.filter((p) => p.caminho === caminho).at(-1);

// ------------------------------------------------------------------ ajudas no browser
const esperar = (page, fn, a, ms = 8000) => page.waitForFunction(fn, a, { timeout: ms }).then(() => true, () => false);
const texto = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent.replace(/\s+/g, ' ').trim() ?? null, sel);
// o texto de uma linha com células (dt/dd, span/span), sem espaços nenhuns: para comparar com o que se lê
const junto = async (page, sel) => (await texto(page, sel))?.replace(/\s+/g, '') ?? null;
const sem = (t) => t.replace(/\s+/g, '');
const h1 = (page) => texto(page, 'h1');
const esperarTitulo = (page, t, ms = 8000) => esperar(page, (x) => document.querySelector('h1')?.textContent.trim() === x, t, ms);
async function semTransbordo(page, sitio) {
  const r = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const fora = [];
    for (const el of document.querySelectorAll('body *')) {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height || (b.right <= w + 1 && b.left >= -1)) continue;
      let p = el.parentElement;
      let contida = false;
      while (p && p !== document.body) { if (getComputedStyle(p).overflowX !== 'visible') { contida = true; break; } p = p.parentElement; }
      if (!contida && getComputedStyle(el).position !== 'fixed') fora.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} (${Math.round(b.left)}–${Math.round(b.right)})`);
    }
    return { largura: w, rola: document.documentElement.scrollWidth > w + 1, fora: fora.slice(0, 4) };
  });
  prova(!r.rola && !r.fora.length, `${sitio}: transborda na horizontal (${r.largura} px): ${r.fora.join(', ')}`);
}
async function semear(page, { carrinho = [ARCO], festa = FESTA, cupao = null } = {}) {
  await page.evaluate(({ carrinho, festa, cupao }) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('er:carrinho', JSON.stringify(carrinho));
    if (festa) localStorage.setItem('er:festa', JSON.stringify(festa));
    if (cupao) localStorage.setItem('er:cupao', JSON.stringify(cupao));
  }, { carrinho, festa, cupao });
}
async function preencher(page, { metodo = 'mbway', sinal = false } = {}) {
  prova(await esperar(page, () => /^Pagar \d/.test(document.querySelector('[data-pagar]')?.textContent || '')), 'o finalizar não ficou pronto');
  await page.fill('#email', 'ana@gmail.com');
  await page.fill('#nome', 'Ana Silva');
  await page.fill('#telemovel', '912345678');
  if (sinal) await page.check('input[name="pagamento"][value="sinal"]');
  await page.check(`input[name="metodo"][value="${metodo}"]`);
  if (metodo === 'mbway') await page.fill('#telemovel-mbway', '912 345 678');
  await page.fill('#nome-festa', 'Aniversário da Rita');
  await page.check('[data-termos]');
}
const corpoEsperado = (r, mais = {}) => ({
  itens: [ARCO], festa: FESTA, nomeFesta: 'Aniversário da Rita',
  entrega: { escolha: 'levantamento', morada: null, codigoPostal: null, localidade: null, janela: null },
  cliente: { nome: 'Ana Silva', email: 'ana@gmail.com', telefone: '912345678', nif: null },
  notas: null, cupao: null, pagamento: 'total', metodo: 'MBWAY', telemovel: '912345678', termos: true,
  total_cents: cents(r.total), agora_cents: cents(r.aPagarAgora), ...mais,
});
function conferirCorpo(corpo, esperado, sitio) {
  const { pedido, ...resto } = corpo || {};
  prova(/^[0-9a-f]{18}-[0-9a-f]{8}$/.test(pedido || ''), `${sitio}: «pedido» com outra forma: ${pedido}`);
  prova(isDeepStrictEqual(resto, esperado), `${sitio}: o corpo do POST /checkout não é o esperado:\n  veio     ${JSON.stringify(resto)}\n  esperado ${JSON.stringify(esperado)}`);
}

// ------------------------------------------------------------------ cada cenário num contexto novo
const servidores = {};
const cls = [];
async function cenario(nome, cfg, fn, { pasta = 'online', relogio = false, w = {} } = {}) {
  onde = `${cfg.motor} ${cfg.largura} ${nome}`;
  const { browser, abrir } = servidores[`${cfg.motor}:${pasta}`];
  const movel = cfg.largura < 700;
  const ctx = await browser.newContext({
    viewport: { width: cfg.largura, height: movel ? 844 : 900 }, deviceScaleFactor: movel ? 3 : 1, isMobile: movel, hasTouch: movel,
    reducedMotion: 'reduce', locale: 'pt-PT', timezoneId: 'Europe/Lisbon', permissions: cfg.motor === 'chromium' ? ['clipboard-read', 'clipboard-write'] : [],
  });
  if (relogio) await ctx.clock.install();
  await ctx.addInitScript(() => {
    window.__cls = 0;
    window.__mexidas = [];
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          if (e.hadRecentInput) continue;
          window.__cls += e.value;
          window.__mexidas.push(`${e.value.toFixed(4)} @${Math.round(e.startTime)}ms [${document.querySelector('h1')?.textContent}] ${(e.sources || []).map((f) => `${f.node?.nodeName?.toLowerCase() || '?'}.${f.node?.className || ''} ${Math.round(f.previousRect.y)}→${Math.round(f.currentRect.y)} h${Math.round(f.previousRect.height)}→${Math.round(f.currentRect.height)}`).join(' | ')}`);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch { /* WebKit: sem layout-shift */ }
  });
  await ligarWorker(ctx, w);
  const erros = [];
  ctx.on('page', (p) => vigiar(p));
  function vigiar(p) {
    p.on('pageerror', (e) => erros.push(`pageerror: ${e.message}`));
    p.on('console', (m) => {
      if (m.type() !== 'error') return;
      // os erros HTTP (e a falta de rede) que este Worker dá de propósito
      if (/^Failed to load resource/.test(m.text()) && (m.location()?.url || '').startsWith(API)) return;
      erros.push(`consola: ${m.text()} @ ${m.location()?.url || ''}`);
    });
  }
  const page = await abrir('/404.html', { contexto: ctx });
  const captura = async (nomeCaptura, sel = '[data-pagar-cartao]') => {
    if (cfg.largura !== 390) return;
    await page.waitForTimeout(150);
    await page.locator(sel).first().screenshot({ path: join(CAPTURAS, `${cfg.motor}-${nomeCaptura}.png`), animations: 'disabled' });
  };
  const medirCls = async (sitio) => {
    if (cfg.motor !== 'chromium') return;
    const v = await page.evaluate(() => window.__cls || 0);
    cls.push([`${cfg.largura} ${sitio}`, v]);
    prova(v <= 0.01, `${sitio}: a página mexe (CLS ${v.toFixed(4)}):\n  ${(await page.evaluate(() => window.__mexidas || [])).join('\n  ')}`);
  };
  try {
    await fn({ page, ctx, w, cfg, captura, medirCls });
  } catch (e) {
    prova(false, `rebentou: ${e.stack || e}`);
  }
  prova(!erros.length, `erros na consola:\n  ${erros.join('\n  ')}`);
  await ctx.close();
}

// ------------------------------------------------------------------ os cenários
const CENARIOS = [
  ['MB WAY: finalizar → à espera → paga → obrigado', async ({ page, w, captura, medirCls }) => {
    await semear(page);
    await page.goto(`${ORIGEM}/finalizar/`);
    prova(await esperar(page, () => document.querySelectorAll('.metodo:not([hidden])').length === 3), 'os três métodos do /metodos');
    prova(await page.evaluate(() => !document.querySelector('input[value="apple"], [data-apple-pay]')), 'o Apple Pay saiu do finalizar');
    const caucao = await junto(page, '[data-resumo-finalizar] .totais__caucao');
    prova(caucao === sem('Caução (paga-se na entrega) 40,00 €'), `a caução fora do total, paga na entrega (${caucao})`);
    prova((await junto(page, '[data-resumo-finalizar] .totais__total')) === sem('Total 45,00 €'), 'o total sem a caução');
    await preencher(page);
    await semTransbordo(page, '/finalizar/');
    w.estado = 'mbway';
    await page.click('[data-pagar]');
    await page.waitForURL(`**/pagar/?e=${E}&c=${C}`, { timeout: 10000 });
    conferirCorpo(ultimo(w, '/checkout').corpo, corpoEsperado(R_TOTAL), 'MB WAY');
    const guardado = await page.evaluate(() => ({ carrinho: localStorage.getItem('er:carrinho'), reais: JSON.parse(localStorage.getItem('er:encomendas-reais') || '[]') }));
    prova(guardado.carrinho === '[]', `o carrinho esvaziou (${guardado.carrinho})`);
    const real = guardado.reais[0] || {};
    prova(real.encomenda === E && real.chave === C && real.festa === FESTA && !Number.isNaN(Date.parse(real.criada)) && Object.keys(real).length === 4, `encomendas-reais: ${JSON.stringify(guardado.reais)}`);
    prova(await esperarTitulo(page, 'Aceite o pagamento no MB WAY'), `o pedido MB WAY à espera (${await h1(page)})`);
    prova(/^[34]:\d\d$/.test(await texto(page, '[data-pagar-relogio]')), `o relógio dos 4 minutos (${await texto(page, '[data-pagar-relogio]')})`);
    prova((await texto(page, '[data-pagar-texto]')).includes('45,00 €'), 'o valor no texto do MB WAY');
    prova((await texto(page, '[data-pagar-numero]')) === `Encomenda ${E}`, 'o número da encomenda');
    await captura('mbway');
    const n0 = contar(w, '/encomenda');
    await page.waitForTimeout(3300);
    prova(contar(w, '/encomenda') - n0 >= 2, `de 1,5 em 1,5 s com o MB WAY à espera (${contar(w, '/encomenda') - n0} em 3,3 s)`);
    await page.click('[data-pagar-abrir]');
    const outros = await page.evaluate(() => [...document.querySelectorAll('[data-pagar-form] .metodo:not([hidden])')].map((l) => l.dataset.metodo));
    prova(isDeepStrictEqual(outros, ['MB', 'CCARD']), `«Pagar de outra forma» sem o MB WAY (${outros})`);
    await semTransbordo(page, '/pagar/ (MB WAY)');
    w.estado = 'paga';
    prova(await esperarTitulo(page, 'Está tudo pago', 5000), `pago, sem recarregar (${await h1(page)})`);
    prova((await page.getAttribute('[data-pagar-seguir]', 'href')) === `/obrigado/?e=${E}&c=${C}` && await page.isVisible('[data-pagar-seguir]'), 'a ligação para a /obrigado/');
    prova(await esperar(page, () => document.querySelector('[data-pagar-anuncio]').textContent.startsWith('Está tudo pago')), 'a mudança diz-se na região viva');
    await captura('paga');
    await medirCls('/pagar/ MB WAY → paga');
    const n1 = contar(w, '/encomenda');
    await page.waitForTimeout(2500);
    prova(contar(w, '/encomenda') === n1, 'pago: deixa de perguntar');
    await page.click('[data-pagar-seguir]');
    await page.waitForURL(`**/obrigado/?e=${E}&c=${C}`);
    prova(await esperarTitulo(page, 'Obrigado, Ana!'), `a /obrigado/ com a encomenda a sério (${await h1(page)})`);
    const datas = await page.evaluate(() => [...document.querySelectorAll('.festa-datas li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()));
    prova(datas.length === 3 && datas[0].startsWith('Levanta') && datas[1].startsWith('Festa') && datas[1].includes(dataCurta(FESTA)) && datas[2].startsWith('Devolve') && datas[2].includes(dataCurta(JANELA.devolver)), `levantar · festa · devolver (${datas.join(' | ')})`);
    prova((await junto(page, '.obrigado__pagamentos')) === sem('Pago (MB WAY) 45,00 €'), `o que está pago (${await texto(page, '.obrigado__pagamentos')})`);
    prova((await junto(page, '.totais__caucao')) === sem('Caução (paga-se na entrega) 40,00 €'), 'a caução, que se paga na entrega');
    prova((await texto(page, '.passos-lista')).includes('A caução de 40,00 € paga-se quando levanta as peças'), 'o que acontece agora: a caução');
    await captura('obrigado', '[data-obrigado]');
    await semTransbordo(page, '/obrigado/?e=&c=');
  }],

  ['Multibanco: a referência, copiar, de 20 em 20 s', async ({ page, w, cfg, captura, medirCls }) => {
    w.estado = 'mb';
    await page.goto(`${ORIGEM}/pagar/?e=${E}&c=${C}`);
    prova(await esperarTitulo(page, 'Pague por Multibanco'), `a referência (${await h1(page)})`);
    prova((await texto(page, '[data-pagar-entidade]')) === '12345' && (await texto(page, '[data-pagar-referencia]')) === '123 456 789' && (await texto(page, '[data-pagar-valor]')) === '45,00 €', 'entidade, referência em grupos de 3, valor');
    prova((await texto(page, '[data-pagar-nota]')).includes(`A referência vale até ${dataLonga(somarDias(HOJE, 2))}`), `até quando vale (${await texto(page, '[data-pagar-nota]')})`);
    await captura('multibanco');
    await page.click('[data-copiar="referencia"]');
    await esperar(page, () => document.querySelector('[data-copiar="referencia"] span').textContent !== 'Copiar', null, 3000);
    const rotulo = await texto(page, '[data-copiar="referencia"] span');
    prova(cfg.motor === 'chromium' ? rotulo === 'Copiado' : ['Copiado', 'Selecione'].includes(rotulo), `copiar a referência (${rotulo})`);
    if (cfg.motor === 'chromium') prova((await page.evaluate(() => navigator.clipboard.readText())) === '123456789', 'a referência copia-se sem espaços');
    const n0 = contar(w, '/encomenda');
    await page.waitForTimeout(3000);
    prova(contar(w, '/encomenda') === n0, 'com a referência não pergunta de 1,5 em 1,5 s');
    await page.click('[data-pagar-abrir]');
    const outros = await page.evaluate(() => [...document.querySelectorAll('[data-pagar-form] .metodo:not([hidden])')].map((l) => l.dataset.metodo));
    prova(isDeepStrictEqual(outros, ['MBWAY', 'CCARD']), `«Pagar de outra forma» sem o Multibanco (${outros})`);
    await semTransbordo(page, '/pagar/ (Multibanco)');
    w.estado = 'paga';
    await page.clock.fastForward(21000);
    prova(await esperarTitulo(page, 'Está tudo pago', 5000), `a referência paga, à volta dos 20 s (${await h1(page)})`);
    await medirCls('/pagar/ Multibanco → paga');
  }, { relogio: true }],

  ['Cartão: cartao=ok, cartao=erro, outro método, sai', async ({ page, w, captura, medirCls }) => {
    w.estado = 'cartao';
    await page.goto(`${ORIGEM}/pagar/?e=${E}&c=${C}&cartao=ok`);
    prova(await esperarTitulo(page, 'A confirmar o pagamento'), `o regresso do cartão (${await h1(page)})`);
    await captura('cartao-ok');
    const n0 = contar(w, '/encomenda');
    await page.waitForTimeout(2500);
    prova(contar(w, '/encomenda') === n0, 'o cartão pergunta de 15 em 15 s');
    w.estado = 'paga';
    await page.clock.fastForward(16000);
    prova(await esperarTitulo(page, 'Está tudo pago', 5000), `o cartão pago (${await h1(page)})`);
    await medirCls('/pagar/ cartão → paga');
    w.estado = 'cartao';
    await page.goto(`${ORIGEM}/pagar/?e=${E}&c=${C}&cartao=erro`);
    prova(await esperarTitulo(page, 'O pagamento com cartão não se concluiu'), `o cartão que falhou (${await h1(page)})`);
    prova(await page.isVisible('[data-pagar-form]') && await page.isChecked('[data-pagar-form] input[value="CCARD"]'), 'a escolha aberta, com o cartão');
    await captura('cartao-erro');
    await semTransbordo(page, '/pagar/ (cartão falhou)');
    w.pagar = (corpo) => { w.estado = 'mb'; return ok({ proxima: `${ORIGEM}/pagar/?e=${E}&c=${C}`, sai: false, pagamento: pgMb() }); };
    await page.check('[data-pagar-form] input[value="MB"]');
    await page.click('[data-pagar-botao]');
    prova(await esperarTitulo(page, 'Pague por Multibanco'), `outro método na mesma encomenda (${await h1(page)})`);
    prova(isDeepStrictEqual(ultimo(w, '/pagar').corpo, { e: E, c: C, parte: 'T', metodo: 'MB' }), `o POST /pagar (${JSON.stringify(ultimo(w, '/pagar').corpo)})`);
    prova(await esperar(page, () => document.activeElement === document.querySelector('[data-pagar-titulo]')), 'o foco passa para o título');
    prova(!(await page.evaluate(() => location.search.includes('cartao='))), 'o endereço perde o «cartao=»');
    // o cartão sai para o formulário da ifthenpay (aqui volta logo, com cartao=ok)
    w.pagar = () => { w.estado = 'cartao'; return ok({ proxima: `${ORIGEM}/pagar/?e=${E}&c=${C}&cartao=ok`, sai: true, pagamento: pgCartao() }); };
    await page.click('[data-pagar-abrir]');
    await page.check('[data-pagar-form] input[value="CCARD"]');
    await page.click('[data-pagar-botao]');
    await page.waitForURL('**cartao=ok', { timeout: 8000 });
    prova(await esperarTitulo(page, 'A confirmar o pagamento'), `sai para o cartão e volta (${await h1(page)})`);
  }, { relogio: true }],

  ['Sinal → reservada → o resto → paga', async ({ page, w, captura, medirCls }) => {
    await semear(page);
    await page.goto(`${ORIGEM}/finalizar/`);
    await preencher(page, { metodo: 'multibanco', sinal: true });
    prova((await texto(page, '[data-valor-sinal]')) === '22,50 €', `o sinal (${await texto(page, '[data-valor-sinal]')})`);
    const agora = await texto(page, '[data-resumo-finalizar] .totais__agora');
    prova(agora === `Agora: 22,50 € · até ${dataCurta(ATE)}: 22,50 €`, `o que se paga agora e até quando (${agora})`);
    w.estado = 'sinal-mb';
    await page.click('[data-pagar]');
    await page.waitForURL(`**/pagar/?e=${E}&c=${C}`, { timeout: 10000 });
    conferirCorpo(ultimo(w, '/checkout').corpo, corpoEsperado(R_SINAL, { pagamento: 'sinal', metodo: 'MB', telemovel: null }), 'sinal');
    prova(R_SINAL.aPagarAgora === 22.5 && R_SINAL.total === 45, 'o calcular: 22,50 € agora de 45 €');
    prova(await esperarTitulo(page, 'Pague por Multibanco'), `a referência do sinal (${await h1(page)})`);
    prova((await texto(page, '[data-pagar-valor]')) === '22,50 €', 'o valor do sinal na referência');
    w.estado = 'reservada';
    await page.clock.fastForward(21000);
    prova(await esperarTitulo(page, 'A reserva está feita', 5000), `reservada (${await h1(page)})`);
    prova((await texto(page, '[data-pagar-texto]')) === `O sinal está pago. Falta pagar 22,50 € até ${dataLonga(ATE)}.`, `o resto e até quando (${await texto(page, '[data-pagar-texto]')})`);
    prova((await texto(page, '[data-pagar-nota]')) === 'A caução (40,00 €) não se paga aqui, mas na entrega.', 'a caução, à parte');
    prova((await texto(page, '[data-pagar-escolha-titulo]')) === 'Pagar o resto' && (await texto(page, '[data-pagar-botao]')) === 'Pagar 22,50 €', 'pagar o resto');
    prova((await page.inputValue('#pagar-telemovel')) === '912345678', 'o telemóvel do rascunho');
    await captura('reservada');
    await semTransbordo(page, '/pagar/ (reservada)');
    // a primeira vez o Worker recusa: volta a reserva, com a escolha aberta no MB WAY e a frase dele
    let recusar = true;
    w.pagar = () => {
      if (recusar) { recusar = false; return { status: 503, json: { erro: 'Os pagamentos no site ainda não estão ligados.' } }; }
      w.estado = 'resto-mbway';
      return ok({ proxima: `${ORIGEM}/pagar/?e=${E}&c=${C}`, sai: false, pagamento: pgMbway() });
    };
    await page.check('[data-pagar-form] input[value="MBWAY"]');
    await page.click('[data-pagar-botao]');
    prova(await esperar(page, () => document.querySelector('[data-pagar-erro]')?.textContent === 'Os pagamentos no site ainda não estão ligados.' && !document.querySelector('[data-pagar-erro-caixa]').hidden), 'o POST /pagar recusado: a frase do Worker');
    prova((await h1(page)) === 'A reserva está feita' && await page.isVisible('[data-pagar-form]') && await page.isChecked('[data-pagar-form] input[value="MBWAY"]'), 'volta a reserva, com a escolha aberta no MB WAY');
    await page.click('[data-pagar-botao]');
    prova(await esperarTitulo(page, 'Aceite o pagamento no MB WAY'), `o resto por MB WAY (${await h1(page)})`);
    prova(isDeepStrictEqual(ultimo(w, '/pagar').corpo, { e: E, c: C, parte: 'R', metodo: 'MBWAY', telemovel: '912345678' }), `o POST /pagar do resto (${JSON.stringify(ultimo(w, '/pagar').corpo)})`);
    prova((await texto(page, '[data-pagar-texto]')).includes('22,50 € (o resto)'), 'o texto diz que é o resto');
    await captura('resto-mbway');
    w.estado = 'tudo-pago';
    prova(await esperarTitulo(page, 'Está tudo pago', 5000), `o resto pago (${await h1(page)})`);
    await medirCls('/pagar/ sinal → reservada → paga');
    w.estado = 'reservada';
    await page.goto(`${ORIGEM}/obrigado/?e=${E}&c=${C}`);
    prova(await esperarTitulo(page, 'Obrigado, Ana!'), 'a /obrigado/ da reserva');
    prova((await texto(page, '.obrigado__cabeca .pagina__frase')).startsWith('O sinal de 22,50 € está pago e a reserva está feita.'), 'a frase da reserva');
    prova((await page.getAttribute('.obrigado__cabeca .botao', 'href')) === `/pagar/?e=${E}&c=${C}`, 'o botão para pagar o resto');
    const pag = await junto(page, '.obrigado__pagamentos');
    prova(pag === sem(`Sinal pago (Multibanco) 22,50 € Falta (até ${dataCurta(ATE)}) 22,50 €`), `pago e por pagar, com a data (${pag})`);
    await captura('obrigado-reservada', '[data-obrigado]');
    await semTransbordo(page, '/obrigado/ (reservada)');
  }, { relogio: true }],

  ['409 precos: o catálogo outra vez e o total novo', async ({ page, ctx, w }) => {
    const novo = structuredClone(cat);
    delete novo.porId;
    novo.produtos.find((p) => p.id === 'arco-triplo-real').aluguer.preco = 49;
    const frescos = [];
    await ctx.route(/\/assets\/catalogo\.json/, (route) => {
      if (!route.request().url().includes('agora=')) return route.fallback();
      frescos.push(route.request().url());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(novo) });
    });
    await semear(page);
    await page.goto(`${ORIGEM}/finalizar/`);
    await preencher(page);
    w.checkout = (corpo) => {
      if (corpo.total_cents === 4500) return { status: 409, json: { erro: 'Os preços mudaram entretanto. Veja o total outra vez e carregue em Pagar.', campo: 'precos', total_cents: 4900, agora_cents: 4900 } };
      return checkoutOk(corpo);
    };
    await page.click('[data-pagar]');
    prova(await esperar(page, () => document.querySelector('[data-erro-pagar]')?.textContent.startsWith('Os preços mudaram')), 'a frase dos preços');
    prova(await esperar(page, () => document.querySelector('[data-pagar]').textContent === 'Pagar 49,00 €'), `o total novo no botão (${await texto(page, '[data-pagar]')})`);
    prova(frescos.length === 1, `o catálogo outra vez, por cima da cache (${frescos.length})`);
    await semTransbordo(page, '/finalizar/ (409 precos)');
    await page.click('[data-pagar]');
    await page.waitForURL('**/pagar/**', { timeout: 10000 });
    const corpo = ultimo(w, '/checkout').corpo;
    prova(corpo.total_cents === 4900 && corpo.agora_cents === 4900, `a segunda vez, com os preços novos (${corpo.total_cents})`);
  }],

  ['409 precos com os totais do Worker: o cupão de quem já encomendou', async ({ page, w }) => {
    // o VOLTA10 é «para clientes»: aqui não se sabe se já encomendou (as contas daqui não o aplicam), o Worker sabe
    const certo = contas([ARCO], { codigo: 'VOLTA10', primeiraEncomenda: false });
    const totalCerto = cents(certo.total);
    prova(totalCerto === 4050 && contas([ARCO], { codigo: 'VOLTA10' }).erroCupao, `o VOLTA10: 40,50 € para quem já encomendou (${totalCerto})`);
    await semear(page, { cupao: 'VOLTA10' });
    await page.goto(`${ORIGEM}/carrinho/`);
    prova(await esperar(page, () => document.querySelector('[data-carrinho-pagina] .cupao__nota')?.textContent === 'Este código é para quem já encomendou: confirmamos ao pagar.'), 'o carrinho: confirma-se ao pagar (não «recusado»)');
    await page.goto(`${ORIGEM}/finalizar/`);
    await preencher(page);
    prova((await texto(page, '[data-pagar]')) === 'Pagar 45,00 €', `aqui, sem o desconto (${await texto(page, '[data-pagar]')})`);
    prova((await texto(page, '[data-resumo-finalizar] .cupao__nota')) === 'Este código é para quem já encomendou: confirmamos ao pagar.', 'a nota do cupão no resumo');
    const conflito = { status: 409, json: { erro: 'Os preços mudaram entretanto. Veja o total outra vez e carregue em Pagar.', campo: 'precos', total_cents: totalCerto, agora_cents: totalCerto } };
    w.checkout = (corpo) => (corpo.cupao === 'VOLTA10' && corpo.total_cents === totalCerto && corpo.agora_cents === totalCerto ? checkoutOk(corpo) : conflito);
    await page.click('[data-pagar]');
    prova(ultimo(w, '/checkout')?.corpo?.cupao === 'VOLTA10', 'o VOLTA10 vai ao Worker, que o confirma');
    prova(await esperar(page, () => document.querySelector('[data-erro-pagar]')?.textContent === 'O total certo é 40,50 €. Carregue outra vez em Pagar.'), `o total do Worker numa frase (${await texto(page, '[data-erro-pagar]')})`);
    prova(await esperar(page, () => document.querySelector('[data-pagar]').textContent === 'Pagar 40,50 €'), `o botão diz o total do Worker (${await texto(page, '[data-pagar]')})`);
    // mudar o que conta para o total: valem outra vez as contas daqui (os totais do Worker eram para a encomenda de antes)
    await page.check('input[name="pagamento"][value="sinal"]');
    prova(await esperar(page, () => document.querySelector('[data-pagar]').textContent === 'Pagar 22,50 €' && document.querySelector('[data-erro-pagar-caixa]').hidden), `outra escolha: as contas daqui (${await texto(page, '[data-pagar]')})`);
    await page.check('input[name="pagamento"][value="total"]');
    prova(await esperar(page, () => document.querySelector('[data-pagar]').textContent === 'Pagar 45,00 €'), 'e de volta ao «tudo»: as contas daqui até o Worker dizer outra vez');
    await page.click('[data-pagar]');
    prova(await esperar(page, () => document.querySelector('[data-pagar]').textContent === 'Pagar 40,50 €'), 'o Worker diz outra vez');
    await page.click('[data-pagar]');
    await page.waitForURL('**/pagar/**', { timeout: 10000 });
    const corpo = ultimo(w, '/checkout').corpo;
    prova(corpo.total_cents === totalCerto && corpo.agora_cents === totalCerto && corpo.cupao === 'VOLTA10', `o envio seguinte leva os totais do Worker (${corpo.total_cents}/${corpo.agora_cents})`);
    prova(contar(w, '/checkout') === 3, `sem ciclo de 409 (${contar(w, '/checkout')} envios)`);
    await semTransbordo(page, '/pagar/ (VOLTA10)');
  }],

  ['409 disponibilidade: o dia esgotado e outra data', async ({ page, w, captura }) => {
    await semear(page);
    await page.goto(`${ORIGEM}/finalizar/`);
    await preencher(page);
    const msg = `Já não há «Arco Triplo Real» para ${dataLonga(FESTA).split(', ')[1]}. Escolha outra data ou outra peça.`;
    w.checkout = (corpo) => (corpo.festa === FESTA ? { status: 409, json: { erro: msg, campo: 'disponibilidade', falta: [{ id: 'arco-triplo-real', dia: FESTA, livres: 0 }] } } : checkoutOk(corpo));
    await page.click('[data-pagar]');
    prova(await esperar(page, (m) => document.querySelector('[data-erro-pagar]')?.textContent === m, msg), 'a peça e a data que faltam');
    const accoes = await page.evaluate(() => [...document.querySelectorAll('[data-erro-accoes] > *')].map((x) => `${x.textContent}${x.getAttribute('href') ? ` ${x.getAttribute('href')}` : ''}`));
    prova(isDeepStrictEqual(accoes, ['Escolher outra data', 'Mudar as peças /carrinho/']), `o que se pode fazer (${accoes})`);
    await captura('finalizar-disponibilidade', '.passo--fim');
    await semTransbordo(page, '/finalizar/ (409 disponibilidade)');
    await page.click('[data-erro-accoes] button');
    prova(await esperar(page, () => document.querySelector('dialog.calendario[open]')), 'o calendário abre');
    for (let i = 0; i < 3 && !(await page.$(`[data-dia="${FESTA}"]`)); i++) await page.click('[data-cal-mes="1"]');
    const dia = await page.evaluate((d) => { const b = document.querySelector(`[data-dia="${d}"]`); return b && { desligado: b.disabled, rotulo: b.getAttribute('aria-label') }; }, FESTA);
    prova(dia?.desligado && /esgotado/.test(dia.rotulo), `o dia da festa esgotado no calendário (${JSON.stringify(dia)})`);
    const oc = ultimo(w, '/ocupacao');
    prova(oc && oc.q.de === HOJE && oc.q.ate === somarDias(HOJE, 370), `GET /ocupacao uma vez, de hoje a um ano (${JSON.stringify(oc?.q)}; ${contar(w, '/ocupacao')})`);
    for (let i = 0; i < 3 && !(await page.$(`[data-dia="${OUTRA}"]`)); i++) await page.click('[data-cal-mes="1"]');
    await page.click(`[data-dia="${OUTRA}"]`);
    await page.click('[data-cal-ok]');
    prova(await esperar(page, (d) => JSON.parse(localStorage.getItem('er:festa')) === d && document.querySelector('[data-erro-pagar-caixa]').hidden, OUTRA), 'outra data, e o aviso sai');
    await page.click('[data-pagar]');
    await page.waitForURL('**/pagar/**', { timeout: 10000 });
    prova(ultimo(w, '/checkout').corpo.festa === OUTRA, 'a encomenda segue com a outra data');
  }],

  ['400 nos campos, 429, sem rede, 503: o erro no sítio certo', async ({ page, w, captura }) => {
    await semear(page, { cupao: 'FESTA5' });
    await page.goto(`${ORIGEM}/finalizar/`);
    await preencher(page);
    prova((await texto(page, '[data-pagar]')) === 'Pagar 40,00 €', 'com o cupão FESTA5');
    const respostas = [
      { status: 400, json: { erro: 'Este email não parece certo.', campo: 'email' } },
      { status: 400, json: { erro: 'O MB WAY precisa de um telemóvel português (9…).', campo: 'telemovel' } },
      { status: 400, json: { erro: 'Este código é só para a primeira encomenda.', campo: 'cupao' } },
      { status: 429, json: { erro: 'Muitos pedidos.' } },
      { abortar: true },
      { status: 503, json: { erro: 'Os pagamentos no site ainda não estão ligados.' } },
    ];
    w.checkout = (corpo) => respostas.shift() || checkoutOk(corpo);
    await page.click('[data-pagar]');
    prova(await esperar(page, () => document.querySelector('#email').getAttribute('aria-invalid') === 'true' && document.activeElement?.id === 'email'), 'o erro do email no campo, com o foco');
    prova((await texto(page, '#email-erro')) === 'Este email não parece certo.', 'a frase do Worker por baixo do email');
    await captura('finalizar-campo', '.passo');
    await page.click('[data-pagar]');
    prova(await esperar(page, () => document.querySelector('#telemovel-mbway').getAttribute('aria-invalid') === 'true' && document.activeElement?.id === 'telemovel-mbway'), 'o erro do telemóvel do MB WAY no campo');
    await page.click('[data-pagar]');
    prova(await esperar(page, () => /Tirámo-lo/.test(document.querySelector('[data-erro-pagar]').textContent) && localStorage.getItem('er:cupao') === null), `o cupão recusado sai, e diz-se (${await texto(page, '[data-erro-pagar]')} · ${contar(w, '/checkout')} pedidos · cupão ${await page.evaluate(() => localStorage.getItem('er:cupao'))})`);
    prova(await esperar(page, () => document.querySelector('[data-pagar]').textContent === 'Pagar 45,00 €'), 'o total sem o cupão');
    await page.click('[data-pagar]');
    prova(await esperar(page, () => document.querySelector('[data-erro-pagar]').textContent.startsWith('Muitas tentativas seguidas')), '429');
    await page.click('[data-pagar]');
    prova(await esperar(page, () => document.querySelector('[data-erro-pagar]').textContent.startsWith('Sem ligação')), 'sem rede');
    await page.click('[data-pagar]');
    prova(await esperar(page, () => document.querySelector('[data-erro-pagar]').textContent === 'Os pagamentos no site ainda não estão ligados.'), '503: a frase do Worker');
    prova(!(await page.isDisabled('[data-pagar]')), 'o botão volta a funcionar');
    await semTransbordo(page, '/finalizar/ (erros)');
    await page.click('[data-pagar]');
    await page.waitForURL('**/pagar/**', { timeout: 10000 });
    const ped = w.pedidos.filter((p) => p.caminho === '/checkout').map((p) => p.corpo.pedido);
    prova(ped.length === 7 && ped[0] === ped[1] && ped[1] === ped[2] && new Set(ped.slice(3)).size === 1 && ped[3] !== ped[2], `o mesmo «pedido» enquanto o corpo não muda (${ped.join(' ')})`);
  }],

  ['400: cada «campo» do Worker no sítio certo do formulário', async ({ page, w }) => {
    await semear(page);
    await page.goto(`${ORIGEM}/finalizar/`);
    await preencher(page);
    // com morada (entrega e montagem), para os campos dela estarem à vista
    await page.check('input[name="entrega"][value="montagem"]');
    await page.fill('#morada', 'Avenida de Belinho, 258');
    await page.fill('#codigo-postal', '4740-161');
    await page.fill('#localidade', 'Esposende');
    // os nomes que o Worker devolve (worker/encomendas/pedido.js e index.js) → onde a frase aparece
    const ONDE = {
      nome: '#nome-erro', email: '#email-erro', telefone: '#telemovel-erro', nif: '#nif-erro', morada: '#morada-erro',
      codigoPostal: '#codigo-postal-erro', localidade: '#localidade-erro', nomeFesta: '#nome-festa-erro', notas: '#notas-erro',
      telemovel: '#telemovel-mbway-erro', termos: '[data-erro-termos]', festa: '#festa-erro', entrega: '#entrega-erro',
      pagamento: '#pagamento-erro', metodo: '#pagamento-erro', itens: '[data-erro-pagar]',
    };
    for (const [campo, sel] of Object.entries(ONDE)) {
      const frase = `A frase do Worker para «${campo}».`;
      w.checkout = () => ({ status: 400, json: { erro: frase, campo } });
      await page.click('[data-pagar]');
      prova(await esperar(page, ([s, f]) => { const el = document.querySelector(s); return el && !el.hidden && el.textContent === f && !el.closest('[hidden]'); }, [sel, frase], 5000), `«${campo}» → ${sel} (${await texto(page, sel)})`);
    }
    // os campos de escrever: marcados e com o foco no último
    prova(await page.evaluate(() => ['nome', 'email', 'telemovel', 'nif', 'morada', 'codigo-postal', 'localidade', 'nome-festa', 'notas', 'telemovel-mbway'].every((id) => document.getElementById(id).getAttribute('aria-invalid') === 'true')), 'os campos ficam marcados (aria-invalid)');
  }],

  ['Os fins: expirou, anulada, recusado, o tempo do MB WAY, não existe', async ({ page, w, captura, medirCls }) => {
    for (const [estado, titulo, seguir] of [['expirou', 'O prazo para pagar acabou', 'Ir à loja'], ['anulada', 'Esta encomenda foi anulada', 'Falar connosco']]) {
      w.estado = estado;
      await page.goto(`${ORIGEM}/pagar/?e=${E}&c=${C}`);
      prova(await esperarTitulo(page, titulo), `${estado} (${await h1(page)})`);
      prova((await texto(page, '[data-pagar-seguir]')) === seguir && await page.isVisible('[data-pagar-seguir]') && !(await page.isVisible('[data-pagar-escolha]')), `${estado}: só «${seguir}»`);
      await captura(estado);
    }
    // à espera no MB WAY, e a app recusa (o pedido de 1,5 em 1,5 s vê-o): a página não salta
    w.estado = 'mbway';
    await page.goto(`${ORIGEM}/pagar/?e=${E}&c=${C}`);
    prova(await esperarTitulo(page, 'Aceite o pagamento no MB WAY'), `à espera (${await h1(page)})`);
    w.estado = 'recusado';
    prova(await esperarTitulo(page, 'O pagamento foi recusado no MB WAY', 5000), `recusado (${await h1(page)})`);
    await medirCls('/pagar/ MB WAY → recusado');
    prova(await page.isChecked('[data-pagar-form] input[value="MBWAY"]') && await page.isVisible('#pagar-telemovel'), 'tentar outra vez com o MB WAY');
    await captura('mbway-recusado');
    await semTransbordo(page, '/pagar/ (recusado)');
    w.estado = 'mbway-tempo';
    await page.goto(`${ORIGEM}/pagar/?e=${E}&c=${C}`);
    prova(await esperarTitulo(page, 'O tempo para aceitar acabou'), `o tempo do MB WAY acabou (${await h1(page)})`);
    await captura('mbway-tempo');
    await page.goto(`${ORIGEM}/pagar/?e=ER-20261201-XXXXXX&c=ERRADA`);
    prova(await esperarTitulo(page, 'Não encontrámos esta encomenda'), `não existe (${await h1(page)})`);
    await captura('nao-existe');
  }],

  ['A ocupação a sério: ficha, loja e sem resposta', async ({ page, w }) => {
    w.ocupacao = { 'arco-triplo-real': { [FESTA]: 3 } };
    await semear(page, { carrinho: [] });
    await page.goto(`${ORIGEM}/loja/arco-triplo-real/`);
    prova(await esperar(page, () => document.querySelector('[data-disponibilidade]')?.textContent.startsWith('Esgotado nesse dia')), `a ficha com a ocupação do servidor (${await texto(page, '[data-disponibilidade]')})`);
    prova(await page.isDisabled('[data-botao-juntar]'), 'esgotado: não se reserva');
    prova(contar(w, '/ocupacao') === 1, `GET /ocupacao uma vez (${contar(w, '/ocupacao')})`);
    await semTransbordo(page, '/loja/arco-triplo-real/');
    await page.goto(`${ORIGEM}/loja/`);
    prova(await esperar(page, () => document.querySelector('[data-produto="arco-triplo-real"] [data-disponibilidade]')?.textContent === 'Esgotado' || document.querySelector('[data-produto="arco-triplo-real"]')?.hidden), 'a loja com a ocupação do servidor');
    w.ocupacaoFalha = true;
    await page.goto(`${ORIGEM}/loja/arco-triplo-real/`);
    prova(await esperar(page, () => document.querySelector('[data-disponibilidade]')?.textContent === 'Confirmamos se está livre quando pagar.'), `sem a ocupação, não bloqueia (${await texto(page, '[data-disponibilidade]')})`);
    prova(!(await page.isDisabled('[data-botao-juntar]')), 'sem a ocupação, reserva-se na mesma');
  }],

  ['Personalizado: a ficha, o carrinho, o finalizar (os extras no POST /checkout), a /pagar/ e a /obrigado/', async ({ page, w, captura, medirCls }) => {
    await semear(page, { carrinho: [], festa: null });
    await page.goto(`${ORIGEM}/loja/enfeite-meu-primeiro-natal/`);
    prova(await page.evaluate(() => !document.querySelector('input[name="modo"][value="aluguer"]') && !document.querySelector('[data-abrir-calendario]')), 'um personalizado: sem aluguer nem data da festa');
    prova(await page.evaluate(() => !document.querySelector('[data-ver-3d], [data-vista="3d"], [data-visor]') && /\/assets\/fotos\/enfeite-meu-primeiro-natal-/.test(document.querySelector('.galeria__imagem')?.getAttribute('src') || '')), 'só a fotografia dela: sem 3D');
    prova((await texto(page, 'label[for="texto-nome"]')).startsWith('O nome') && (await texto(page, 'label[for="extra-ano"]')) === 'O ano', 'os rótulos dos dois campos');
    const linhaEnvio = await texto(page, '.ficha__linhas li');
    prova(linhaEnvio === 'Levantamento grátis em Esposende, ou envio pela transportadora. Preços', `a linha do envio, sem preço inventado (${linhaEnvio})`);
    // o ano é obrigatório e só de algarismos
    await page.fill('#texto-nome', 'Amália');
    await page.fill('#extra-ano', '');
    await page.click('[data-botao-juntar]');
    prova(await esperar(page, () => document.querySelector('[data-erro]')?.textContent === 'Escreva o ano que quer na peça.' && document.activeElement?.id === 'extra-ano'), `o ano em falta (${await texto(page, '[data-erro]')})`);
    await page.fill('#extra-ano', '2O25');
    await page.click('[data-botao-juntar]');
    prova(await esperar(page, () => document.querySelector('[data-erro]')?.textContent === 'Escreva o ano só com algarismos.'), `o ano com uma letra (${await texto(page, '[data-erro]')})`);
    await page.fill('#extra-ano', '2025');
    await page.click('[data-botao-juntar]');
    prova(await esperar(page, () => JSON.parse(localStorage.getItem('er:carrinho') || '[]').length === 1), 'juntou-se ao carrinho');
    const carrinho = await page.evaluate(() => JSON.parse(localStorage.getItem('er:carrinho')));
    prova(isDeepStrictEqual(carrinho, [PERS]), `a linha do carrinho com o ano nos extras (${JSON.stringify(carrinho)})`);
    await page.goto(`${ORIGEM}/carrinho/`);
    prova(await esperar(page, () => document.querySelector('[data-carrinho-pagina] .linha__opcoes')?.textContent === 'O nome «Amália» · O ano «2025»'), `o carrinho mostra o que vai escrito (${await texto(page, '[data-carrinho-pagina] .linha__opcoes')})`);
    prova(/\/assets\/fotos\/enfeite-meu-primeiro-natal-/.test(await page.getAttribute('[data-carrinho-pagina] .linha__imagem img', 'src')), 'o carrinho com a fotografia');
    prova((await texto(page, '[data-carrinho-pagina] .totais__nota')) === 'O envio escolhe-se no passo seguinte. Levantar em Esposende é grátis.', 'a nota do envio, sem o código postal');
    await semTransbordo(page, '/carrinho/ (personalizado)');
    await page.goto(`${ORIGEM}/finalizar/`);
    prova(await esperar(page, () => /^Pagar \d/.test(document.querySelector('[data-pagar]')?.textContent || '')), 'o finalizar ficou pronto');
    const opcoes = await page.evaluate(() => [...document.querySelectorAll('input[name="entrega"]')].filter((i) => !i.closest('label').hidden).map((i) => i.value));
    prova(isDeepStrictEqual(opcoes, ['levantamento', 'transportadora']), `só personalizados, com o correio desligado: levantar ou a transportadora (${opcoes})`);
    prova(await page.isHidden('[data-so-aluguer]'), 'sem a data da festa');
    prova((await texto(page, '[data-resumo-finalizar] .mini-linha small')) === 'Compra · O nome «Amália» · O ano «2025»', `o resumo mostra o que vai escrito (${await texto(page, '[data-resumo-finalizar] .mini-linha small')})`);
    await page.fill('#email', 'ana@gmail.com');
    await page.fill('#nome', 'Ana Silva');
    await page.fill('#telemovel', '912345678');
    await page.check('input[name="entrega"][value="transportadora"]');
    await page.fill('#morada', 'Rua do Sol, 3');
    await page.fill('#codigo-postal', '1000-001');
    await page.fill('#localidade', 'Lisboa');
    await page.check('input[name="metodo"][value="mbway"]');
    await page.fill('#telemovel-mbway', '912 345 678');
    await page.check('[data-termos]');
    const r = calcular([PERS], { produtosPorId: cat.porId, entregas: cat.entregas, cupoes: cat.cupoes, entrega: { modo: 'transportadora' }, hoje: HOJE });
    prova(r.total === 28 && (await texto(page, '[data-pagar]')) === 'Pagar 28,00 €', `9 € e a transportadora (${await texto(page, '[data-pagar]')})`);
    await semTransbordo(page, '/finalizar/ (personalizado)');
    w.estado = 'pers-mbway';
    await page.click('[data-pagar]');
    await page.waitForURL(`**/pagar/?e=${E}&c=${C}`, { timeout: 10000 });
    conferirCorpo(ultimo(w, '/checkout').corpo, {
      itens: [PERS_CORPO], festa: null, nomeFesta: null,
      entrega: { escolha: 'transportadora', morada: 'Rua do Sol, 3', codigoPostal: '1000-001', localidade: 'Lisboa', janela: null },
      cliente: { nome: 'Ana Silva', email: 'ana@gmail.com', telefone: '912345678', nif: null },
      notas: null, cupao: null, pagamento: 'total', metodo: 'MBWAY', telemovel: '912345678', termos: true, total_cents: 2800, agora_cents: 2800,
    }, 'personalizado');
    prova(await esperarTitulo(page, 'Aceite o pagamento no MB WAY'), `à espera do MB WAY (${await h1(page)})`);
    prova(await esperar(page, () => !document.querySelector('[data-pagar-personalizacao]').hidden), 'a /pagar/ mostra o que vai escrito');
    const escrito = await page.evaluate(() => [...document.querySelectorAll('[data-pagar-personalizacao] li')].map((li) => [li.querySelector('strong').textContent, li.querySelector('span').textContent]));
    prova(isDeepStrictEqual(escrito, [['Enfeite Meu Primeiro Natal', 'O nome «Amália» · O ano «2025»']]), `o que vai escrito, na /pagar/ (${JSON.stringify(escrito)})`);
    await captura('pagar-personalizado');
    await semTransbordo(page, '/pagar/ (personalizado)');
    w.estado = 'pers-paga';
    prova(await esperarTitulo(page, 'Está tudo pago', 5000), `pago (${await h1(page)})`);
    prova(await page.isVisible('[data-pagar-personalizacao]'), 'pago: o que vai escrito continua à vista');
    await medirCls('/pagar/ personalizado → paga');
    await page.click('[data-pagar-seguir]');
    await page.waitForURL(`**/obrigado/?e=${E}&c=${C}`);
    prova(await esperarTitulo(page, 'Obrigado, Ana!'), `a /obrigado/ (${await h1(page)})`);
    prova((await texto(page, '.mini-linha small')) === 'Compra · O nome «Amália» · O ano «2025»', `a /obrigado/ mostra o que vai escrito (${await texto(page, '.mini-linha small')})`);
    prova(!(await page.$('.festa-datas')) && (await texto(page, '.passos-lista')).includes('As peças compradas começam a ser feitas'), 'sem datas de festa; as peças fazem-se por encomenda');
    await captura('obrigado-personalizado', '[data-obrigado]');
    await semTransbordo(page, '/obrigado/ (personalizado)');
  }],

  ['Personalizado por correio (o preço no catálogo): a opção, a morada, o total, o POST /checkout; sai com uma peça de festa', async ({ page, ctx, w }) => {
    const comCorreio = structuredClone(cat);
    delete comCorreio.porId;
    comCorreio.entregas.envioCorreio = { nome: 'Envio por correio', preco: 4.5, gratisAcima: 60 };
    await ctx.route(/\/assets\/catalogo\.json/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(comCorreio) }));
    await semear(page, { carrinho: [PERS], festa: null });
    await page.goto(`${ORIGEM}/finalizar/`);
    prova(await esperar(page, () => /^Pagar \d/.test(document.querySelector('[data-pagar]')?.textContent || '')), 'o finalizar ficou pronto');
    const visiveis = () => page.evaluate(() => [...document.querySelectorAll('input[name="entrega"]')].filter((i) => !i.closest('label').hidden).map((i) => i.value));
    prova(isDeepStrictEqual(await visiveis(), ['levantamento', 'correio', 'transportadora']), `o correio entre o levantamento e a transportadora (${await visiveis()})`);
    const opcao = await junto(page, 'label[data-so-correio]');
    prova(opcao === sem('Envio por correio Para os personalizados. Grátis a partir de 60 €. 4,50 €'), `a opção do correio (${opcao})`);
    await page.check('input[name="entrega"][value="correio"]');
    prova(await page.isVisible('#morada') && await page.isHidden('[data-janelas]'), 'o correio pede a morada, sem a hora de entrega');
    await page.fill('#email', 'ana@gmail.com');
    await page.fill('#nome', 'Ana Silva');
    await page.fill('#telemovel', '912345678');
    await page.fill('#morada', 'Rua do Sol, 3');
    await page.fill('#codigo-postal', '1000-001');
    await page.fill('#localidade', 'Lisboa');
    prova(await esperar(page, () => document.querySelector('[data-pagar]').textContent === 'Pagar 13,50 €'), `9 € e o correio (${await texto(page, '[data-pagar]')})`);
    prova((await junto(page, '[data-resumo-finalizar] .totais > div:nth-child(2)')) === sem('Envio por correio 4,50 €'), `o correio no resumo (${await texto(page, '[data-resumo-finalizar] .totais > div:nth-child(2)')})`);
    await semTransbordo(page, '/finalizar/ (correio)');
    // entra uma peça de festa (outro separador): o correio sai, a escolha volta ao levantamento, a entrega volta
    const mudarCarrinho = (lista) => page.evaluate((l) => { localStorage.setItem('er:carrinho', JSON.stringify(l)); dispatchEvent(new StorageEvent('storage', { key: 'er:carrinho' })); }, lista);
    await mudarCarrinho([PERS, { id: 'boleira', modo: 'compra', cor: 'branco', tamanho: null, texto: null, digito: null, qtd: 1 }]);
    prova(await esperar(page, () => document.querySelector('label[data-so-correio]').hidden && document.querySelector('input[name="entrega"]:checked')?.value === 'levantamento'), `com uma peça de festa, o correio sai e volta o levantamento (${await visiveis()})`);
    prova(isDeepStrictEqual(await visiveis(), ['levantamento', 'entrega', 'montagem', 'transportadora']), `e a entrega volta (${await visiveis()})`);
    await mudarCarrinho([PERS]);
    prova(await esperar(page, () => !document.querySelector('label[data-so-correio]').hidden), 'só personalizados outra vez: o correio volta');
    await page.check('input[name="entrega"][value="correio"]');
    await page.check('input[name="metodo"][value="multibanco"]');
    await page.check('[data-termos]');
    w.estado = 'pers-mbway';
    await page.click('[data-pagar]');
    await page.waitForURL(`**/pagar/?e=${E}&c=${C}`, { timeout: 10000 });
    conferirCorpo(ultimo(w, '/checkout').corpo, {
      itens: [PERS_CORPO], festa: null, nomeFesta: null,
      entrega: { escolha: 'correio', morada: 'Rua do Sol, 3', codigoPostal: '1000-001', localidade: 'Lisboa', janela: null },
      cliente: { nome: 'Ana Silva', email: 'ana@gmail.com', telefone: '912345678', nif: null },
      notas: null, cupao: null, pagamento: 'total', metodo: 'MB', telemovel: null, termos: true, total_cents: 1350, agora_cents: 1350,
    }, 'correio');
  }],

  ['A procura nas duas linhas, o carrinho vazio e a /loja/personalizados/ de antes', async ({ page, cfg }) => {
    await semear(page, { carrinho: [], festa: null });
    // as outras duas fichas: a casinha (a frase, feita à medida) e o balão (nada para escrever: os 14 dias da lei)
    await page.goto(`${ORIGEM}/loja/casinha-com-flores/`);
    prova((await texto(page, 'label[for="texto-nome"]')) === 'A frase (até 40 letras)' && (await texto(page, '.ficha__linhas li:last-child')) === 'Feito à medida, por isso não tem devolução. Garantia de 3 anos.', 'a casinha: a frase, feita à medida');
    await page.goto(`${ORIGEM}/loja/balao-chegamos-ao-mundo/`);
    prova(await page.evaluate(() => !document.querySelector('[data-texto], [data-extra], [data-ver-3d], [data-vista="3d"]')), 'o balão: nada para escrever, e sem 3D');
    prova((await texto(page, '.ficha__linhas li:last-child')) === 'Tem 14 dias para desistir da compra. Garantia de 3 anos.', `sem nada feito à medida, os 14 dias para desistir (${await texto(page, '.ficha__linhas li:last-child')})`);
    await semTransbordo(page, '/loja/balao-chegamos-ao-mundo/');
    await page.goto(`${ORIGEM}/carrinho/`);
    prova(await esperar(page, () => document.querySelector('[data-carrinho-pagina] .carrinho__vazio')), 'o carrinho vazio');
    const vazio = await page.evaluate(() => ({ texto: document.querySelector('[data-carrinho-pagina] .carrinho__vazio').textContent, ligacoes: [...document.querySelectorAll('[data-carrinho-pagina] .carrinho__vazio a')].map((a) => a.getAttribute('href')) }));
    prova(vazio.texto.includes('Escolha peças para a festa ou um presente personalizado.') && !/data da festa/.test(vazio.texto) && isDeepStrictEqual(vazio.ligacoes, ['/loja/', '/personalizados/']), `o carrinho vazio, sem presumir uma festa, com as duas lojas (${JSON.stringify(vazio)})`);
    await semTransbordo(page, '/carrinho/ (vazio)');
    // a procura do cabeçalho (a lupa no telemóvel): «Ver todos os resultados» vai à /procurar/, nas duas linhas
    const campo = cfg.largura >= 1200 ? '#procura-topo' : '#procura-folha';
    if (cfg.largura < 1200) await page.click('.topo__lupa');
    await page.fill(campo, 'nome');
    const todos = page.locator(`form:has(${campo}) .procura__todos`);
    await todos.waitFor({ timeout: 5000 });
    prova((await todos.getAttribute('href')) === '/procurar/?q=nome', `«Ver todos os resultados» (${await todos.getAttribute('href')})`);
    await todos.click();
    await page.waitForURL('**/procurar/?q=nome');
    prova(await esperar(page, () => document.querySelector('[data-contagem]')?.textContent === '2 peças com «nome»'), `a contagem (${await texto(page, '[data-contagem]')})`);
    const achadas = await page.evaluate(() => [...document.querySelectorAll('[data-grelha] .cartao:not([hidden])')].map((c) => [c.dataset.produto, c.querySelector('.cartao__info').textContent]));
    prova(isDeepStrictEqual(achadas.map(([id]) => id).sort(), ['enfeite-meu-primeiro-natal', 'nome-personalizado']), `as duas linhas: o Nome em MDF das Festas e o enfeite dos Personalizados (${achadas.map(([id]) => id)})`);
    prova(achadas.filter(([id]) => id !== 'nome-personalizado').every(([, info]) => /^Feito em \d+ dias úteis$/.test(info)), `os personalizados com o prazo (${achadas.map(([, i]) => i)})`);
    prova(await page.isHidden('[data-vazia]') && (await page.inputValue(campo)) === 'nome', 'sem o «nada», e a procura com o que se escreveu');
    await semTransbordo(page, '/procurar/?q=nome');
    await page.goto(`${ORIGEM}/procurar/?q=xyzw`);
    prova(await esperar(page, () => !document.querySelector('[data-vazia]').hidden && document.querySelector('[data-procura-nada]').textContent.startsWith('Nada com «xyzw».')), 'nada: diz-se, com as duas lojas');
    // o endereço de antes da categoria leva aos Personalizados, com a ocasião
    await page.goto(`${ORIGEM}/loja/personalizados/#tema=natal`);
    await page.waitForURL(`${ORIGEM}/personalizados/#tema=natal`, { timeout: 5000 });
    prova(await esperar(page, () => document.querySelector('[data-tema="natal"]')?.getAttribute('aria-pressed') === 'true'), 'a /loja/personalizados/ de antes reencaminha, com o #tema');
  }],

  ['A pré-visualização de sempre (pagamentos desligados)', async ({ page, w }) => {
    await semear(page);
    await page.goto(`${ORIGEM}/loja/arco-triplo-real/`);
    prova(await esperar(page, () => /^(Livre|Esgotado)/.test(document.querySelector('[data-disponibilidade]')?.textContent || '')), 'a ficha com a ocupação de exemplo, logo');
    await page.goto(`${ORIGEM}/finalizar/`);
    await preencher(page);
    await page.click('[data-pagar]');
    prova(await esperar(page, () => document.querySelector('dialog.janela[open] h2')?.textContent === 'Pré-visualização'), 'o «Pagar» abre a janela da pré-visualização');
    await page.click('dialog.janela [data-sim]');
    await page.waitForURL(/\/obrigado\/#ER-\d{4}-\d{4}$/, { timeout: 8000 });
    prova(await esperarTitulo(page, 'Obrigado, Ana!'), 'a /obrigado/ de pré-visualização');
    prova(w.pedidos.length === 0, `nada vai ao Worker (${w.pedidos.map((p) => p.caminho)})`);
    await semTransbordo(page, '/obrigado/ (pré-visualização)');
  }, { pasta: 'pre' }],
];

for (const motor of MOTORES) {
  servidores[`${motor}:online`] = await servir({ motor, pasta: '.cache/pagamentos', gpu: false });
  servidores[`${motor}:pre`] = await servir({ motor, pasta: '.cache/pagamentos-pre', gpu: false });
  for (const largura of LARGURAS) {
    for (const [nome, fn, opcoes] of CENARIOS) {
      if (SO && !nome.toLowerCase().includes(SO.toLowerCase())) continue;
      // os cenários dos Personalizados precisam de pelo menos um no conteúdo, com fotografia (desde 1 dez 2026 só entram
      // os artigos da dona, com as fotografias dela): sem nenhum, saltam e diz-se porquê
      if (!HA_PERSONALIZADOS && /personaliz/i.test(nome)) { if (motor === MOTORES[0] && largura === LARGURAS[0]) console.log(`salta  · ${nome} (o conteúdo ainda não tem personalizados com fotografia)`); continue; }
      const antes = falhas;
      await cenario(nome, { motor, largura }, fn, opcoes);
      console.log(`${falhas === antes ? 'ok  ' : 'MAL '} ${motor} ${largura} · ${nome}`);
    }
  }
  await servidores[`${motor}:online`].browser.close();
  await servidores[`${motor}:pre`].browser.close();
}
if (cls.length) console.log(`CLS da /pagar/ (Chromium): ${cls.map(([s, v]) => `${s} ${v.toFixed(4)}`).join(' · ')}`);
console.log(`${provas - falhas}/${provas} provas dos pagamentos; capturas em ${CAPTURAS}`);
process.exitCode = falhas ? 1 : 0;
