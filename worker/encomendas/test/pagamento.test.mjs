/* O PAGAMENTO NO SITE PELA IFTHENPAY, POR PARTES (docs/ENCOMENDAS.md, §4, §5, §7 e §8): o /checkout por
   método, a página (GET /encomenda e POST /pagar, com o resto), o callback, a varredura, os pagamentos a
   mais, e os lembretes do resto. Sem rede: a ifthenpay é a de faz-de-conta (test/ajuda.mjs, ifthenpayFalsa),
   que responde com a forma das respostas de lá e recusa um pedido mal feito. */
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../index.js';
import { ULTIMA_PERGUNTA, varrer, lembrar, fimDaReferencia, expirar, pedidoMbwayDaParte } from '../pagamento.js';
import { alterarEncomenda } from '../encomenda.js';
import { chaveDoIndice } from '../clientes.js';
import { MAX_PEDIDOS } from '../prazos.js';
import {
  catalogoBase, envIfthenpay, redeFalsa, ifthenpayFalsa, pedir, pedidoValido, moradaValida, online, festaLonge, proximo,
  SABADO, hoje, somar, SITE, CHAVES, DONO, bearer, reservasGravadas, emailFalso,
} from './ajuda.mjs';

let rede;
beforeEach(() => { ULTIMA_PERGUNTA.clear(); });
afterEach(() => { if (rede) rede.repor(); rede = null; });
const comecar = async (o) => { const x = await online(o); rede = x.rede; x.env.EMAIL.enviados.length = 0; x.rede.chamadas.length = 0; return x; };
const emails = (x) => x.env.EMAIL.enviados;
// o ctx guarda o que fica a correr depois da resposta (o waitUntil), e o teste espera por isso
async function callback(env, q) {
  const esperas = [];
  const r = await worker.fetch(new Request(`https://encomendas.encantoreal.test/ifthenpay/callback?${new URLSearchParams(q)}`), env, { waitUntil(p) { esperas.push(p); } });
  await Promise.all(esperas);
  return r;
}
const ver = (x) => pedir(worker, x.env, 'GET', `/encomenda?e=${x.numero}&c=${x.chave}`);
const pagarDeNovo = (x, corpo) => pedir(worker, x.env, 'POST', '/pagar', { corpo: { e: x.numero, c: x.chave, ...corpo } });
const mudarParte = (x, l, fn) => alterarEncomenda(x.env, x.numero, (e) => { fn(e.partes[l]); return {}; });
const RESTO_LONGE = () => proximo(SABADO, 14);   // o resto até um dia a mais de 7 dias de hoje

// ---------------------------------------------------------------- o /checkout por método

test('MB WAY: a encomenda fica «pendente», o pedido vai com o id da parte, o valor e o telemóvel, e o browser segue para /pagar/ (sem email ainda)', async () => {
  const x = await online({ metodo: 'MBWAY' });
  rede = x.rede;
  assert.deepEqual([x.resposta.parte, x.resposta.metodo, x.resposta.sai], ['T', 'MBWAY', false]);
  assert.equal(x.resposta.proxima, `${SITE}/pagar/?e=${x.numero}&c=${x.chave}`);
  const [pedido] = rede.ifthenpay().filter((c) => c.caminho === '/spg/payment/mbway');
  assert.equal(pedido.json.orderId, x.pid('T'));
  assert.equal(pedido.json.amount, '45.00');
  const enc = await x.ler();
  assert.equal(enc.estado, 'pendente');
  assert.equal(enc.partes.T.metodo, 'MBWAY');
  assert.match(enc.partes.T.mbway.requestId, /^MBW/);
  assert.equal(enc.partes.T.pedidos.length, 1);
  assert.equal(emails(x).length, 0, 'o MB WAY paga-se ali: o email é o do pagamento (ou o de não se concluir)');
});

test('Multibanco: a referência fica na parte, o email «Falta pagar» leva-a, o prazo cobre a validade — e com a festa a 3 dias a referência vale até ao dia seguinte', async () => {
  const x = await online({ metodo: 'MB', sobre: { festa: somar(hoje(), 3) } });
  rede = x.rede;
  const enc = await x.ler();
  const mb = enc.partes.T.multibanco;
  assert.equal(mb.entidade, '12345');
  assert.match(mb.referencia, /^\d{9}$/);
  assert.equal(mb.expira, somar(hoje(), 1), 'nunca para lá do dia antes de levantar');
  const [pedido] = rede.ifthenpay().filter((c) => c.caminho === '/multibanco/reference/init');
  assert.equal(pedido.json.expiryDays, 1);
  assert.equal(pedido.json.orderId, x.pid('T'));
  assert.ok(Date.parse(enc.partes.T.prazo) >= fimDaReferencia(mb.expira, mb.pedido_em) - 1000);
  const [email] = emails(x);
  assert.equal(email.to, 'ana@exemplo.pt');
  assert.match(email.subject, /^Falta pagar: referência Multibanco — ER-/);
  assert.match(email.text, /Entidade: 12345/);
  assert.match(email.text, new RegExp(`Referência: ${mb.referencia.replace(/(\d{3})(?=\d)/g, '$1 ')}`));
  assert.match(email.text, new RegExp(`Valor: ${(enc.total_cents / 100).toFixed(2).replace('.', ',')} €`));
  assert.match(email.text, /Válida até: \d+ de \w+ de \d{4}/);
  assert.match(email.text, /As peças ficam guardadas até lá\./);
  assert.equal(enc.avisos['multibanco:T'].cliente, 'enviado');
  rede.repor();
  // com a festa longe, os 2 dias
  const y = await online({ metodo: 'MB' });
  rede = y.rede;
  assert.equal(rede.ifthenpay().find((c) => c.caminho === '/multibanco/reference/init').json.expiryDays, 2);
});

