// O ENSAIO DE PONTA A PONTA DOS PAGAMENTOS (1 dez 2026): o site ↔ o Worker verdadeiro em `wrangler dev` ↔ a
// ifthenpay de faz-de-conta. Nada é imitado no browser (a prova scripts/provar-pagamentos.mjs imita o Worker; esta
// não). Antes, em quatro separadores:
//   node scripts/ifthenpay-de-ensaio.mjs                                     (porta 8797)
//   ../encanto-real-painel/node_modules/.bin/wrangler dev --config worker/encomendas/wrangler.toml --port 8787
//        (com o worker/encomendas/.dev.vars do README do Worker, mais SITE_URL e ALLOWED_ORIGINS = http://localhost:4321)
//   node src/build.mjs --api=http://localhost:8787 --pagamentos=online --saida=.cache/e2e
//   python3 -m http.server 4321 --bind 127.0.0.1 --directory .cache/e2e
// e depois: node scripts/ensaio-ponta-a-ponta.mjs
// O site serve-se de um servidor a sério: uma página servida por interceção do Playwright (scripts/servir.mjs) não tem
// endereço, e o Chromium bloqueia-lhe os pedidos ao localhost (a protecção da rede local) sem chegarem ao Worker.
// O site serve-se de um servidor local a sério (python -m http.server 4321 na pasta .cache/e2e): uma página servida por
// interceção do Playwright não tem endereço e o Chromium bloqueia-lhe os pedidos ao localhost (a rede local).
const pw = await import('/Users/renatovalente/Websites/carimbo/node_modules/playwright/index.mjs');
async function servir({ motor = 'chromium' } = {}) {
  const browser = await pw[motor].launch();
  async function abrir(caminho, { largura = 1440, altura = 900, movel = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width: largura, height: altura }, deviceScaleFactor: 2, isMobile: movel, hasTouch: movel, locale: 'pt-PT', reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    page.erros = [];
    page.on('pageerror', (e) => page.erros.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) page.erros.push(m.text()); });
    await page.goto('http://localhost:4321' + caminho);
    return page;
  }
  return { browser, abrir };
}

const API = 'http://localhost:8787';
const FALSA = 'http://localhost:8797';
const PAINEL = { Authorization: 'Bearer segredo-do-painel-de-teste' };
// Um sábado diferente em cada corrida (o estado do wrangler dev fica de uma corrida para a outra, e o arco só tem 3):
// entre 6 e 46 semanas daqui. Levanta na sexta, devolve na segunda, folga na terça.
const somar = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const hojeIso = new Date().toISOString().slice(0, 10);
const proximoSabado = somar(hojeIso, (6 - new Date(`${hojeIso}T12:00:00Z`).getUTCDay() + 7) % 7);
const FESTA = somar(proximoSabado, 7 * (6 + Math.floor(Math.random() * 41)));
let falhas = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FALHA'} ${msg}`); if (!cond) falhas++; };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const pidDe = (e, parte) => `ER${e.slice(5, 11)}${e.slice(12)}${parte}`;
const pagarNaFalsa = (orderId, metodo, cents, requestId) => fetch(`${FALSA}/_pagar`, { method: 'POST', body: JSON.stringify({ orderId, metodo, cents, ...(requestId ? { requestId } : {}) }) }).then((r) => r.json());
// o último pedido MB WAY à espera (a ifthenpay de faz-de-conta guarda-os por requestId): é esse que o cliente aceita na app
const ultimoMbway = async () => { const e = await fetch(`${FALSA}/_estado`).then((r) => r.json()); return (e.mbway.filter(([, st]) => st === '123').at(-1) || [])[0]; };

