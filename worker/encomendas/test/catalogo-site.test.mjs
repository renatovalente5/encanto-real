import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lerCatalogo } from '../catalogo.js';
import { envFalso, redeFalsa, CATALOGO_URL } from './ajuda.mjs';

const CATALOGO = JSON.parse(readFileSync(new URL('./catalogo.json', import.meta.url), 'utf8'));

test('com a ligação SITE (o Worker do site, na mesma zona) o catálogo pede-se por ela, e nunca pela rede', async () => {
  const pedidos = [];
  const SITE = { fetch: async (pedido) => { pedidos.push(pedido instanceof Request ? pedido.url : String(pedido)); return Response.json(CATALOGO); } };
  const cat = await lerCatalogo(envFalso({ SITE }));
  assert.equal(cat.produtos.length, CATALOGO.produtos.length);
  assert.deepEqual(pedidos, [CATALOGO_URL]);
});

test('a ligação SITE responde mal: a razão vem na mesma', async () => {
  const SITE = { fetch: async () => new Response('não há', { status: 404 }) };
  await assert.rejects(() => lerCatalogo(envFalso({ SITE })), /HTTP 404/);
});

test('sem a ligação SITE, lê-se pela rede, como antes', async () => {
  const rede = redeFalsa({ catalogo: CATALOGO });
  try {
    await lerCatalogo(envFalso());
    assert.deepEqual(rede.chamadas.map((c) => c.url), [CATALOGO_URL]);
  } finally { rede.repor(); }
});

test('o wrangler.toml liga o SITE ao Worker do site (encanto-real-site)', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /\[\[services\]\]\s*\nbinding = "SITE"\s*\nservice = "encanto-real-site"/);
});
