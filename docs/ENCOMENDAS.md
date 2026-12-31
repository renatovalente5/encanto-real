# As encomendas e os pagamentos da Encanto Real: o contrato entre o site, o Worker e o painel

Escrito a 1 dez 2026, a partir do da LF Mobile (`~/Websites/lfmobile/docs/ENCOMENDAS.md`, no ar desde 20 nov
2026 com a ifthenpay). Três peças falam entre si; este ficheiro diz como, para cada uma se construir sem ver as
outras. Onde não disser nada, vale o da LF Mobile.

- **O site** (este repositório, GitHub Pages em `https://encantoreal.pt`): o carrinho no browser, as regras em
  `src/scripts/regras.js` (a MESMA cópia que o Worker usa), o catálogo publicado em `/assets/catalogo.json`.
  Fala com o Worker em `document.body.dataset.api` (o `--api=` do build; por omissão
  `https://encomendas.encantoreal.pt`).
- **O Worker das encomendas** (`worker/encomendas/`, nome `encanto-real-encomendas`, domínio
  `encomendas.encantoreal.pt` — a zona `encantoreal.pt` já está na Cloudflare): refaz as contas, guarda a
  encomenda, segura as peças alugadas nas datas, pede e confirma os pagamentos na ifthenpay, manda os emails.
- **O painel** (`~/Websites/encanto-real-painel`, `backoffice.encantoreal.pt`): lista e marca as encomendas
  através do Worker (`/painel/…`, com um segredo partilhado), mostra a agenda e liga os pagamentos online.

## 0. As decisões (1 dez 2026)

- **Métodos:** MB WAY, Multibanco e cartão (o código provado da LF Mobile). A conta da ifthenpay tem também
  Apple Pay e Google Pay: ficam para depois. O Apple Pay sai do finalizar.
- **A caução NÃO se paga no site** (o Renato: «Na entrega»). Paga-se à parte quando as peças são entregues ou
  levantadas, e devolve-se na recolha. O site mostra-a («paga-se na entrega»); o `calcular` já não a soma ao
  `total` (`src/scripts/regras.js`).
- **O sinal fica** (o Renato: «No site, 7 dias antes»). Num carrinho só de alugueres, com a festa a mais de 7
  dias (`sinalPossivel`), pode pagar-se 50 % do aluguer ao reservar e o resto (os outros 50 % e a entrega) no
  site até 7 dias antes da festa (`restoAte`). Vai um email com a ligação para pagar o resto, um lembrete 3 dias
  antes do prazo, e o painel avisa o dono se passar o prazo sem pagamento (ele decide; nada se anula sozinho).
- **As peças alugadas seguram-se nas datas** (levantar na véspera → devolver no dia a seguir, `janelaAluguer`):
  o stock de cada peça (`aluguer.stock` do catálogo) conta as encomendas por pagar (até ao prazo do pagamento) e
  as pagas. O calendário do site lê a ocupação a sério do Worker (`GET /ocupacao`).

## 1. Modos

`content/site.json` → `"pagamentos": { "modo": "desligados" | "online" | "pausa", "aviso"?: "…" }`; o build copia-o para o catálogo
(`catalogo.json` → `pagamentos`). O Worker lê o modo do catálogo (cache de 60 s); a var `MODO = "desligados"`
força-o como travão de emergência.

- `desligados` (o de agora): o site faz a pré-visualização de sempre (o «Pagar» abre a janela que simula). O
  Worker responde 503 `{ erro: 'Os pagamentos no site ainda não estão ligados.' }` ao `/checkout` e ao `/pagar`.
- `online`: o finalizar fala com o Worker. Sem nenhum método ligado (`metodosLigados`: as chaves e a de
  backoffice) também 503.
- `pausa` (1 dez 2026, o interruptor do painel, para as férias ou uma avaria): nada de encomendas NOVAS — o carrinho e o
  finalizar mostram o aviso (`aviso`: a frase do dono, uma linha, até 200 letras; sem ela, a frase por omissão) e o
  «Pagar» fica bloqueado (nunca a janela da pré-visualização); o Worker responde 503 `{ erro: <aviso>, campo: 'pausa' }`
  ao `/checkout`. As encomendas que já existem continuam a pagar-se (o `/pagar`: o resto de uma reserva, outro pedido),
  e o `/metodos` diz `{ modo: 'pausa', metodos: [...], aviso }`. A ocupação do calendário continua a ser a verdadeira.

