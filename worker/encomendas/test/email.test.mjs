/* Os emails (docs/ENCOMENDAS.md, §10): todos em texto E HTML, curtos, com o logótipo, o número, as peças, as
   datas da festa (levantar · festa · devolver), a entrega, o que está pago e o que falta, a caução «paga-se
   na entrega» e os contactos; a linha sobre desistir só nas confirmações e sem empurrar ninguém; os do dono
   também com HTML; e NUNCA a frase proibida (a do botão do DL 24/2014, art. 5.º, que o Renato não quer em
   lado nenhum — nem aqui, por isso o padrão monta-se por pedaços). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mensagens, avisar, eur, remetenteDe, diaPT } from '../email.js';
import { envFalso, emailFalso, catalogoBase } from './ajuda.mjs';

const env = envFalso({ STORE_EMAIL: 'dono@exemplo.pt' });
const cat = catalogoBase();
const ARCO = { id: 'arco-triplo-real', nome: 'Arco Triplo Real', modo: 'aluguer', qtd: 1, cor: 'branco', cor_nome: 'Branco', tamanho: null, tamanho_nome: null, digito: null, texto: null, unidade_cents: 4500, total_cents: 4500, caucao_cents: 4000 };
/* A reserva do exemplo do contrato: o sinal pago por MB WAY, o resto por Multibanco até 9 de janeiro. */
const reserva = () => ({
  v: 1, encomenda: 'ER-20261201-K2Q9M7', chave: 'ABCDEFGHJKLMNPQRSTUV', estado: 'reservada',
  festa: { data: '2027-01-16', levantar: '2027-01-15', devolver: '2027-01-18', nome: 'Aniversário da Rita' },
  entrega: { escolha: 'entrega', morada: 'Rua das Flores, 10', codigoPostal: '4740-161', localidade: 'Esposende', zona: 'z1', janela: 'manha' },
  linhas: [{ ...ARCO }],
  subtotal_cents: 4500, desconto_cents: 0, motivo_desconto: null, cupao: null, envio_cents: 1500, caucao_cents: 4000, total_cents: 6000,
  pagamento: 'sinal', agora_cents: 2250,
  partes: {
    S: { id: 'ER261201K2Q9M7S', cents: 2250, metodo: 'MBWAY', prazo: '2026-12-01T11:00:00.000Z', pedidos: [{ metodo: 'MBWAY', em: '2026-12-01T10:00:00.000Z', requestId: 'MBW1' }], mbway: { requestId: 'MBW1', pedido_em: '2026-12-01T10:00:00.000Z' }, pago_em: '2026-12-01T10:02:00.000Z', pago_cents: 2250, metodo_pago: 'MBWAY', requestId_pago: 'MBW1', recebido_cents: 2250, pagamentos: 1 },
    R: { id: 'ER261201K2Q9M7R', cents: 3750, metodo: 'MB', prazo: '2027-01-10T12:59:59.000Z', ate: '2027-01-09', pedidos: [{ metodo: 'MB', em: '2027-01-07T10:00:00.000Z', requestId: 'MBR1' }], multibanco: { entidade: '12345', referencia: '123456789', expira: '2027-01-09', requestId: 'MBR1', pedido_em: '2027-01-07T10:00:00.000Z' } },
  },
  cliente: { nome: 'Ana Maria Silva', email: 'ana@exemplo.pt', telefone: '912345678', nif: '123456789' },
  notas: 'Portão verde',
  termos: { aceites_em: '2026-12-01T10:00:00.000Z', pagina: 'https://encantoreal.pt/termos/' },
  historico: [{ em: '2026-12-01T10:00:00.000Z', estado: 'pendente', por: 'site' }],
  criada_em: '2026-12-01T10:00:00.000Z', actualizada_em: '2026-12-01T10:02:00.000Z',
});
/* Tudo pago: o resto também. */
const tudoPago = () => { const e = reserva(); e.estado = 'paga'; Object.assign(e.partes.R, { pago_em: '2027-01-07T12:00:00.000Z', pago_cents: 3750, metodo_pago: 'MB', recebido_cents: 7500, pagamentos: 2 }); return e; };
/* Uma encomenda paga de uma vez (T): uma compra com nome e uma sem, pela transportadora. */
const compra = (linhas) => {
  const e = reserva();
  e.estado = 'paga';
  e.pagamento = 'total';
  e.festa = null;
  e.entrega = { escolha: 'transportadora', morada: 'Rua do Sol, 3', codigoPostal: '1000-001', localidade: 'Lisboa' };
  e.linhas = linhas;
  e.caucao_cents = 0;
  e.partes = { T: { id: 'ER261201K2Q9M7T', cents: 6000, metodo: 'CCARD', prazo: 'x', pedidos: [], pago_em: '2026-12-01T10:05:00.000Z', pago_cents: 6000, metodo_pago: 'CCARD' } };
  return e;
};
const QUADRO = { id: 'quadro-primeiro-ano', nome: 'Quadro O Meu Primeiro Ano', modo: 'compra', qtd: 1, cor: 'rosa', cor_nome: 'Rosa', tamanho: null, tamanho_nome: null, digito: null, texto: 'Leonor', unidade_cents: 4500, total_cents: 4500, caucao_cents: 0, prazo_dias: 7 };
const BOLEIRA = { id: 'boleira', nome: 'Boleira', modo: 'compra', qtd: 1, cor: 'rosa', cor_nome: 'Rosa', tamanho: null, tamanho_nome: null, digito: null, texto: null, unidade_cents: 2600, total_cents: 2600, caucao_cents: 0, prazo_dias: 7 };

