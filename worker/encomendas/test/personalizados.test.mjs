/* OS PERSONALIZADOS NO WORKER (docs/PERSONALIZADOS.md, §3): o que o cliente escreve (o campo principal e os campos a
   mais da peça, com o rótulo e o nome da peça na recusa), a `personalizacao` na linha da encomenda, no GET /encomenda e
   nos emails, e o envio por correio (só com o preço do dono e só num carrinho de personalizados comprados; grátis a
   partir de `gratisAcima`), que o painel marca «enviada». O catálogo é a cópia congelada, com o que o conteúdo de hoje
   tem a mais: o ano do enfeite e o preço do correio (que no site ainda está vazio). */
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../index.js';
import { ULTIMA_PERGUNTA } from '../pagamento.js';
import { mensagens } from '../email.js';
import { catalogoBase, envIfthenpay, envFalso, redeFalsa, pedir, pedidoValido, totaisDoSite, moradaValida, DONO, bearer } from './ajuda.mjs';

let rede;
beforeEach(() => { ULTIMA_PERGUNTA.clear(); });
afterEach(() => { if (rede) rede.repor(); rede = null; });

const ANO = { id: 'ano', rotulo: 'O ano', exemplo: '2026', maxLetras: 4, numerico: true };
/* O catálogo de hoje: o enfeite com o ano; o correio a 4,50 €, grátis a partir de 60 € (null: desligado). */
function catalogo({ correio = { nome: 'Envio por correio', preco: 4.5, gratisAcima: 60 } } = {}) {
  const cat = catalogoBase();
  cat.produtos.find((p) => p.id === 'enfeite-primeiro-natal').personalizavel.extras = [ANO];
  cat.entregas.envioCorreio = correio;
  return cat;
}
const comecar = (cat = catalogo()) => { rede = redeFalsa({ catalogo: cat }); return { env: envIfthenpay(), cat }; };
const ENFEITE = (sobre = {}) => ({ id: 'enfeite-primeiro-natal', modo: 'compra', cor: 'branco', tamanho: null, texto: 'Amália', digito: null, extras: { ano: '2026' }, qtd: 1, ...sobre });
const MORADA = moradaValida({ escolha: 'correio', codigoPostal: '1000-001', localidade: 'Lisboa', janela: null });
/* O pedido do site com os totais do catálogo de hoje (o finalizar faz as contas com o MESMO calcular). */
function corpo(cat, sobre = {}) {
  const c = pedidoValido({ itens: [ENFEITE()], festa: null, nomeFesta: null, entrega: MORADA, ...sobre });
  return { ...c, ...totaisDoSite(c, cat) };
}
const checkout = (env, c) => pedir(worker, env, 'POST', '/checkout', { corpo: c });
const lerKV = async (env, id) => JSON.parse(await env.ORDERS.get(`order:${id}`));

test('um personalizado por correio: a personalização na linha (rótulo e valor), o envio a 4,50 €, sem zona nem festa', async () => {
  const { env, cat } = comecar();
  const c = corpo(cat);
  assert.equal(c.total_cents, 900 + 450, 'o enfeite (9 €) e o correio (4,50 €)');
  const r = await checkout(env, c);
  assert.equal(r.status, 200, r.texto);
  const enc = await lerKV(env, r.json.encomenda);
  assert.deepEqual(enc.linhas, [{
    id: 'enfeite-primeiro-natal', nome: 'Enfeite do Primeiro Natal', modo: 'compra', qtd: 1, cor: 'branco', cor_nome: 'Branco',
    tamanho: null, tamanho_nome: null, digito: null, texto: 'Amália',
    personalizacao: [{ rotulo: 'O nome', valor: 'Amália' }, { rotulo: 'O ano', valor: '2026' }],
    unidade_cents: 900, total_cents: 900, caucao_cents: 0, prazo_dias: 5,
  }]);
  assert.deepEqual(enc.entrega, { escolha: 'correio', morada: 'Rua das Flores, 10', codigoPostal: '1000-001', localidade: 'Lisboa' }, 'o correio vai a todo o país: sem zona');
  assert.deepEqual([enc.envio_cents, enc.caucao_cents, enc.total_cents, enc.festa], [450, 0, 1350, null]);
  assert.deepEqual(env.AGENDA.instancias.size, 0, 'só compras: nada na agenda');
  // o que as páginas /pagar/ e /obrigado/ leem
  const v = await pedir(worker, env, 'GET', `/encomenda?e=${r.json.encomenda}&c=${r.json.chave}`);
  assert.equal(v.json.entrega, 'correio');
  assert.deepEqual(v.json.linhas[0].personalizacao, [{ rotulo: 'O nome', valor: 'Amália' }, { rotulo: 'O ano', valor: '2026' }]);
  // grátis a partir de 60 €: sete enfeites (63 €)
  const sete = corpo(cat, { itens: [ENFEITE({ qtd: 7 })] });
  assert.equal(sete.total_cents, 6300);
  const r7 = await checkout(env, sete);
  assert.equal(r7.status, 200, r7.texto);
  assert.equal((await lerKV(env, r7.json.encomenda)).envio_cents, 0);
  // o quadro (só o nome) e o enfeite juntos, por correio: um personalizado de cada
  const dois = corpo(cat, { itens: [ENFEITE(), { id: 'quadro-primeiro-ano', modo: 'compra', cor: 'rosa', texto: 'Leonor', qtd: 1 }] });
  const r2 = await checkout(env, dois);
  assert.equal(r2.status, 200, r2.texto);
  assert.deepEqual((await lerKV(env, r2.json.encomenda)).linhas.map((l) => l.personalizacao), [[{ rotulo: 'O nome', valor: 'Amália' }, { rotulo: 'O ano', valor: '2026' }], [{ rotulo: 'O nome', valor: 'Leonor' }]]);
});

