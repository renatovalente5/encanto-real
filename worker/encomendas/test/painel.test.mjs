/* AS ROTAS DO PAINEL (docs/ENCOMENDAS.md, §9): o segredo, a saúde, a lista (feita dos metadados), a ficha,
   as transições do contrato (e as proibidas), as notas, os reembolsos por parte e a agenda. */
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../index.js';
import { ULTIMA_PERGUNTA, varrer } from '../pagamento.js';
import { razaoParaNao, TRANSICOES_PAINEL, ESTADOS, metadadosDe, resumoDeMetadados } from '../encomenda.js';
import { chaveDoIndice } from '../clientes.js';
import { lerOcupacao } from '../agenda.js';
import {
  catalogoBase, envIfthenpay, envFalso, redeFalsa, pedir, pedidoValido, moradaValida, online, festaLonge, somar, hoje, CHAVES, DONO,
  bearer, reservasGravadas,
} from './ajuda.mjs';

let rede;
beforeEach(() => { ULTIMA_PERGUNTA.clear(); });
afterEach(() => { if (rede) rede.repor(); rede = null; });
const comecar = () => { rede = redeFalsa({ catalogo: catalogoBase() }); return envIfthenpay(); };
const checkout = (env, sobre) => pedir(worker, env, 'POST', '/checkout', { corpo: pedidoValido(sobre) });
const muda = (env, id, estado, extra = {}) => pedir(worker, env, 'POST', `/painel/encomendas/${id}/estado`, { corpo: { estado, por: DONO, ...extra }, cabecalhos: bearer() });
const reembolso = (env, id, corpo) => pedir(worker, env, 'POST', `/painel/encomendas/${id}/reembolso`, { corpo: { por: DONO, ...corpo }, cabecalhos: bearer() });
const lerKV = async (env, id) => JSON.parse(await env.ORDERS.get(`order:${id}`));
const callback = async (env, pid) => (await worker.fetch(new Request(`https://encomendas.encantoreal.test/ifthenpay/callback?key=${CHAVES.ANTI}&orderId=${pid}`), env, { waitUntil() {} })).status;
const pidDe = (id, parte) => `ER${id.slice(5, 11)}${id.slice(12)}${parte}`;

