/* AS CORRIDAS (as encomendas num objecto durável, com versão em cada escrita; o da LF Mobile): o que o KV
   perdia quando dois caminhos escreviam a mesma encomenda — a confirmação do pagamento (o callback, a
   página, a varredura) e o painel —, e o que a leitura atrasada do KV gravava por cima. E o travão dos
   emails das encomendas por pagar, e os metadados da lista em 1 024 bytes. O objecto falso (ajuda.mjs) tem
   o blockConcurrencyWhile em fila, como na Cloudflare. */
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../index.js';
import { MAX_EMAILS_POR_PAGAR } from '../email.js';
import { ULTIMA_PERGUNTA, varrer } from '../pagamento.js';
import { metadadosDe } from '../encomenda.js';
import { catalogoBase, envIfthenpay, redeFalsa, ifthenpayFalsa, pedir, pedidoValido, CHAVES, DONO, bearer, reservasGravadas } from './ajuda.mjs';

let rede;
beforeEach(() => { ULTIMA_PERGUNTA.clear(); });
afterEach(() => { if (rede) rede.repor(); rede = null; });

const pidDe = (id, parte = 'T') => `ER${id.slice(5, 11)}${id.slice(12)}${parte}`;
const callback = async (env, id) => {
  const r = await worker.fetch(new Request(`https://encomendas.encantoreal.test/ifthenpay/callback?key=${CHAVES.ANTI}&orderId=${pidDe(id)}`), env, { waitUntil() {} });
  return { status: r.status, texto: await r.text() };
};
const lerKV = async (env, id) => JSON.parse(await env.ORDERS.get(`order:${id}`));
const mudar = (env, id, estado) => pedir(worker, env, 'POST', `/painel/encomendas/${id}/estado`, { corpo: { estado, avisar: false }, cabecalhos: bearer() });
const anotar = (env, id, texto) => pedir(worker, env, 'POST', `/painel/encomendas/${id}/nota`, { corpo: { texto }, cabecalhos: bearer() });

/* Uma encomenda por pagar por Multibanco (o arco, 45 €), na ifthenpay de faz-de-conta. */
async function pendente({ ifp } = {}) {
  rede = redeFalsa({ catalogo: catalogoBase(), ifthenpay: ifp });
  const env = envIfthenpay();
  const r = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido({ metodo: 'MB' }) });
  assert.equal(r.status, 200, r.texto);
  return { env, id: r.json.encomenda, ler: () => lerKV(env, r.json.encomenda) };
}

test('o pagamento e uma nota do painel ao mesmo tempo: fica paga E com a nota', async () => {
  const { env, id, ler } = await pendente();
  rede.ifp.pagar(pidDe(id), { metodo: 'MB', cents: 4500 });
  const [pago, nota] = await Promise.all([callback(env, id), anotar(env, id, 'A cliente ligou a perguntar a hora.')]);
  assert.equal(pago.status, 200, pago.texto);
  assert.equal(nota.status, 200, nota.texto);
  const enc = await ler();
  assert.equal(enc.estado, 'paga');
  assert.equal(enc.notas_painel.at(-1).texto, 'A cliente ligou a perguntar a hora.');
  assert.ok(enc.avisos.confirmada, 'e os emails do pagamento ficaram marcados');
});

test('uma nota escrita sobre uma leitura ATRASADA (o KV ainda dizia «pendente») não apaga o pagamento', async () => {
  const { env, id, ler } = await pendente();
  const antes = JSON.stringify(await ler());   // a cópia de quando estava pendente
  rede.ifp.pagar(pidDe(id), { metodo: 'MB', cents: 4500 });
  assert.equal((await callback(env, id)).status, 200);
  assert.equal((await ler()).estado, 'paga');
  await env.ORDERS.put(`order:${id}`, antes);   // o KV de outra localização ainda mostra a de antes
  assert.equal((await anotar(env, id, 'Nota escrita longe.')).status, 200);
  const enc = await ler();
  assert.equal(enc.estado, 'paga', 'a nota juntou-se à encomenda de AGORA (a do objecto), não à cópia atrasada');
  assert.equal(enc.partes.T.metodo_pago, 'MB');
  assert.equal(enc.notas_painel.at(-1).texto, 'Nota escrita longe.');
});

