# encanto-real-encomendas — o Worker das encomendas e dos pagamentos da Encanto Real

O contrato (as rotas, a forma da encomenda, as partes, os estados, a agenda, os emails, as vars) está em
[`docs/ENCOMENDAS.md`](../../docs/ENCOMENDAS.md); este Worker segue-o à letra. O site (o finalizar e as páginas
`/pagar/` e `/obrigado/`) e o painel (`~/Websites/encanto-real-painel`) falam com ele em
`https://encomendas.encantoreal.pt`.

Vem do Worker das encomendas da LF Mobile (`~/Websites/lfmobile/worker/encomendas`, no ar com a ifthenpay desde 20 nov
2026), com as correcções e os comentários de lá (sobretudo o `ifthenpay.js`). Saíram as contas de cliente, os cupões
num objecto e os portes pelo peso; entraram as partes do pagamento (o sinal e o resto), a agenda das peças alugadas e
os lembretes do resto. As contas fazem-se com as regras do site, importadas e nunca copiadas:
`src/scripts/regras.js` (`calcular`, `validarCupao`, `zonaDoCodigoPostal`, `janelaAluguer`, `restoAte`, `cents`…).

## O que faz

- `POST /checkout` — refaz as contas com o catálogo publicado (`CATALOGO_URL`, cache de 60 s) e o `calcular` (o hoje
  de Lisboa), confere cada campo (400 com `campo`), confere o cupão com o índice do cliente, recusa um total diferente
  do que o site mostrou (409 `precos`, com os totais de cá), **segura as peças alugadas nas datas** (409
  `disponibilidade` com o que falta), grava a encomenda (`pendente`) e pede a primeira parte (T ou S) à ifthenpay: MB
  WAY, Multibanco ou cartão. A mesma tentativa (`pedido`) dá a mesma encomenda.
- `GET /encomenda?e=&c=` — o que `/pagar/` e `/obrigado/` mostram, sem dados pessoais: as partes, o `a_pagar` e a
  vista do pagamento de cada parte; com uma parte à espera, pergunta à ifthenpay (1,5 s no MB WAY, 15 s nos outros).
- `POST /pagar` — pede outra vez (ou por outro método, ou o resto) o pagamento da parte do `a_pagar`; até 6 pedidos
  por parte.
- `GET /metodos` — o modo e os métodos ligados. `GET /ocupacao?de=&ate=` — as unidades seguras de cada peça em cada
  dia (o calendário do site), cache de 60 s.
- `GET /ifthenpay/callback` — a campainha (sem assinatura: confirma-se sempre com `/v2/payments/read`); do `orderId`
  sai a encomenda e a parte (`ER261201K2Q9M7S`).
- `/painel/…` com `Authorization: Bearer <PAINEL_SEGREDO>` — a lista (dos metadados do KV), a ficha, os estados, as
  notas, os reembolsos por parte, a agenda e a saúde (`?sondar=1`).
- Crons: `*/10 * * * *` a varredura (confirma as partes à espera, dá por `expirou` as pendentes fora do prazo e solta
  as peças); `0 8 * * *` os lembretes do resto (ao cliente 3 dias antes do `ate`; ao dono no dia a seguir, se não foi
  pago), uma vez cada.

## As partes e os estados

| `pagamento` | partes | o que paga | estado depois |
|---|---|---|---|
| `total` | `T` | o total | T paga → `paga` |
| `sinal` | `S`, `R` | 50 % do aluguer; o resto até `ate` (7 dias antes da festa) | S paga → `reservada`; R paga → `paga` |

A primeira parte paga firma as peças na agenda e conta a encomenda no índice do cliente (os cupões de primeira
encomenda). Um pagamento que chega a uma encomenda que já não o esperava (anulada, paga à mão, ou expirada com as
peças já noutra festa) fica no histórico e avisa o dono (`paga-fora`); dois para a mesma parte, `pago-a-mais`. O
«paga» do painel marca as partes por pagar como recebidas à mão (`a_mao`).

A agenda (`Agenda`, um objecto só) segura as peças de uma pendente até ao prazo do pagamento e mais 15 minutos (a
varredura pergunta à ifthenpay uma última vez antes de expirar); conferir o stock e gravar é um passo só. Cada pedido
leva a versão da encomenda: um «libertar» atrasado nunca apaga o «firmar» de um pagamento mais novo.

## Testar

```sh
cd worker/encomendas && npm test        # node --test, sem rede e sem dependências
```