test('o painel: sem o bearer 401, com o bearer errado 401, sem segredo no Worker 503, e nunca CORS', async () => {
  const env = comecar();
  assert.equal((await pedir(worker, env, 'GET', '/painel/saude')).status, 401);
  assert.equal((await pedir(worker, env, 'GET', '/painel/saude', { cabecalhos: bearer('outro') })).status, 401);
  assert.equal((await pedir(worker, env, 'GET', '/painel/encomendas', { cabecalhos: { Authorization: 'Basic abc' } })).status, 401);
  assert.equal((await pedir(worker, env, 'GET', '/painel/saude', { cabecalhos: bearer() })).status, 200);
  assert.equal((await pedir(worker, envIfthenpay({ PAINEL_SEGREDO: '' }), 'GET', '/painel/saude', { cabecalhos: bearer() })).status, 503);
  const semCors = await pedir(worker, env, 'GET', '/painel/saude', { cabecalhos: { ...bearer(), Origin: 'https://encantoreal.pt' } });
  assert.equal(semCors.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal((await pedir(worker, env, 'GET', '/painel/outra', { cabecalhos: bearer() })).status, 404);
});

test('a saúde diz o que está ligado (nunca os valores), e ?sondar=1 prova a chave de backoffice', async () => {
  comecar();
  let r = await pedir(worker, envIfthenpay({ IFTHENPAY_ACCOUNTS: `MB|${CHAVES.MB};MBWAY|${CHAVES.MBWAY}` }), 'GET', '/painel/saude?sondar=1', { cabecalhos: bearer() });
  assert.deepEqual(r.json, { ok: true, modo: 'online', pagamentos: { metodos: ['MBWAY', 'MB'], contas: ['MB', 'MBWAY'], backoffice: true, callback: true, sonda: 'ok' }, email: true, dono: true, catalogo: 'ok' });
  assert.equal([CHAVES.MB, CHAVES.MBWAY, CHAVES.BO, CHAVES.ANTI].some((c) => r.texto.includes(c)), false, 'nenhum valor sai');
  assert.equal(rede.ifthenpay().at(-1).json.orderId, 'ER000000SONDA2T');
  r = await pedir(worker, envIfthenpay({ IFTHENPAY_BACKOFFICE_KEY: 'errada' }), 'GET', '/painel/saude?sondar=1', { cabecalhos: bearer() });
  assert.match(r.json.pagamentos.sonda, /^falhou: 403/);
  r = await pedir(worker, envFalso({ IFTHENPAY_ACCOUNTS: 'MB' }), 'GET', '/painel/saude', { cabecalhos: bearer() });
  assert.deepEqual(r.json.pagamentos, { metodos: [], contas: [], erro: 'conta mal formada (tem de ser METODO|CHAVE): MB|…', backoffice: false, callback: false });
  assert.deepEqual([r.json.email, r.json.dono], [false, false], 'sem o binding EMAIL e sem STORE_EMAIL');
  r = await pedir(worker, envIfthenpay({ MODO: 'desligados' }), 'GET', '/painel/saude', { cabecalhos: bearer() });
  assert.equal(r.json.modo, 'desligados');
  rede.repor();
  rede = redeFalsa({ catalogo: null });
  r = await pedir(worker, envIfthenpay(), 'GET', '/painel/saude', { cabecalhos: bearer() });
  assert.equal(r.json.ok, true);
  assert.equal(r.json.modo, null);
  assert.match(r.json.catalogo, /HTTP 404/);
});

test('a lista: as mais recentes primeiro, com o resumo do contrato (sem o email), e os filtros por estado, dia, texto e página', async () => {
  const env = comecar();
  const a = await checkout(env, { cliente: { nome: 'José Antão', email: 'jose@exemplo.pt', telefone: '911111111' } });
  await new Promise((r) => setTimeout(r, 5));
  const b = await checkout(env, { pagamento: 'sinal', entrega: moradaValida(), cliente: { nome: 'Maria Conceição', email: 'conceicao@exemplo.pt', telefone: '922 222 222' } });
  const lista = await pedir(worker, env, 'GET', '/painel/encomendas', { cabecalhos: bearer() });
  assert.equal(lista.status, 200);
  assert.deepEqual([lista.json.total, lista.json.pagina, lista.json.paginas], [2, 1, 1]);
  assert.deepEqual(lista.json.encomendas.map((e) => e.encomenda), [b.json.encomenda, a.json.encomenda]);
  const resumo = lista.json.encomendas[0];
  const festa = festaLonge();
  assert.deepEqual({ ...resumo, criada_em: 'x', actualizada_em: 'x' }, {
    encomenda: b.json.encomenda, estado: 'pendente', total_cents: 6000, agora_cents: 2250, cliente: { nome: 'Maria Conceição', telefone: '922222222' },
    festa, entrega: 'entrega', criada_em: 'x', actualizada_em: 'x', linhas: [{ nome: 'Arco Triplo Real', qtd: 1, modo: 'aluguer', id: 'arco-triplo-real', cor: 'branco' }], falta_cents: 6000, ate: somar(festa, -7),
  });
  assert.equal(JSON.stringify(lista.json).includes('@exemplo.pt'), false, 'o resumo não leva o email');
  const porNome = await pedir(worker, env, 'GET', '/painel/encomendas?q=conceicao', { cabecalhos: bearer() });
  assert.deepEqual(porNome.json.encomendas.map((e) => e.encomenda), [b.json.encomenda], 'sem acentos nem maiúsculas');
  const porEmail = await pedir(worker, env, 'GET', '/painel/encomendas?q=JOSE@', { cabecalhos: bearer() });
  assert.deepEqual(porEmail.json.encomendas.map((e) => e.encomenda), [a.json.encomenda]);
  const porTelefone = await pedir(worker, env, 'GET', '/painel/encomendas?q=922 222', { cabecalhos: bearer() });
  assert.deepEqual(porTelefone.json.encomendas.map((e) => e.encomenda), [b.json.encomenda], 'o telefone compara-se só pelos algarismos');
  const porId = await pedir(worker, env, 'GET', `/painel/encomendas?q=${a.json.encomenda.slice(-6).toLowerCase()}`, { cabecalhos: bearer() });
  assert.deepEqual(porId.json.encomendas.map((e) => e.encomenda), [a.json.encomenda]);
  const dia = hoje();
  assert.equal((await pedir(worker, env, 'GET', `/painel/encomendas?desde=${dia}&ate=${dia}`, { cabecalhos: bearer() })).json.total, 2);
  assert.equal((await pedir(worker, env, 'GET', '/painel/encomendas?ate=2020-01-01', { cabecalhos: bearer() })).json.total, 0);
  assert.equal((await pedir(worker, env, 'GET', '/painel/encomendas?estado=paga', { cabecalhos: bearer() })).json.total, 0);
  assert.equal((await pedir(worker, env, 'GET', '/painel/encomendas?estado=pendente', { cabecalhos: bearer() })).json.total, 2);
  assert.equal((await pedir(worker, env, 'GET', '/painel/encomendas?pagina=2', { cabecalhos: bearer() })).json.encomendas.length, 0);
});

test('a peça e a cor de cada linha vão no resumo da lista; uma encomenda gravada antes disso continua a ler-se', () => {
  const base = { encomenda: 'ER-20270101-ABC234', estado: 'paga', cliente: { nome: 'Ana', telefone: '912345678', email: 'ana@exemplo.pt' }, partes: {}, criada_em: 'x', actualizada_em: 'x' };
  const enc = { ...base, linhas: [
    { id: 'arco-triplo-real', nome: 'Arco Triplo Real', qtd: 1, modo: 'aluguer', cor: 'rosa' },
    { id: 'casinha-com-flores', nome: 'Casinha com Flores', qtd: 2, modo: 'compra', cor: null },
  ] };
  const m = metadadosDe(enc);
  assert.deepEqual(m.linhas, [['Arco Triplo Real', 1, 'a', 'arco-triplo-real', 'rosa'], ['Casinha com Flores', 2, 'c', 'casinha-com-flores']], 'sem cor, sem lugar gasto');
  assert.deepEqual(resumoDeMetadados(`order:${enc.encomenda}`, m).linhas, [
    { nome: 'Arco Triplo Real', qtd: 1, modo: 'aluguer', id: 'arco-triplo-real', cor: 'rosa' },
    { nome: 'Casinha com Flores', qtd: 2, modo: 'compra', id: 'casinha-com-flores', cor: null },
  ]);
  const antiga = { ...m, linhas: [['Arco Triplo Real', 1, 'a']] };
  assert.deepEqual(resumoDeMetadados(`order:${enc.encomenda}`, antiga).linhas, [{ nome: 'Arco Triplo Real', qtd: 1, modo: 'aluguer', id: null, cor: null }]);
});

test('a ficha do painel traz a encomenda inteira; um id que não existe, 404; outro método, 405', async () => {
  const env = comecar();
  const { json: { encomenda, chave } } = await checkout(env);
  const r = await pedir(worker, env, 'GET', `/painel/encomendas/${encomenda}`, { cabecalhos: bearer() });
  assert.equal(r.status, 200);
  assert.equal(r.json.chave, chave);
  assert.equal(r.json.cliente.email, 'ana@exemplo.pt');
  assert.equal(r.json.partes.T.cents, 4500);
  assert.equal((await pedir(worker, env, 'GET', '/painel/encomendas/ER-20261108-ZZZZZZ', { cabecalhos: bearer() })).status, 404);
  assert.equal((await pedir(worker, env, 'GET', '/painel/encomendas/lixo', { cabecalhos: bearer() })).status, 404);
  assert.equal((await pedir(worker, env, 'POST', `/painel/encomendas/${encomenda}`, { cabecalhos: bearer(), corpo: {} })).status, 405);
});

/* ---------------------------------------------------------------- todas, para o ficheiro */

/* As encomendas todas, lote a lote, como o painel as pede. */
async function todas(env) {
  const lotes = [];
  let cursor = '';
  do {
    const r = await pedir(worker, env, 'GET', `/painel/exportar${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { cabecalhos: bearer() });
    assert.equal(r.status, 200, r.texto);
    lotes.push(r.json.encomendas);
    cursor = r.json.cursor;
  } while (cursor);
  assert.equal(cursor, null);
  return lotes;
}

test('exportar: todas as encomendas, 40 de cada vez, até o cursor acabar: nenhuma falta nem se repete', async () => {
  const env = comecar();
  assert.deepEqual((await pedir(worker, env, 'GET', '/painel/exportar', { cabecalhos: bearer() })).json, { encomendas: [], cursor: null }, 'ainda sem nenhuma');
  const A = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const { json: { encomenda } } = await checkout(env);
  const primeira = await lerKV(env, encomenda);
  const numeros = Array.from({ length: 84 }, (_, i) => `ER-202701${String(1 + (i % 28)).padStart(2, '0')}-${A[i % 32]}${A[Math.floor(i / 32)]}AAAA`);
  for (const n of numeros) {
    const enc = { ...primeira, encomenda: n, cliente: { ...primeira.cliente, nome: `Conceição ${n}` } };
    await env.ENCOMENDA.get(n).fetch('https://o/', { method: 'POST', body: JSON.stringify({ op: 'gravar', versao: 0, enc }) });
  }
  const lotes = await todas(env);
  assert.deepEqual(lotes.map((l) => l.length), [40, 40, 5]);
  assert.deepEqual(lotes.flat().map((e) => e.encomenda).sort(), [encomenda, ...numeros].sort());
  assert.ok(lotes.flat().every((e) => e.encomenda === encomenda || e.cliente.nome === `Conceição ${e.encomenda}`));
});

test('exportar: cada encomenda inteira e como está agora, mesmo que a lista ainda a mostre como estava', async () => {
  const env = comecar();
  const { json: x } = await checkout(env);
  const chave = `order:${x.encomenda}`, copia = env.ORDERS.dados.get(chave);
  const nota = await pedir(worker, env, 'POST', `/painel/encomendas/${x.encomenda}/nota`, { cabecalhos: bearer(), corpo: { texto: 'Para a Conceição; ela disse «sim» e "já"\nObrigada!', por: 'loja@exemplo.pt' } });
  assert.equal(nota.status, 200, nota.texto);
  assert.equal((await pedir(worker, env, 'POST', `/painel/encomendas/${x.encomenda}/estado`, { cabecalhos: bearer(), corpo: { estado: 'paga', por: 'loja@exemplo.pt' } })).status, 200);
  // a cópia do KV atrasa-se: a lista ainda diz o estado de antes
  env.ORDERS.dados.set(chave, copia);
  assert.notEqual((await pedir(worker, env, 'GET', '/painel/encomendas', { cabecalhos: bearer() })).json.encomendas[0].estado, 'paga');
  const [[e]] = await todas(env);
  assert.deepEqual(e, (await pedir(worker, env, 'GET', `/painel/encomendas/${x.encomenda}`, { cabecalhos: bearer() })).json);
  assert.equal(e.estado, 'paga');
  assert.match(e.notas_painel.at(-1).texto, /^Para a Conceição; ela disse «sim» e "já"\s+Obrigada!$/);
});

test('exportar: uma que se apagou entre a lista e a leitura salta-se', async () => {
  const env = comecar();
  const { json: x } = await checkout(env);
  const apagada = 'order:ER-20260101-ZZZZZZ', listar = env.ORDERS.list;
  await env.ORDERS.put(apagada, '{}', { metadata: { estado: 'paga' } });
  env.ORDERS.list = async (o) => { const r = await listar(o); await env.ORDERS.delete(apagada); return r; };
  assert.deepEqual((await todas(env)).flat().map((e) => e.encomenda), [x.encomenda]);
});

test('exportar: uma que não se consegue ler falha o lote inteiro, sem dados de ninguém nos registos', async (t) => {
  const env = comecar();
  const { json: x } = await checkout(env);
  const { cliente } = (await pedir(worker, env, 'GET', `/painel/encomendas/${x.encomenda}`, { cabecalhos: bearer() })).json;
  const dados = [...Object.values(cliente), x.chave].filter((v) => typeof v === 'string' && v);
  assert.ok(dados.length > 3, dados.join());
  const ditas = [], verdadeira = console.error;
  console.error = (...o) => { ditas.push(o.map(String).join(' ')); };
  t.after(() => { console.error = verdadeira; });
  const get = env.ENCOMENDA.get;
  env.ENCOMENDA.get = (nome) => (nome === x.encomenda ? { fetch: async () => { throw new Error('em baixo'); } } : get(nome));
  const r = await pedir(worker, env, 'GET', '/painel/exportar', { cabecalhos: bearer() });
  assert.equal(r.status, 500);
  assert.deepEqual(Object.keys(r.json), ['erro']);
  assert.match(ditas.join('\n'), /em baixo/);
  for (const d of dados) assert.ok(!ditas.join('\n').includes(d), 'um dado do cliente ficou no registo');
});

test('exportar: só com o segredo, e só se lê', async () => {
  const env = comecar();
  const { json: x } = await checkout(env);
  for (const cabecalhos of [{}, bearer('errado')]) {
    const r = await pedir(worker, env, 'GET', '/painel/exportar', { cabecalhos });
    assert.equal(r.status, 401);
    assert.ok(!r.texto.includes(x.encomenda));
  }
  assert.equal((await pedir(worker, env, 'POST', '/painel/exportar', { cabecalhos: bearer(), corpo: {} })).status, 405);
});

test('levantamento: pendente → paga à mão (as partes recebidas à mão, as peças firmes, o índice, só o cliente avisado) → pronta (a morada e o horário) → entregue → devolvida (as peças soltas) e final', async () => {
  const env = comecar();
  const { json: { encomenda: id } } = await checkout(env);
  env.EMAIL.enviados.length = 0;
  let r = await muda(env, id, 'paga', { nota: 'MB WAY recebido no telemóvel da loja' });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.estado, 'paga');
  assert.deepEqual({ ...r.json.historico[1], em: 'x' }, { em: 'x', estado: 'paga', por: DONO, nota: 'MB WAY recebido no telemóvel da loja' });
  assert.deepEqual({ ...r.json.partes.T.a_mao, em: 'x' }, { em: 'x', por: DONO });
  assert.equal(reservasGravadas(env)[id].segura_ate, null, 'as peças ficam presas');
  assert.equal(JSON.parse(await env.ORDERS.get(await chaveDoIndice('ana@exemplo.pt'))).pagas, 1);
  assert.deepEqual(env.EMAIL.enviados.map((m) => [m.to, m.subject]), [['ana@exemplo.pt', `Encomenda confirmada — ${id}`]], 'marcada pelo dono: só o cliente é avisado');
  assert.deepEqual([r.json.avisos.confirmada.cliente, r.json.avisos.confirmada.dono], ['enviado', 'não se aplica']);
  const vista = await pedir(worker, env, 'GET', `/encomenda?e=${id}&c=${r.json.chave}`);
  assert.deepEqual([vista.json.partes[0].paga, vista.json.a_pagar], [true, null], 'a página já não diz que falta pagar');
  assert.equal(env.ORDERS.dados.get(`order:${id}`).metadata.falta_cents, 0);
  env.EMAIL.enviados.length = 0;
  r = await muda(env, id, 'pronta');
  assert.equal(r.status, 200, r.texto);
  const [pronta] = env.EMAIL.enviados;
  assert.equal(pronta.subject, `Pode levantar a encomenda ${id}`);
  assert.match(pronta.text, /Levantamento em Esposende \(a confirmar\) \(Seg\. a sáb\., com hora marcada\)\./, 'o sítio e o horário vêm do catálogo');
  assert.match(pronta.text, /Morada e horário: https:\/\/encantoreal\.pt\/contactos\//);
  env.EMAIL.enviados.length = 0;
  r = await muda(env, id, 'entregue');
  assert.equal(r.status, 200);
  r = await muda(env, id, 'devolvida', { nota: 'Caução devolvida.' });
  assert.equal(r.status, 200, r.texto);
  assert.equal(env.EMAIL.enviados.length, 0, '«entregue» e «devolvida» não mandam nada');
  assert.equal(reservasGravadas(env)[id].livre, true, 'as peças voltaram');
  r = await muda(env, id, 'anulada');
  assert.equal(r.status, 409);
  assert.match(r.json.erro, /não muda mais/);
});

test('as transições proibidas dão 409 com a razão; a transportadora: paga → enviada (com o rastreio) → entregue (final sem alugueres); anular avisa (ou não, com avisar: false)', async () => {
  const env = comecar();
  const lev = (await checkout(env)).json.encomenda;
  const ent = (await checkout(env, { entrega: moradaValida() })).json.encomenda;
  const trans = (await checkout(env, { itens: [{ id: 'boleira', modo: 'compra', cor: 'rosa', qtd: 1 }], entrega: moradaValida({ escolha: 'transportadora' }) })).json.encomenda;
  let r = await muda(env, lev, 'enviada');
  assert.equal(r.status, 409);
  assert.match(r.json.erro, /pela transportadora/);
  r = await muda(env, ent, 'pronta');
  assert.match(r.json.erro, /para levantar em Esposende/);
  r = await muda(env, trans, 'devolvida');
  assert.match(r.json.erro, /com peças alugadas/);
  r = await muda(env, ent, 'entregue');
  assert.equal(r.status, 409);
  assert.equal(r.json.erro, 'De «pendente» só se passa a «paga», «anulada».');
  for (const estado of ['pendente', 'reservada', 'reembolsada', 'expirou']) assert.equal((await muda(env, lev, estado)).status, 409, estado);
  r = await muda(env, lev, 'inventado');
  assert.match(r.json.erro, /não existe/);
  assert.equal((await pedir(worker, env, 'POST', `/painel/encomendas/${lev}/estado`, { cabecalhos: bearer(), corpo: 'lixo' })).status, 400);
  assert.equal((await muda(env, 'ER-20261108-ZZZZZZ', 'paga')).status, 404);

  env.EMAIL.enviados.length = 0;
  r = await muda(env, trans, 'paga', { avisar: false });
  assert.equal(r.status, 200);
  assert.equal(env.EMAIL.enviados.length, 0);
  assert.equal('avisos' in r.json, false);
  r = await muda(env, trans, 'enviada', { nota: 'CTT RR123456789PT' });
  assert.equal(r.status, 200, r.texto);
  assert.match(env.EMAIL.enviados[0].subject, /seguiu/);
  assert.match(env.EMAIL.enviados[0].text, /seguiu pela transportadora para Rua das Flores, 10, 4740-161 Esposende\. CTT RR123456789PT/);
  r = await muda(env, trans, 'entregue');
  assert.equal(r.status, 200);
  r = await muda(env, trans, 'devolvida');
  assert.equal(r.status, 409, 'sem alugueres, «entregue» é final');
  env.EMAIL.enviados.length = 0;
  r = await muda(env, ent, 'anulada', { nota: 'A festa foi adiada.' });
  assert.equal(r.status, 200);
  assert.match(env.EMAIL.enviados.at(-1).subject, /foi anulada/);
  assert.match(env.EMAIL.enviados.at(-1).text, /A sua encomenda foi anulada\. A festa foi adiada\. Se tiver dúvidas, fale connosco\./);
  assert.equal(reservasGravadas(env)[ent].livre, true);
});

test('reservada → paga à mão (o resto recebido fora do site): «está tudo pago» só ao cliente; um pagamento do resto que chegue depois avisa o dono para devolver', async () => {
  const x = await online({ metodo: 'MB', sobre: { pagamento: 'sinal', entrega: moradaValida() } });
  rede = x.rede;
  x.ifp.pagar(x.pid('S'), { metodo: 'MB', cents: 2250 });
  assert.equal(await callback(x.env, x.pid('S')), 200);
  assert.equal((await pedir(worker, x.env, 'POST', '/pagar', { corpo: { e: x.numero, c: x.chave, parte: 'R', metodo: 'MB' } })).status, 200);
  x.env.EMAIL.enviados.length = 0;
  const r = await muda(x.env, x.numero, 'paga', { nota: 'O resto em dinheiro, na entrega.' });
  assert.equal(r.status, 200, r.texto);
  assert.ok(r.json.partes.R.a_mao);
  assert.match(r.json.historico.at(-1).nota, /A referência Multibanco do resto continua a valer até/);
  assert.deepEqual(x.env.EMAIL.enviados.map((m) => [m.to, m.subject]), [['ana@exemplo.pt', `Pagamento recebido: está tudo pago — ${x.numero}`]]);
  assert.match(x.env.EMAIL.enviados[0].text, /Recebemos o resto\. Está tudo pago\./);
  x.env.EMAIL.enviados.length = 0;
  x.ifp.pagar(x.pid('R'), { metodo: 'MB', cents: 3750 });
  await varrer(x.env);
  const enc = await x.ler();
  assert.equal(enc.estado, 'paga');
  assert.match(enc.historico.at(-1).nota, /A ifthenpay recebeu 37,50 € \(Multibanco\) para o resto com a encomenda «paga»/);
  assert.deepEqual(x.env.EMAIL.enviados.map((m) => m.to), [DONO]);
  // o dono devolve esse pagamento a mais (por transferência): a encomenda continua paga (o resto foi recebido à
  // mão), as peças continuam na agenda, e o cliente não recebe «Reembolso feito»
  x.env.EMAIL.enviados.length = 0;
  const d = await reembolso(x.env, x.numero, { parte: 'R', manual: true, nota: 'Devolvido o resto pago a mais.' });
  assert.equal(d.status, 200, d.texto);
  assert.equal(d.json.estado, 'paga');
  assert.equal(d.json.historico.at(-1).nota, 'Devolvidos à mão 37,50 € do resto. Devolvido o resto pago a mais.');
  assert.equal(reservasGravadas(x.env)[x.numero].segura_ate, null);
  assert.equal(x.env.EMAIL.enviados.length, 0);
});

test('expirou → paga à mão com a peça já noutra festa: o dono decidiu, a encomenda fica na agenda na mesma e o histórico di-lo', async () => {
  const x = await online({ metodo: 'MBWAY', sobre: { itens: [{ id: 'letras-love', modo: 'aluguer', cor: 'dourado', qtd: 1 }] } });
  rede = x.rede;
  await varrer(x.env, Date.now() + 2 * 3600000);
  assert.equal((await x.ler()).estado, 'expirou');
  const festa = (await x.ler()).festa;
  const outra = await pedir(worker, x.env, 'POST', '/checkout', { corpo: pedidoValido({ itens: [{ id: 'letras-love', modo: 'aluguer', cor: 'branco', qtd: 1 }], festa: festa.data, cliente: { nome: 'Rui Costa', email: 'rui@exemplo.pt', telefone: '936000111' } }) });
  assert.equal(outra.status, 200, outra.texto);
  const r = await muda(x.env, x.numero, 'paga', { avisar: false });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.estado, 'paga');
  assert.match(r.json.historico.at(-1).nota, /As peças não estavam todas livres nestas datas \(«Letras LOVE»\): a encomenda ficou na agenda na mesma\. Confirme a agenda\./);
  const o = await lerOcupacao(x.env, festa.levantar, festa.devolver);
  assert.deepEqual(Object.values(o.ocupacao['letras-love']), [2, 2, 2, 2], 'a agenda mostra a peça a mais');
});

test('as notas do painel acrescentam-se e ficam na ficha; vazia, 400', async () => {
  const env = comecar();
  const { json: { encomenda } } = await checkout(env);
  const r = await pedir(worker, env, 'POST', `/painel/encomendas/${encomenda}/nota`, { cabecalhos: bearer(), corpo: { texto: 'Ligou a perguntar pela cor.', por: DONO } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.notas_painel.map((n) => [n.texto, n.por]), [['Ligou a perguntar pela cor.', DONO]]);
  await pedir(worker, env, 'POST', `/painel/encomendas/${encomenda}/nota`, { cabecalhos: bearer(), corpo: { texto: 'Segunda nota' } });
  const ficha = await pedir(worker, env, 'GET', `/painel/encomendas/${encomenda}`, { cabecalhos: bearer() });
  assert.equal(ficha.json.notas_painel.length, 2);
  assert.equal(ficha.json.notas_painel[1].por, 'painel');
  const vazia = await pedir(worker, env, 'POST', `/painel/encomendas/${encomenda}/nota`, { cabecalhos: bearer(), corpo: { texto: '   ' } });
  assert.deepEqual([vazia.status, vazia.json.campo], [400, 'texto']);
});

test('a tabela das transições do painel está fechada sobre os estados do contrato', () => {
  for (const [de, para] of Object.entries(TRANSICOES_PAINEL)) {
    assert.ok(ESTADOS.includes(de), de);
    for (const p of para) assert.ok(ESTADOS.includes(p), p);
    assert.equal(para.includes(de), false, 'nunca para o mesmo');
  }
  for (const e of ESTADOS) assert.ok(e in TRANSICOES_PAINEL, `${e} sem linha na tabela`);
  const aluguer = { linhas: [{ modo: 'aluguer' }] }, compra = { linhas: [{ modo: 'compra' }] };
  const pode = (estado, escolha, linhas, novo) => razaoParaNao({ estado, entrega: { escolha }, ...linhas }, novo) === null;
  assert.deepEqual(ESTADOS.filter((e) => pode('paga', 'levantamento', aluguer, e)), ['pronta', 'entregue', 'anulada']);
  assert.deepEqual(ESTADOS.filter((e) => pode('paga', 'entrega', aluguer, e)), ['entregue', 'anulada']);
  assert.deepEqual(ESTADOS.filter((e) => pode('paga', 'transportadora', compra, e)), ['enviada', 'entregue', 'anulada']);
  assert.deepEqual(ESTADOS.filter((e) => pode('entregue', 'entrega', aluguer, e)), ['devolvida']);
  assert.deepEqual(ESTADOS.filter((e) => pode('entregue', 'transportadora', compra, e)), []);
  for (const estado of ['pendente', 'reservada', 'expirou']) assert.deepEqual(ESTADOS.filter((e) => pode(estado, 'entrega', aluguer, e)), ['paga', 'anulada'], estado);
  for (const estado of ['devolvida', 'anulada', 'reembolsada']) assert.deepEqual(ESTADOS.filter((e) => pode(estado, 'levantamento', aluguer, e)), [], estado);
});

// ---------------------------------------------------------------- os reembolsos, por parte

/* Uma reserva com o sinal pago por MB WAY e o resto por cartão (entrega: 60 €). */
async function sinalEResto() {
  const x = await online({ metodo: 'MBWAY', sobre: { pagamento: 'sinal', entrega: moradaValida() } });
  rede = x.rede;
  const S = (await x.ler()).partes.S;
  x.ifp.pagar(x.pid('S'), { metodo: 'MBWAY', cents: 2250, requestId: S.mbway.requestId });
  assert.equal(await callback(x.env, x.pid('S')), 200);
  const p = await pedir(worker, x.env, 'POST', '/pagar', { corpo: { e: x.numero, c: x.chave, parte: 'R', metodo: 'CCARD' } });
  assert.equal(p.status, 200, p.texto);
  const R = (await x.ler()).partes.R;
  x.ifp.pagar(x.pid('R'), { metodo: 'CCARD', cents: 3750, requestId: R.cartao.requestId });
  assert.equal(await callback(x.env, x.pid('R')), 200);
  assert.equal((await x.ler()).estado, 'paga');
  x.env.EMAIL.enviados.length = 0;
  rede.chamadas.length = 0;
  return x;
}

test('reembolso por parte: sem dizer qual (com duas pagas) 400; o sinal pela API do MB WAY, aos bocados; o resto pelo cartão; tudo devolvido → «reembolsada», as peças soltas e o email', async () => {
  const x = await sinalEResto();
  let r = await reembolso(x.env, x.numero, {});
  assert.deepEqual([r.status, r.json.campo], [400, 'parte']);
  r = await reembolso(x.env, x.numero, { parte: 'S', cents: 1000 });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.estado, 'paga');
  assert.equal(r.json.partes.S.reembolsado_cents, 1000);
  assert.equal(r.json.historico.at(-1).nota, 'Devolvidos pela ifthenpay 10,00 € do sinal (de 22,50 €).');
  const [pedido] = rede.ifthenpay().filter((c) => c.caminho === '/v2/payments/refund');
  assert.deepEqual(pedido.json, { backofficekey: CHAVES.BO, requestId: (await x.ler()).partes.S.requestId_pago, amount: '10.00' });
  assert.equal(x.env.EMAIL.enviados.length, 0);
  r = await reembolso(x.env, x.numero, { parte: 'S', cents: 1300 });
  assert.equal(r.status, 400, 'mais do que falta do sinal');
  r = await reembolso(x.env, x.numero, { parte: 'S' });
  assert.equal(r.status, 200);
  assert.equal(r.json.estado, 'paga', 'falta o resto');
  r = await reembolso(x.env, x.numero, {});
  assert.equal(r.status, 200, 'sem a parte: a única com alguma coisa por devolver (o resto)');
  assert.equal(r.json.estado, 'reembolsada');
  assert.equal(r.json.partes.R.reembolsado_cents, 3750);
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/v2/payments/refund').at(-1).json.requestId, (await x.ler()).partes.R.requestId_pago);
  assert.equal(reservasGravadas(x.env)[x.numero].livre, true);
  assert.equal(x.env.EMAIL.enviados.length, 1);
  assert.match(x.env.EMAIL.enviados[0].text, /Devolvemos 22,50 € à conta MB WAY com que pagou e 37,50 € ao cartão com que pagou\./);
  assert.equal((await reembolso(x.env, x.numero, { parte: 'R' })).status, 409, 'reembolsada não se devolve outra vez');
});

test('reembolso Multibanco: a API não o faz (409, sem chamada); registado à mão, fica «reembolsada» com a frase da transferência', async () => {
  const x = await online({ metodo: 'MB' });
  rede = x.rede;
  x.ifp.pagar(x.pid('T'), { metodo: 'MB', cents: 4500 });
  assert.equal(await callback(x.env, x.pid('T')), 200);
  x.env.EMAIL.enviados.length = 0;
  rede.chamadas.length = 0;
  let r = await reembolso(x.env, x.numero, {});
  assert.equal(r.status, 409);
  assert.match(r.json.erro, /transferência bancária: peça o IBAN/);
  assert.equal(rede.ifthenpay().length, 0);
  r = await reembolso(x.env, x.numero, { manual: true, nota: 'Transferido para o IBAN do cliente.' });
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.estado, 'reembolsada');
  assert.equal(r.json.historico.at(-1).nota, 'Devolvidos à mão 45,00 € do total. Transferido para o IBAN do cliente.');
  assert.match(x.env.EMAIL.enviados[0].text, /Devolvemos 45,00 € por transferência bancária, para o IBAN que nos indicou\./);
});

test('reembolso recusado: a tranca solta-se e diz porquê; sem resposta: fica «por confirmar» e não se repete às cegas; dois pedidos ao mesmo tempo não devolvem duas vezes', async () => {
  const x = await sinalEResto();
  x.ifp.falhar.reembolso = 'semSaldo';
  let r = await reembolso(x.env, x.numero, { parte: 'R' });
  assert.equal(r.status, 409);
  assert.match(r.json.erro, /ainda não tem saldo/);
  assert.equal((await x.ler()).partes.R.reembolso, undefined, 'a tranca soltou-se');
  x.ifp.falhar.reembolso = 'duvida';
  r = await reembolso(x.env, x.numero, { parte: 'R' });
  assert.equal(r.status, 502);
  assert.match(r.json.erro, /Não sabemos se o reembolso saiu/);
  assert.equal((await x.ler()).partes.R.reembolso.estado, 'por confirmar');
  x.ifp.falhar.reembolso = null;
  const antes = x.ifp.reembolsos.length;
  r = await reembolso(x.env, x.numero, { parte: 'R' });
  assert.equal(r.status, 409, 'não se repete às cegas');
  assert.match(r.json.erro, /ficou por confirmar/);
  assert.equal(x.ifp.reembolsos.length, antes);
  r = await reembolso(x.env, x.numero, { parte: 'R', manual: true });
  assert.equal(r.status, 200, 'o dono viu na ifthenpay que saiu: regista à mão');
  assert.equal(r.json.partes.R.reembolso, undefined);
  const ridS = (await x.ler()).partes.S.requestId_pago;
  const [a, b] = await Promise.all([reembolso(x.env, x.numero, { parte: 'S' }), reembolso(x.env, x.numero, { parte: 'S' })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal(x.ifp.reembolsos.filter((p) => p.requestId === ridS).length, 1, 'um pedido só à ifthenpay');
  assert.equal((await x.ler()).partes.S.reembolsado_cents, 2250, 'devolvido uma vez');
});

test('reembolso: só de uma parte paga no site (a paga à mão, 409); a parte que não existe, 400', async () => {
  const env = comecar();
  const { json: { encomenda } } = await checkout(env);
  assert.equal((await muda(env, encomenda, 'paga', { avisar: false })).status, 200);
  let r = await reembolso(env, encomenda, {});
  assert.equal(r.status, 409);
  assert.match(r.json.erro, /não foi paga no site/);
  rede.repor();
  const x = await online({ metodo: 'MB' });
  rede = x.rede;
  x.ifp.pagar(x.pid('T'), { metodo: 'MB', cents: 4500 });
  assert.equal(await callback(x.env, x.pid('T')), 200);
  r = await reembolso(x.env, x.numero, { parte: 'S', manual: true });
  assert.deepEqual([r.status, r.json.campo], [400, 'parte']);
});

// ---------------------------------------------------------------- a agenda do painel

test('GET /painel/agenda: o que sai e volta em cada dia, com o estado, o cliente e a entrega; as pagas firmes, as por pagar seguras até quando; as datas conferem-se', async () => {
  const env = comecar();
  const festa = festaLonge();
  const a = (await checkout(env, { metodo: 'MB', entrega: moradaValida(), cliente: { nome: 'Rui Costa', email: 'rui@exemplo.pt', telefone: '936000111' } })).json.encomenda;
  const b = (await checkout(env, { festa: somar(festa, 7), itens: [{ id: 'coroa-real', modo: 'aluguer', cor: 'dourado', qtd: 2 }] })).json.encomenda;
  rede.ifp.pagar(pidDe(a, 'T'), { metodo: 'MB', cents: 6000 });
  assert.equal(await callback(env, pidDe(a, 'T')), 200);
  const r = await pedir(worker, env, 'GET', `/painel/agenda?de=${hoje()}&ate=${somar(festa, 30)}`, { cabecalhos: bearer() });
  assert.equal(r.status, 200, r.texto);
  assert.deepEqual(r.json.reservas.map((x) => ({ ...x, segura_ate: x.segura_ate === null ? null : 'iso' })), [
    { encomenda: a, estado: 'paga', cliente: { nome: 'Rui Costa', telefone: '936000111' }, de: somar(festa, -1), festa, ate: somar(festa, 2), entrega: 'entrega', itens: [{ id: 'arco-triplo-real', nome: 'Arco Triplo Real', qtd: 1 }], segura_ate: null },
    { encomenda: b, estado: 'pendente', cliente: { nome: 'Ana Maria Silva', telefone: '912345678' }, de: somar(festa, 6), festa: somar(festa, 7), ate: somar(festa, 9), entrega: 'levantamento', itens: [{ id: 'coroa-real', nome: 'Coroa Real', qtd: 2 }], segura_ate: 'iso' },
  ]);
  const so = await pedir(worker, env, 'GET', `/painel/agenda?de=${somar(festa, 5)}&ate=${somar(festa, 30)}`, { cabecalhos: bearer() });
  assert.deepEqual(so.json.reservas.map((x) => x.encomenda), [b]);
  assert.equal((await pedir(worker, env, 'GET', '/painel/agenda', { cabecalhos: bearer() })).json.reservas.length, 2, 'por omissão, de hoje a 60 dias');
  for (const q of ['de=2027-02-30&ate=2027-03-01', `de=${festa}&ate=${hoje()}`, `de=${hoje()}&ate=${somar(hoje(), 401)}`]) {
    assert.equal((await pedir(worker, env, 'GET', `/painel/agenda?${q}`, { cabecalhos: bearer() })).status, 400, q);
  }
});