O modo liga-se no painel (o interruptor «Pagamentos no site», que grava o `site.json` pela App do GitHub: liga só com
a saúde do Worker boa; põe em pausa sempre; leva 2 a 3 minutos a chegar ao site). Não depende da `preVisualizacao`: pode haver pagamentos a sério num site ainda noindex
(é assim que se faz o primeiro pagamento de prova).

**As festas ainda fechadas** (14 dez 2026; a Elizangela: os Personalizados já os faz, os painéis e o aluguer ainda não):
`"pagamentos": { …, "festas": "brevemente" }`, ao lado do modo e independente dele. Só se encomendam os Personalizados
comprados (`pecaDeFesta` em `src/scripts/regras.js`, partilhada com o Worker). As fichas das peças de festa e o «Monta o
teu cenário» mostram os preços e as opções com o «Brevemente», sem data, quantidade nem botão (e o JSON-LD diz
`OutOfStock`); com uma peça de festa no carrinho, o «Finalizar encomenda» e o «Pagar» param com a frase
`FESTAS_BREVEMENTE` e «Rever o carrinho»; o Worker recusa-a com 400 `{ erro: FESTAS_BREVEMENTE, campo: 'itens' }`
(`test/festas.test.mjs`). Abrir: tirar a chave do `site.json` (o painel ainda não tem interruptor; guarda a chave
quando grava o modo). A prova: `scripts/provar-festas.mjs`; as outras provas constroem com `--festas=abertas`.

## 2. Os ids

- Encomenda: `ER-AAAAMMDD-XXXXXX` (6 de `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`, sem 0/O/1/I). Ordena por data e
  diz-se ao telefone.
- Chave da encomenda: 20 do mesmo alfabeto (`crypto.getRandomValues`). É o segredo das páginas /pagar/ e
  /obrigado/; sem ela, ou errada, 404.
- Pagamento (o `orderId` na ifthenpay, tecto de 15): `ER` + `AAMMDD` + `XXXXXX` + a parte (`T` total, `S`
  sinal, `R` resto) → `ER261201K2Q9M7S`. Volta-se dele ao número e à parte sem ler nada (`numeroDoPagamento`).

## 3. `POST /checkout` (o finalizar, em modo `online`)

```json
{
  "itens": [{ "id": "arco-triplo-real", "modo": "aluguer", "cor": "branco", "tamanho": null, "texto": null, "digito": null, "qtd": 1 }],
  "festa": "2027-01-16",
  "nomeFesta": "Aniversário da Rita",
  "entrega": { "escolha": "entrega", "morada": "Rua …", "codigoPostal": "4740-161", "localidade": "Esposende", "janela": "manha" },
  "cliente": { "nome": "Ana Silva", "email": "ana@gmail.com", "telefone": "912345678", "nif": "123456789" },
  "notas": "Portão verde",
  "cupao": "FESTA5",
  "pagamento": "sinal",
  "metodo": "MBWAY",
  "telemovel": "912345678",
  "termos": true,
  "total_cents": 6000,
  "agora_cents": 2250,
  "pedido": "9f2c7a1b3d4e5f6a7b-1c2d3e4f"
}
```

- `itens`: as linhas do carrinho tal como `calcular` as recebe (`id`, `modo` `aluguer`|`compra`, `cor`,
  `tamanho`, `texto`, `digito`, `qtd` 1–20). O Worker recusa um `id` que não exista, um `modo` que a peça não
  tem (`podeAlugar`/`podeComprar`), uma cor que não seja da peça (`cores`, os ids das `combinacoes`, ou `base`),
  um tamanho que não exista, um texto com mais de 40 letras, um dígito fora de 0–9. Numa peça personalizável, o
  que se escreve (o `texto` e os `extras`) segue o `docs/PERSONALIZADOS.md` (§3).
- `festa`: obrigatória com algum aluguer (`AAAA-MM-DD`, de `primeiraDataPossivel(hoje)` a hoje + 365, com o
  hoje de Lisboa); sem aluguer, `null`. `nomeFesta` opcional (até 80).
- `entrega.escolha`: `levantamento` | `entrega` | `montagem` | `transportadora` | `correio`. `entrega` e `montagem` pedem
  morada, código postal (`0000-000`) numa das zonas (`zonaDoCodigoPostal` ≠ `fora`) e localidade;
  `transportadora` só sem alugueres (peças compradas), com morada, código postal e localidade; `correio` só com
  personalizados comprados e o preço do dono (`docs/PERSONALIZADOS.md`), com a morada como a transportadora. O Worker passa ao
  `calcular` `{ modo: escolha === 'montagem' ? 'entrega' : escolha, zona, montagem: escolha === 'montagem' }`.
  `janela` (`manha`|`tarde`|null) só se guarda.