test('anular uma pendente enquanto a ifthenpay confirma o pagamento: fica anulada (sem confirmação ao cliente), o dono é avisado para devolver, e as peças ficam soltas', async () => {
  // a anulação chega DEPOIS de a confirmação ter lido a encomenda e ANTES de gravar: de dentro da própria
  // leitura dos pagamentos, como no tempo real
  let env = null; let id = null; let anulada = null;
  const ifp = ifthenpayFalsa();
  const responder = ifp.responder.bind(ifp);
  ifp.responder = async (url, init) => {
    if (url.endsWith('/v2/payments/read') && id && !anulada) anulada = await mudar(env, id, 'anulada');
    return responder(url, init);
  };
  ({ env, id } = await pendente({ ifp }));
  ifp.pagar(pidDe(id), { metodo: 'MB', cents: 4500 });
  env.EMAIL.enviados.length = 0;
  const pago = await callback(env, id);
  assert.equal(pago.status, 200, pago.texto);
  assert.equal(anulada && anulada.status, 200, 'a anulação passou a meio da confirmação');
  const enc = await lerKV(env, id);
  assert.equal(enc.estado, 'anulada', 'o pagamento não grava «paga» por cima da anulação');
  assert.match(enc.historico.at(-1).nota, /A ifthenpay recebeu 45,00 € \(Multibanco\) para o total com a encomenda «anulada»/);
  assert.deepEqual(env.EMAIL.enviados.map((e) => e.to), [DONO], 'só o dono, para devolver');
  assert.equal(reservasGravadas(env)[id].livre, true);
});

test('a varredura dá por expirada enquanto o dono anula: fica uma mudança só (a outra viu a de agora e não fez nada)', async () => {
  const { env, id, ler } = await pendente();
  const [a] = await Promise.all([mudar(env, id, 'anulada'), varrer(env, Date.now() + 5 * 86400000)]);
  assert.equal(a.status, 200, a.texto);
  const enc = await ler();
  assert.ok(['anulada', 'expirou'].includes(enc.estado), enc.estado);
  if (enc.estado === 'anulada') assert.equal(env.EMAIL.enviados.filter((e) => /não se concluiu/.test(e.subject)).length, 0);
  const mudancas = enc.historico.filter((h, i, todos) => i > 0 && h.estado !== todos[i - 1].estado);
  assert.equal(mudancas.length, 1, JSON.stringify(enc.historico));
  assert.equal(reservasGravadas(env)[id].livre, true, 'as peças soltaram-se de uma maneira ou de outra');
});

test('duas mudanças de estado ao mesmo tempo (dois aparelhos): uma passa, a outra recebe 409 com o estado de agora', async () => {
  rede = redeFalsa({ catalogo: catalogoBase() });
  const env = envIfthenpay();
  const r = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido() });
  const id = r.json.encomenda;
  assert.equal((await mudar(env, id, 'paga')).status, 200);
  const [a, b] = await Promise.all([mudar(env, id, 'pronta'), mudar(env, id, 'anulada')]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], `${a.texto} | ${b.texto}`);
  const recusada = a.status === 409 ? a : b;
  assert.match(recusada.json.erro, /A encomenda mudou entretanto: está «(pronta|anulada)»/);
  const enc = await lerKV(env, id);
  assert.equal(enc.historico.filter((h) => h.estado === 'pronta' || h.estado === 'anulada').length, 1, 'uma mudança só no histórico');
});

test('o KV fica com a cópia da última versão (a lista do painel lê-a), com os metadados a acompanhar', async () => {
  rede = redeFalsa({ catalogo: catalogoBase() });
  const env = envIfthenpay();
  const r = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido({ metodo: 'CCARD' }) });
  const id = r.json.encomenda;
  await mudar(env, id, 'paga');
  const copia = await lerKV(env, id);
  assert.equal(copia.estado, 'paga');
  assert.equal(copia.versao, env.ENCOMENDA.instancias.get(id).ctx.dados.get('enc').versao, 'a mesma versão do objecto');
  const m = env.ORDERS.dados.get(`order:${id}`).metadata;
  assert.equal(m.estado, 'paga');
  assert.equal(m.falta_cents, 0);
  assert.ok(m.prazo, 'o prazo do cartão continua (a varredura olha por um pagamento que ainda chegue)');
});