test('cartão: o browser sai para o formulário da ifthenpay, que volta a /pagar/ (ok, erro, cancelado)', async () => {
  const x = await online({ metodo: 'CCARD' });
  rede = x.rede;
  assert.equal(x.resposta.sai, true);
  assert.match(x.resposta.proxima, /^https:\/\/ifthenpay\.test\/cartao\/CC/);
  const [pedido] = rede.ifthenpay().filter((c) => c.caminho.startsWith('/creditcard/init/'));
  assert.equal(pedido.caminho, `/creditcard/init/${CHAVES.CCARD}`);
  const base = `${SITE}/pagar/?e=${x.numero}&c=${x.chave}`;
  assert.deepEqual([pedido.json.successUrl, pedido.json.errorUrl, pedido.json.cancelUrl], [`${base}&cartao=ok`, `${base}&cartao=erro`, `${base}&cartao=cancelado`]);
  assert.equal(pedido.json.language, 'pt');
  assert.equal(pedido.json.orderId, x.pid('T'));
});

// ---------------------------------------------------------------- a página

test('GET /encomenda: a vista do contrato — sem email, telefone, morada nem requestId —, as partes e o «a_pagar»; sem a chave, 404', async () => {
  const x = await comecar({ metodo: 'MB', sobre: { pagamento: 'sinal', entrega: moradaValida() } });
  const r = await pedir(worker, x.env, 'GET', `/encomenda?e=${x.numero}&c=${x.chave}`, { cabecalhos: { Origin: 'https://encantoreal.pt' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://encantoreal.pt');
  const enc = await x.ler();
  const festa = enc.festa.data;
  const s = r.json.partes[0];
  assert.deepEqual({ ...r.json, partes: undefined }, {
    encomenda: x.numero, estado: 'pendente', criada_em: enc.criada_em,
    festa: { data: festa, levantar: somar(festa, -1), devolver: somar(festa, 2), nome: 'Aniversário da Rita' },
    entrega: 'entrega',
    linhas: [{ id: 'arco-triplo-real', cor_id: 'branco', nome: 'Arco Triplo Real', modo: 'aluguer', qtd: 1, cor: 'Branco', tamanho: null, digito: null, texto: null, total_cents: 4500 }],
    subtotal_cents: 4500, desconto_cents: 0, motivo_desconto: null, cupao: null, envio_cents: 1500, caucao_cents: 4000, total_cents: 6000,
    partes: undefined,
    a_pagar: { parte: 'S', cents: 2250, ate: null },
    cliente: { nome: 'Ana' },
  });
  assert.deepEqual({ ...s, pagamento: { ...s.pagamento, prazo: 'p' } }, { parte: 'S', cents: 2250, paga: false, pagamento: { metodo: 'MB', prazo: 'p', pode_pedir: true, multibanco: { entidade: '12345', referencia: enc.partes.S.multibanco.referencia, expira: enc.partes.S.multibanco.expira } } });
  assert.deepEqual(r.json.partes[1], { parte: 'R', cents: 3750, paga: false, ate: somar(festa, -7), pagamento: null });
  for (const proibido of ['ana@exemplo.pt', '912345678', '123456789', 'Rua das Flores', x.chave, 'MBR', 'requestId']) assert.equal(r.texto.includes(proibido), false, `não pode levar ${proibido}`);
  for (const mau of [`/encomenda?e=${x.numero}&c=${'A'.repeat(20)}`, `/encomenda?e=${x.numero}`, `/encomenda?e=ER-20261108-ZZZZZZ&c=${x.chave}`, `/encomenda?e=${x.numero.toLowerCase()}&c=${x.chave}`, '/encomenda?e=order:x&c=y']) {
    const m = await pedir(worker, x.env, 'GET', mau);
    assert.equal(m.status, 404, mau);
    assert.deepEqual(m.json, { erro: 'Encomenda não encontrada.' });
  }
  assert.equal((await pedir(worker, x.env, 'GET', '/encomenda')).status, 400);
});

test('o caminho inteiro do sinal: o MB WAY aceite na app deixa-a «reservada» (os emails da reserva, com a ligação para pagar o resto); o resto por Multibanco; pago, «paga» e tudo pago', async () => {
  const x = await comecar({ metodo: 'MBWAY', sobre: { pagamento: 'sinal', entrega: moradaValida(), festa: RESTO_LONGE() } });
  let enc = await x.ler();
  const ate = enc.partes.R.ate;
  // aceite na app; a lista de pagamentos ainda vazia: a página vê-o pelo estado do pedido
  x.ifp.mbway.set(enc.partes.S.mbway.requestId, '000');
  let r = await ver(x);
  assert.equal(r.json.estado, 'reservada');
  assert.deepEqual(r.json.a_pagar, { parte: 'R', cents: 3750, ate });
  assert.deepEqual(r.json.partes.map((p) => [p.parte, p.paga]), [['S', true], ['R', false]]);
  assert.equal(r.json.partes[0].pagamento.metodo_pago, 'MBWAY');
  enc = await x.ler();
  assert.deepEqual(enc.historico.map((h) => h.estado), ['pendente', 'reservada']);
  assert.equal(enc.historico.at(-1).nota, 'Sinal pago por MB WAY');
  assert.equal(reservasGravadas(x.env)[x.numero].segura_ate, null, 'as peças firmaram-se');
  const indice = JSON.parse(await x.env.ORDERS.get(await chaveDoIndice('ana@exemplo.pt')));
  assert.deepEqual(indice, { pagas: 1, cupoes: [], encomendas: [x.numero] }, 'a primeira parte paga conta no índice do cliente');
  const [aoCliente, aoDono] = [emails(x).find((m) => m.to === 'ana@exemplo.pt'), emails(x).find((m) => m.to === DONO)];
  assert.equal(aoCliente.subject, `Reserva confirmada — ${x.numero}`);
  assert.match(aoCliente.text, /Recebemos o sinal de 22,50 €\. As peças estão reservadas para a sua festa\./);
  assert.match(aoCliente.text, /Falta pagar 37,50 € até \d+ de \w+ de \d{4}\./);
  assert.match(aoCliente.text, new RegExp(`Pagar o resto: ${SITE.replace(/\./g, '\\.')}/pagar/\\?e=${x.numero}&c=${x.chave}`));
  assert.match(aoDono.subject, new RegExp(`^Nova reserva ${x.numero} \\(sinal pago\\) — 22,50 € de 60,00 €$`));
  assert.equal(aoDono.replyTo, 'ana@exemplo.pt');
  assert.equal(aoCliente.replyTo, DONO);
  assert.deepEqual(aoCliente.from, { email: 'encomendas@encantoreal.pt', name: 'Encanto Real' });
  x.env.EMAIL.enviados.length = 0;
  // o resto: só a R se pode pedir agora
  r = await pagarDeNovo(x, { parte: 'S', metodo: 'MB' });
  assert.equal(r.status, 409);
  assert.equal(r.json.a_pagar, 'R');
  r = await pagarDeNovo(x, { parte: 'R', metodo: 'MB' });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.sai, false);
  assert.equal(r.json.pagamento.metodo, 'MB');
  const init = rede.ifthenpay().filter((c) => c.caminho === '/multibanco/reference/init').at(-1);
  assert.equal(init.json.orderId, x.pid('R'));
  assert.equal(init.json.amount, '37.50');
  assert.equal(init.json.expiryDays, 2);
  assert.match(emails(x)[0].text, /Para pagar o resto, use a referência Multibanco abaixo até/);
  // pago na ifthenpay: o callback confirma a R
  x.ifp.pagar(x.pid('R'), { metodo: 'MB', cents: 3750 });
  x.env.EMAIL.enviados.length = 0;
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('R'), amount: '37.50' })).status, 200);
  enc = await x.ler();
  assert.equal(enc.estado, 'paga');
  assert.equal(enc.historico.at(-1).nota, 'Resto pago por Multibanco');
  assert.equal(enc.partes.R.metodo_pago, 'MB');
  assert.equal(enc.partes.R.pago_cents, 3750);
  assert.deepEqual(emails(x).map((m) => [m.to, m.subject]).sort(), [[DONO, `Resto pago ${x.numero} — 37,50 €`], ['ana@exemplo.pt', `Pagamento recebido: está tudo pago — ${x.numero}`]].sort());
  r = await ver(x);
  assert.equal(r.json.a_pagar, null);
  assert.equal(JSON.parse(await x.env.ORDERS.get(await chaveDoIndice('ana@exemplo.pt'))).pagas, 1, 'o resto não conta outra encomenda');
  assert.equal(x.env.ORDERS.dados.get(`order:${x.numero}`).metadata.falta_cents, 0);
});