test('o que se escreve: cada campo obrigatório, até ao máximo de letras, os de algarismos só com algarismos, nenhum que a peça não tenha', async () => {
  const { env, cat } = comecar();
  const casos = [
    [{ extras: null }, /^Escreva o ano em «Enfeite do Primeiro Natal»\.$/],
    [{ extras: { ano: '  ' } }, /^Escreva o ano em «Enfeite do Primeiro Natal»\.$/],
    [{ extras: { ano: '20266' } }, /^O ano em «Enfeite do Primeiro Natal» tem mais de 4 letras\.$/],
    [{ extras: { ano: '2O26' } }, /^O ano em «Enfeite do Primeiro Natal» escreve-se só com algarismos\.$/],
    [{ extras: { ano: { x: 1 } } }, /^Escreva o ano em «Enfeite do Primeiro Natal»\.$/],
    [{ extras: { ano: '2026', cor: 'azul' } }, /não tem o campo «cor»/],
    [{ extras: ['2026'] }, /não se reconhece/],
    [{ texto: null }, /^Falta o nome para «Enfeite do Primeiro Natal»\. Junte-a outra vez ao carrinho, a partir da ficha\.$/],
    [{ texto: 'Maria Amália S' }, /^O nome em «Enfeite do Primeiro Natal» tem mais de 12 letras\.$/],
    [{ modo: 'aluguer' }, /não se aluga: só se compra/],
  ];
  for (const [sobre, re] of casos) {
    const c = corpo(cat, { itens: [ENFEITE(sobre)], entrega: { escolha: 'levantamento' } });
    const r = await checkout(env, c);
    assert.equal(r.status, 400, `${JSON.stringify(sobre)}: ${r.texto}`);
    assert.equal(r.json.campo, 'itens', JSON.stringify(sobre));
    assert.match(r.json.erro, re, JSON.stringify(sobre));
  }
  // uma peça sem campos a mais não aceita nenhum (o quadro só tem o nome)
  const quadro = await checkout(env, corpo(cat, { itens: [{ id: 'quadro-primeiro-ano', modo: 'compra', cor: 'rosa', texto: 'Leonor', extras: { ano: '2026' }, qtd: 1 }], entrega: { escolha: 'levantamento' } }));
  assert.deepEqual([quadro.status, quadro.json.campo], [400, 'itens']);
  assert.match(quadro.json.erro, /«Quadro do Primeiro Ano» não tem o campo «ano»/);
  // um personalizado com um aluguer escrito no catálogo continua a não se alugar
  const comAluguer = catalogo();
  comAluguer.produtos.find((p) => p.id === 'enfeite-primeiro-natal').aluguer = { preco: 5, caucao: 0, stock: 3 };
  rede.repor();
  rede = redeFalsa({ catalogo: comAluguer });
  const aluga = await checkout(env, corpo(comAluguer, { itens: [ENFEITE({ modo: 'aluguer' })], entrega: { escolha: 'levantamento' } }));
  assert.equal(aluga.status, 400);
  assert.match(aluga.json.erro, /não se aluga: só se compra/);
  assert.equal(env.ORDERS.escritas, 0, 'nada se gravou');
});

