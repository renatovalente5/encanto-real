/* AS PEÇAS ALUGADAS NAS DATAS (docs/ENCOMENDAS.md, §0 e §6): a agenda (objecto.js, Agenda; agenda.js).
   Dois clientes com a última unidade ao mesmo tempo, a janela inteira (levantar → devolver) a contar, o 409
   «disponibilidade» com o que falta, o GET /ocupacao, a reserva que caduca, a expiração que solta as peças,
   o pagamento que as firma, a ordem das versões, e um pagamento que chega depois de expirar. */
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../index.js';
import { ULTIMA_PERGUNTA, varrer } from '../pagamento.js';
import { reservarPecas, libertarPecas, lerOcupacao } from '../agenda.js';
import { ocupacaoDe, faltasPara, diasDe } from '../objecto.js';
import { catalogoBase, envIfthenpay, redeFalsa, pedir, pedidoValido, ARCO, festaLonge, somar, hoje, CHAVES, DONO, reservasGravadas, online } from './ajuda.mjs';

let rede;
beforeEach(() => { ULTIMA_PERGUNTA.clear(); });
afterEach(() => { if (rede) rede.repor(); rede = null; });
const comecar = () => { rede = redeFalsa({ catalogo: catalogoBase() }); return envIfthenpay(); };
const checkout = (env, corpo) => pedir(worker, env, 'POST', '/checkout', { corpo });
const LOVE = (sobre = {}) => ({ id: 'letras-love', modo: 'aluguer', cor: 'dourado', tamanho: null, texto: null, digito: null, qtd: 1, ...sobre });
const lerKV = async (env, id) => JSON.parse(await env.ORDERS.get(`order:${id}`));
const ocupacao = (env, de, ate, cab = {}) => pedir(worker, env, 'GET', `/ocupacao?de=${de}&ate=${ate}`, { cabecalhos: cab });
const callback = async (env, pid) => (await worker.fetch(new Request(`https://encomendas.encantoreal.test/ifthenpay/callback?key=${CHAVES.ANTI}&orderId=${pid}`), env, { waitUntil() {} })).status;
const pidDe = (id, parte) => `ER${id.slice(5, 11)}${id.slice(12)}${parte}`;
const caducar = (env, id) => { const a = env.AGENDA.instancias.get('loja'); const r = a.ctx.dados.get(`r:${id}`); a.ctx.dados.set(`r:${id}`, { ...r, segura_ate: new Date(Date.now() - 1000).toISOString() }); };

test('dois clientes ao mesmo tempo com a última unidade (as Letras LOVE, stock 1): um passa, o outro recebe 409 «disponibilidade» com o que falta', async () => {
  const env = comecar();
  const festa = festaLonge();
  const de = (email) => checkout(env, pedidoValido({ itens: [LOVE()], cliente: { nome: 'Cliente Teste', email, telefone: '912345678' } }));
  const respostas = await Promise.all([de('ana@exemplo.pt'), de('rui@exemplo.pt'), de('joao@exemplo.pt')]);
  assert.deepEqual(respostas.map((r) => r.status).sort(), [200, 409, 409], respostas.map((r) => r.texto).join(' | '));
  const recusa = respostas.find((r) => r.status === 409).json;
  assert.equal(recusa.campo, 'disponibilidade');
  const [a, m, d] = festa.split('-').map(Number);
  const mes = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'][m - 1];
  assert.equal(recusa.erro, `Já não há «Letras LOVE» para ${d} de ${mes}. Escolha outra data ou outra peça.`);
  void a;
  assert.deepEqual(recusa.falta, diasDe(somar(festa, -1), somar(festa, 3)).map((dia) => ({ id: 'letras-love', dia, livres: 0 })), 'cada dia da janela, de levantar a devolver, e o dia de folga');
  assert.equal([...env.ORDERS.dados.keys()].filter((k) => k.startsWith('order:')).length, 1, 'uma encomenda só');
  assert.equal(Object.keys(reservasGravadas(env)).length, 1);
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/spg/payment/mbway').length, 1, 'só se pede o pagamento de quem ficou com a peça');
});

