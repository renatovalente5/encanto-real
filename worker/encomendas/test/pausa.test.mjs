/* A PAUSA DOS PAGAMENTOS (1 dez 2026, o Renato: «uma opção no Backoffice para desativar e ativar os pagamentos, para o
   caso do cliente ir de férias ou ter alguma coisa em baixo»). O interruptor do painel põe content/site.json →
   pagamentos.modo = "pausa" (e um aviso, se quiser); o site mostra o aviso no carrinho e no finalizar. Aqui, a guarda:
   em pausa não há encomendas novas (503 com o aviso), as que já existem continuam a pagar-se (o resto de uma reserva,
   outro pedido), e o /metodos e a saúde dizem «pausa». */
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../index.js';
import { ULTIMA_PERGUNTA } from '../pagamento.js';
import { catalogoBase, envIfthenpay, redeFalsa, pedir, pedidoValido, online, bearer } from './ajuda.mjs';

let rede;
beforeEach(() => { ULTIMA_PERGUNTA.clear(); });
afterEach(() => { if (rede) rede.repor(); rede = null; });

const PAUSA = 'Os pagamentos no site estão em pausa. Tente daqui a uns dias, ou fale connosco.';

test('em pausa: o /checkout recusa as encomendas novas com o aviso do dono (numa linha), sem gravar nem pedir nada; sem aviso, a frase por omissão', async () => {
  const cat = catalogoBase();
  cat.pagamentos = { modo: 'pausa', aviso: '  Estamos de férias\n  até 2 de janeiro. ' };
  rede = redeFalsa({ catalogo: () => cat });
  const env = envIfthenpay();
  const r = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido() });
  assert.equal(r.status, 503);
  assert.deepEqual(r.json, { erro: 'Estamos de férias até 2 de janeiro.', campo: 'pausa' });
  assert.equal([...env.ORDERS.dados.keys()].filter((k) => k.startsWith('order:')).length, 0, 'nada gravado');
  assert.equal(rede.ifthenpay().length, 0, 'nada pedido à ifthenpay');
  delete cat.pagamentos.aviso;
  const r2 = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido() });
  assert.deepEqual(r2.json, { erro: PAUSA, campo: 'pausa' });
});

test('em pausa: o /metodos diz «pausa», os métodos (para a /pagar/ das que já existem) e o aviso; a saúde do painel diz «pausa»', async () => {
  const cat = catalogoBase();
  cat.pagamentos = { modo: 'pausa', aviso: 'Estamos de férias até 2 de janeiro.' };
  rede = redeFalsa({ catalogo: () => cat });
  const env = envIfthenpay();
  const m = await pedir(worker, env, 'GET', '/metodos');
  assert.deepEqual(m.json, { modo: 'pausa', metodos: ['MBWAY', 'MB', 'CCARD'], aviso: 'Estamos de férias até 2 de janeiro.' });
  const s = await pedir(worker, env, 'GET', '/painel/saude', { cabecalhos: bearer() });
  assert.equal(s.json.modo, 'pausa');
  // e ligados outra vez: «online», sem aviso
  cat.pagamentos = { modo: 'online' };
  const m2 = await pedir(worker, env, 'GET', '/metodos');
  assert.deepEqual(m2.json, { modo: 'online', metodos: ['MBWAY', 'MB', 'CCARD'] });
  // «desligados» (a pré-visualização de antes de abrir) e um modo que não existe: sem métodos
  cat.pagamentos = { modo: 'outro' };
  assert.deepEqual((await pedir(worker, env, 'GET', '/metodos')).json, { modo: 'desligados', metodos: [] });
});

test('em pausa, uma encomenda que já existe paga o que falta: um pedido novo pela /pagar/ (aqui, a referência Multibanco)', async () => {
  const o = await online({ metodo: 'MBWAY' });
  rede = o.rede;
  o.cat.pagamentos = { modo: 'pausa', aviso: 'Estamos de férias até 2 de janeiro.' };
  const r = await pedir(worker, o.env, 'POST', '/pagar', { corpo: { e: o.numero, c: o.chave, parte: o.resposta.parte, metodo: 'MB' } });
  assert.equal(r.status, 200, r.texto);
  assert.ok(r.json.pagamento && r.json.pagamento.multibanco && r.json.pagamento.multibanco.referencia, 'a referência saiu');
  // mas uma encomenda nova, não
  const n = await pedir(worker, o.env, 'POST', '/checkout', { corpo: pedidoValido({ cliente: { nome: 'Rui Teste', email: 'rui@exemplo.pt', telefone: '913333333' } }) });
  assert.equal(n.status, 503);
  assert.equal(n.json.campo, 'pausa');
});