- `cliente`: `nome` (2–80), `email`, `telefone` (9 algarismos começados por 2 ou 9, com ou sem +351), `nif`
  opcional (9 algarismos com o dígito de controlo certo). `notas` opcional (até 500).
- `cupao`: o Worker volta a validá-lo com `validarCupao` (os cupões do catálogo), com `primeiraEncomenda` e
  `usados` do índice do cliente (§7). Recusado: 400 `{ erro: <o motivo de validarCupao>, campo: 'cupao' }`.
- `pagamento`: `total` | `sinal` (só com `sinalPossivel`; senão 400 `campo: 'pagamento'`).
- `metodo`: `MBWAY` | `MB` | `CCARD`, um dos ligados (`GET /metodos`). O MB WAY vai para `telemovel` (ou o
  `cliente.telefone`): tem de ser um telemóvel português (9…), senão 400 `campo: 'telemovel'`.
- `termos`: tem de ser `true` (400 `campo: 'termos'`). Guarda-se a hora e a página dos termos.
- `total_cents`, `agora_cents`: o que o site mostrou. O Worker refaz as contas com o catálogo publicado e o
  `calcular` (o hoje de Lisboa): se chegar a outro valor, 409 `{ erro: 'Os preços mudaram entretanto. Veja o
  total outra vez e carregue em Pagar.', campo: 'precos' }`.
- `pedido` (opcional, `[A-Za-z0-9_-]{16,80}`): a mesma tentativa duas vezes devolve a MESMA encomenda
  (`idem:<pedido>` no KV, 1 dia).
- **Disponibilidade:** com alugueres, o Worker segura as peças na janela da festa (§6) ANTES de pedir o
  pagamento. Sem unidades bastantes num dos dias: 409 `{ erro: 'Já não há «Arco Triplo Real» para 16 de
  janeiro. Escolha outra data ou outra peça.', campo: 'disponibilidade', falta: [{ id, dia, livres }] }`.
- Um travão de 5 pedidos por minuto por IP (rate limit `TRAVAO_CHECKOUT`): 429.

Resposta (200): `{ "encomenda": "ER-20261201-K2Q9M7", "chave": "…", "estado": "pendente", "total_cents": 6000,
"agora_cents": 2250, "parte": "S", "metodo": "MBWAY", "proxima": "https://encantoreal.pt/pagar/?e=…&c=…", "sai": false }`
— `proxima` é a página /pagar/ do site (MB WAY e Multibanco) ou o formulário do cartão da ifthenpay (`sai:
true`), que volta a `/pagar/?e=…&c=…&cartao=ok|erro|cancelado`. Se a ifthenpay não criar o pagamento, a
encomenda fica «pendente» na mesma e a /pagar/ diz que falhou e deixa tentar outra vez.

O site esvazia o carrinho quando recebe o 200 e segue para `proxima`; guarda `{ encomenda, chave, festa,
criada }` em `localStorage` (`encomendas-reais`), para «As minhas festas» e para voltar à /pagar/.

CORS: só as origens de `ALLOWED_ORIGINS` (`https://encantoreal.pt`, e `http://localhost:4321` só com
`ENCOMENDAS_LOCAL=1`). `OPTIONS` nas rotas públicas.

## 4. As partes e os estados

Cada encomenda tem `partes`, cada uma com o seu pagamento (a forma do `pagamento` da LF Mobile, §9 de lá:
`id, cents, metodo, prazo, pedidos[], multibanco, mbway, cartao, pago_em, pago_cents, metodo_pago, requestId_pago,
referencia_pago, recebido_cents, pagamentos, reembolsado_cents, reembolsos[], reembolso`):

- `pagamento: "total"` → `{ "T": { … cents: total } }`
- `pagamento: "sinal"` → `{ "S": { … cents: agora }, "R": { … cents: total − agora, ate: restoAte(festa) } }`.
  A parte R nasce sem pedidos; o primeiro pedido dela é o cliente a pagar o resto na /pagar/.