test('/pagar: só a parte do «a_pagar»; a referência que vale é a mesma; no máximo MAX_PEDIDOS pedidos (409); fora do prazo 409; a chave errada 404; o modo desligado 503', async () => {
  const x = await comecar({ metodo: 'MB' });
  const ref = (await x.ler()).partes.T.multibanco.referencia;
  let r = await pagarDeNovo(x, { parte: 'R', metodo: 'MB' });
  assert.equal(r.status, 409, 'uma parte que não está por pagar');
  r = await pagarDeNovo(x, { parte: 'T', metodo: 'MB' });
  assert.equal(r.status, 200);
  assert.equal((await x.ler()).partes.T.multibanco.referencia, ref, 'uma segunda referência podia ser paga também');
  assert.equal(r.json.pagamento.multibanco.referencia, ref);
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/multibanco/reference/init').length, 0);
  for (let i = 0; i < MAX_PEDIDOS - 1; i++) {
    r = await pagarDeNovo(x, { parte: 'T', metodo: 'CCARD' });
    assert.equal(r.status, 200, `${i}: ${r.texto}`);
    assert.equal(r.json.sai, true);
  }
  r = await pagarDeNovo(x, { parte: 'T', metodo: 'CCARD' });
  assert.equal(r.status, 409);
  assert.match(r.json.erro, /muitas vezes/);
  await mudarParte(x, 'T', (p) => { p.prazo = new Date(Date.now() - 1000).toISOString(); p.pedidos = p.pedidos.slice(0, 1); });
  r = await pagarDeNovo(x, { parte: 'T', metodo: 'CCARD' });
  assert.equal(r.status, 409);
  assert.match(r.json.erro, /prazo/);
  r = await pedir(worker, x.env, 'POST', '/pagar', { corpo: { e: x.numero, c: 'A'.repeat(20), parte: 'T', metodo: 'MB' } });
  assert.equal(r.status, 404);
  r = await pagarDeNovo(x, { parte: 'T', metodo: 'PAYPAL' });
  assert.equal(r.status, 400);
  assert.equal(r.json.campo, 'metodo');
  const semPagamentos = catalogoBase();
  delete semPagamentos.pagamentos;
  rede.repor();
  rede = redeFalsa({ catalogo: semPagamentos, ifthenpay: x.ifp });
  r = await pagarDeNovo(x, { parte: 'T', metodo: 'MB' });
  assert.deepEqual([r.status, r.json.erro], [503, 'Os pagamentos no site ainda não estão ligados.']);
});

