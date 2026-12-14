/* AS FESTAS AINDA NÃO (14 dez 2026; a Elizangela: «Os personalizados, as peças pequenas dá pra deixar pra comprar…
   Só os painéis de festas que ainda não consigo», e do aluguer: «Nem a locação»). Com content/site.json →
   pagamentos.festas = "brevemente" só os Personalizados comprados se encomendam: uma peça de festa, alugada ou
   comprada, sozinha ou ao lado de um personalizado, é recusada no /checkout (400, campo «itens», que o finalizar mostra
   com «Rever o carrinho»), sem gravar nem pedir nada à ifthenpay. Sem a marca (ou com outro valor), tudo como antes. */
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../index.js';
import { ULTIMA_PERGUNTA } from '../pagamento.js';
import { FESTAS_BREVEMENTE } from '../catalogo.js';
import { catalogoBase, envIfthenpay, redeFalsa, pedir, pedidoValido, totaisDoSite, moradaValida } from './ajuda.mjs';

let rede;
beforeEach(() => { ULTIMA_PERGUNTA.clear(); });
afterEach(() => { if (rede) rede.repor(); rede = null; });

const ANO = { id: 'ano', rotulo: 'O ano', exemplo: '2026', maxLetras: 4, numerico: true };
/* O catálogo de hoje (como em personalizados.test.mjs: o enfeite com o ano e o correio a 4,50 €), com a marca
   (null: sem a chave). */
function catalogo(festas = 'brevemente') {
  const cat = catalogoBase();
  cat.produtos.find((p) => p.id === 'enfeite-primeiro-natal').personalizavel.extras = [ANO];
  cat.entregas.envioCorreio = { nome: 'Envio por correio', preco: 4.5, gratisAcima: 60 };
  cat.pagamentos = { modo: 'online', ...(festas === null ? {} : { festas }) };
  return cat;
}
const ENFEITE = (sobre = {}) => ({ id: 'enfeite-primeiro-natal', modo: 'compra', cor: 'branco', tamanho: null, texto: 'Amália', digito: null, extras: { ano: '2026' }, qtd: 1, ...sobre });
const BOLEIRA = (modo) => ({ id: 'boleira', modo, cor: 'branco', tamanho: null, texto: null, digito: null, qtd: 1 });
const MORADA = moradaValida({ escolha: 'correio', codigoPostal: '1000-001', localidade: 'Lisboa', janela: null });
const comTotais = (c, cat) => ({ ...c, ...totaisDoSite(c, cat) });
const personalizado = (cat) => comTotais(pedidoValido({ itens: [ENFEITE()], festa: null, nomeFesta: null, entrega: MORADA }), cat);
const encomendas = (env) => [...env.ORDERS.dados.keys()].filter((k) => k.startsWith('order:')).length;

test('festas em «brevemente»: o aluguer, a compra de uma peça de festa e um carrinho misto são recusados, sem gravar nem pedir nada', async () => {
  const cat = catalogo();
  rede = redeFalsa({ catalogo: () => cat });
  const env = envIfthenpay();
  const pedidos = {
    'o aluguer de sempre (o arco, com festa)': pedidoValido(),
    'a boleira comprada': pedidoValido({ itens: [BOLEIRA('compra')], festa: null, nomeFesta: null }),
    'o enfeite ao lado da boleira alugada': pedidoValido({ itens: [ENFEITE(), BOLEIRA('aluguer')] }),
  };
  for (const [nome, c] of Object.entries(pedidos)) {
    const r = await pedir(worker, env, 'POST', '/checkout', { corpo: comTotais(c, cat) });
    assert.equal(r.status, 400, `${nome}: ${r.texto}`);
    assert.deepEqual(r.json, { erro: FESTAS_BREVEMENTE, campo: 'itens' }, nome);
  }
  assert.equal(encomendas(env), 0, 'nada gravado');
  assert.equal(rede.ifthenpay().length, 0, 'nada pedido à ifthenpay');
});

test('festas em «brevemente»: um carrinho só de personalizados comprados segue como sempre', async () => {
  const cat = catalogo();
  rede = redeFalsa({ catalogo: () => cat });
  const env = envIfthenpay();
  const r = await pedir(worker, env, 'POST', '/checkout', { corpo: personalizado(cat) });
  assert.equal(r.status, 200, r.texto);
  assert.equal(encomendas(env), 1);
});

test('uma peça que a loja já não tem diz isso mesmo (não a frase das festas)', async () => {
  const cat = catalogo();
  rede = redeFalsa({ catalogo: () => cat });
  const env = envIfthenpay();
  const c = personalizado(cat);
  const r = await pedir(worker, env, 'POST', '/checkout', { corpo: { ...c, itens: [ENFEITE(), { ...BOLEIRA('compra'), id: 'peca-que-saiu' }] } });
  assert.equal(r.status, 400, r.texto);
  assert.equal(r.json.campo, 'itens');
  assert.notEqual(r.json.erro, FESTAS_BREVEMENTE);
});

test('sem a marca, ou com outro valor, as festas encomendam-se como antes', async () => {
  for (const festas of [null, 'abertas', '']) {
    const cat = catalogo(festas);
    rede = redeFalsa({ catalogo: () => cat });
    const env = envIfthenpay();
    const r = await pedir(worker, env, 'POST', '/checkout', { corpo: comTotais(pedidoValido(), cat) });
    assert.equal(r.status, 200, `festas ${JSON.stringify(festas)}: ${r.texto}`);
    rede.repor(); rede = null;
  }
});