| estado | quem | quando |
|---|---|---|
| `pendente` | Worker | à espera do primeiro pagamento (T ou S) |
| `reservada` | Worker (ifthenpay) | o sinal (S) está pago; falta o resto (R) até `ate` |
| `paga` | Worker (ifthenpay) ou painel | está tudo pago (T, ou S e R); ou o dono recebeu à mão |
| `pronta` | painel | pronta para levantar (entrega `levantamento`) |
| `enviada` | painel | seguiu pela transportadora ou pelo correio (só peças compradas) |
| `entregue` | painel | entregue ou levantada |
| `devolvida` | painel | as peças alugadas voltaram (a caução acerta-se à parte) |
| `anulada` | painel | o dono anulou |
| `reembolsada` | Worker (rota do reembolso) | devolvido tudo o que se pagou no site |
| `expirou` | Worker (varredura) | o prazo do primeiro pagamento acabou sem pagamento |

Transições do painel (as outras, 409): `pendente` → `paga`|`anulada`; `reservada` → `paga`|`anulada`;
`paga` → `pronta`|`enviada`|`entregue`|`anulada`; `pronta` → `entregue`|`anulada`; `enviada` →
`entregue`|`anulada`; `entregue` → `devolvida` (só com alugueres); `expirou` → `paga`|`anulada`. Finais:
`devolvida`, `anulada`, `reembolsada`, e `entregue` sem alugueres. `pronta` só com `levantamento`; `enviada` só
com `transportadora` ou `correio`.

Um pagamento só conta se a ifthenpay o confirmar (`/v2/payments/read` pelo id da parte, com o valor ≥ ao da
parte); o callback é uma campainha. Pagamento numa encomenda anulada: fica no histórico e o dono é avisado
(`paga-fora`). Dois pagamentos para a mesma parte: o dono é avisado (`pago-a-mais`).

Os prazos (`prazos.js`): MB WAY 4 min + 2; cartão 30 min; Multibanco `DIAS_MULTIBANCO = 2` dias, e nunca para lá
do dia antes de levantar (num primeiro pagamento) ou do `ate` (no resto); com a festa a 3 dias, a referência
vale até ao dia seguinte. A encomenda «pendente» segura as peças até ao prazo do pagamento; depois disso, a
varredura dá-a por `expirou` e as peças voltam.

## 5. O que o site lê

`GET /encomenda?e=<id>&c=<chave>` — só o que a pessoa já sabe (sem email, telefone nem morada):

```json
{ "encomenda": "ER-20261201-K2Q9M7", "estado": "reservada", "criada_em": "…",
  "festa": { "data": "2027-01-16", "levantar": "2027-01-15", "devolver": "2027-01-18", "nome": "Aniversário da Rita" },
  "entrega": "entrega",
  "linhas": [{ "nome": "Arco Triplo Real", "modo": "aluguer", "qtd": 1, "cor": "Branco", "texto": null, "total_cents": 4500 }],
  "subtotal_cents": 4500, "desconto_cents": 0, "envio_cents": 1500, "caucao_cents": 4000, "total_cents": 6000,
  "partes": [
    { "parte": "S", "cents": 2250, "paga": true, "pagamento": { "metodo_pago": "MBWAY" } },
    { "parte": "R", "cents": 3750, "paga": false, "ate": "2027-01-09", "pagamento": null }
  ],
  "a_pagar": { "parte": "R", "cents": 3750, "ate": "2027-01-09" },
  "cliente": { "nome": "Ana" } }
```

Uma linha de um personalizado leva também a `personalizacao` (`[{ "rotulo": "O nome", "valor": "Amália" }, …]`,
`docs/PERSONALIZADOS.md`), e `entrega` pode ser `correio`.

`pagamento` de cada parte é a `vistaDoPagamento` da LF Mobile (sem `requestId`): `metodo, prazo, pode_pedir,
multibanco { entidade, referencia, expira }, mbway { pedido_em, estado }, ultimo_falhou, metodo_pago`.
`a_pagar`: a parte que o cliente pode pagar agora (a T ou a S com a encomenda «pendente»; a R com «reservada»),
ou `null`. Com uma parte à espera de pagamento, esta rota pergunta à ifthenpay (travão por encomenda: 1,5 s no
MB WAY, 15 s nos outros) — é assim que a página vê o pagamento entrar.

`POST /pagar` `{ "e", "c", "parte": "T"|"S"|"R", "metodo", "telemovel"? }` → `{ "proxima", "sai", "pagamento" }`:
pede (outra vez, ou por outro método, ou o resto) o pagamento dessa parte. Só a parte do `a_pagar`, e no máximo
`MAX_PEDIDOS` (6) pedidos por parte (409 depois).

`GET /metodos` → `{ "modo": "online", "metodos": ["MBWAY", "MB", "CCARD"] }`.