test('o resto por Multibanco no último dia vale só esse dia (expiryDays 0); passado o «ate», a referência recusa-se e o MB WAY continua', async () => {
  const x = await comecar({ metodo: 'MBWAY', sobre: { pagamento: 'sinal' } });
  x.ifp.mbway.set((await x.ler()).partes.S.mbway.requestId, '000');
  assert.equal((await ver(x)).json.estado, 'reservada');
  await mudarParte(x, 'R', (p) => { p.ate = hoje(); });
  let r = await pagarDeNovo(x, { parte: 'R', metodo: 'MB' });
  assert.equal(r.status, 200, r.texto);
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/multibanco/reference/init').at(-1).json.expiryDays, 0);
  assert.equal((await x.ler()).partes.R.multibanco.expira, hoje());
  await mudarParte(x, 'R', (p) => { p.ate = somar(hoje(), -1); delete p.multibanco; });
  r = await pagarDeNovo(x, { parte: 'R', metodo: 'MB' });
  assert.equal(r.status, 409);
  assert.deepEqual(r.json, { erro: 'Já não há tempo para pagar por Multibanco. Escolha MB WAY ou cartão.', campo: 'metodo' });
  r = await pagarDeNovo(x, { parte: 'R', metodo: 'MBWAY', telemovel: '936 000 111' });
  assert.equal(r.status, 200, r.texto);
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/spg/payment/mbway').at(-1).json.mobileNumber, '351#936000111');
});

test('a página, MB WAY recusado na app: grava-se, a página mostra-o, e pede-se outro na mesma parte; um ainda à espera não deixa sair outro', async () => {
  const x = await comecar({ metodo: 'MBWAY' });
  const enc = await x.ler();
  let r = await pagarDeNovo(x, { parte: 'T', metodo: 'MBWAY' });
  assert.equal(r.status, 409);
  assert.match(r.json.erro, /ainda está na app MB WAY/);
  x.ifp.mbway.set(enc.partes.T.mbway.requestId, '020');
  r = await ver(x);
  assert.equal(r.json.partes[0].pagamento.mbway.estado, 'recusado');
  assert.equal((await x.ler()).partes.T.mbway.estado, 'recusado', 'gravado (uma vez)');
  r = await pagarDeNovo(x, { parte: 'T', metodo: 'MBWAY' });
  assert.equal(r.status, 200, r.texto);
  const depois = await x.ler();
  assert.notEqual(depois.partes.T.mbway.requestId, enc.partes.T.mbway.requestId);
  assert.equal(depois.partes.T.mbway.estado, undefined);
  assert.equal(depois.partes.T.pedidos.length, 2);
});