const { browser, abrir } = await servir({ motor: 'chromium' });
try {
  /* ------------------------------------------------ 1. aluguer com sinal */
  let page = await abrir('/', { largura: 390, altura: 844, movel: true });
  await page.evaluate((festa) => {
    localStorage.setItem('er:carrinho', JSON.stringify([{ id: 'arco-triplo-real', modo: 'aluguer', cor: 'branco', tamanho: null, texto: null, digito: null, qtd: 1 }]));
    localStorage.setItem('er:festa', JSON.stringify(festa));
  }, FESTA);
  await page.goto('http://localhost:4321/finalizar/');
  await page.waitForSelector('[data-form-finalizar]');
  await page.fill('input[name="email"]', 'ana.ensaio@exemplo.pt');
  await page.fill('input[name="nome"]', 'Ana Ensaio');
  await page.fill('input[name="telemovel"]', '912345678');
  await page.check('input[name="entrega"][value="levantamento"]');
  await page.check('input[name="pagamento"][value="sinal"]');
  await page.check('input[name="metodo"][value="mbway"]');
  await page.fill('input[name="telemovel-mbway"]', '912345678');
  await page.check('[data-termos]');
  await esperar(400);
  const botao = (await page.textContent('[data-pagar]')).trim();
  ok(/22,50/.test(botao), `o botão diz o sinal: «${botao}»`);
  await page.click('[data-pagar]');
  await page.waitForURL(/\/pagar\/\?e=ER-/, { timeout: 15000 });
  const url = new URL(page.url());
  const e = url.searchParams.get('e'), c = url.searchParams.get('c');
  ok(/^ER-\d{8}-[A-Z0-9]{6}$/.test(e), `encomenda criada: ${e}`);
  await page.waitForFunction(() => /MB WAY/i.test(document.body.innerText), null, { timeout: 10000 });
  let enc = await fetch(`${API}/encomenda?e=${e}&c=${c}`, { headers: { Origin: 'http://localhost:4321' } }).then((r) => r.json());
  ok(enc.estado === 'pendente' && enc.partes?.length === 2, `pendente com as partes S e R (${enc.estado}, ${enc.partes?.map((p) => p.parte).join('+')})`);
  ok(enc.caucao_cents === 4000 && enc.total_cents === 4500, `total 45 € sem a caução de 40 € (${enc.total_cents}, caução ${enc.caucao_cents})`);
  // o cliente aceita na app
  await pagarNaFalsa(pidDe(e, 'S'), 'MBWAY', 2250, await ultimoMbway());
  await page.waitForFunction(() => /reserva está feita/i.test(document.body.innerText), null, { timeout: 20000 });
  ok(true, 'a página viu o MB WAY entrar: «A reserva está feita»');
  enc = await fetch(`${API}/encomenda?e=${e}&c=${c}`, { headers: { Origin: 'http://localhost:4321' } }).then((r) => r.json());
  ok(enc.estado === 'reservada' && enc.a_pagar?.parte === 'R' && enc.a_pagar?.cents === 2250 && enc.a_pagar?.ate === somar(FESTA, -7), `reservada; falta o resto 22,50 € até ${somar(FESTA, -7)} (${JSON.stringify(enc.a_pagar)})`);
  // o resto por Multibanco
  await page.locator('input[name="metodo"][value="MB"]').check({ force: true });
  await page.click('button:has-text("Pagar 22,50")');
  await page.waitForFunction(() => /Refer[êe]ncia/.test(document.body.innerText) && /Entidade/.test(document.body.innerText), null, { timeout: 15000 });
  ok(true, 'a referência Multibanco do resto aparece');
  await pagarNaFalsa(pidDe(e, 'R'), 'MB', 2250);
  await page.waitForFunction(() => /tudo pago|está pago|Pagamento recebido/i.test(document.body.innerText), null, { timeout: 60000 });
  enc = await fetch(`${API}/encomenda?e=${e}&c=${c}`, { headers: { Origin: 'http://localhost:4321' } }).then((r) => r.json());
  ok(enc.estado === 'paga' && enc.partes.every((p) => p.paga), `paga, as duas partes pagas (${enc.estado})`);
  ok(page.erros.length === 0, `sem erros na consola (${page.erros.join(' | ') || '—'})`);
  await page.screenshot({ path: '.cache/e2e-aluguer-pago.png', fullPage: false });
  await page.context().close();

  /* ------------------------------------------------ 2. compra por cartão */
  page = await abrir('/', { largura: 1440, altura: 900 });
  await page.evaluate(() => {
    localStorage.setItem('er:carrinho', JSON.stringify([{ id: 'arco-triplo-real', modo: 'compra', cor: 'rosa', tamanho: null, texto: null, digito: null, qtd: 1 }]));
    localStorage.removeItem('er:festa');
  });
  await page.goto('http://localhost:4321/finalizar/');
  await page.waitForSelector('[data-form-finalizar]');
  await page.fill('input[name="email"]', 'rui.ensaio@exemplo.pt');
  await page.fill('input[name="nome"]', 'Rui Ensaio');
  await page.fill('input[name="telemovel"]', '913333333');
  await page.check('input[name="entrega"][value="levantamento"]');
  await page.check('input[name="metodo"][value="cartao"]');
  await page.check('[data-termos]');
  await esperar(400);
  await page.click('[data-pagar]');
  await page.waitForURL(/localhost:8797\/cartao\//, { timeout: 15000 });
  ok(true, 'saiu para a página do cartão (de ensaio)');
  await page.click('text=Pagar');
  await page.waitForURL(/\/pagar\/\?.*cartao=ok/, { timeout: 15000 });
  await page.waitForFunction(() => /pago|Pagamento recebido|confirmad/i.test(document.body.innerText), null, { timeout: 30000 });
  const u2 = new URL(page.url());
  const e2 = u2.searchParams.get('e'), c2 = u2.searchParams.get('c');
  const enc2 = await fetch(`${API}/encomenda?e=${e2}&c=${c2}`, { headers: { Origin: 'http://localhost:4321' } }).then((r) => r.json());
  ok(enc2.estado === 'paga' && enc2.total_cents === 9800, `compra paga por cartão: ${e2}, ${enc2.total_cents} cêntimos`);
  ok(page.erros.length === 0, `sem erros na consola (${page.erros.join(' | ') || '—'})`);
  await page.context().close();

  /* ------------------------------------------------ 3. o Worker: ocupação, painel */
  // um intervalo que nenhuma corrida pediu antes (a ocupação guarda-se 60 s na cache, por intervalo)
  const oc = await fetch(`${API}/ocupacao?de=${somar(FESTA, -2)}&ate=${somar(FESTA, 4)}&r=${Date.now()}`, { headers: { Origin: 'http://localhost:4321' } }).then((r) => r.json());
  ok(JSON.stringify(Object.keys(oc.ocupacao['arco-triplo-real'] || {})) === JSON.stringify([-1, 0, 1, 2, 3].map((n) => somar(FESTA, n))), `o arco preso de sexta a segunda e a folga na terça (${JSON.stringify(oc.ocupacao['arco-triplo-real'])})`);
  // o Cenário Encanto (stock 2) leva o arco: monta-se tantas vezes quantos arcos sobram (a ocupação dele acompanha)
  const arcos = (oc.ocupacao['arco-triplo-real'] || {})[FESTA] || 0;
  ok(((oc.ocupacao['cenario-encanto'] || {})[FESTA] || 0) === Math.max(0, 2 - Math.max(0, 3 - arcos)), `o Cenário Encanto segue os arcos livres (arcos presos ${arcos})`);
  const lista = await fetch(`${API}/painel/encomendas?estado=paga`, { headers: PAINEL }).then((r) => r.json());
  const ids = (lista.encomendas || []).map((x) => x.encomenda);
  ok(ids.includes(e) && ids.includes(e2), `o painel lista as duas (${ids.join(', ')})`);
  const ficha = await fetch(`${API}/painel/encomendas/${e}`, { headers: PAINEL }).then((r) => r.json());
  ok(ficha.cliente?.email === 'ana.ensaio@exemplo.pt' && ficha.historico?.length >= 3, `a ficha tem o cliente e o histórico (${(ficha.historico || []).map((h) => h.estado).join(' → ')})`);
  ok(Object.keys(ficha.avisos || {}).length > 0, `os emails ficaram registados (${Object.keys(ficha.avisos || {}).join(', ')})`);
} catch (e) {
  falhas++;
  console.log('FALHA', e.message.split('\n')[0]);
  for (const ctx of browser.contexts()) for (const pg of ctx.pages()) await pg.screenshot({ path: '.cache/e2e-falha.png', fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}
console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntudo certo');
process.exit(falhas ? 1 : 0);