test(`o travão dos emails: a mesma pessoa recebe no máximo ${MAX_EMAILS_POR_PAGAR} emails de encomendas sem nada pago por dia (as referências Multibanco); maiúsculas ou não, é o mesmo endereço`, async () => {
  rede = redeFalsa({ catalogo: catalogoBase() });
  const env = envIfthenpay();
  const ids = [];
  for (let i = 0; i <= MAX_EMAILS_POR_PAGAR; i++) {
    const cliente = { nome: 'Alguém', email: i % 2 ? 'VITIMA@exemplo.pt' : 'vitima@exemplo.pt', telefone: '912 345 678' };
    const r = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido({ metodo: 'MB', itens: [{ id: 'boleira', modo: 'compra', cor: 'rosa', qtd: 1 }], cliente }) });
    assert.equal(r.status, 200, r.texto);
    ids.push(r.json.encomenda);
  }
  assert.equal(env.EMAIL.para('vitima@exemplo.pt').length, MAX_EMAILS_POR_PAGAR);
  const ultima = await lerKV(env, ids.at(-1));
  assert.match(ultima.avisos['multibanco:T'].cliente, /^travado/);
  assert.equal(ultima.estado, 'pendente', 'a encomenda grava-se na mesma');
  assert.ok(![...env.CONTADOR.instancias.keys()].some((k) => k.includes('@')), 'o contador guarda o resumo, nunca o email');
});

test(`o travão também no «não se concluiu»: no máximo ${MAX_EMAILS_POR_PAGAR} por dia; e não trava quem já pagou alguma coisa`, async () => {
  rede = redeFalsa({ catalogo: catalogoBase() });
  const env = envIfthenpay();
  const ids = [];
  for (let i = 0; i <= MAX_EMAILS_POR_PAGAR; i++) {
    const r = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido({ metodo: 'MBWAY', itens: [{ id: 'boleira', modo: 'aluguer', cor: 'rosa', qtd: 1 }] }) });
    assert.equal(r.status, 200, r.texto);
    ids.push(r.json.encomenda);
  }
  env.EMAIL.enviados.length = 0;
  const v = await varrer(env, Date.now() + 2 * 3600000);
  assert.equal(v.expiradas, ids.length);
  assert.equal(env.EMAIL.para('ana@exemplo.pt').length, MAX_EMAILS_POR_PAGAR);
  const todas = await Promise.all(ids.map((id) => lerKV(env, id)));
  assert.ok(todas.every((e) => e.estado === 'expirou'));
  assert.equal(todas.filter((e) => /^travado/.test(e.avisos.expirou.cliente)).length, 1);
  // a reserva paga: a referência do resto e o lembrete não contam para o travão (houve pagamento)
  const s = await pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido({ metodo: 'MB', pagamento: 'sinal' }) });
  rede.ifp.pagar(pidDe(s.json.encomenda, 'S'), { metodo: 'MB', cents: s.json.agora_cents });
  const cb = await worker.fetch(new Request(`https://encomendas.encantoreal.test/ifthenpay/callback?key=${CHAVES.ANTI}&orderId=${pidDe(s.json.encomenda, 'S')}`), env, { waitUntil() {} });
  assert.equal(cb.status, 200);
  env.EMAIL.enviados.length = 0;
  const resto = await pedir(worker, env, 'POST', '/pagar', { corpo: { e: s.json.encomenda, c: s.json.chave, parte: 'R', metodo: 'MB' } });
  assert.equal(resto.status, 200, resto.texto);
  assert.equal(env.EMAIL.para('ana@exemplo.pt').length, 1, 'o email da referência do resto sai, apesar dos travados de hoje');
});

test('os metadados da encomenda cabem em 1 024 BYTES, mesmo com nomes noutra escrita, emojis e um carrinho enorme', () => {
  const nome = '王小明 😀 Ação Çãéíóú '.repeat(10);
  const enc = {
    estado: 'reservada', entrega: { escolha: 'entrega' }, total_cents: 100, agora_cents: 50, criada_em: 'x', actualizada_em: 'x', festa: { data: '2027-01-16' },
    partes: { S: { pago_em: 'x', cents: 50, prazo: '2027-01-01T00:00:00.000Z' }, R: { cents: 50, ate: '2027-01-09', prazo: '2027-01-05T00:00:00.000Z' } },
    avisos: { lembrete: {}, atraso: {} },
    cliente: { nome, telefone: '912345678', email: `${'ç'.repeat(70)}@exemplo.pt` },
    linhas: Array.from({ length: 30 }, (_, i) => ({ nome: `${nome} ${i}`, qtd: 1, modo: 'aluguer' })),
  };
  const m = metadadosDe(enc);
  assert.ok(new TextEncoder().encode(JSON.stringify(m)).length <= 1024, `${new TextEncoder().encode(JSON.stringify(m)).length} bytes`);
  assert.ok(m.mais > 0, 'diz quantas linhas ficaram de fora');
  assert.equal(m.linhas.length + m.mais, 30);
  assert.deepEqual([m.ate, m.prazo, m.l, m.falta_cents], ['2027-01-09', '2027-01-05T00:00:00.000Z', 'ra', 50]);
});