test('a ifthenpay não cria o pagamento: a encomenda fica à espera, a página diz qual falhou, e outro método resolve na mesma parte', async () => {
  const ifp = ifthenpayFalsa();
  ifp.falhar.criar = { MBWAY: true };
  const x = await comecar({ metodo: 'MBWAY', rede: { ifthenpay: ifp } });
  assert.equal(x.resposta.proxima, `${SITE}/pagar/?e=${x.numero}&c=${x.chave}`);
  let enc = await x.ler();
  assert.equal(enc.estado, 'pendente');
  assert.equal(enc.partes.T.pedidos[0].erro, 'ifthenpay 503');
  let r = await ver(x);
  assert.equal(r.json.partes[0].pagamento.ultimo_falhou, 'MBWAY');
  assert.equal(r.json.partes[0].pagamento.pode_pedir, true);
  r = await pagarDeNovo(x, { parte: 'T', metodo: 'MBWAY' });
  assert.equal(r.status, 502);
  assert.match(r.json.erro, /Não conseguimos enviar o pedido MB WAY/);
  r = await pagarDeNovo(x, { parte: 'T', metodo: 'MB' });
  assert.equal(r.status, 200, r.texto);
  enc = await x.ler();
  assert.equal(enc.partes.T.metodo, 'MB');
  assert.equal(enc.partes.T.pedidos.length, 3);
  assert.match(emails(x)[0].subject, /Falta pagar/);
  r = await ver(x);
  assert.equal(r.json.partes[0].pagamento.multibanco.entidade, '12345');
  assert.equal('ultimo_falhou' in r.json.partes[0].pagamento, false);
  assert.ok(Date.parse(reservasGravadas(x.env)[x.numero].segura_ate) > Date.parse(enc.partes.T.multibanco.expira), 'a referência alargou o prazo das peças');
});

// ---------------------------------------------------------------- o callback

test('o callback: uma chave errada 403; o valor do endereço não conta (409 até a ifthenpay confirmar); a parte sai do id; confirmado, uma vez', async () => {
  const x = await comecar({ metodo: 'MB', sobre: { pagamento: 'sinal', entrega: moradaValida() } });
  assert.equal((await callback(x.env, { key: 'errada', orderId: x.pid('S'), amount: '22.50' })).status, 403);
  assert.equal((await callback(x.env, { key: '[ANTI_PHISHING_KEY]', orderId: x.pid('S') })).status, 403);
  assert.equal((await callback(envIfthenpay({ IFTHENPAY_ANTIPHISHING_KEY: '' }), { key: '', orderId: x.pid('S') })).status, 403, 'sem a chave no Worker, nem a vazia passa');
  let r = await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('S'), amount: '22.50', requestId: '[REQUEST_ID]' });
  assert.equal(r.status, 409, 'o callback é uma campainha: quem decide é a leitura');
  assert.equal((await x.ler()).estado, 'pendente');
  // pago a menos (1 € com o mesmo id): não conta
  x.ifp.pagar(x.pid('S'), { metodo: 'MBWAY', cents: 100 });
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('S') })).status, 409);
  x.ifp.pagos.delete(x.pid('S'));
  // pago o valor da OUTRA parte com o id do resto: a R não está à espera (nunca pedida) e não muda nada
  x.ifp.pagar(x.pid('R'), { metodo: 'MB', cents: 3750 });
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('R') })).status, 200);
  assert.equal((await x.ler()).estado, 'pendente', 'um pagamento do resto antes do sinal não confirma a reserva');
  assert.match((await x.ler()).historico.at(-1).nota, /para o resto com a encomenda «pendente»/);
  x.ifp.pagar(x.pid('S'), { metodo: 'MB', cents: 2250 });
  x.env.EMAIL.enviados.length = 0;
  r = await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('S').toLowerCase(), amount: '22.50' });
  assert.equal(r.status, 200);
  const enc = await x.ler();
  assert.equal(enc.estado, 'reservada');
  assert.equal(enc.partes.S.metodo_pago, 'MB');
  assert.match(enc.partes.S.referencia_pago, /^\d{9}$/);
  assert.deepEqual(emails(x).map((m) => m.to).sort(), ['ana@exemplo.pt', DONO]);
  // as 13 repetições deles: nada se repete
  x.env.EMAIL.enviados.length = 0;
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('S') })).status, 200);
  assert.equal(emails(x).length, 0);
});

test('o callback sem identificador (o modelo registado não serve o método): a chave conferiu, corre a varredura e responde 200; um id de outra loja, 200', async () => {
  const x = await comecar({ metodo: 'MB' });
  x.ifp.pagar(x.pid('T'), { metodo: 'MB', cents: 4500 });
  const r = await callback(x.env, { key: CHAVES.ANTI, orderId: '[ORDER_ID]', id: '[ID]' });
  assert.equal(r.status, 200);
  assert.equal((await x.ler()).estado, 'paga', 'a varredura encontrou-a pela lista');
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: 'LF261111ABCDEF' })).status, 200, 'um id que não é desta loja: 200 (repetir não ajuda)');
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: 'ER261111ZZZZZZT' })).status, 200, 'uma encomenda que não existe');
});

test('o callback com o email do dono em baixo: 500 (a ifthenpay repete), e a repetição manda só o que falhou', async () => {
  const EMAIL = emailFalso();
  let emBaixo = true;
  EMAIL.falhar = (m) => emBaixo && m.to === DONO;
  const x = await comecar({ metodo: 'MB', env: { EMAIL } });
  x.ifp.pagar(x.pid('T'), { metodo: 'MB', cents: 4500 });
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('T') })).status, 500);
  let enc = await x.ler();
  assert.equal(enc.estado, 'paga', 'o dinheiro entrou: o estado grava-se antes dos emails');
  assert.deepEqual([enc.avisos.confirmada.cliente, enc.avisos.confirmada.dono], ['enviado', 'falhou']);
  emBaixo = false;
  EMAIL.enviados.length = 0;
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('T') })).status, 200);
  assert.deepEqual(EMAIL.enviados.map((m) => m.to), [DONO], 'o cliente não recebe a segunda confirmação');
  enc = await x.ler();
  assert.deepEqual([enc.avisos.confirmada.cliente, enc.avisos.confirmada.dono], ['enviado', 'enviado']);
});