`GET /ocupacao?de=AAAA-MM-DD&ate=AAAA-MM-DD` (até 400 dias) → `{ "v": 1, "ocupacao": { "<id da peça>": {
"AAAA-MM-DD": 1 } } }`: as unidades seguras em cada dia (só os dias com alguma), sem dizer de quem. Cache 60 s.
O site passa-a ao `disponiveis(prod, dia, ocupadas)` em vez de `ocupadasExemplo`.

## 6. Onde ficam as coisas

- **A encomenda:** um objecto durável por encomenda (`ENCOMENDA`, classe `Encomenda`, nome = id, na UE), com
  escritas que conferem a `versao` (`alterarEncomenda`, como na LF Mobile), e a cópia no KV `ORDERS`
  (`order:<id>`, 400 dias) com os metadados da lista do painel (`estado, total_cents, cliente, festa, criada_em,
  prazo` — o `prazo` enquanto uma parte espera pagamento, para a varredura escolher sem abrir cada uma).
- **A agenda das peças:** UM objecto durável `AGENDA` (classe `Agenda`, nome `loja`, na UE). Cada encomenda com
  alugueres tem lá a sua reserva `{ encomenda, itens: [{ id, qtd }], de: levantar, ate: devolver, segura_ate }`.
  `reservar(encomenda, itens, janela, segura_ate, stock)` confere e grava num passo só (dois clientes ao mesmo
  tempo nunca passam o stock); `firmar(encomenda)` quando a primeira parte é paga (`segura_ate: null`);
  `libertar(encomenda)` quando expira, é anulada, reembolsada ou devolvida. Uma reserva conta enquanto
  `segura_ate` for null ou estiver no futuro.
- **O índice do cliente:** KV `cliente:<sha256 do email em minúsculas>` → `{ pagas: n, cupoes: ["FESTA5"] }`,
  acertado quando a primeira parte de uma encomenda fica paga (é o `primeiraEncomenda` e o `usados` dos cupões).
- `idem:<pedido>` (1 dia), e o travão dos emails ao cliente sem pagamento (objecto `CONTADOR`, como na LF Mobile).

## 7. A varredura e os lembretes (cron)

- `*/10 * * * *`: a varredura da LF Mobile, por parte: pergunta à ifthenpay pelas partes à espera (pelos
  metadados `prazo`), confirma, e dá por `expirou` a encomenda «pendente» cujo prazo passou (as peças voltam).
- `0 8 * * *` (UTC): os lembretes do resto, uma vez cada: 3 dias antes do `ate`, ao cliente («Falta pagar o resto
  até …», com a ligação); no dia a seguir ao `ate`, sem o resto pago, ao dono («O resto da ER-… não foi pago»).

## 8. `GET /ifthenpay/callback`

`?key=[ANTI_PHISHING_KEY]&orderId=[ORDER_ID]&amount=[AMOUNT]&requestId=[REQUEST_ID]`, o mesmo endereço para os três
métodos (activado por método, `POST /v2/callback/activation`). Do `orderId` sai a encomenda e a parte; o resto é
o da LF Mobile (200 tratado, 409 a ifthenpay ainda não confirma, 500 email por mandar, 503 sem resposta, 403
chave errada).

## 9. O painel (`Authorization: Bearer <PAINEL_SEGREDO>`; sem ele, 401; sem CORS)

- `GET /painel/encomendas?estado=&desde=&ate=&q=&pagina=` → `{ encomendas: [resumo], pagina, paginas, total }`
  (resumo: `encomenda, estado, total_cents, agora_cents, cliente: { nome, telefone }, festa, entrega, criada_em,
  actualizada_em, linhas: [{ nome, qtd, modo, id, cor }], linhas_a_mais, falta_cents, ate`), as mais recentes primeiro.
  O `id` e a `cor` de cada linha são os da peça, para o painel mostrar a imagem dela (null nas encomendas gravadas até
  25 dez 2026, até à próxima mudança).
- `GET /painel/encomendas/<id>` → a encomenda inteira.
- `GET /painel/exportar?cursor=` → `{ encomendas: [inteiras…], cursor }`: todas, para o ficheiro que a loja descarrega
  no painel. Vêm 40 de cada vez, pela ordem do número, cada uma como está nesse momento; pede-se outra vez com o `cursor`
  que veio, até ele vir `null`. Se uma não se conseguir ler, falha o pedido inteiro: não sai um ficheiro com encomendas a
  menos. A lista do KV atrasa-se até um minuto, e uma encomenda acabada de fazer pode ainda não vir.
