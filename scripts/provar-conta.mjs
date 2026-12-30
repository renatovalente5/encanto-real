// DOIS TOQUES SEGUIDOS NAS DEFINIÇÕES DA CONTA (30 dez 2026). Num telemóvel estreito, a janela que pergunta põe o botão que
// confirma mesmo por baixo do dedo que a abriu: dois toques seguidos em «Apagar a conta» apagavam-na sem ninguém ler a
// pergunta. A conta está escondida no site (src/build.mjs); a prova constrói-o com ela à vista, cria uma conta inventada
// neste browser, leva o botão que abre à altura de cada botão da janela e de fora dela, e dá dois toques seguidos com o
// dedo à esquerda, ao meio e à direita: a conta fica e a pergunta também. Com a janela já assente, «Cancelar» fecha-a e
// um toque confirma.
//   node src/build.mjs --contas=abertas --saida=.cache/conta && node scripts/provar-conta.mjs [chromium,webkit]
import { servir } from './servir.mjs';

const MOTORES = (process.argv[2] || 'chromium,webkit').split(',');
const ECRAS = [[320, 568], [360, 640], [390, 664]];
const EMAIL = 'ensaio@exemplo.pt';
const BOTOES = [['«Apagar a conta»', '[data-apagar-conta]', 'er:contas'], ['«Terminar a sessão em todos os aparelhos»', '[data-sair-todos]', 'er:sessao']];
const JANELA = 'dialog.janela[open]';
const SEGUIDOS = 400; // ms: com a máquina ocupada os dois toques afastam-se, e esse par repete-se
let falhas = 0; let provas = 0;
const ok = (c, m) => { provas++; if (!c) { falhas++; console.log(`FALHA ${m}`); } return c; };

for (const motor of MOTORES) {
  const { browser, abrir } = await servir({ motor, pasta: '.cache/conta' });
  let porBaixo = 0;
  for (const [largura, altura] of ECRAS) {
    const page = await abrir('/conta/criar/', { largura, altura, movel: true });
    page.setDefaultTimeout(10000);
    // a hora de cada toque fica no sessionStorage: apagar a conta muda de página
    await page.addInitScript(() => addEventListener('click', () => { sessionStorage.toques = `${sessionStorage.toques || ''} ${Date.now()}`; }, true));
    await page.fill('[data-form-criar] [name=nome]', 'Rita Ensaio');
    await page.fill('[data-form-criar] [name=email]', EMAIL);
    await page.fill('[data-form-criar] [name=senha]', 'ensaio1234');
    for (const caixa of await page.locator('[data-form-criar] input[type=checkbox][required]').all()) await caixa.check();
    await Promise.all([page.waitForURL('**/conta/'), page.click('[data-form-criar] [type=submit]')]);
    const conta = await page.evaluate(() => JSON.stringify(localStorage));

    const definicoes = async () => { await page.waitForFunction(() => /Rita/.test(document.querySelector('[data-ola]')?.textContent)); await page.evaluate(() => { document.querySelector('details.definicoes').open = true; }); };
    const repor = async () => { await page.evaluate((c) => { for (const [k, v] of Object.entries(JSON.parse(c))) localStorage.setItem(k, v); }, conta); await page.goto(new URL('/conta/', page.url()).href); await definicoes(); };
    const fechar = async () => { await page.keyboard.press('Escape'); await page.waitForSelector(JANELA, { state: 'detached' }); };
    // o que ficou depois dos toques; se a página mudou entretanto, lê-se na nova
    const ler = async (chave, x, y) => { for (;;) { try { return await page.evaluate(([chave, email, janela, x, y]) => {
      const t = (sessionStorage.toques || '').trim().split(' ').map(Number);
      return { guardada: (localStorage.getItem(chave) || '').includes(email), aberta: !!document.querySelector(janela), confirma: !!document.elementFromPoint(x, y)?.closest('[data-sim]'), entre: t.length > 1 ? t[1] - t[0] : Infinity };
    }, [chave, EMAIL, JANELA, x, y]); } catch { await page.waitForLoadState(); } } };
    await definicoes();

    for (const [nome, botao, chave] of BOTOES) {
      const onde = `${motor} ${largura}×${altura} ${nome}`;
      await page.click(botao);
      const alturas = await page.evaluate((janela) => {
        const d = document.querySelector(janela), meio = (e) => { const c = e.getBoundingClientRect(); return Math.round(c.y + c.height / 2); };
        return [...new Set([meio(d.querySelector('[data-sim]')), meio(d.querySelector('[data-nao]')), Math.round((d.getBoundingClientRect().bottom + innerHeight) / 2)])];
      }, JANELA);
      await fechar();
      for (const y of alturas) for (const parte of [0.05, 0.5, 0.95]) {
        const aqui = `${onde} a ${y} px do topo, dedo a ${parte * 100} %`;
        let par = null;
        for (let vez = 0; vez < 5 && !par; vez++) {
          const x = await page.evaluate(([botao, y, parte]) => {
            const e = document.querySelector(botao), c = e.getBoundingClientRect();
            scrollBy({ top: c.y + c.height / 2 - y, behavior: 'instant' });
            sessionStorage.removeItem('toques');
            const px = c.x + c.width * parte;
            return document.elementFromPoint(px, y)?.closest(botao) ? px : null;
          }, [botao, y, parte]);
          if (!ok(x !== null, `${aqui}: não se chega ao botão`)) break;
          await page.touchscreen.tap(x, y);
          await page.waitForTimeout(120);
          await page.touchscreen.tap(x, y);
          await page.waitForTimeout(120);
          const r = await ler(chave, x, y);
          if (!r.guardada) await repor(); else if (r.aberta) await fechar();
          if (r.entre <= SEGUIDOS) par = r;
        }
        if (!par) { ok(false, `${aqui}: os dois toques saíram sempre afastados`); continue; }
        ok(par.guardada, `${aqui}: dois toques seguidos confirmaram sem ninguém ler a pergunta`);
        if (par.guardada) ok(par.aberta, `${aqui}: a pergunta fechou-se ao segundo toque`);
        if (par.confirma || !par.guardada) porBaixo++;
      }
      // com a janela já assente
      await page.click(botao);
      await page.waitForTimeout(700);
      await page.tap(`${JANELA} [data-nao]`);
      ok(await page.locator(JANELA).count() === 0 && (await ler(chave, 0, 0)).guardada, `${onde}: «Cancelar» fecha a pergunta e não mexe em nada`);
      await page.click(botao);
      await page.waitForTimeout(700);
      await Promise.all([page.waitForURL((u) => !/\/conta\/$/.test(u.pathname)), page.tap(`${JANELA} [data-sim]`)]);
      ok(!(await ler(chave, 0, 0)).guardada, `${onde}: com a pergunta lida, um toque confirma`);
      await repor();
    }
    ok(page.erros.length === 0, `${motor} ${largura}×${altura}: erros na página: ${page.erros.join(' | ')}`);
    await page.context().close();
  }
  // sem isto a prova não provava nada: o botão que confirma tem de estar mesmo por baixo do dedo
  ok(porBaixo >= 8, `${motor}: o botão que confirma só esteve por baixo do dedo ${porBaixo} vezes`);
  await browser.close();
}
console.log(falhas ? `${falhas} falhas em ${provas} provas` : `dois toques seguidos na conta: ${provas} provas certas (${MOTORES.join(' e ')})`);
process.exit(falhas ? 1 : 0);