test('o callback do MB WAY antes da lista: pergunta o estado DESTE pedido (200 e paga); um requestId que não é desta parte não conta', async () => {
  const x = await comecar({ metodo: 'MBWAY' });
  const enc = await x.ler();
  x.ifp.mbway.set('pedido-de-outra-loja', '000');
  let r = await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('T'), requestId: 'pedido-de-outra-loja' });
  assert.equal(r.status, 409, 'só se pergunta pelos pedidos desta parte');
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/spg/payment/mbway/status').length, 0);
  r = await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('T'), requestId: enc.partes.T.mbway.requestId });
  assert.equal(r.status, 409, 'ainda à espera na app');
  x.ifp.mbway.set(enc.partes.T.mbway.requestId, '000');
  r = await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('T'), requestId: enc.partes.T.mbway.requestId });
  assert.equal(r.status, 200);
  assert.equal((await x.ler()).estado, 'paga');
  assert.equal(emails(x).length, 2);
  assert.equal(pedidoMbwayDaParte((await x.ler()).partes.T, 'pedido-de-outra-loja'), false);
});

test('a página, o travão: a ifthenpay é perguntada no máximo a cada 1,5 s (MB WAY) e 15 s (os outros), por encomenda', async () => {
  const x = await comecar({ metodo: 'MB' });
  await ver(x); await ver(x); await ver(x);
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/v2/payments/read').length, 1);
  const y = await comecar({ metodo: 'MBWAY' });
  await ver(y); await ver(y);
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/spg/payment/mbway/status').length, 1);
});

test('/pagar com a parte já paga (o MB WAY aceite à última hora): não pede outro, diz o estado de agora', async () => {
  const x = await comecar({ metodo: 'MBWAY', sobre: { pagamento: 'sinal' } });
  x.ifp.mbway.set((await x.ler()).partes.S.mbway.requestId, '000');
  const r = await pagarDeNovo(x, { parte: 'S', metodo: 'MBWAY' });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.estado, 'reservada');
  assert.equal(r.json.pagamento.metodo_pago, 'MBWAY');
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/spg/payment/mbway').length, 0);
});

// ---------------------------------------------------------------- a varredura

test('a varredura: confirma o Multibanco que ninguém está a ver; passado o prazo, «expirou» com o email (uma vez) e as peças soltas', async () => {
  const cat = catalogoBase();
  rede = redeFalsa({ catalogo: cat });
  const env = envIfthenpay();
  const a = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido({ metodo: 'MB' }) });
  const b = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido({ metodo: 'MBWAY', cliente: { nome: 'Rui Costa', email: 'rui@exemplo.pt', telefone: '936000111' } }) });
  assert.equal(b.status, 200, b.texto);
  const pidA = `ER${a.json.encomenda.slice(5, 11)}${a.json.encomenda.slice(12)}T`;
  rede.ifp.pagar(pidA, { metodo: 'MB', cents: 4500 });
  env.EMAIL.enviados.length = 0;
  let r = await varrer(env);
  assert.deepEqual({ ...r }, { candidatas: 2, visitadas: 2, pagas: 1, expiradas: 0, falhas: 0 });
  const ler = async (n) => JSON.parse(await env.ORDERS.get(`order:${n}`));
  assert.equal((await ler(a.json.encomenda)).estado, 'paga');
  assert.equal((await ler(b.json.encomenda)).estado, 'pendente', 'dentro do prazo, espera');
  env.EMAIL.enviados.length = 0;
  r = await varrer(env, Date.now() + 61 * 60000);
  assert.deepEqual({ ...r }, { candidatas: 1, visitadas: 1, pagas: 0, expiradas: 1, falhas: 0 }, 'a paga já não é candidata');
  const exp = await ler(b.json.encomenda);
  assert.equal(exp.estado, 'expirou');
  assert.equal(exp.historico.at(-1).nota, 'O prazo para pagar acabou sem pagamento.');
  assert.deepEqual(env.EMAIL.enviados.map((m) => [m.to, m.subject]), [['rui@exemplo.pt', `O pagamento da encomenda ${b.json.encomenda} não se concluiu`]]);
  assert.equal(reservasGravadas(env)[b.json.encomenda].livre, true);
  r = await varrer(env, Date.now() + 2 * 3600000);
  assert.equal(r.candidatas, 0, 'expirada e sem prazo a correr: já não é candidata');
});

