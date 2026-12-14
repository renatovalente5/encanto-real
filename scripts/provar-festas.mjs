// A PROVA DAS FESTAS AINDA FECHADAS (14 dez 2026; a Elizangela: «Os personalizados… dá pra deixar pra comprar… Só os
// painéis de festas que ainda não consigo», e do aluguer: «Nem a locação»). Com content/site.json →
// pagamentos.festas = "brevemente" só os Personalizados se encomendam. No Chromium e no WebKit, a 390 e a 1440 px:
// - a ficha de uma peça de festa (o arco duplo, que se aluga e compra; o nome em MDF, que só se compra): os preços e as
//   opções ficam, o «Brevemente» à vista, sem data, quantidade, botão nem barra de compra; enviar o formulário (o Enter
//   no nome) não junta nada ao carrinho;
// - o «Monta o teu cenário»: o «Brevemente» no lugar da data e do «Juntar tudo ao carrinho», e nada vai para o carrinho;
// - um personalizado (a casinha): «Comprar» junta-o, o carrinho segue para o finalizar e o «Pagar» fica livre;
// - um carrinho com uma peça de festa ao lado (de antes, ou de «Encomendar outra vez»): o aviso e o «Finalizar
//   encomenda» parado; tirada a peça, segue. No finalizar: o «Pagar» parado, a frase e «Rever o carrinho», e enviar o
//   formulário não chama o Worker.
// O Worker é de faz-de-conta (page.route: /metodos, /ocupacao, /checkout). Em cada página: sem transbordo horizontal e
// sem erros na consola. As capturas do Chromium vão para .cache/festas-*.png.
//   node src/build.mjs --pagamentos=online --festas=brevemente --saida=.cache/festas && node scripts/provar-festas.mjs
import { servir, ORIGEM } from './servir.mjs';