test('o correio só se oferece com o preço do dono e só num carrinho de personalizados comprados', async () => {
  // sem preço (null): desligado
  let { env, cat } = comecar(catalogo({ correio: { nome: 'Envio por correio', preco: null, gratisAcima: null } }));
  let r = await checkout(env, corpo(cat));
  assert.deepEqual([r.status, r.json.campo], [400, 'entrega']);
  assert.match(r.json.erro, /não está disponível/);
  rede.repor();
  // sem a chave (o catálogo de antes): também
  const antigo = catalogoBase();
  ({ env } = comecar(antigo));
  r = await checkout(env, corpo(antigo, { itens: [{ id: 'quadro-primeiro-ano', modo: 'compra', cor: 'rosa', texto: 'Leonor', qtd: 1 }] }));
  assert.deepEqual([r.status, r.json.campo], [400, 'entrega']);
  rede.repor();
  ({ env, cat } = comecar());
  // com uma peça de festa (mesmo uma que aparece nos Personalizados, como o Nome em MDF) ou um aluguer: não
  for (const outra of [{ id: 'boleira', modo: 'compra', cor: 'rosa', qtd: 1 }, { id: 'nome-personalizado', modo: 'compra', cor: 'branco', texto: 'Sofia', qtd: 1 }]) {
    r = await checkout(env, corpo(cat, { itens: [ENFEITE(), outra] }));
    assert.deepEqual([r.status, r.json.campo], [400, 'entrega'], outra.id);
    assert.match(r.json.erro, /só para os personalizados/);
  }
  // a morada, o código postal e a localidade, como na transportadora
  r = await checkout(env, corpo(cat, { entrega: { ...MORADA, morada: '' } }));
  assert.deepEqual([r.status, r.json.campo], [400, 'morada']);
  r = await checkout(env, corpo(cat, { entrega: { ...MORADA, codigoPostal: '1000' } }));
  assert.deepEqual([r.status, r.json.campo], [400, 'codigoPostal']);
  // e os outros caminhos continuam: o levantamento e a transportadora
  for (const entrega of [{ escolha: 'levantamento' }, { ...MORADA, escolha: 'transportadora' }]) {
    r = await checkout(env, corpo(cat, { entrega }));
    assert.equal(r.status, 200, `${entrega.escolha}: ${r.texto}`);
  }
  assert.equal(env.ORDERS.escritas > 0, true);
});

test('os emails mostram o que vai escrito e o envio por correio; o painel marca-a «enviada» e o cliente sabe que seguiu pelo correio', async () => {
  const { env, cat } = comecar();
  const r = await checkout(env, corpo(cat, { metodo: 'MB', telemovel: null }));
  assert.equal(r.status, 200, r.texto);
  const enc = await lerKV(env, r.json.encomenda);
  const m = mensagens(envFalso({ STORE_EMAIL: DONO }), 'confirmada', { ...enc, estado: 'paga' }, { cat, origem: 'ifthenpay' });
  for (const texto of [m.cliente.texto, m.dono.texto]) {
    assert.ok(texto.includes('  1 × Enfeite do Primeiro Natal (Compra · Branco · O nome «Amália» · O ano «2026») — 9,00 €'), texto);
    assert.ok(texto.includes('  Envio por correio: 4,50 €'), texto);
    assert.ok(texto.includes('ENTREGA\n  Envio por correio para Rua das Flores, 10, 1000-001 Lisboa.'), texto);
  }
  assert.match(m.cliente.html, /O nome «Amália» · O ano «2026»/);
  assert.match(m.dono.html, /O nome «Amália» · O ano «2026»/);
  assert.match(m.cliente.texto, /As peças com nome, feitas para si, não têm prazo para desistir da compra\./);
  // o painel: paga → enviada (pelo correio), com o email ao cliente
  const muda = (estado, extra = {}) => pedir(worker, env, 'POST', `/painel/encomendas/${r.json.encomenda}/estado`, { corpo: { estado, por: DONO, ...extra }, cabecalhos: bearer() });
  assert.equal((await muda('paga', { avisar: false })).status, 200);
  env.EMAIL.enviados.length = 0;
  const e = await muda('enviada', { nota: 'CTT RR123456789PT' });
  assert.equal(e.status, 200, e.texto);
  assert.match(env.EMAIL.enviados[0].text, /A sua encomenda seguiu pelo correio para Rua das Flores, 10, 1000-001 Lisboa\. CTT RR123456789PT/);
  assert.equal((await muda('entregue')).status, 200);
});