test('a varredura: a segunda fonte do Multibanco (a lista) reconhece o que a leitura não vê; com a ifthenpay em baixo não expira; sem backoffice não faz nada', async () => {
  const x = await comecar({ metodo: 'MB' });
  x.ifp.pagar(x.pid('T'), { metodo: 'MB', cents: 4500, soNaLista: true });
  assert.equal((await varrer(x.env)).pagas, 1);
  assert.equal((await x.ler()).estado, 'paga');
  const y = await comecar({ metodo: 'MBWAY' });
  y.ifp.falhar.ler = true;
  const r = await varrer(y.env, Date.now() + 2 * 3600000);
  assert.equal(r.falhas, 1);
  assert.equal(r.expiradas, 0);
  assert.equal((await y.ler()).estado, 'pendente', 'não se sabe se foi pago');
  assert.deepEqual(await varrer(envIfthenpay({ IFTHENPAY_BACKOFFICE_KEY: '' })), { visitadas: 0, motivo: 'sem a chave de backoffice' });
});

test('expirar confere o prazo na encomenda de AGORA: um pedido novo na página (que alarga o prazo) não a deixa expirar', async () => {
  const x = await comecar({ metodo: 'MBWAY' });
  assert.equal((await expirar(x.env, x.numero, { agora: Date.now() })).estado, 'pendente', 'dentro do prazo não expira');
  await mudarParte(x, 'T', (p) => { p.prazo = new Date(Date.now() - 1000).toISOString(); });
  assert.equal((await expirar(x.env, x.numero)).estado, 'expirou');
});

test('dois pagamentos para a mesma parte: fica paga uma vez, e o dono é avisado do que está a mais', async () => {
  const x = await comecar({ metodo: 'MB' });
  x.ifp.pagar(x.pid('T'), { metodo: 'MB', cents: 4500 });
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('T') })).status, 200);
  x.env.EMAIL.enviados.length = 0;
  x.ifp.pagar(x.pid('T'), { metodo: 'MBWAY', cents: 4500 });
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('T') })).status, 200);
  const enc = await x.ler();
  assert.equal(enc.estado, 'paga');
  assert.equal(enc.partes.T.recebido_cents, 9000);
  assert.match(enc.historico.at(-1).nota, /Recebidos 2 pagamentos \(90,00 €\) para o total de 45,00 €: devolva 45,00 €/);
  assert.deepEqual(emails(x).map((m) => m.to), [DONO]);
  assert.match(emails(x)[0].subject, /^Pagamento a mais na encomenda ER-.*: 45,00 €$/);
});

test('anular uma pendente com a referência a valer: fica dito no histórico; se o cliente a pagar, o dono recebe o aviso para devolver', async () => {
  const x = await comecar({ metodo: 'MB' });
  let r = await pedir(worker, x.env, 'POST', `/painel/encomendas/${x.numero}/estado`, { corpo: { estado: 'anulada', por: DONO, avisar: false }, cabecalhos: bearer() });
  assert.equal(r.status, 200, r.texto);
  assert.match(r.json.historico.at(-1).nota, /A referência Multibanco do total continua a valer até \d{2}\/\d{2}\/\d{4} \(a ifthenpay não a deixa anular\)/);
  x.ifp.pagar(x.pid('T'), { metodo: 'MB', cents: 4500 });
  x.env.EMAIL.enviados.length = 0;
  const v = await varrer(x.env);
  assert.equal(v.visitadas, 1, 'a anulada com a referência viva é candidata');
  const enc = await x.ler();
  assert.equal(enc.estado, 'anulada', 'um pagamento fora de tempo não a desanula');
  assert.match(enc.historico.at(-1).nota, /A ifthenpay recebeu 45,00 € \(Multibanco\) para o total com a encomenda «anulada»/);
  assert.deepEqual(emails(x).map((m) => m.to), [DONO]);
  assert.match(emails(x)[0].subject, /Pagamento recebido numa encomenda «anulada»/);
  assert.equal(reservasGravadas(x.env)[x.numero].livre, true, 'as peças continuam soltas');
  r = await varrer(x.env, Date.parse(enc.partes.T.prazo) + 1000);
  assert.equal(r.candidatas, 0, 'passado o fim da referência, deixa de ser candidata');
});

// ---------------------------------------------------------------- os lembretes do resto