const S = new URL('../.cache/', import.meta.url).pathname;
const API = 'https://encomendas.encantoreal.pt';
const FRASE = 'As peças de festa ainda não se alugam nem compram no site (só os Personalizados). Tire-as do carrinho para continuar.';
const CASINHA = { id: 'casinha-com-flores', modo: 'compra', cor: 'base', tamanho: null, texto: 'Lar doce lar', digito: null, qtd: 1 };
const BOLEIRA = { id: 'boleira', modo: 'aluguer', cor: 'branco', tamanho: null, texto: null, digito: null, qtd: 1 };
let falhas = 0; let provas = 0;
const ok = (c, m) => { provas++; if (!c) { falhas++; console.log(`FALHA ${m}`); } return c; };

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
async function fazerDeWorker(ctx, checkouts) {
  await ctx.route(`${API}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const responder = (status, corpo) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (url.pathname === '/metodos') return responder(200, { modo: 'online', metodos: ['MBWAY', 'MB', 'CCARD'] });
    if (url.pathname === '/ocupacao') return responder(200, { ocupacao: {} });
    if (url.pathname === '/checkout') { checkouts.push(req.postData()); return responder(400, { erro: FRASE, campo: 'itens' }); }
    return responder(404, { erro: 'não existe' });
  });
}
const carrinho = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('er:carrinho') || '[]'));
const semTransbordo = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const motor of ['chromium', 'webkit']) {
  const { browser, abrir } = await servir({ motor, pasta: '.cache/festas' });
  for (const [largura, altura, movel] of [[390, 844, true], [1440, 900, false]]) {
    const onde = `${motor} ${largura}`;
    const page = await abrir('/', { largura, altura, movel });
    const checkouts = [];
    await fazerDeWorker(page.context(), checkouts);
    const fora = []; page.on('request', (r) => { const u = r.url(); if (!u.startsWith(ORIGEM) && !u.startsWith(API) && !u.startsWith('data:') && !u.startsWith('blob:')) fora.push(u); });
    ok(await page.evaluate(() => document.body.dataset.festas === 'brevemente'), `${onde}: o <body> diz «brevemente»`);

    // ------------------------------------------------ a ficha de uma peça de festa que se aluga e compra
    await page.goto(`${ORIGEM}/loja/arco-duplo/`);
    const nota = page.locator('[data-aviso-brevemente]');
    ok(await nota.isVisible(), `${onde} arco: o «Brevemente» à vista`);
    ok(/Vai poder alugar ou comprar esta peça aqui no site\./.test(await nota.innerText()), `${onde} arco: «${(await nota.innerText()).trim()}»`);
    for (const [sel, nome] of [['[data-botao-juntar]', 'o botão'], ['[data-abrir-calendario]', 'a data'], ['[name="qtd"]', 'a quantidade'], ['[data-barra-compra]', 'a barra de compra']]) {
      ok((await page.locator(sel).count()) === 0, `${onde} arco: sem ${nome}`);
    }
    ok(/€/.test(await page.locator('[data-preco="aluguer"]').innerText()) && /€/.test(await page.locator('[data-preco="compra"]').innerText()), `${onde} arco: os dois preços à vista`);
    await page.locator('label.modo', { hasText: 'Comprar' }).click();
    const cor = page.locator('[data-compra] input[name="cor"]');
    if (await cor.count() > 1) await cor.nth(1).check({ force: true });
    await page.evaluate(() => document.querySelector('[data-compra]').requestSubmit());
    await page.waitForTimeout(300);
    ok((await carrinho(page)).length === 0, `${onde} arco: enviar o formulário não junta nada ao carrinho`);
    if (movel) { await page.evaluate(() => scrollBy(0, 2500)); await page.waitForTimeout(400); }
    ok(await semTransbordo(page), `${onde} arco: sem transbordo`);
    if (motor === 'chromium') { await page.evaluate(() => scrollTo(0, 0)); await nota.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${S}/festas-ficha-${largura}.png` }); }

    // ------------------------------------------------ uma peça de festa só de compra, com o nome escrito
    await page.goto(`${ORIGEM}/loja/nome-personalizado/`);
    ok(/Vai poder comprar esta peça aqui no site\./.test(await page.locator('[data-aviso-brevemente]').innerText()), `${onde} nome em MDF: «comprar» (não se aluga)`);
    const texto = page.locator('[data-compra] [data-texto]');
    if (await texto.count()) { await texto.fill('Rita'); await texto.press('Enter'); await page.waitForTimeout(300); }
    ok((await carrinho(page)).length === 0, `${onde} nome em MDF: o Enter no nome não junta nada`);

    // ------------------------------------------------ o «Monta o teu cenário»
    await page.goto(`${ORIGEM}/monta/`);
    ok(await page.locator('[data-monta-form] [data-aviso-brevemente]').isVisible(), `${onde} monta: o «Brevemente» à vista`);
    ok((await page.locator('[data-monta-form] [type="submit"], [data-monta-form] [data-abrir-calendario]').count()) === 0, `${onde} monta: sem a data nem o «Juntar tudo ao carrinho»`);
    await page.evaluate(() => document.querySelector('[data-monta-form]').requestSubmit());
    await page.waitForTimeout(300);
    ok((await carrinho(page)).length === 0, `${onde} monta: nada vai para o carrinho`);
    ok(await semTransbordo(page), `${onde} monta: sem transbordo`);

    // ------------------------------------------------ um personalizado vende-se como sempre
    await page.goto(`${ORIGEM}/loja/casinha-com-flores/`);
    ok((await page.locator('[data-aviso-brevemente]').count()) === 0, `${onde} casinha: sem «Brevemente»`);
    await page.locator('[data-compra] [data-texto]').fill('Lar doce lar');
    await page.locator('[data-compra] [data-botao-juntar]').click();
    await page.waitForTimeout(300);
    const c1 = await carrinho(page);
    ok(c1.length === 1 && c1[0].id === 'casinha-com-flores' && c1[0].modo === 'compra', `${onde} casinha: «Comprar» junta-a ao carrinho (${JSON.stringify(c1.map((x) => x.id))})`);
    await page.goto(`${ORIGEM}/carrinho/`);
    await page.waitForSelector('[data-carrinho-pagina] [data-finalizar]');
    ok((await page.locator('[data-aviso-festas]').count()) === 0, `${onde} carrinho só com a casinha: sem aviso`);
    ok(await page.locator('[data-carrinho-pagina] [data-finalizar]').evaluate((el) => el.tagName === 'A'), `${onde} carrinho só com a casinha: «Finalizar encomenda» segue`);
    await page.goto(`${ORIGEM}/finalizar/`);
    await page.waitForSelector('[data-form-finalizar]');
    await page.waitForTimeout(900);
    ok(!(await page.locator('[data-pagar]').isDisabled()) && /^Pagar/.test((await page.locator('[data-pagar]').innerText()).trim()), `${onde} finalizar só com a casinha: «${(await page.locator('[data-pagar]').innerText()).trim()}» livre`);
    ok(await page.locator('[data-erro-pagar-caixa]').isHidden(), `${onde} finalizar só com a casinha: sem a frase das festas`);

    // ------------------------------------------------ uma peça de festa ao lado (de antes)
    await page.evaluate(([a, b]) => localStorage.setItem('er:carrinho', JSON.stringify([a, b])), [CASINHA, BOLEIRA]);
    await page.goto(`${ORIGEM}/carrinho/`);
    await page.waitForSelector('[data-carrinho-pagina] [data-aviso-festas]');
    ok((await page.locator('[data-carrinho-pagina] [data-aviso-festas]').innerText()).trim() === FRASE, `${onde} carrinho com a boleira: a frase`);
    ok((await page.locator('[data-carrinho-pagina] .carrinho__festa').count()) === 0, `${onde} carrinho com a boleira: sem o «Falta a data da festa»`);
    const fin = page.locator('[data-carrinho-pagina] [data-finalizar]');
    ok((await fin.evaluate((el) => el.tagName)) === 'BUTTON' && await fin.isDisabled(), `${onde} carrinho com a boleira: «Finalizar encomenda» parado`);
    ok(await semTransbordo(page), `${onde} carrinho com a boleira: sem transbordo`);
    if (motor === 'chromium' && movel) await page.screenshot({ path: `${S}/festas-carrinho-${largura}.png` });
    await page.goto(`${ORIGEM}/finalizar/`);
    await page.waitForSelector('[data-form-finalizar]');
    await page.waitForTimeout(900);
    const pagar = page.locator('[data-pagar]');
    ok(await pagar.isDisabled() && (await pagar.innerText()).trim() === 'Só os Personalizados', `${onde} finalizar com a boleira: «${(await pagar.innerText()).trim()}» parado`);
    const caixa = page.locator('[data-erro-pagar-caixa]');
    ok(await caixa.isVisible() && (await caixa.innerText()).includes(FRASE), `${onde} finalizar com a boleira: a frase à vista`);
    ok(/\/carrinho\/$/.test(await caixa.locator('[data-erro-accoes] a').getAttribute('href') || ''), `${onde} finalizar com a boleira: «Rever o carrinho»`);
    await page.evaluate(() => document.querySelector('[data-form-finalizar]').requestSubmit());
    await page.waitForTimeout(600);
    ok(checkouts.length === 0 && (await page.locator('dialog[open]').count()) === 0 && page.url().endsWith('/finalizar/'), `${onde} finalizar com a boleira: enviar não chama o Worker (${checkouts.length}) nem sai da página`);
    ok(await semTransbordo(page), `${onde} finalizar com a boleira: sem transbordo`);
    if (motor === 'chromium' && movel) { await caixa.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${S}/festas-finalizar-${largura}.png` }); }

    // ------------------------------------------------ tirada a boleira noutro separador: o carrinho e o finalizar seguem
    const outra = await page.context().newPage();
    outra.on('pageerror', (e) => page.erros.push(`(outro separador) ${e.message}`));
    await outra.goto(`${ORIGEM}/carrinho/`);
    await outra.waitForSelector('[data-carrinho-pagina] [data-aviso-festas]');
    await outra.locator('[data-carrinho-pagina] .linha', { hasText: 'Boleira' }).locator('[data-tirar]').click();
    await outra.waitForTimeout(400);
    ok((await outra.locator('[data-carrinho-pagina] [data-aviso-festas]').count()) === 0 && (await outra.locator('[data-carrinho-pagina] [data-finalizar]').evaluate((el) => el.tagName)) === 'A', `${onde} carrinho: tirada a boleira, o aviso sai e o «Finalizar» segue`);
    await outra.close();
    await page.waitForTimeout(900);
    ok(!(await pagar.isDisabled()) && /^Pagar/.test((await pagar.innerText()).trim()) && await caixa.isHidden(), `${onde} finalizar: tirada a boleira noutro separador, «${(await pagar.innerText()).trim()}» livre e sem a frase`);

    ok(fora.length === 0, `${onde}: nada foi à internet (${fora.slice(0, 3).join(' | ') || '—'})`);
    ok(page.erros.length === 0, `${onde}: sem erros (${page.erros.join(' | ') || '—'})`);
    await page.context().close();
  }
  await browser.close();
}
console.log(falhas ? `${falhas} FALHA(S) em ${provas}` : `tudo certo: ${provas} provas`);
process.exit(falhas ? 1 : 0);