- `POST /painel/encomendas/<id>/estado` `{ estado, nota?, por, avisar? }` → a encomenda (409 nas transições
  proibidas e quando mudou entretanto). Manda o email que a transição pede (§10).
- `POST /painel/encomendas/<id>/nota` `{ texto, por }`.
- `POST /painel/encomendas/<id>/reembolso` `{ parte?, cents?, por, nota?, manual?, repetir?, avisar? }` — o da
  LF Mobile, por parte (MB WAY e cartão pela ifthenpay; Multibanco à mão, por transferência).
- `GET /painel/agenda?de=&ate=` → `{ reservas: [{ encomenda, estado, cliente, de, festa, ate, entrega, itens: [{ id,
  nome, qtd }], segura_ate }] }`: o que sai e volta em cada dia.
- `GET /painel/saude?sondar=1` → `{ ok, modo, pagamentos: { metodos, contas, backoffice, callback, sonda? },
  email, dono, catalogo }` (nunca os valores).

## 10. Emails

Pela Cloudflare (Email Sending na zona `encantoreal.pt`, binding `EMAIL`, só de `encomendas@encantoreal.pt`,
«Responder para» o `STORE_EMAIL`). Texto e HTML, em português de Portugal, curtos, com o logótipo
(`LOGO_URL`, PNG), o número, as linhas, as datas da festa (levantar · festa · devolver), a entrega, o que está pago
e o que falta, a caução «paga-se na entrega», e os contactos. As condições de desistência são as dos Termos
(§5 compra: 14 dias; §4 aluguer: o que os Termos disserem). Nunca «obrigação de pagar».

| momento | ao cliente | ao dono (`STORE_EMAIL`) |
|---|---|---|
| T paga | «Encomenda confirmada» | «Nova encomenda ER-… (paga)», com os contactos do cliente |
| S paga | «Reserva confirmada» + falta X € até `ate`, com a ligação /pagar/ | «Nova reserva ER-… (sinal pago)» |
| R paga | «Pagamento recebido: está tudo pago» | «Resto pago ER-…» |
| referência Multibanco pedida | «Falta pagar: referência …» (até quando vale) | — |
| lembrete do resto | «Falta pagar o resto até …» + ligação | — |
| resto atrasado | — | «O resto da ER-… não foi pago (era até …)» |
| pronta / enviada | «Pode levantar…» + morada e horário / «Seguiu…» + nota | — |
| anulada / reembolsada / expirou | «…foi anulada» / «Reembolso feito» / «O pagamento não se concluiu» | — |
| pagamento numa anulada / a mais | — | «Pagamento recebido numa encomenda …» / «Pagamento a mais …» |

Os emails ao cliente de uma encomenda por pagar têm o travão de 3 por dia por endereço (como na LF Mobile).

## 11. Vars, segredos e bindings do Worker

Vars: `SITE_URL` (`https://encantoreal.pt`), `ALLOWED_ORIGINS`, `MAIL_FROM` (`Encanto Real
<encomendas@encantoreal.pt>`), `STORE_EMAIL` (`encantorealfestas@gmail.com`), `STORE_NAME` (`Encanto Real`),
`STORE_PHONE` (`910 282 117`), `CATALOGO_URL` (por omissão `${SITE_URL}/assets/catalogo.json`), `LOGO_URL`,
`PAINEL_URL` (`https://backoffice.encantoreal.pt`), `MODO` (opcional, `desligados` como travão).
Segredos: `IFTHENPAY_ACCOUNTS` (`MBWAY|…;MB|…;CCARD|…`), `IFTHENPAY_BACKOFFICE_KEY`, `IFTHENPAY_ANTIPHISHING_KEY`
(escolhida por nós), `PAINEL_SEGREDO` (o mesmo no Worker do painel). Só nos ensaios locais: `IFTHENPAY_API` (a
ifthenpay de faz-de-conta; só se aceita no localhost) e `ENCOMENDAS_LOCAL=1`.
Bindings: KV `ORDERS`; rate limit `TRAVAO_CHECKOUT`; `send_email` `EMAIL`; objectos duráveis `ENCOMENDA`
(`Encomenda`), `AGENDA` (`Agenda`), `CONTADOR` (`Contador`), SQLite, na UE. Cron: `*/10 * * * *` e `0 8 * * *`.
As chaves ficam em `_cliente/segredos/ifthenpay/` (fora do git, 600) e põem-se com `scripts/ligar-ifthenpay.mjs`
(pelo stdin; nunca no ecrã).
