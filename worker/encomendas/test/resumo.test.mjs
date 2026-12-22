/* O resumo para o painel da R-Digital: totais por dia, tirados de encomendas a sério, e nada de quem comprou. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Resumo } from '../index.js';
import { alterarEncomenda, mudarEstado } from '../encomenda.js';
import { aplicarPagamento, marcarAMao } from '../pagamento.js';
import { online } from './ajuda.mjs';

const JULHO = { desde: '2026-07-01', ate: '2026-07-31' };
const as = (dia, h = '10:00') => `2026-07-${dia}T${h}:00.000Z`;
let rede;
afterEach(() => { if (rede) rede.repor(); rede = null; });

test('o resumo: o sinal e o resto são uma encomenda e dois recebimentos, cada um no seu dia de Lisboa', async () => {
  const x = await online({ sobre: { pagamento: 'sinal' } }); rede = x.rede;
  const enc = await x.ler();
  const { S, R } = enc.partes;
  const pagar = (letra, em) => alterarEncomenda(x.env, x.numero, (e) => { aplicarPagamento(e, letra, { cents: enc.partes[letra].cents, metodo: 'MBWAY' }, em); return {}; }, { em });
  await pagar('S', as('02'));
  await pagar('R', as('10', '23:30'));
  await alterarEncomenda(x.env, x.numero, (e) => { e.partes.R.reembolsos = [{ em: as('20'), cents: 300, como: 'à mão', por: 'painel' }]; return {}; }, { em: as('20') });

  const r = await Resumo.totais(JULHO, x.env, {});
  assert.deepEqual(r.dias.map((d) => [d.dia, d.vendas, d.vendido_cents, d.devolvido_cents]), [['2026-07-02', 1, S.cents, 0], ['2026-07-11', 0, R.cents, 0], ['2026-07-20', 0, 0, 300]]);
  assert.deepEqual(r.por_tratar, [], 'a festa ainda não chegou: não está por tratar');
  assert.deepEqual((await Resumo.totais({ ...JULHO, ate: enc.festa.data }, x.env, {})).por_tratar, [{ dia: '2026-07-02', n: 1, cents: S.cents + R.cents - 300 }]);
  const texto = JSON.stringify(r);
  for (const y of [x.numero, enc.cliente.nome, enc.cliente.email, enc.cliente.telefone]) assert.ok(y && !texto.includes(y), 'o resumo diz quem comprou');

  x.env.ENCOMENDAS_DE_TESTE = x.numero;
  assert.deepEqual((await Resumo.totais(JULHO, x.env, {})).dias, [], 'uma encomenda de teste não é uma venda');
  assert.equal(Resumo.totais.length, 3, 'sem os três argumentos o Worker não dá o env');
});

test('o resumo: recebida à mão conta no dia em que se marcou; se for anulada, o dinheiro voltou por fora', async () => {
  const x = await online(); rede = x.rede;
  await alterarEncomenda(x.env, x.numero, (e) => { marcarAMao(e, { em: as('05'), por: 'painel' }); mudarEstado(e, 'paga', { por: 'painel', em: as('05') }); return {}; }, { em: as('05') });
  const [d] = (await Resumo.totais(JULHO, x.env, {})).dias;
  assert.deepEqual([d.dia, d.vendas, d.vendido_cents], ['2026-07-05', 1, (await x.ler()).total_cents]);
  await alterarEncomenda(x.env, x.numero, (e) => { mudarEstado(e, 'anulada', { por: 'painel', em: as('08') }); return {}; }, { em: as('08') });
  const r = await Resumo.totais(JULHO, x.env, {});
  assert.deepEqual(r.dias.at(-1), { dia: '2026-07-08', vendas: 0, vendido_cents: 0, devolvido_cents: d.vendido_cents, taxas_cents: 0 });
  assert.equal(r.estranhas, 0);
});