test('os lembretes do resto (cron das 8h): ao cliente 3 dias antes do «ate», uma vez; ao dono no dia a seguir, uma vez; nada a quem pagou o sinal já dentro dos 3 dias', async () => {
  const x = await comecar({ metodo: 'MB', sobre: { pagamento: 'sinal', entrega: moradaValida(), festa: RESTO_LONGE() } });
  x.ifp.pagar(x.pid('S'), { metodo: 'MB', cents: 2250 });
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('S') })).status, 200);
  // uma segunda, com o sinal pago já dentro dos 3 dias (a festa a 8 dias: o resto até amanhã)
  const perto = await pedir(worker, x.env, 'POST', '/checkout', { corpo: pedidoValido({ metodo: 'MB', pagamento: 'sinal', festa: somar(hoje(), 8), cliente: { nome: 'Rui Costa', email: 'rui@exemplo.pt', telefone: '936000111' } }) });
  assert.equal(perto.status, 200, perto.texto);
  const pidPerto = `ER${perto.json.encomenda.slice(5, 11)}${perto.json.encomenda.slice(12)}S`;
  x.ifp.pagar(pidPerto, { metodo: 'MB', cents: perto.json.agora_cents });
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: pidPerto })).status, 200);
  const ate = (await x.ler()).partes.R.ate;
  const atePerto = somar(hoje(), 1);
  x.env.EMAIL.enviados.length = 0;
  assert.deepEqual(await lembrar(x.env, hoje()), { lembretes: 0, atrasos: 0, falhas: 0 }, 'o Rui pagou o sinal dentro dos 3 dias: sem lembrete; a Ana ainda tem tempo');
  assert.deepEqual(await lembrar(x.env, somar(atePerto, 1)), { lembretes: 0, atrasos: 1, falhas: 0 }, 'o resto do Rui ficou por pagar');
  assert.match(emails(x)[0].subject, new RegExp(`^O resto da ${perto.json.encomenda} não foi pago`));
  x.env.EMAIL.enviados.length = 0;
  assert.deepEqual(await lembrar(x.env, somar(ate, -4)), { lembretes: 0, atrasos: 0, falhas: 0 }, 'cedo de mais para a Ana; o do Rui já foi');
  assert.deepEqual(await lembrar(x.env, somar(ate, -3)), { lembretes: 1, atrasos: 0, falhas: 0 });
  const [lembrete] = emails(x);
  assert.equal(lembrete.to, 'ana@exemplo.pt');
  assert.match(lembrete.subject, /^Falta pagar o resto até \d+ de \w+ de \d{4} — ER-/);
  assert.match(lembrete.text, /Falta pagar 37,50 € da sua reserva até/);
  assert.match(lembrete.text, new RegExp(`/pagar/\\?e=${x.numero}&c=${x.chave}`));
  assert.equal(x.env.ORDERS.dados.get(`order:${x.numero}`).metadata.l, 'r', 'a marca vai para os metadados');
  assert.deepEqual(await lembrar(x.env, somar(ate, -2)), { lembretes: 0, atrasos: 0, falhas: 0 }, 'uma vez só');
  assert.deepEqual(await lembrar(x.env, ate), { lembretes: 0, atrasos: 0, falhas: 0 });
  x.env.EMAIL.enviados.length = 0;
  assert.deepEqual(await lembrar(x.env, somar(ate, 1)), { lembretes: 0, atrasos: 1, falhas: 0 });
  const [atraso] = emails(x);
  assert.equal(atraso.to, DONO);
  assert.match(atraso.subject, new RegExp(`^O resto da ${x.numero} não foi pago \\(era até \\d+ de \\w+ de \\d{4}\\)$`));
  assert.match(atraso.text, /Nada se anulou: fale com o cliente e decida no painel\./);
  assert.match(atraso.html, /Faltam 37,50 €/);
  assert.equal((await x.ler()).estado, 'reservada', 'nada se anula sozinho');
  assert.equal(x.env.ORDERS.dados.get(`order:${x.numero}`).metadata.l, 'ra');
  assert.deepEqual(await lembrar(x.env, somar(ate, 2)), { lembretes: 0, atrasos: 0, falhas: 0 }, 'uma vez só');
  assert.equal(emails(x).filter((m) => m.to === 'rui@exemplo.pt').length, 0);
});

test('os lembretes: um resto pago na ifthenpay que o callback não trouxe confirma-se antes de avisar (e não se avisa); o cron das 8h despacha os lembretes e o outro a varredura', async () => {
  const x = await comecar({ metodo: 'MB', sobre: { pagamento: 'sinal', entrega: moradaValida(), festa: RESTO_LONGE() } });
  x.ifp.pagar(x.pid('S'), { metodo: 'MB', cents: 2250 });
  assert.equal((await callback(x.env, { key: CHAVES.ANTI, orderId: x.pid('S') })).status, 200);
  assert.equal((await pagarDeNovo(x, { parte: 'R', metodo: 'MB' })).status, 200);
  x.ifp.pagar(x.pid('R'), { metodo: 'MB', cents: 3750 });
  const ate = (await x.ler()).partes.R.ate;
  x.env.EMAIL.enviados.length = 0;
  assert.deepEqual(await lembrar(x.env, somar(ate, -3)), { lembretes: 0, atrasos: 0, falhas: 0 });
  assert.equal((await x.ler()).estado, 'paga');
  assert.deepEqual(emails(x).map((m) => m.subject).sort(), [`Pagamento recebido: está tudo pago — ${x.numero}`, `Resto pago ${x.numero} — 37,50 €`].sort());
  // o scheduled: «0 8 * * *» são os lembretes; o resto, a varredura
  const esperas = [];
  const ctx = { waitUntil(p) { esperas.push(p); } };
  rede.chamadas.length = 0;
  await worker.scheduled({ cron: '0 8 * * *' }, x.env, ctx);
  await Promise.all(esperas);
  assert.equal(rede.ifthenpay().length, 0, 'os lembretes não perguntam nada a quem não está em dia de lembrete');
  const y = await comecar({ metodo: 'MB' });
  esperas.length = 0;
  await worker.scheduled({ cron: '*/10 * * * *' }, y.env, ctx);
  await Promise.all(esperas);
  assert.ok(rede.ifthenpay().some((c) => c.caminho === '/v2/payments/read'), 'a varredura perguntou à ifthenpay');
});