93 provas: a ifthenpay (valores, ids por parte, MB WAY, contas, callback, conferir, reembolsos, prazos do
Multibanco), o `/checkout` (cada `campo`, as contas, os 409, a tentativa repetida, o sinal, os cupões, os modos, o CORS,
o travão), a agenda (a corrida pela última unidade, as janelas, a ocupação, a caducidade, as versões, o pagamento
depois de expirar), o pagamento (cada método, a página, o resto, o callback, a varredura, os lembretes), o painel (a
lista, as transições, os reembolsos por parte, a agenda, a saúde), os emails (texto e HTML, a caução, a desistência,
nunca «obrigação de pagar»), as corridas e os Personalizados (o que se escreve, a personalização, o correio). A
ifthenpay e o email são de faz-de-conta (`test/ajuda.mjs`); o catálogo é a cópia congelada `test/catalogo.json` (o
`_site/assets/catalogo.json` de 1 dez 2026, com `pagamentos.modo = "online"` e a validade dos cupões em 2099). Os
testes nunca chegam à rede (o `fetch` recusa tudo o que não é de faz-de-conta).

O script de testes é `node --test "test/*.test.mjs"`: com o Node 22, `node --test test/` tenta correr a pasta como
um ficheiro e falha.

## Ensaiar em local

1. `node scripts/ifthenpay-de-ensaio.mjs` (na raiz do repositório): a ifthenpay de faz-de-conta em
   `http://localhost:8797`, com o catálogo do `_site/` em modo «online».
2. Um `worker/encomendas/.dev.vars` (fora do git) com o que está no cabeçalho desse script (`ENCOMENDAS_LOCAL=1` — sem
   jurisdições no workerd local —, `IFTHENPAY_API`, `CATALOGO_URL` e as chaves de ensaio).
3. `~/Websites/encanto-real-painel/node_modules/.bin/wrangler dev --config worker/encomendas/wrangler.toml` e o site
   local em `http://localhost:4321` (a única origem local que o CORS deixa, e só com `ENCOMENDAS_LOCAL=1`).

## Publicar

O wrangler corre-se **sempre com `--config`** apontado a este `wrangler.toml` (memórias wrangler-autoconfig-pasta-mae
e wrangler-jsonc-de-cima-ganha-ao-toml). Não há wrangler neste repositório; usa-se o do painel:

```sh
WR=~/Websites/encanto-real-painel/node_modules/.bin/wrangler
CFG=~/Websites/encanto-real/worker/encomendas/wrangler.toml
$WR deploy --dry-run --config $CFG        # ver o nome, os bindings e o KV antes
$WR deploy --config $CFG
```

- **Domínio:** `encomendas.encantoreal.pt` como Custom Domain (`[[routes]]`, a zona já está na Cloudflare).
- **KV** `ORDERS`: «encanto-real-encomendas-ORDERS», id `3b069a8cf814441d8a77cd4682521863`.
- **Rate limit** `TRAVAO_CHECKOUT`: `namespace_id = "1201"` (1001/1002 Carimbo, 1101 Armazém, 1102 LF Mobile).
- **Email:** o Email Sending na zona `encantoreal.pt` (`wrangler email sending enable`), só de
  `encomendas@encantoreal.pt`.
- **Objectos duráveis** `ENCOMENDA`, `AGENDA`, `CONTADOR` (migração `v1`, SQLite, jurisdição UE no código).
- **Segredos** (nunca no repositório; pelo stdin): `PAINEL_SEGREDO` (o mesmo do Worker do painel),
  `IFTHENPAY_ACCOUNTS`, `IFTHENPAY_BACKOFFICE_KEY`, `IFTHENPAY_ANTIPHISHING_KEY`. Os três da ifthenpay e os callbacks
  põem-se de uma vez com `node scripts/ligar-ifthenpay.mjs` (lê `_cliente/segredos/ifthenpay/`, activa o callback de
  cada método e pergunta a saúde ao Worker):

  ```sh
  $WR secret put PAINEL_SEGREDO --config $CFG < ~/Websites/encanto-real/_cliente/segredos/PAINEL_SEGREDO
  node scripts/ligar-ifthenpay.mjs
  ```

- Conferir `GET /painel/saude?sondar=1` (`modo`, `pagamentos.metodos`, `backoffice`, `callback`, `sonda: "ok"`,
  `email`, `dono`), fazer um pagamento real pequeno por método e só então ligar o modo «online» no painel (o
  `pagamentos.modo` do `site.json`, que o build copia para o catálogo). A var `MODO = "desligados"` volta a fechar os
  pagamentos num deploy, se for preciso.

Nota: a lista do painel (`list()` do KV) pode levar até um minuto a reflectir uma mudança de estado; a ficha lê o
objecto e é imediata.
