// A PROVA DA PAUSA DOS PAGAMENTOS (1 dez 2026): com content/site.json → pagamentos.modo = "pausa" (o interruptor do
// painel), o carrinho e o finalizar mostram o aviso, o «Pagar» fica bloqueado e nada segue — nunca a janela da
// pré-visualização. No Chromium e no WebKit, a 390 e a 1440 px.
//   node src/build.mjs --pagamentos=pausa --saida=.cache/pausa && node scripts/provar-pausa.mjs
import { servir } from './servir.mjs';
const S = new URL('../.cache/', import.meta.url).pathname;
let falhas = 0; const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FALHA'} ${m}`); if (!c) falhas++; };
for (const motor of ['chromium', 'webkit']) {
  const { browser, abrir } = await servir({ motor, pasta: '.cache/pausa' });
  for (const [largura, altura, movel] of [[390, 844, true], [1440, 900, false]]) {
    const page = await abrir('/', { largura, altura, movel });
    const fora = []; page.on('request', (r) => { if (!r.url().startsWith('http://localhost:4321')) fora.push(r.url()); });
    await page.evaluate(() => { localStorage.setItem('er:carrinho', JSON.stringify([{ id: 'boleira', modo: 'compra', cor: 'branco', tamanho: null, texto: null, digito: null, qtd: 1 }])); });
    await page.goto('http://localhost:4321/carrinho/');
    ok(await page.locator('[data-aviso-pausa]').isVisible(), `${motor} ${largura} carrinho: o aviso da pausa à vista`);
    if (motor === 'chromium') await page.screenshot({ path: `${S}/pausa-carrinho-${largura}.png` });
    await page.goto('http://localhost:4321/finalizar/');
    await page.waitForSelector('[data-form-finalizar]');
    await page.waitForTimeout(900);
    const b = page.locator('[data-pagar]');
    ok(await page.locator('[data-aviso-pausa]').isVisible(), `${motor} ${largura} finalizar: o aviso à vista`);
    ok((await b.isDisabled()) && /Pagamentos em pausa/.test(await b.innerText()), `${motor} ${largura} finalizar: «${(await b.innerText()).trim()}» bloqueado`);
    ok((await page.locator('.metodo:not([hidden])').count()) === 0, `${motor} ${largura} finalizar: sem métodos`);
    ok(await page.locator('[data-sem-metodos]').isHidden(), `${motor} ${largura} finalizar: a nota dos métodos não repete o aviso`);
    await page.evaluate(() => document.querySelector('[data-form-finalizar]').requestSubmit());
    await page.waitForTimeout(600);
    ok((await page.locator('dialog[open]').count()) === 0 && page.url().endsWith('/finalizar/'), `${motor} ${largura} finalizar: enviar o formulário não abre a simulação nem sai da página`);
    ok(!(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)), `${motor} ${largura}: sem transbordo`);
    ok(page.erros.length === 0, `${motor} ${largura}: sem erros (${page.erros.join(' | ') || '—'})`);
    if (motor === 'chromium') { await page.locator('[data-aviso-pausa]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${S}/pausa-finalizar-${largura}.png` }); }
    await page.context().close();
  }
  await browser.close();
}
console.log(falhas ? `${falhas} FALHA(S)` : 'tudo certo');
process.exit(falhas ? 1 : 0);