const AO_CLIENTE = {
  confirmada: () => ({ ...tudoPago(), pagamento: 'total', partes: { T: { id: 'ER261201K2Q9M7T', cents: 6000, metodo: 'MB', pedidos: [], pago_em: '2026-12-01T10:05:00.000Z', pago_cents: 6000, metodo_pago: 'MB' } } }),
  reservada: reserva,
  resto: tudoPago,
  'multibanco:R': reserva,
  lembrete: reserva,
  pronta: () => ({ ...tudoPago(), entrega: { escolha: 'levantamento', local: 'Esposende', horario: 'Seg. a sáb., com hora marcada' } }),
  enviada: () => compra([BOLEIRA]),
  anulada: reserva,
  reembolsada: () => { const e = tudoPago(); e.estado = 'reembolsada'; e.partes.S.reembolsado_cents = 2250; e.partes.R.reembolsado_cents = 3750; return e; },
  expirou: () => ({ ...reserva(), estado: 'expirou', partes: { S: { ...reserva().partes.S, pago_em: undefined } } }),
};
const AO_DONO = ['confirmada', 'reservada', 'resto', 'atraso', 'paga-fora:R', 'pago-a-mais:R'];
const semAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

test('cada momento ao cliente: texto e HTML, curtos, com o número, o logótipo, a data e os contactos', () => {
  for (const [momento, fazer] of Object.entries(AO_CLIENTE)) {
    const m = mensagens(env, momento, fazer(), { cat, nota: 'CTT RR1', origem: 'ifthenpay' });
    assert.ok(m.cliente, momento);
    assert.ok(m.cliente.assunto.includes('ER-20261201-K2Q9M7'), `${momento}: o assunto leva o número`);
    assert.ok(m.cliente.texto.length > 100 && m.cliente.texto.length < 2000, `${momento}: curto (${m.cliente.texto.length})`);
    assert.match(m.cliente.texto, /^Olá Ana,\n/);
    assert.match(m.cliente.texto, /Encanto Real · 910 282 117 \(chamada para a rede móvel nacional\) · dono@exemplo\.pt$/);
    assert.match(m.cliente.html, /^<!DOCTYPE html/);
    assert.match(m.cliente.html, /<html lang="pt-PT"/);
    assert.match(m.cliente.html, /<img src="https:\/\/encantoreal\.pt\/media\/marca\/icone-192\.png" width="64" height="64" alt="Encanto Real"/);
    assert.match(m.cliente.html, /Encomenda ER-20261201-K2Q9M7 · 1 de dezembro de 2026/);
    assert.doesNotMatch(m.cliente.html, /<script/i);
    assert.doesNotMatch(m.cliente.texto, /undefined|null|NaN|\[object/, momento);
    assert.doesNotMatch(m.cliente.html, /undefined|NaN|\[object/, momento);
    assert.doesNotMatch(m.cliente.texto + m.cliente.html, /MBW1|MBR1|requestId/, `${momento}: sem os requestId`);
  }
});

const PROIBIDA = new RegExp(['obrigacao', 'de', 'pagar'].join(' '));
test('nunca a frase proibida do botão, em nenhum email (ao cliente ou ao dono), nem sem acentos', () => {
  for (const momento of [...Object.keys(AO_CLIENTE), ...AO_DONO]) {
    const fazer = AO_CLIENTE[momento] || tudoPago;
    const m = mensagens(env, momento, fazer(), { cat, nota: 'nota', origem: 'ifthenpay' });
    const tudo = semAcentos([m.cliente && m.cliente.assunto, m.cliente && m.cliente.texto, m.cliente && m.cliente.html, m.dono && m.dono.assunto, m.dono && m.dono.texto, m.dono && m.dono.html].filter(Boolean).join('\n'));
    assert.doesNotMatch(tudo, PROIBIDA, momento);
  }
});

test('a reserva: as peças, a caução «paga-se na entrega» fora do total, o sinal pago e o resto até quando, as datas da festa e a entrega', () => {
  const r = mensagens(env, 'reservada', reserva(), { cat }).cliente;
  assert.equal(r.assunto, 'Reserva confirmada — ER-20261201-K2Q9M7');
  assert.match(r.texto, /Recebemos o sinal de 22,50 €\. As peças estão reservadas para a sua festa\.\nFalta pagar 37,50 € até 9 de janeiro de 2027\. Pode pagar quando quiser, na página da encomenda\./);
  for (const linha of [
    '  1 × Arco Triplo Real (Aluguer · Branco) — 45,00 €',
    '  Subtotal: 45,00 €',
    '  Entrega e recolha: 15,00 €',
    '  Total: 60,00 €',
    '  Caução: 40,00 €, paga-se na entrega das peças e devolve-se quando voltam (não entra no total).',
    'PAGAMENTO\n  Sinal pago: 22,50 € (MB WAY)\n  Falta pagar: 37,50 € até 9 de janeiro de 2027',
    'FESTA — ANIVERSÁRIO DA RITA\n  Entregamos: sexta, 15 de janeiro (de manhã)\n  Festa: sábado, 16 de janeiro\n  Recolhemos: segunda, 18 de janeiro',
    'ENTREGA\n  Entrega e recolha em Rua das Flores, 10, 4740-161 Esposende.',
    'Pagar o resto: https://encantoreal.pt/pagar/?e=ER-20261201-K2Q9M7&c=ABCDEFGHJKLMNPQRSTUV',
  ]) assert.ok(r.texto.includes(linha), `falta: ${linha}\n---\n${r.texto}`);
  assert.match(r.html, /paga-se na entrega das peças/);
  assert.match(r.html, /45,00&nbsp;€/);
  assert.match(r.html, /IVA incluído à taxa legal em vigor\./);
  assert.match(r.html, /href="https:\/\/encantoreal\.pt\/pagar\/\?e=ER-20261201-K2Q9M7&amp;c=ABCDEFGHJKLMNPQRSTUV"/);
  assert.match(r.html, />Pagar o resto</);
  // o levantamento diz «Levanta» e «Devolve»; com o cupão ou o dia de semana, o desconto tem o nome dele
  const lev = mensagens(env, 'confirmada', { ...AO_CLIENTE.confirmada(), entrega: { escolha: 'levantamento', local: 'Esposende', horario: 'Seg. a sáb.' }, envio_cents: 0, desconto_cents: 500, motivo_desconto: 'cupao', cupao: 'FESTA5' }, { cat }).cliente;
  assert.match(lev.texto, /Levanta: sexta, 15 de janeiro\n  Festa: sábado, 16 de janeiro\n  Devolve: segunda, 18 de janeiro/);
  assert.match(lev.texto, /Levantamento: grátis/);
  assert.match(lev.texto, /Cupão FESTA5: −5,00 €/);
  assert.match(lev.texto, /Pago: 60,00 € \(Multibanco\)/);
  assert.match(lev.texto, /Levantamento em Esposende \(a confirmar\) \(Seg\. a sáb\., com hora marcada\)\./, 'o catálogo de agora ganha ao do dia da encomenda');
  const semana = mensagens(env, 'confirmada', { ...AO_CLIENTE.confirmada(), desconto_cents: 675, motivo_desconto: 'semana' }, {}).cliente;
  assert.match(semana.texto, /Festa em dia de semana \(−15 %\): −6,75 €/);
});

test('a desistência: só nas confirmações; 14 dias nas compras (as peças com nome não têm prazo); o ponto 4 dos termos no aluguer; sem empurrar ninguém', () => {
  const alugar = mensagens(env, 'confirmada', AO_CLIENTE.confirmada(), {}).cliente;
  assert.match(alugar.texto, /As condições para desistir do aluguer estão no ponto 4 dos termos\. Termos e condições: https:\/\/encantoreal\.pt\/termos\//);
  assert.doesNotMatch(alugar.texto, /14 dias/);
  assert.match(alugar.html, /href="https:\/\/encantoreal\.pt\/termos\/"/);
  const so = mensagens(env, 'confirmada', compra([BOLEIRA]), {}).cliente;
  assert.match(so.texto, /O prazo para desistir da compra é de 14 dias depois de receber as peças\. Termos/);
  assert.match(so.texto, /As peças compradas fazem-se por encomenda \(até 7 dias úteis\): avisamos quando estiverem prontas\./);
  const misto = mensagens(env, 'confirmada', compra([BOLEIRA, QUADRO]), {}).cliente;
  assert.match(misto.texto, /O prazo para desistir da compra é de 14 dias depois de receber as peças \(as peças com nome, feitas para si, não têm este prazo\)\./);
  const comNome = mensagens(env, 'confirmada', compra([QUADRO]), {}).cliente;
  assert.match(comNome.texto, /As peças com nome, feitas para si, não têm prazo para desistir da compra\./);
  assert.match(mensagens(env, 'reservada', reserva(), {}).cliente.texto, /ponto 4 dos termos/);
  for (const momento of ['resto', 'multibanco:R', 'lembrete', 'pronta', 'enviada', 'anulada', 'reembolsada', 'expirou']) {
    assert.doesNotMatch(mensagens(env, momento, AO_CLIENTE[momento](), { cat }).cliente.texto, /desistir/, `${momento} não fala de desistir`);
  }
  for (const momento of Object.keys(AO_CLIENTE)) {
    const m = mensagens(env, momento, AO_CLIENTE[momento](), { cat }).cliente;
    assert.doesNotMatch(m.texto + m.html, /justifica|motivo|veja como|vê como|basta/i, `${momento}: sem empurrar`);
  }
});

test('o Multibanco leva a entidade, a referência em grupos de três, o valor DA PARTE e a validade; a caixa é texto, não imagem', () => {
  const m = mensagens(env, 'multibanco:R', reserva(), {}).cliente;
  assert.equal(m.assunto, 'Falta pagar: referência Multibanco — ER-20261201-K2Q9M7');
  assert.match(m.texto, /Para pagar o resto, use a referência Multibanco abaixo até 9 de janeiro de 2027, num multibanco ou no homebanking\./);
  assert.match(m.texto, /PAGAR POR MULTIBANCO\n  Entidade: 12345\n  Referência: 123 456 789\n  Valor: 37,50 €\n  Válida até: 9 de janeiro de 2027/);
  assert.match(m.html, /Courier New/);
  assert.match(m.html, />12345</);
  assert.match(m.html, />123 456 789</, 'em grupos de três, como no talão');
  assert.match(m.html, />37,50 EUR</);
  assert.match(m.html, />09\/01\/2027</, 'a validade lida à mão, sem o fuso a mudar o dia');
  assert.doesNotMatch(m.html, /<img[^>]*voucher/);
  const s = mensagens(env, 'multibanco:S', { ...reserva(), estado: 'pendente', partes: { S: { ...reserva().partes.S, pago_em: undefined, multibanco: { entidade: '12345', referencia: '987654321', expira: '2026-12-03' } } } }, {}).cliente;
  assert.match(s.texto, /Para concluir a reserva, pague a referência Multibanco abaixo até 3 de dezembro de 2026, num multibanco ou no homebanking\. As peças ficam guardadas até lá\./);
  assert.match(s.texto, /Valor: 22,50 €/);
});

test('os emails ao dono: só nos momentos certos (e nunca do que ele próprio marcou no painel), com HTML, o cliente (o telefone e o email tocam-se), o NIF, as notas e o painel', () => {
  const comDono = { confirmada: true, reservada: true, resto: true, 'multibanco:R': false, lembrete: false, pronta: false, enviada: false, anulada: false, reembolsada: false, expirou: false };
  for (const [momento, espera] of Object.entries(comDono)) assert.equal(Boolean(mensagens(env, momento, AO_CLIENTE[momento](), { cat, origem: 'ifthenpay' }).dono), espera, momento);
  for (const momento of ['confirmada', 'reservada', 'resto']) assert.equal(mensagens(env, momento, AO_CLIENTE[momento](), { origem: 'painel' }).dono, null, `${momento} marcado pelo dono`);
  for (const momento of ['atraso', 'paga-fora:R', 'pago-a-mais:R']) assert.equal(mensagens(env, momento, tudoPago(), {}).cliente, null, `${momento}: só ao dono`);
  const d = mensagens(env, 'reservada', reserva(), { origem: 'ifthenpay' }).dono;
  assert.equal(d.assunto, 'Nova reserva ER-20261201-K2Q9M7 (sinal pago) — 22,50 € de 60,00 €');
  assert.match(d.texto, /^NOVA RESERVA \(SINAL PAGO\) — ER-20261201-K2Q9M7\nPrepare as peças para sexta, 15 de janeiro\. O resto \(37,50 €\) paga-se no site até 9 de janeiro de 2027\./);
  for (const linha of ['  Nome: Ana Maria Silva', '  Telemóvel: 912345678', '  Email: ana@exemplo.pt', '  NIF: 123456789', '  Notas: Portão verde', '  Entregar: sexta, 15 de janeiro (de manhã)', '  Recolher: segunda, 18 de janeiro', '  Entrega e recolha em Rua das Flores, 10, 4740-161 Esposende (zona 1).', '  Sinal pago: 22,50 € (MB WAY, ifthenpay ER261201K2Q9M7S)', 'Painel: https://backoffice.encantoreal.pt']) {
    assert.ok(d.texto.includes(linha), `falta: ${linha}\n---\n${d.texto}`);
  }
  assert.match(d.html, /^<!DOCTYPE html/);
  assert.match(d.html, /href="tel:\+351912345678"/);
  assert.match(d.html, /href="mailto:ana@exemplo\.pt"/);
  assert.match(d.html, /Prepare as peças para sexta, 15 de janeiro/);
  const semNif = mensagens(env, 'confirmada', { ...AO_CLIENTE.confirmada(), cliente: { nome: 'Rui', email: 'rui@exemplo.pt', telefone: '936000111' }, notas: undefined }, { origem: 'ifthenpay' }).dono;
  assert.match(semNif.texto, /NIF: \(não indicado\)/);
  assert.doesNotMatch(semNif.texto, /Notas:/);
  assert.equal(semNif.assunto, 'Nova encomenda ER-20261201-K2Q9M7 (paga) — 60,00 €');
  const atraso = mensagens(env, 'atraso', reserva(), {}).dono;
  assert.equal(atraso.assunto, 'O resto da ER-20261201-K2Q9M7 não foi pago (era até 9 de janeiro de 2027)');
  const fora = mensagens(env, 'paga-fora:R', { ...tudoPago(), estado: 'anulada' }, {}).dono;
  assert.equal(fora.assunto, 'Pagamento recebido numa encomenda «anulada»: ER-20261201-K2Q9M7 — 37,50 €');
  assert.match(fora.texto, /devolva o dinheiro/);
  const mais = mensagens(env, 'pago-a-mais:R', tudoPago(), {}).dono;
  assert.equal(mais.assunto, 'Pagamento a mais na encomenda ER-20261201-K2Q9M7: 37,50 €');
  assert.match(mais.texto, /O resto \(37,50 €\) recebeu 2 pagamentos na ifthenpay, 75,00 € ao todo\. Devolva 37,50 €/);
});

test('o reembolso diz para onde foi o dinheiro, parte a parte; o «não se concluiu» diz que nada foi cobrado', () => {
  assert.match(mensagens(env, 'reembolsada', AO_CLIENTE.reembolsada(), {}).cliente.texto, /Devolvemos 22,50 € à conta MB WAY com que pagou e 37,50 € por transferência bancária, para o IBAN que nos indicou\./);
  const cartao = compra([BOLEIRA]);
  cartao.partes.T.reembolsado_cents = 6000;
  assert.match(mensagens(env, 'reembolsada', cartao, {}).cliente.texto, /Devolvemos 60,00 € ao cartão com que pagou\. O banco pode demorar alguns dias a mostrá-lo\./);
  assert.match(mensagens(env, 'expirou', AO_CLIENTE.expirou(), {}).cliente.texto, /O prazo para pagar acabou sem o pagamento\. Nada foi cobrado e as peças ficaram livres outra vez\. Pode voltar a encomendar no site\./);
  assert.match(mensagens(env, 'lembrete', reserva(), {}).cliente.texto, /Falta pagar 37,50 € da sua reserva até 9 de janeiro de 2027\. Pode pagar por MB WAY, cartão ou Multibanco, na página da encomenda\./);
});

test('avisar(): sem o binding EMAIL não manda e di-lo; com ele manda pelo remetente certo, com o «Responder para» de cada lado; sem STORE_EMAIL só ao cliente; uma recusa é «falhou»; «apenas» reenvia só a quem falhou', async () => {
  assert.deepEqual({ ...(await avisar(envFalso(), 'confirmada', AO_CLIENTE.confirmada(), {})), em: 'x' }, { em: 'x', cliente: 'sem ligação', dono: 'sem destinatário' });
  assert.deepEqual(remetenteDe({ MAIL_FROM: 'Encanto Real <encomendas@encantoreal.pt>' }), { email: 'encomendas@encantoreal.pt', name: 'Encanto Real' });
  assert.deepEqual(remetenteDe({ MAIL_FROM: 'encomendas@encantoreal.pt' }), { email: 'encomendas@encantoreal.pt' });
  const EMAIL = emailFalso();
  const r = await avisar(envFalso({ EMAIL, STORE_EMAIL: 'dono@exemplo.pt' }), 'confirmada', AO_CLIENTE.confirmada(), { origem: 'ifthenpay' });
  assert.deepEqual({ ...r, em: 'x' }, { em: 'x', cliente: 'enviado', dono: 'enviado' });
  const aoCliente = EMAIL.para('ana@exemplo.pt')[0];
  assert.deepEqual(aoCliente.from, { email: 'encomendas@encantoreal.pt', name: 'Encanto Real' });
  assert.equal(aoCliente.replyTo, 'dono@exemplo.pt');
  assert.ok(aoCliente.text && aoCliente.html, 'o texto nunca se omite');
  assert.equal(EMAIL.para('dono@exemplo.pt')[0].replyTo, 'ana@exemplo.pt');
  const so = await avisar(envFalso({ EMAIL }), 'pronta', AO_CLIENTE.pronta(), { cat });
  assert.deepEqual({ ...so, em: 'x' }, { em: 'x', cliente: 'enviado', dono: 'não se aplica' });
  const semEmail = await avisar(envFalso({ EMAIL }), 'pronta', { ...AO_CLIENTE.pronta(), cliente: { nome: 'X' } }, {});
  assert.equal(semEmail.cliente, 'sem email');
  const recusa = emailFalso();
  recusa.falhar = () => true;
  assert.equal((await avisar(envFalso({ EMAIL: recusa }), 'anulada', reserva(), {})).cliente, 'falhou');
  const apenas = emailFalso();
  const a = await avisar(envFalso({ EMAIL: apenas, STORE_EMAIL: 'dono@exemplo.pt' }), 'confirmada', AO_CLIENTE.confirmada(), { origem: 'ifthenpay', apenas: 'dono' });
  assert.deepEqual({ ...a, em: 'x' }, { em: 'x', cliente: 'não se aplica', dono: 'enviado' });
  assert.deepEqual(apenas.enviados.map((m) => m.to), ['dono@exemplo.pt']);
  assert.equal(eur(5), '0,05 €');
  assert.equal(eur(123456), '1234,56 €');
  assert.equal(diaPT('2027-01-09'), '9 de janeiro de 2027');
});