test('a janela inteira conta: a mesma peça na semana a seguir passa; uma festa que toca o dia de devolver não; e as linhas da mesma peça somam-se', async () => {
  const env = comecar();
  const sabado = festaLonge();          // levanta sexta, devolve segunda (o domingo passa a segunda)
  for (let i = 0; i < 3; i++) assert.equal((await checkout(env, pedidoValido({ festa: sabado }))).status, 200);
  let r = await checkout(env, pedidoValido({ festa: sabado }));
  assert.equal(r.status, 409, 'o arco tem 3');
  assert.equal(r.json.campo, 'disponibilidade');
  const terca = somar(sabado, 3);       // levanta segunda (o dia em que os 3 voltam), devolve quarta
  r = await checkout(env, pedidoValido({ festa: terca }));
  assert.equal(r.status, 409, 'a segunda-feira ainda é da festa de sábado');
  // a segunda (o dia em que os 3 voltam) e a terça (a folga da limpeza)
  assert.deepEqual(r.json.falta, [{ id: 'arco-triplo-real', dia: somar(sabado, 2), livres: 0 }, { id: 'arco-triplo-real', dia: somar(sabado, 3), livres: 0 }], 'só os dias que chocam');
  r = await checkout(env, pedidoValido({ festa: somar(sabado, 7) }));
  assert.equal(r.status, 200, 'no sábado a seguir há outra vez');
  // duas cores do mesmo arco são dois arcos: 2 brancos + 2 rosa com 3 em stock não cabem
  r = await checkout(env, pedidoValido({ festa: somar(sabado, 14), itens: [ARCO({ qtd: 2 }), ARCO({ cor: 'rosa', qtd: 2 })] }));
  assert.equal(r.status, 409);
  assert.ok(r.json.falta.every((f) => f.id === 'arco-triplo-real' && f.livres === 3));
  // as funções puras do objecto
  assert.deepEqual(diasDe('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  const res = [{ encomenda: 'A', itens: [{ id: 'x', qtd: 2 }], de: '2027-01-01', ate: '2027-01-03', segura_ate: null }, { encomenda: 'B', itens: [{ id: 'x', qtd: 1 }], de: '2027-01-03', ate: '2027-01-04', segura_ate: '2000-01-01T00:00:00Z' }];
  assert.deepEqual(ocupacaoDe(res, '2027-01-02', '2027-01-10'), { x: { '2027-01-02': 2, '2027-01-03': 2 } }, 'a B caducou: não conta');
  assert.deepEqual(faltasPara({ itens: [{ id: 'x', qtd: 2 }], de: '2027-01-03', ate: '2027-01-03' }, ocupacaoDe(res, '2027-01-03', '2027-01-03'), { x: 3 }), [{ id: 'x', dia: '2027-01-03', livres: 1 }]);
});

test('GET /ocupacao: as unidades seguras em cada dia, sem dizer de quem; só os dias com alguma; cache de 60 s; as datas conferem-se', async () => {
  const env = comecar();
  const festa = festaLonge();
  const a = await checkout(env, pedidoValido({ festa, itens: [ARCO({ qtd: 2 }), LOVE()] }));
  assert.equal(a.status, 200, a.texto);
  const b = await checkout(env, pedidoValido({ festa: somar(festa, 7) }));
  assert.equal(b.status, 200, b.texto);
  const de = somar(festa, -1), ate = somar(festa, 3);
  let r = await ocupacao(env, hoje(), somar(festa, 30), { Origin: 'https://encantoreal.pt' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'public, max-age=60');
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://encantoreal.pt');
  // de levantar a devolver, mais o dia de folga
  const janela = (f, n) => Object.fromEntries(diasDe(somar(f, -1), somar(f, 3)).map((d) => [d, n]));
  // os cenários que levam estas peças também (agenda.js, ocupacaoParaOSite): com 2 arcos fora sobra 1, o Cenário
  // Encanto (stock 2) só monta um; o Cenário Amor leva também as Letras LOVE, que estão fora
  assert.deepEqual(r.json, { v: 1, ocupacao: { 'arco-triplo-real': { ...janela(festa, 2), ...janela(somar(festa, 7), 1) }, 'letras-love': janela(festa, 1), 'cenario-encanto': janela(festa, 1), 'cenario-amor': janela(festa, 1) } });
  assert.doesNotMatch(r.texto, /ER-|Ana|exemplo/, 'sem dizer de quem');
  r = await ocupacao(env, de, ate);
  assert.deepEqual(Object.keys(r.json.ocupacao['arco-triplo-real']), diasDe(de, somar(festa, 3)), 'cortada às datas pedidas (com o dia de folga)');
  // a reserva que caducou (o prazo do pagamento e a margem passaram) já não conta
  caducar(env, a.json.encomenda);
  r = await ocupacao(env, de, ate);
  assert.deepEqual(r.json.ocupacao, {}, 'a única reserva destes dias caducou');
  for (const [d1, d2] of [['2027-02-30', '2027-03-01'], [ate, de], [hoje(), somar(hoje(), 401)], ['ontem', 'hoje']]) {
    const m = await ocupacao(env, d1, d2);
    assert.equal(m.status, 400, `${d1} → ${d2}`);
  }
  assert.equal((await pedir(worker, env, 'GET', '/ocupacao')).status, 400);
});

test('a reserva de uma encomenda por pagar caduca com o prazo: as peças voltam a quem chegar; a varredura dá-a por expirada e liberta-a de vez', async () => {
  const env = comecar();
  const festa = festaLonge();
  const a = await checkout(env, pedidoValido({ itens: [LOVE()], festa }));
  assert.equal(a.status, 200, a.texto);
  const reserva = reservasGravadas(env)[a.json.encomenda];
  const enc = await lerKV(env, a.json.encomenda);
  assert.equal(Date.parse(reserva.segura_ate), Date.parse(enc.partes.T.prazo) + 15 * 60000, 'o prazo do pagamento e 15 minutos de margem');
  assert.equal((await checkout(env, pedidoValido({ itens: [LOVE()], festa }))).status, 409, 'segura enquanto se espera o pagamento');
  // o tempo passou (a reserva caducou), mas a varredura ainda não chegou: quem chega fica com a peça
  caducar(env, a.json.encomenda);
  const b = await checkout(env, pedidoValido({ itens: [LOVE()], festa }));
  assert.equal(b.status, 200, b.texto);
  // a varredura: a A passou do prazo sem pagamento → «expirou», e a reserva dela sai (fica a marca)
  const v = await varrer(env, Date.now() + 2 * 3600000);
  assert.equal(v.expiradas, 2, 'as duas passaram do prazo, daqui a duas horas');
  assert.equal((await lerKV(env, a.json.encomenda)).estado, 'expirou');
  const marcas = reservasGravadas(env);
  assert.equal(marcas[a.json.encomenda].livre, true);
  assert.equal(marcas[b.json.encomenda].livre, true);
  assert.deepEqual((await lerOcupacao(env, somar(festa, -1), somar(festa, 2))).ocupacao, {});
  const email = env.EMAIL.enviados.find((m) => /não se concluiu/.test(m.subject));
  assert.match(email.text, /Nada foi cobrado e as peças ficaram livres outra vez\./);
});

test('a primeira parte paga firma as peças (segura_ate: null): ficam presas por mais tempo que passe; anular solta-as', async () => {
  const x = await online({ metodo: 'MB', sobre: { pagamento: 'sinal' } });
  rede = x.rede;
  x.ifp.pagar(x.pid('S'), { metodo: 'MB', cents: 2250 });
  assert.equal(await callback(x.env, x.pid('S')), 200);
  assert.equal((await x.ler()).estado, 'reservada');
  const reserva = reservasGravadas(x.env)[x.numero];
  assert.equal(reserva.segura_ate, null, 'firme');
  const festa = (await x.ler()).festa;
  const r = await lerOcupacao(x.env, festa.levantar, festa.devolver);
  assert.deepEqual(Object.values(r.ocupacao['arco-triplo-real']), [1, 1, 1, 1]);
  // a varredura nunca a dá por expirada (já não está «pendente»)
  await varrer(x.env, Date.now() + 30 * 86400000);
  assert.equal((await x.ler()).estado, 'reservada');
  // o dono anula: as peças voltam
  const anular = await pedir(worker, x.env, 'POST', `/painel/encomendas/${x.numero}/estado`, { corpo: { estado: 'anulada', por: DONO, avisar: false }, cabecalhos: { Authorization: 'Bearer segredo-do-painel-de-teste' } });
  assert.equal(anular.status, 200, anular.texto);
  assert.equal(reservasGravadas(x.env)[x.numero].livre, true);
  assert.deepEqual((await lerOcupacao(x.env, festa.levantar, festa.devolver)).ocupacao, {});
});

test('a ordem das versões: um «libertar» atrasado (de uma versão mais velha) não apaga a reserva firmada por uma mais nova', async () => {
  const env = comecar();
  const dados = { encomenda: 'ER-20270101-AAAAAA', itens: [{ id: 'letras-love', qtd: 1, nome: 'Letras LOVE' }], de: '2027-01-08', ate: '2027-01-11', festa: '2027-01-09' };
  const stock = { 'letras-love': 1 };
  assert.equal((await reservarPecas(env, dados, { segura_ate: new Date(Date.now() + 3600000).toISOString(), stock, versao: 0 })).ok, true);
  assert.deepEqual(await reservarPecas(env, { ...dados, encomenda: 'ER-20270101-BBBBBB' }, { segura_ate: null, stock, versao: 0 }), { ok: false, falta: diasDe('2027-01-08', '2027-01-11').map((dia) => ({ id: 'letras-love', dia, livres: 0 })) });
  // a versão 3 (paga) firma; o «libertar» da versão 2 (a expiração lida antes) chega depois e não manda
  assert.equal((await reservarPecas(env, dados, { segura_ate: null, versao: 3 })).ok, true, 'viva: firma-se sem conferir o stock');
  assert.deepEqual(await libertarPecas(env, dados.encomenda, 2), { ok: true, antiga: true });
  assert.equal(reservasGravadas(env)[dados.encomenda].segura_ate, null);
  // a versão 4 (anulada) liberta; a 3 atrasada já não volta a segurar
  assert.equal((await libertarPecas(env, dados.encomenda, 4)).ok, true);
  assert.deepEqual(await reservarPecas(env, dados, { segura_ate: null, stock, versao: 3 }), { ok: true, antiga: true });
  assert.equal(reservasGravadas(env)[dados.encomenda].livre, true);
  // e uma nova (libertada, ou caducada) só volta se o stock chegar
  assert.equal((await reservarPecas(env, { ...dados, encomenda: 'ER-20270101-BBBBBB' }, { segura_ate: null, stock, versao: 1 })).ok, true);
  assert.equal((await reservarPecas(env, dados, { segura_ate: null, stock, versao: 5 })).ok, false);
  assert.equal((await reservarPecas(env, dados, { segura_ate: null, versao: 5 })).semStock, true, 'sem o stock não se conferia: recusa');
});

test('um pagamento que chega depois de expirar: com as peças livres, fica «reservada» e firma-as; já de outra festa, fica «expirou» e o dono é avisado para devolver', async () => {
  // A: expirou, as peças estão livres → o pagamento atrasado vale
  let x = await online({ metodo: 'MB', sobre: { itens: [LOVE()], pagamento: 'sinal' } });
  rede = x.rede;
  await varrer(x.env, Date.parse((await x.ler()).partes.S.prazo) + 1000);
  assert.equal((await x.ler()).estado, 'expirou');
  assert.equal(reservasGravadas(x.env)[x.numero].livre, true);
  x.ifp.pagar(x.pid('S'), { metodo: 'MB', cents: (await x.ler()).partes.S.cents });
  assert.equal(await callback(x.env, x.pid('S')), 200);
  let enc = await x.ler();
  assert.equal(enc.estado, 'reservada');
  assert.equal(reservasGravadas(x.env)[x.numero].segura_ate, null, 'as peças voltaram, firmes');
  rede.repor();

  // B: expirou e outra festa ficou com a peça → o pagamento fica no histórico, o estado não muda
  x = await online({ metodo: 'MB', sobre: { itens: [LOVE()] } });
  rede = x.rede;
  const festa = (await x.ler()).festa.data;
  await varrer(x.env, Date.parse((await x.ler()).partes.T.prazo) + 1000);
  const outra = await checkout(x.env, pedidoValido({ itens: [LOVE()], festa, cliente: { nome: 'Outra Pessoa', email: 'outra@exemplo.pt', telefone: '936000111' } }));
  assert.equal(outra.status, 200, outra.texto);
  x.env.EMAIL.enviados.length = 0;
  x.ifp.pagar(x.pid('T'), { metodo: 'MB', cents: (await x.ler()).total_cents });
  assert.equal(await callback(x.env, x.pid('T')), 200);
  enc = await x.ler();
  assert.equal(enc.estado, 'expirou', 'as peças são da outra festa');
  assert.match(enc.historico.at(-1).nota, /A ifthenpay recebeu 45,00 € \(Multibanco\) para o total com a encomenda «expirou», e as peças já não estão livres nestas datas/);
  assert.equal(enc.partes.T.pago_em !== undefined, true, 'o pagamento fica registado (para o reembolso)');
  assert.deepEqual(x.env.EMAIL.enviados.map((m) => m.to), [DONO], 'só o dono, para devolver');
  assert.match(x.env.EMAIL.enviados[0].subject, /Pagamento recebido numa encomenda «expirou»/);
  assert.equal(reservasGravadas(x.env)[outra.json.encomenda].segura_ate !== undefined, true);
  assert.equal(reservasGravadas(x.env)[x.numero].livre, true, 'a da encomenda expirada continua solta');
});

/* OS CENÁRIOS SÃO FEITOS DAS MESMAS PEÇAS (1 dez 2026): o «Cenário Encanto» leva o Arco Triplo Real, o Trio de
   Cilindros e a Mesa de Ripas do stock; alugá-lo segura-as, e o calendário de um cenário vê as peças. */
const CENARIO = (sobre = {}) => ({ id: 'cenario-encanto', modo: 'aluguer', cor: 'base', tamanho: null, texto: null, digito: null, qtd: 1, ...sobre });

test('um cenário segura as peças de que é feito: com 2 arcos alugados à parte, o 3.º vai no cenário e um 4.º já não há; a linha grava as peças', async () => {
  const env = comecar();
  const festa = festaLonge();
  let r = await checkout(env, pedidoValido({ festa, itens: [ARCO({ qtd: 2 })] }));
  assert.equal(r.status, 200, r.texto);
  r = await checkout(env, pedidoValido({ festa, itens: [CENARIO()] }));
  assert.equal(r.status, 200, r.texto);
  const enc = await lerKV(env, r.json.encomenda);
  assert.deepEqual(enc.linhas[0].componentes.map((c) => [c.id, c.qtd]), [['arco-triplo-real', 1], ['trio-cilindros', 1], ['mesa-ripas', 1]]);
  const reserva = reservasGravadas(env)[r.json.encomenda];
  assert.deepEqual(reserva.itens.map((x) => [x.id, x.qtd]).sort(), [['arco-triplo-real', 1], ['cenario-encanto', 1], ['mesa-ripas', 1], ['trio-cilindros', 1]]);
  // o arco acabou: nem avulso, nem noutro cenário que o leve (o «Cenário Amor»)
  r = await checkout(env, pedidoValido({ festa, itens: [ARCO()] }));
  assert.equal(r.status, 409);
  assert.ok(r.json.falta.every((f) => f.id === 'arco-triplo-real' && f.livres === 0));
  r = await checkout(env, pedidoValido({ festa, itens: [CENARIO({ id: 'cenario-amor' })] }));
  assert.equal(r.status, 409, r.texto);
  assert.match(r.json.erro, /«Arco Triplo Real»/);
  // noutra semana há outra vez
  r = await checkout(env, pedidoValido({ festa: somar(festa, 7), itens: [CENARIO({ qtd: 2 })] }));
  assert.equal(r.status, 200, r.texto);
});

test('GET /ocupacao: um cenário aparece ocupado quando as peças dele estão todas fora, mesmo sem ninguém o ter alugado', async () => {
  const env = comecar();
  const festa = festaLonge();
  const r = await checkout(env, pedidoValido({ festa, itens: [ARCO({ qtd: 3 })] }));
  assert.equal(r.status, 200, r.texto);
  const o = (await ocupacao(env, somar(festa, -1), somar(festa, 2))).json.ocupacao;
  const janela = (n) => Object.fromEntries(diasDe(somar(festa, -1), somar(festa, 2)).map((d) => [d, n]));
  assert.deepEqual(o['arco-triplo-real'], janela(3));
  // o Cenário Encanto tem stock 2 e o Cenário Amor 1: sem arcos, nenhum se monta
  assert.deepEqual(o['cenario-encanto'], janela(2));
  assert.deepEqual(o['cenario-amor'], janela(1));
  assert.equal(o['cenario-nuvem'], undefined, 'um cenário sem o arco fica livre');
});

test('a folga entre alugueres (entregas.aluguer.folgaDias): as peças ficam presas o dia a seguir a voltarem; com folga 0, não', async () => {
  const env = comecar();
  const sabado = festaLonge();          // levanta sexta, devolve segunda; com a folga, presas até terça
  for (let i = 0; i < 3; i++) assert.equal((await checkout(env, pedidoValido({ festa: sabado }))).status, 200);
  let r = await checkout(env, pedidoValido({ festa: somar(sabado, 4) }));   // levanta terça (a folga)
  assert.equal(r.status, 409, 'terça é a folga da limpeza');
  assert.deepEqual(r.json.falta.map((f) => f.dia), [somar(sabado, 3)]);
  r = await checkout(env, pedidoValido({ festa: somar(sabado, 5) }));       // levanta quarta
  assert.equal(r.status, 200, r.texto);
  // sem folga no conteúdo, a terça fica livre
  const env0 = envIfthenpay();
  rede.repor();
  rede = redeFalsa({ catalogo: (() => { const c = catalogoBase(); c.entregas.aluguer.folgaDias = 0; return c; })() });
  for (let i = 0; i < 3; i++) assert.equal((await checkout(env0, pedidoValido({ festa: sabado }))).status, 200);
  r = await checkout(env0, pedidoValido({ festa: somar(sabado, 4) }));
  assert.equal(r.status, 200, r.texto);
});
