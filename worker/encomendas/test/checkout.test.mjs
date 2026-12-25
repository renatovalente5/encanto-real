/* O POST /checkout de ponta a ponta (docs/ENCOMENDAS.md, §3): a forma da encomenda e das partes, as
   validações (cada `campo`), as contas refeitas com as regras do site (409 «precos»), a tentativa repetida,
   o sinal, os cupões com o índice do cliente, os modos, o CORS e o travão. Sem rede: o catálogo, a ifthenpay
   e o email são de faz-de-conta. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../index.js';
import { RE_ID, RE_CHAVE } from '../encomenda.js';
import { contarNoIndice, chaveDoIndice } from '../clientes.js';
import {
  catalogoBase, envIfthenpay, redeFalsa, pedir, pedidoValido, totaisDoSite, ARCO, moradaValida, festaLonge, hoje, somar,
  proximo, SITE, CHAVES, reservasGravadas,
} from './ajuda.mjs';

let rede;
afterEach(() => { if (rede) rede.repor(); rede = null; });
const comecar = (cat = catalogoBase()) => { rede = redeFalsa({ catalogo: cat }); return envIfthenpay(); };
const checkout = (env, corpo, cabecalhos) => pedir(worker, env, 'POST', '/checkout', { corpo, cabecalhos });
const lerKV = async (env, id) => JSON.parse(await env.ORDERS.get(`order:${id}`));
const DESLIGADOS = 'Os pagamentos no site ainda não estão ligados.';

test('a encomenda com sinal: a resposta do contrato, a forma no KV (as partes S e R), os metadados e a reserva das peças', async () => {
  const env = comecar();
  const corpo = pedidoValido({ entrega: moradaValida(), pagamento: 'sinal' });
  assert.deepEqual([corpo.total_cents, corpo.agora_cents], [6000, 2250], 'o exemplo do contrato: 45 € + 15 € de entrega; sinal de 50 % do aluguer');
  const r = await checkout(env, corpo);
  assert.equal(r.status, 200, r.texto);
  assert.match(r.json.encomenda, RE_ID);
  assert.match(r.json.chave, RE_CHAVE);
  assert.deepEqual({ ...r.json, encomenda: 'x', chave: 'y' }, {
    encomenda: 'x', chave: 'y', estado: 'pendente', total_cents: 6000, agora_cents: 2250, parte: 'S', metodo: 'MBWAY',
    proxima: `${SITE}/pagar/?e=${r.json.encomenda}&c=${r.json.chave}`, sai: false,
  });
  const id = r.json.encomenda;
  const enc = await lerKV(env, id);
  const festa = corpo.festa;
  // a folga entre alugueres (1 dia) e o fim do resto (7 dias antes) vêm do conteúdo (entregas.aluguer)
  assert.deepEqual(enc.festa, { data: festa, levantar: somar(festa, -1), devolver: somar(festa, 2), nome: 'Aniversário da Rita', folga: 1, ate_resto: somar(festa, -7) }, 'sábado: devolve-se na segunda');
  assert.deepEqual(enc.entrega, { escolha: 'entrega', morada: 'Rua das Flores, 10', codigoPostal: '4740-161', localidade: 'Esposende', zona: 'z1', janela: 'manha' });
  assert.deepEqual(enc.linhas, [{ id: 'arco-triplo-real', nome: 'Arco Triplo Real', modo: 'aluguer', qtd: 1, cor: 'branco', cor_nome: 'Branco', tamanho: null, tamanho_nome: null, digito: null, texto: null, unidade_cents: 4500, total_cents: 4500, caucao_cents: 4000 }]);
  assert.deepEqual([enc.subtotal_cents, enc.desconto_cents, enc.motivo_desconto, enc.cupao, enc.envio_cents, enc.caucao_cents, enc.total_cents, enc.agora_cents], [4500, 0, null, null, 1500, 4000, 6000, 2250]);
  assert.equal(enc.pagamento, 'sinal');
  assert.deepEqual(Object.keys(enc.partes), ['S', 'R']);
  const pid = `ER${id.slice(5, 11)}${id.slice(12)}`;
  assert.equal(enc.partes.S.id, `${pid}S`);
  assert.equal(enc.partes.S.cents, 2250);
  assert.equal(enc.partes.S.metodo, 'MBWAY');
  assert.equal(enc.partes.S.pedidos.length, 1);
  assert.match(enc.partes.S.mbway.requestId, /^MBW/);
  assert.deepEqual({ ...enc.partes.R }, { id: `${pid}R`, cents: 3750, metodo: null, prazo: null, pedidos: [], ate: somar(festa, -7) }, 'a R nasce sem pedidos');
  assert.deepEqual(enc.cliente, { nome: 'Ana Maria Silva', email: 'ana@exemplo.pt', telefone: '912345678', nif: '123456789' });
  assert.equal(enc.notas, 'Portão verde');
  assert.equal(enc.termos.pagina, `${SITE}/termos/`);
  assert.deepEqual(enc.historico.map((h) => [h.estado, h.por]), [['pendente', 'site']]);
  // os metadados da lista (a varredura e os lembretes escolhem por eles)
  const m = env.ORDERS.dados.get(`order:${id}`).metadata;
  assert.deepEqual({ ...m, criada_em: 'x', actualizada_em: 'x', prazo: 'p' }, {
    estado: 'pendente', entrega: 'entrega', total_cents: 6000, agora_cents: 2250, falta_cents: 6000, criada_em: 'x', actualizada_em: 'x',
    nome: 'Ana Maria Silva', telefone: '912345678', email: 'ana@exemplo.pt', festa, ate: somar(festa, -7), prazo: 'p', linhas: [['Arco Triplo Real', 1, 'a', 'arco-triplo-real', 'branco']],
  });
  assert.equal(m.prazo, enc.partes.S.prazo);
  // a reserva das peças, segura até ao prazo do pagamento (e a margem da varredura)
  const reserva = reservasGravadas(env)[id];
  assert.deepEqual({ ...reserva, segura_ate: 's', em: 'e' }, { encomenda: id, itens: [{ id: 'arco-triplo-real', qtd: 1, nome: 'Arco Triplo Real' }], de: somar(festa, -1), ate: somar(festa, 2), folga: 1, festa, segura_ate: 's', versao: enc.versao, em: 'e' });
  assert.ok(Date.parse(reserva.segura_ate) > Date.parse(enc.partes.S.prazo), 'a agenda segura um pouco mais do que o prazo');
  // o pedido à ifthenpay: o id da parte, o valor do sinal e o telemóvel, nada de dados pessoais
  const [mbway] = rede.ifthenpay().filter((c) => c.caminho === '/spg/payment/mbway');
  assert.deepEqual({ ...mbway.json, description: undefined }, { mbWayKey: CHAVES.MBWAY, orderId: `${pid}S`, amount: '22.50', mobileNumber: '351#912345678', description: undefined });
  assert.match(mbway.json.description, /^Encanto Real ER-.+ \(sinal\)$/);
  assert.doesNotMatch(mbway.corpo, /Ana|exemplo\.pt|Flores|123456789/);
});

test('as validações: cada recusa diz o campo e não grava nada nem pede nada à ifthenpay', async () => {
  const env = comecar();
  const longe = festaLonge();
  const casos = [
    [{ itens: [] }, 'itens', /vazio/],
    [{ itens: [ARCO({ id: 'nao-existe' })] }, 'itens', /já não está na loja/],
    [{ itens: [ARCO({ modo: 'emprestimo' })] }, 'itens', /alugar ou comprar/],
    [{ itens: [{ id: 'nome-personalizado', modo: 'aluguer', cor: 'branco', texto: 'Sofia', qtd: 1 }] }, 'itens', /não se aluga/],
    [{ itens: [ARCO({ cor: 'roxo' })] }, 'itens', /cor não existe/],
    [{ itens: [{ id: 'painel-redondo', modo: 'aluguer', cor: 'branco', tamanho: '300', qtd: 1 }] }, 'itens', /tamanho não existe/],
    [{ itens: [ARCO({ tamanho: 'g' })] }, 'itens', /não tem tamanhos/],
    [{ itens: [{ id: 'nome-personalizado', modo: 'compra', cor: 'branco', texto: 'A'.repeat(41), qtd: 1 }], entrega: { escolha: 'levantamento' } }, 'itens', /mais de 40 letras/],
    [{ itens: [{ id: 'nome-personalizado', modo: 'compra', cor: 'branco', texto: '  ', qtd: 1 }] }, 'itens', /Falta o nome/],
    [{ itens: [{ id: 'numero-gigante', modo: 'aluguer', cor: 'branco', digito: 10, qtd: 1 }] }, 'itens', /número \(de 0 a 9\)/],
    [{ itens: [ARCO({ qtd: 0 })] }, 'itens', /de 1 a 20/],
    [{ itens: [ARCO({ qtd: 21 })] }, 'itens', /de 1 a 20/],
    [{ itens: [ARCO({ qtd: 1.5 })] }, 'itens', /de 1 a 20/],
    [{ festa: undefined }, 'festa', /data da festa/],
    [{ festa: somar(hoje(), 2) }, 'festa', /3 dias/],
    [{ festa: somar(hoje(), 400) }, 'festa', /um ano/],
    [{ festa: '2027-02-30' }, 'festa', /data da festa/],
    [{ nomeFesta: 'F'.repeat(81) }, 'nomeFesta', /80 letras/],
    [{ entrega: { escolha: 'drone' } }, 'entrega', /como recebe/],
    [{ entrega: moradaValida({ escolha: 'transportadora' }) }, 'entrega', /não vão pela transportadora/],
    [{ entrega: moradaValida({ morada: '' }) }, 'morada', /morada/],
    [{ entrega: moradaValida({ codigoPostal: '4740' }) }, 'codigoPostal', /4740-000/],
    [{ entrega: moradaValida({ codigoPostal: '1000-001' }) }, 'codigoPostal', /fora das nossas zonas/],
    [{ entrega: moradaValida({ localidade: '' }) }, 'localidade', /localidade/],
    [{ cliente: { nome: 'A', email: 'ana@exemplo.pt', telefone: '912345678' } }, 'nome', /seu nome/],
    [{ cliente: { nome: 'N'.repeat(81), email: 'ana@exemplo.pt', telefone: '912345678' } }, 'nome', /80 letras/],
    [{ cliente: { nome: 'Ana Silva', email: 'ana', telefone: '912345678' } }, 'email', /email completo/],
    [{ cliente: { nome: 'Ana Silva', email: 'ana@exemplo.pt', telefone: '12345' } }, 'telefone', /9 algarismos/],
    [{ cliente: { nome: 'Ana Silva', email: 'ana@exemplo.pt', telefone: '912345678', nif: '111111111' } }, 'nif', /NIF/],
    [{ notas: 'n'.repeat(501) }, 'notas', /500 letras/],
    [{ termos: false }, 'termos', /aceite os termos/],
    [{ cupao: 'NAOEXISTE' }, 'cupao', /^Este código não existe\.$/],
    [{ pagamento: 'metade' }, 'pagamento', /tudo agora ou só o sinal/],
    [{ pagamento: 'sinal', festa: somar(hoje(), 5) }, 'pagamento', /mais de 7 dias/],
    [{ pagamento: 'sinal', itens: [ARCO(), { id: 'boleira', modo: 'compra', cor: 'branco', qtd: 1 }] }, 'pagamento', /só de alugueres/],
    [{ metodo: 'PAYPAL' }, 'metodo', /Escolha como quer pagar/],
    [{ metodo: 'MBWAY', telemovel: '253123456', cliente: { nome: 'Ana Silva', email: 'ana@exemplo.pt', telefone: '253123456' } }, 'telemovel', /telemóvel português/],
  ];
  for (const [sobre, campo, re] of casos) {
    const r = await checkout(env, pedidoValido({ festa: longe, ...sobre }));
    assert.equal(r.status, 400, `${campo}: ${r.texto}`);
    assert.equal(r.json.campo, campo, r.texto);
    assert.match(r.json.erro, re, campo);
  }
  const metodo = await checkout(env, pedidoValido({ metodo: 'PAYPAL' }));
  assert.deepEqual(metodo.json.metodos, ['MBWAY', 'MB', 'CCARD'], 'a lista dos ligados vai com o 400');
  assert.equal(env.ORDERS.escritas, 0, 'um pedido recusado não gasta escritas');
  assert.equal(rede.ifthenpay().length, 0);
  assert.equal((await checkout(env, '{nao é json')).status, 400);
  assert.equal((await checkout(env, { x: 'a'.repeat(20000) })).status, 413);
});

test('as contas refeitas com as regras do site: entrega por zona, montagem, transportadora, tamanhos, letras, número, dia de semana', async () => {
  const env = comecar();
  const casos = [
    // a zona 2 com montagem: 45 + 25 + 20
    [{ entrega: moradaValida({ escolha: 'montagem', codigoPostal: '4900-001', localidade: 'Viana do Castelo' }) }, 9000, { envio_cents: 4500, zona: 'z2' }],
    // o tamanho de 2 m do painel redondo: 45 €; duas unidades do número 5: 2 × 15 €
    [{ itens: [{ id: 'painel-redondo', modo: 'aluguer', cor: 'rosa', tamanho: '200', qtd: 1 }, { id: 'numero-gigante', modo: 'aluguer', cor: 'dourado', digito: 5, qtd: 2 }] }, 7500, { linhas: ['Rosa|Ø 2,00 m|null', 'Dourado|null|5'] }],
    // compra com nome, pela transportadora: 32 € com 5 letras incluídas + 3 € por cada letra a mais + 19 € de envio
    [{ itens: [{ id: 'nome-personalizado', modo: 'compra', cor: 'dourado', texto: 'Maria Sofia', qtd: 1 }], festa: null, entrega: moradaValida({ escolha: 'transportadora', codigoPostal: '1000-001', localidade: 'Lisboa' }) }, 3200 + 5 * 300 + 1900, { envio_cents: 1900 }],
    // a zona 1 é grátis a partir de 150 €
    [{ itens: [{ id: 'cenario-amor', modo: 'aluguer', cor: 'base', qtd: 1 }, ARCO()], entrega: moradaValida() }, 15500, { envio_cents: 0 }],
  ];
  for (const [sobre, total, conf] of casos) {
    const corpo = pedidoValido(sobre);
    assert.equal(corpo.total_cents, total, JSON.stringify(sobre));
    const r = await checkout(env, corpo);
    assert.equal(r.status, 200, r.texto);
    const enc = await lerKV(env, r.json.encomenda);
    assert.equal(enc.total_cents, total);
    if ('envio_cents' in conf) assert.equal(enc.envio_cents, conf.envio_cents);
    if (conf.zona) assert.equal(enc.entrega.zona, conf.zona);
    if (conf.linhas) assert.deepEqual(enc.linhas.map((l) => `${l.cor_nome}|${l.tamanho_nome}|${l.digito}`), conf.linhas);
  }
  // numa festa de segunda a quinta, o aluguer fica 15 % mais barato (o desconto do site)
  const terca = proximo(2, 20);
  const corpo = pedidoValido({ festa: terca });
  assert.equal(corpo.total_cents, 4500 - 675);
  const r = await checkout(env, corpo);
  assert.equal(r.status, 200, r.texto);
  const enc = await lerKV(env, r.json.encomenda);
  assert.deepEqual([enc.desconto_cents, enc.motivo_desconto, enc.cupao], [675, 'semana', null]);
  // uma compra sem aluguer não leva festa (a que vier não conta)
  const compra = await checkout(env, pedidoValido({ itens: [{ id: 'boleira', modo: 'compra', cor: 'rosa', qtd: 1 }] }));
  assert.equal(compra.status, 200, compra.texto);
  assert.equal((await lerKV(env, compra.json.encomenda)).festa, null);
  assert.equal(reservasGravadas(env)[compra.json.encomenda], undefined, 'só compras: nada na agenda');
});

test('409 «precos» quando o total ou o «agora» do site não batem com as contas do Worker', async () => {
  const env = comecar();
  for (const [mudar, certos] of [[{ total_cents: 4499 }, [4500, 4500]], [{ pagamento: 'sinal', agora_cents: 2251 }, [4500, 2250]]]) {
    const r = await checkout(env, pedidoValido(mudar));
    assert.equal(r.status, 409, r.texto);
    assert.deepEqual(r.json, { erro: 'Os preços mudaram entretanto. Veja o total outra vez e carregue em Pagar.', campo: 'precos', total_cents: certos[0], agora_cents: certos[1] }, 'com os totais de cá');
  }
  // o preço mudou no catálogo depois de o site o mostrar
  const cat = catalogoBase();
  const corpo = pedidoValido();
  cat.produtos.find((p) => p.id === 'arco-triplo-real').aluguer.preco = 50;
  rede.repor();
  rede = redeFalsa({ catalogo: cat });
  const r = await checkout(env, corpo);
  assert.equal(r.status, 409);
  assert.equal(r.json.campo, 'precos');
  assert.equal(env.ORDERS.escritas, 0);
  assert.equal(Object.keys(reservasGravadas(env)).length, 0, 'nada se segurou na agenda');
});

test('a mesma tentativa duas vezes (a resposta perdeu-se) dá a mesma encomenda, e um pedido só à ifthenpay', async () => {
  const env = comecar();
  const corpo = pedidoValido({ pedido: 'tentativa-abc123def456ghi' });
  const a = await checkout(env, corpo);
  const b = await checkout(env, corpo);
  assert.equal(a.status, 200, a.texto);
  assert.deepEqual(b.json, a.json);
  assert.equal([...env.ORDERS.dados.keys()].filter((k) => k.startsWith('order:')).length, 1);
  assert.equal(rede.ifthenpay().filter((c) => c.caminho === '/spg/payment/mbway').length, 1);
  assert.equal(env.ORDERS.dados.get('idem:tentativa-abc123def456ghi').ttl, 86400, 'guarda-se um dia');
  const c = await checkout(env, pedidoValido({ pedido: 'outra-tentativa-123456789' }));
  assert.notEqual(c.json.encomenda, a.json.encomenda, 'outra tentativa, outra encomenda');
});

test('o sinal: só num carrinho só de alugueres com a festa a mais de 7 dias; senão paga-se tudo (T)', async () => {
  const env = comecar();
  const oitoDias = somar(hoje(), 8);
  const sinal = await checkout(env, pedidoValido({ pagamento: 'sinal', festa: oitoDias }));
  assert.equal(sinal.status, 200, sinal.texto);
  assert.equal(sinal.json.parte, 'S');
  assert.equal((await lerKV(env, sinal.json.encomenda)).partes.R.ate, somar(hoje(), 1), 'o resto até 7 dias antes da festa');
  const seteDias = await checkout(env, pedidoValido({ pagamento: 'sinal', festa: somar(hoje(), 7) }));
  assert.equal(seteDias.status, 400);
  assert.equal(seteDias.json.campo, 'pagamento');
  const total = await checkout(env, pedidoValido({ festa: somar(hoje(), 3) }));
  assert.equal(total.status, 200, total.texto);
  assert.equal(total.json.parte, 'T');
  assert.equal(total.json.agora_cents, total.json.total_cents);
  assert.deepEqual(Object.keys((await lerKV(env, total.json.encomenda)).partes), ['T']);
});

test('os cupões do catálogo: o valor e o mínimo; os de primeira encomenda e de clientes pelo índice; um já usado; o dia de semana ganha quando é maior', async () => {
  const env = comecar();
  // FESTA5: 5 € a partir de 40 €
  const festa5 = await checkout(env, pedidoValido({ cupao: 'festa5' }));
  assert.equal(festa5.status, 200, festa5.texto);
  let enc = await lerKV(env, festa5.json.encomenda);
  assert.deepEqual([enc.total_cents, enc.desconto_cents, enc.motivo_desconto, enc.cupao], [4000, 500, 'cupao', 'FESTA5']);
  const pouco = await checkout(env, pedidoValido({ cupao: 'FESTA5', itens: [{ id: 'boleira', modo: 'aluguer', cor: 'branco', qtd: 1 }] }));
  assert.equal(pouco.status, 400);
  assert.deepEqual(pouco.json, { erro: 'Este código pede um mínimo de 40 €.', campo: 'cupao' });
  // NATAL15 é só dos cenários
  const natal = await checkout(env, pedidoValido({ cupao: 'NATAL15' }));
  assert.deepEqual(natal.json, { erro: 'Este código não se aplica a estas peças.', campo: 'cupao' });
  // BEMVINDO10: a primeira encomenda (o índice do cliente vazio) passa; depois de uma paga, não
  const bem = await checkout(env, pedidoValido({ cupao: 'BEMVINDO10', cliente: { nome: 'Rui Costa', email: 'rui@exemplo.pt', telefone: '936000111' } }));
  assert.equal(bem.status, 200, bem.texto);
  // VOLTA10: só para quem já encomendou
  const volta = await checkout(env, pedidoValido({ cupao: 'VOLTA10', cliente: { nome: 'Rui Costa', email: 'rui@exemplo.pt', telefone: '936000111' } }));
  assert.deepEqual(volta.json, { erro: 'Este código é para a próxima festa, depois da primeira encomenda.', campo: 'cupao' });
  await contarNoIndice(env, { encomenda: bem.json.encomenda, cliente: { email: 'RUI@exemplo.pt ' }, cupao: 'BEMVINDO10' });
  const indice = JSON.parse(await env.ORDERS.get(await chaveDoIndice('rui@exemplo.pt')));
  assert.deepEqual(indice, { pagas: 1, cupoes: ['BEMVINDO10'], encomendas: [bem.json.encomenda] });
  assert.ok(![...env.ORDERS.dados.keys()].some((k) => k.includes('@')), 'o índice guarda o resumo do email, nunca o email');
  const cliente = { nome: 'Rui Costa', email: 'rui@exemplo.pt', telefone: '936000111' };
  const outra = await checkout(env, pedidoValido({ cupao: 'BEMVINDO10', cliente }));
  assert.deepEqual(outra.json, { erro: 'Já usou este código.', campo: 'cupao' });
  // o site, que não sabe que já é cliente (o índice está cá), mostrou o total sem o desconto: 409, com o total
  // de cá para o finalizar o mostrar
  const voltaAgora = await checkout(env, pedidoValido({ cupao: 'VOLTA10', cliente }));
  assert.equal(voltaAgora.status, 409, voltaAgora.texto);
  assert.deepEqual([voltaAgora.json.campo, voltaAgora.json.total_cents, voltaAgora.json.agora_cents], ['precos', 4050, 4050]);
  const comDesconto = await checkout(env, { ...pedidoValido({ cupao: 'VOLTA10', cliente }), ...totaisDoSite(pedidoValido({ cupao: 'VOLTA10', cliente }), catalogoBase(), { primeiraEncomenda: false }) });
  assert.equal(comDesconto.status, 200, comDesconto.texto);
  enc = await lerKV(env, comDesconto.json.encomenda);
  assert.deepEqual([enc.desconto_cents, enc.cupao], [450, 'VOLTA10']);
  // numa terça-feira, os 15 % (6,75 €) ganham aos 5 € do FESTA5: o cupão não se recusa, mas não conta
  const terca = await checkout(env, pedidoValido({ cupao: 'FESTA5', festa: proximo(2, 20) }));
  assert.equal(terca.status, 200, terca.texto);
  enc = await lerKV(env, terca.json.encomenda);
  assert.deepEqual([enc.desconto_cents, enc.motivo_desconto, enc.cupao], [675, 'semana', null]);
});

test('os modos: «desligados» (o catálogo sem pagamentos, ou MODO) e «online» sem métodos dão 503; /metodos diz o modo', async () => {
  const semPagamentos = catalogoBase();
  delete semPagamentos.pagamentos;
  let env = comecar(semPagamentos);
  let r = await checkout(env, pedidoValido());
  assert.equal(r.status, 503);
  assert.deepEqual(r.json, { erro: DESLIGADOS });
  r = await pedir(worker, env, 'GET', '/metodos');
  assert.deepEqual(r.json, { modo: 'desligados', metodos: [] });
  rede.repor();
  env = comecar();
  r = await pedir(worker, env, 'GET', '/metodos');
  assert.deepEqual(r.json, { modo: 'online', metodos: ['MBWAY', 'MB', 'CCARD'] });
  r = await checkout(envIfthenpay({ MODO: 'desligados' }), pedidoValido());
  assert.equal(r.status, 503, 'o travão de emergência');
  r = await checkout(envIfthenpay({ IFTHENPAY_BACKOFFICE_KEY: '' }), pedidoValido());
  assert.deepEqual([r.status, r.json.erro], [503, DESLIGADOS], 'sem a chave que confirma os pagamentos, nenhum método');
  r = await pedir(worker, envIfthenpay({ IFTHENPAY_ACCOUNTS: `MB|${CHAVES.MB}` }), 'GET', '/metodos');
  assert.deepEqual(r.json.metodos, ['MB']);
  assert.equal(rede.ifthenpay().length, 0);
  // o catálogo em baixo: 503, sem gastar o KV
  rede.repor();
  rede = redeFalsa({ catalogo: null });
  env = envIfthenpay();
  r = await checkout(env, pedidoValido());
  assert.equal(r.status, 503);
  assert.match(r.json.erro, /confirmar os preços/);
  assert.equal(env.ORDERS.escritas, 0);
});

test('CORS: o domínio passa; o site local só com ENCOMENDAS_LOCAL=1; uma origem estranha leva 403; o OPTIONS responde às rotas públicas', async () => {
  const env = comecar();
  const boa = await checkout(env, pedidoValido(), { Origin: 'https://encantoreal.pt' });
  assert.equal(boa.status, 200, boa.texto);
  assert.equal(boa.headers.get('Access-Control-Allow-Origin'), 'https://encantoreal.pt');
  assert.equal(boa.headers.get('Vary'), 'Origin');
  for (const rota of ['/checkout', '/encomenda', '/pagar', '/metodos', '/ocupacao']) {
    const o = await pedir(worker, env, 'OPTIONS', rota, { cabecalhos: { Origin: 'https://encantoreal.pt', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(o.status, 204, rota);
    assert.match(o.headers.get('Access-Control-Allow-Methods'), /POST/);
  }
  assert.equal((await pedir(worker, env, 'OPTIONS', '/painel/saude', { cabecalhos: { Origin: 'https://encantoreal.pt' } })).status, 401, 'o painel não tem CORS');
  const local = { Origin: 'http://localhost:4321' };
  assert.equal((await pedir(worker, env, 'GET', '/metodos', { cabecalhos: local })).status, 403, 'em produção o localhost não passa');
  assert.equal((await pedir(worker, envIfthenpay({ ALLOWED_ORIGINS: 'https://encantoreal.pt,http://localhost:4321' }), 'GET', '/metodos', { cabecalhos: local })).status, 403, 'nem posto por engano nas vars');
  const comLocal = await pedir(worker, envIfthenpay({ ENCOMENDAS_LOCAL: '1' }), 'GET', '/metodos', { cabecalhos: local });
  assert.equal(comLocal.status, 200);
  assert.equal(comLocal.headers.get('Access-Control-Allow-Origin'), 'http://localhost:4321');
  const ma = await checkout(env, pedidoValido(), { Origin: 'https://malandro.example' });
  assert.equal(ma.status, 403);
  assert.equal(ma.headers.get('Access-Control-Allow-Origin'), null);
  const semOrigem = await pedir(worker, env, 'GET', '/');
  assert.deepEqual(semOrigem.json, { ok: true, servico: 'encanto-real-encomendas' });
  assert.equal(semOrigem.headers.get('Access-Control-Allow-Origin'), null, 'sem Origin não há cabeçalhos CORS');
  assert.equal((await pedir(worker, env, 'GET', '/checkout')).status, 405);
  assert.equal((await pedir(worker, env, 'POST', '/ocupacao', { corpo: {} })).status, 405);
  assert.equal((await pedir(worker, env, 'GET', '/nada')).status, 404);
});

test('o travão: 429 quando o binding da Cloudflare diz que chega; sem ele, o de memória (10 por minuto por IP)', async () => {
  const env = comecar();
  let n = 0;
  const travado = envIfthenpay({ TRAVAO_CHECKOUT: { limit: async ({ key }) => { assert.equal(key, 'checkout:1.2.3.4'); n += 1; return { success: n <= 2 }; } } });
  const cab = { 'CF-Connecting-IP': '1.2.3.4' };
  assert.equal((await checkout(travado, pedidoValido(), cab)).status, 200);
  assert.equal((await checkout(travado, pedidoValido(), cab)).status, 200);
  const r = await checkout(travado, pedidoValido(), cab);
  assert.equal(r.status, 429);
  assert.match(r.json.erro, /Demasiadas tentativas/);
  const semBinding = envIfthenpay({ TRAVAO_CHECKOUT: undefined });
  let ultimo = 0;
  for (let i = 0; i < 11; i++) ultimo = (await checkout(semBinding, pedidoValido({ termos: false }), { 'CF-Connecting-IP': '9.9.9.9' })).status;
  assert.equal(ultimo, 429);
  void env;
});

test('a encomenda pela transportadora (só compras, com nome): a forma das linhas, sem caução nem agenda', async () => {
  const env = comecar();
  const r = await checkout(env, pedidoValido({ itens: [{ id: 'quadro-primeiro-ano', modo: 'compra', cor: 'rosa', texto: 'Leonor', qtd: 2 }], entrega: moradaValida({ escolha: 'transportadora', janela: null }), metodo: 'CCARD' }));
  assert.equal(r.status, 200, r.texto);
  assert.equal(r.json.sai, true, 'o cartão sai para o formulário da ifthenpay');
  const enc = await lerKV(env, r.json.encomenda);
  const nome = catalogoBase().produtos.find((p) => p.id === 'quadro-primeiro-ano').nome;
  // (a `personalizacao` desde 1 dez 2026, docs/PERSONALIZADOS.md §3: o texto de sempre, com o rótulo do campo)
  assert.deepEqual(enc.linhas[0], { id: 'quadro-primeiro-ano', nome, modo: 'compra', qtd: 2, cor: 'rosa', cor_nome: 'Rosa', tamanho: null, tamanho_nome: null, digito: null, texto: 'Leonor', personalizacao: [{ rotulo: 'O nome', valor: 'Leonor' }], unidade_cents: 4500, total_cents: 9000, caucao_cents: 0, prazo_dias: 7 });
  assert.equal(enc.total_cents, 9000 + 1900);
  assert.equal(enc.caucao_cents, 0);
  assert.equal(enc.entrega.escolha, 'transportadora');
  assert.equal(enc.entrega.zona, undefined, 'a transportadora não tem zonas');
  assert.equal(enc.envio_cents, 1900);
});
