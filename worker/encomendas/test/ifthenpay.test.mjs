/* A IFTHENPAY PELA API (ifthenpay.js) e os PRAZOS (prazos.js), sem o Worker à volta: os valores em
   cêntimos com inteiros, os ids de pagamento por parte, o telemóvel do MB WAY, as contas, o callback, o
   conferir, a leitura com o estado dentro do corpo, os três desfechos de um reembolso, a IFTHENPAY_API só no
   localhost, e os dias de uma referência Multibanco presos às datas da festa. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as I from '../ifthenpay.js';
import { diasMultibanco, limiteMultibanco, DIAS_MULTIBANCO, diasEntre, somarDiasISO } from '../prazos.js';
import { catalogoBase, redeFalsa, CHAVES } from './ajuda.mjs';

let rede;
afterEach(() => { if (rede) rede.repor(); rede = null; });

test('valores: cêntimos ↔ «12.34» com inteiros (33.61 não perde o cêntimo); o que não se reconhece é null', () => {
  assert.equal(I.paraValor(6000), '60.00');
  assert.equal(I.paraValor(2250), '22.50');
  assert.equal(I.paraValor(5), '0.05');
  assert.equal(I.paraCentimos('33.61'), 3361);
  assert.equal(I.paraCentimos('33,6'), 3360);
  assert.equal(I.paraCentimos('119'), 11900);
  assert.equal(I.paraCentimos(33.61), 3361);
  assert.equal(I.paraCentimos('[AMOUNT]'), null);
  assert.equal(I.paraCentimos('1e3'), null);
  assert.throws(() => I.paraValor(1.5));
  assert.throws(() => I.paraValor(-1));
});

test('o id do pagamento: ER + AAMMDD + os 6 + a parte (15, o tecto), e volta à encomenda e à parte sem ler nada', () => {
  const s = I.idDePagamento('ER-20261201-K2Q9M7', 'S');
  assert.equal(s, 'ER261201K2Q9M7S', 'o exemplo do contrato');
  assert.equal(s.length, I.ID_MAX);
  assert.equal(I.idDePagamento('ER-20261201-K2Q9M7', 'T'), 'ER261201K2Q9M7T');
  assert.equal(I.idDePagamento('ER-20261201-K2Q9M7', 'R'), 'ER261201K2Q9M7R');
  assert.deepEqual(I.numeroDoPagamento('ER261201K2Q9M7S'), { numero: 'ER-20261201-K2Q9M7', parte: 'S' });
  assert.deepEqual(I.numeroDoPagamento('er261201k2q9m7r'), { numero: 'ER-20261201-K2Q9M7', parte: 'R' });
  assert.equal(I.numeroDoPagamento('ER261201K2Q9M7X'), null, 'uma parte que não existe');
  assert.equal(I.numeroDoPagamento('LF261111ABCDEF'), null, 'um pagamento da LF Mobile não é desta loja');
  assert.equal(I.numeroDoPagamento('[ORDER_ID]'), null);
  assert.throws(() => I.idDePagamento('ER-2026-X', 'T'));
  assert.throws(() => I.idDePagamento('ER-20261201-K2Q9M7', 'Z'));
  assert.throws(() => I.idDePagamento('ER-20261201-K2Q9MO', 'T'), 'sem O (nem 0, 1, I)');
});

test('o telemóvel do MB WAY: «351#9…», idempotente (normalizar a própria saída dá o mesmo), só Portugal', () => {
  for (const t of ['912 345 678', '+351 912345678', '00351912345678', '351912345678', '(91) 234-5678']) assert.equal(I.telemovelMbway(t), '351#912345678', t);
  assert.equal(I.telemovelMbway(I.telemovelMbway('912345678')), '351#912345678', 'idempotente');
  assert.equal(I.telemovelMbway('253123456'), null, 'um fixo não tem MB WAY');
  assert.equal(I.telemovelMbway('+34 612345678'), null);
});

test('as contas: METODO|CHAVE; uma mal escrita recusa-se; sem a chave de backoffice nenhum método se oferece', () => {
  assert.deepEqual(I.chavesPorMetodo({ IFTHENPAY_ACCOUNTS: 'MB|UND-1; MBWAY|RLX-2 ;' }), { MB: 'UND-1', MBWAY: 'RLX-2' });
  assert.throws(() => I.chavesPorMetodo({ IFTHENPAY_ACCOUNTS: 'MB' }), /mal formada/);
  assert.deepEqual(I.metodosLigados({ IFTHENPAY_ACCOUNTS: 'CCARD|C-1;MB|M-1', IFTHENPAY_BACKOFFICE_KEY: 'x' }), ['MB', 'CCARD'], 'pela ordem do site');
  assert.deepEqual(I.metodosLigados({ IFTHENPAY_ACCOUNTS: 'MB|M-1' }), [], 'sem backoffice não se confirma nada');
  assert.deepEqual(I.metodosLigados({ IFTHENPAY_ACCOUNTS: 'MB', IFTHENPAY_BACKOFFICE_KEY: 'x' }), [], 'mal escrita: nenhum (a saúde diz porquê)');
  assert.deepEqual(I.metodosLigados({ IFTHENPAY_ACCOUNTS: 'APPLE|P-1;MB|M-1', IFTHENPAY_BACKOFFICE_KEY: 'x' }), ['MB'], 'só os três da loja (o Apple Pay fica para depois)');
});

test('o callback: os nomes de cada método, os marcadores por substituir deitam-se fora, e duas chaves vazias não são iguais', () => {
  const c = I.lerCallback(new URLSearchParams('key=k&orderId=[ORDER_ID]&id=ER261201K2Q9M7S&amount=22.50&entity=[entity]'));
  assert.equal(c.orderId, 'ER261201K2Q9M7S');
  assert.equal(c.valorTexto, '22.50');
  assert.equal(I.lerCallback(new URLSearchParams('anti_phishing_key=k&order_id=X1')).orderId, 'X1');
  assert.equal(I.lerCallback(new URLSearchParams('key=[ANTI_PHISHING_KEY]')).chave, null);
  assert.equal(I.lerCallback(new URLSearchParams('key=k&requestId=[REQUEST_ID]')).requestId, null);
  assert.equal(I.chaveConfere('', ''), false);
  assert.equal(I.chaveConfere('abc', 'abc'), true);
  assert.equal(I.chaveConfere('abd', 'abc'), false);
  assert.equal(I.chaveConfere('ab', 'abc'), false);
});

test('conferir: um pagamento a menos não conta; dois pagamentos somam-se (o que está a mais devolve-se); as datas da conta a sério', () => {
  assert.deepEqual(I.conferir([{ cents: 100, metodo: 'MB' }], { cents: 2250 }), { pago: false, recebido_cents: 100, n: 1 });
  const v = I.conferir([{ cents: 2250, metodo: 'MBWAY', requestId: 'R1' }, { cents: 2250, metodo: 'MB' }], { cents: 2250 });
  assert.equal(v.pago, true);
  assert.equal(v.metodo, 'MBWAY');
  assert.equal(v.recebido_cents, 4500);
  assert.equal(v.n, 2);
  assert.equal(I.dataISO('24-09-2026'), '2026-09-24', 'a forma da conta a sério');
  assert.equal(I.dataISO('2026-09-24'), '2026-09-24');
  assert.equal(I.dataISO(''), null);
});

test('a leitura dos pagamentos: uma chave de backoffice errada chega como 200 com status 403 dentro — rebenta, não diz «por pagar»', async () => {
  rede = redeFalsa({ catalogo: catalogoBase() });
  await assert.rejects(I.lerPagamento({ IFTHENPAY_BACKOFFICE_KEY: 'errada' }, { orderId: 'ER261201K2Q9M7T' }), (e) => e.ifthenpay && Number(e.estado) === 403);
  rede.ifp.pagar('ER261201K2Q9M7T', { metodo: 'MB', cents: 1234 });
  rede.ifp.pagar('ER261201K2Q9M7S', { metodo: 'MB', cents: 999 });
  const lista = await I.lerPagamento({ IFTHENPAY_BACKOFFICE_KEY: CHAVES.BO }, { orderId: 'ER261201K2Q9M7T' });
  assert.deepEqual(lista.map((p) => [p.cents, p.metodo]), [[1234, 'MB']], 'só o desta parte');
});

test('reembolsar: o Multibanco (e um método desconhecido) não vai à API; Code 0 é recusa; um Code vazio é dúvida, não recusa', async () => {
  rede = redeFalsa({ catalogo: catalogoBase() });
  const env = { IFTHENPAY_BACKOFFICE_KEY: CHAVES.BO };
  await assert.rejects(I.reembolsar(env, { requestId: 'R', cents: 100, metodo: 'MB' }), /transferência/);
  await assert.rejects(I.reembolsar(env, { requestId: 'R', cents: 100, metodo: null }), /transferência/);
  assert.equal(rede.ifthenpay().length, 0);
  assert.equal(String((await I.reembolsar(env, { requestId: 'R', cents: 100, metodo: 'MBWAY' })).Code), '1');
  rede.ifp.falhar.reembolso = 'recusa';
  await assert.rejects(I.reembolsar(env, { requestId: 'R', cents: 100, metodo: 'CCARD' }), (e) => e.recusado && !e.duvida);
  rede.ifp.falhar.reembolso = 'semSaldo';
  await assert.rejects(I.reembolsar(env, { requestId: 'R', cents: 100, metodo: 'CCARD' }), (e) => e.recusado && e.semSaldo);
  rede.ifp.falhar.reembolso = 'duvida';
  await assert.rejects(I.reembolsar(env, { requestId: 'R', cents: 100, metodo: 'CCARD' }), (e) => e.duvida && !e.recusado);
});

test('a referência Multibanco: os dias vão à ifthenpay, e o 0 também (vale só hoje); sem dias não vai nada', async () => {
  rede = redeFalsa({ catalogo: catalogoBase() });
  const env = { IFTHENPAY_ACCOUNTS: `MB|${CHAVES.MB}`, IFTHENPAY_BACKOFFICE_KEY: CHAVES.BO };
  for (const dias of [2, 0, undefined]) await I.criarMultibanco(env, { id: 'ER261201K2Q9M7R', cents: 3750, dias });
  assert.deepEqual(rede.ifthenpay().map((c) => c.json.expiryDays), [2, 0, undefined]);
  const r = await I.criarMultibanco(env, { id: 'ER261201K2Q9M7R', cents: 3750, dias: 1 });
  assert.match(r.expira, /^\d{4}-\d{2}-\d{2}$/, 'DD-MM-AAAA da conta a sério → AAAA-MM-DD');
});

test('IFTHENPAY_API (os ensaios no browser) só leva a ifthenpay para o localhost: outra morada fica a api.ifthenpay.com', async () => {
  const vistos = [];
  const antes = globalThis.fetch;
  globalThis.fetch = async (url) => { vistos.push(new URL(String(url)).origin); return Response.json({ status: 200, payments: [] }); };
  try {
    for (const IFTHENPAY_API of ['http://localhost:8795', 'http://127.0.0.1:9000', 'https://ifthenpay.exemplo.pt', 'http://localhost.exemplo.pt', undefined]) {
      await I.lerPagamento({ IFTHENPAY_BACKOFFICE_KEY: CHAVES.BO, IFTHENPAY_API }, { orderId: 'ER261201ABCDEFT' }).catch(() => {});
    }
  } finally { globalThis.fetch = antes; }
  assert.deepEqual(vistos, ['http://localhost:8795', 'http://127.0.0.1:9000', 'https://api.ifthenpay.com', 'https://api.ifthenpay.com', 'https://api.ifthenpay.com']);
});

test('os dias de uma referência: 2, nunca para lá do dia antes de levantar (1.º pagamento) nem do «ate» (o resto)', () => {
  const hoje = '2026-12-01';
  assert.equal(DIAS_MULTIBANCO, 2);
  // a festa a 3 dias (o mínimo): levanta-se a 3, a referência vale até ao dia seguinte (2)
  assert.equal(limiteMultibanco({ parte: 'T', levantar: '2026-12-03' }), '2026-12-02');
  assert.equal(diasMultibanco({ hoje, parte: 'T', levantar: '2026-12-03' }), 1);
  assert.equal(diasMultibanco({ hoje, parte: 'S', levantar: '2026-12-10' }), 2, 'longe: os 2 dias');
  assert.equal(diasMultibanco({ hoje, parte: 'T' }), 2, 'só compras: sem limite');
  // o resto: nunca para lá do ate
  assert.equal(diasMultibanco({ hoje, parte: 'R', levantar: '2026-12-20', ate: '2026-12-02' }), 1);
  assert.equal(diasMultibanco({ hoje, parte: 'R', ate: '2026-12-01' }), 0, 'no último dia: vale só hoje');
  assert.equal(diasMultibanco({ hoje, parte: 'R', ate: '2026-11-30' }), -1, 'passado o ate: já não há referência');
  assert.equal(diasEntre('2026-12-30', '2027-01-02'), 3);
  assert.equal(somarDiasISO('2026-12-31', 1), '2027-01-01');
});
