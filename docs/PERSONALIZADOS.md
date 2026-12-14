# Os Personalizados: a segunda linha da loja (o contrato entre o site, o Worker e o painel)

Escrito a 1 dez 2026. A Elizangela: «outro ícone pra eu vender outros itens sem ser a decoração de festas»; o Renato: «é
uma coisa diferente de alugar, é mesmo para as pessoas comprarem… de uma vez». O Renato viu a proposta (as capturas de
`.cache/proposta-capturas/`) e disse «Sim, segue». Este ficheiro diz o que cada peça (o site, o Worker das encomendas e o
painel) lê e escreve. Onde não disser nada, vale o `docs/ENCOMENDAS.md`.

## 1. As duas linhas

- **Festas**: tudo o que já havia — peças para alugar no dia da festa ou comprar, cenários, «Monta o teu». Desde 14 dez
  2026 ainda fechadas (`pagamentos.festas = "brevemente"`, `docs/ENCOMENDAS.md` §1): veem-se, com os preços, mas só se
  encomendam os Personalizados.
- **Personalizados**: presentes feitos à medida, SÓ PARA COMPRAR (nunca aluguer, nem datas, nem caução).
- A linha de uma peça vem da categoria: `categoria: "personalizados"` → Personalizados; as outras → Festas. Uma peça
  personalizada tem `venda` e NÃO tem `aluguer` (o painel e as regras do conteúdo recusam um aluguer nela).
- **Os Personalizados nunca têm 3D** (o Renato, 1 dez 2026: «nos artigos personalizados não é para fazer o 3D», «É só
  para meteres os artigos como nas fotos que ela manda»): nada de visualizador, miniaturas «3D» nem imagens do estúdio.
  As imagens são só as fotografias (`media/fotos` + `content/fotos.json` + `scripts/fotos.py`, as do painel); um
  personalizado sem fotografia não vai para o site. Os campos para escrever ficam, sem pré-visualização. Um `modelo3d`
  escrito num personalizado não conta (`temTresD` é falso). As peças das Festas não aparecem nos Personalizados (o
  Nome em MDF fica só nas Festas, com o 3D dele).

## 2. O conteúdo (content/)

- `categorias.json`, a categoria `personalizados`, ganha `temas: [{ id, nome }]` — as ocasiões da página
  `/personalizados/` (hoje: `bebe` «Bebé», `natal` «Natal», `casa` «Casa e família», `nomes` «Nomes»).
- `produtos/<id>.json` de um personalizado:
  - `temas: ["natal"]` — os ids das ocasiões onde aparece (um ou mais; sem nenhum, só em «Tudo»). Só nos
    personalizados.
  - `fotos: ["casinha-com-flores"]` — pelo menos uma (a primeira é a do cartão, da ficha e da partilha).
  - `personalizavel` — o que o cliente escreve:
    `{ "rotulo": "O nome", "maxLetras": 12, "exemplo": "Tomás", "extras": [{ "id": "ano", "rotulo": "O ano", "exemplo": "2026", "maxLetras": 4, "numerico": true }] }`.
    `rotulo` é o do campo principal (por omissão «O nome»; a casinha: «A frase», até 40). Os `extras` são campos a mais
    (ids `[a-z][a-z0-9-]{0,19}`, no máximo 3), todos obrigatórios; `numerico`: só algarismos. `venda.porLetra` /
    `letrasIncluidas` continuam a contar só o campo principal.
  - `venda.prazo` (dias úteis de fabrico), como as outras peças à venda.
- `entregas.json` → `envioCorreio: { "nome": "Envio por correio", "preco": 4.5 | null, "gratisAcima": 60 | null }`. Com
  `preco: null` (ou sem a chave), o envio por correio NÃO se oferece (o site não o mostra; o Worker recusa-o). O preço é
  do cliente: fica `null` até ele o dizer.

## 3. O carrinho e a encomenda

- A linha do carrinho de um personalizado: `{ id, modo: "compra", cor, tamanho, texto, digito, extras: { "ano": "2026" }, qtd }`
  — `texto` é o campo principal; `extras` só com os ids que a peça define.
- `entrega.escolha: "correio"` (novo): só quando TODAS as linhas são personalizados comprados e há `envioCorreio.preco`;
  pede morada, código postal (`0000-000`) e localidade, como a transportadora. O `calcular` (src/scripts/regras.js)
  devolve o preço do correio (0 a partir de `gratisAcima`), ou `null` (não se oferece) noutro carrinho.
- O Worker (`/checkout`) confere cada campo: o principal obrigatório até `maxLetras`; cada extra obrigatório, até
  `maxLetras`, só algarismos se `numerico`; nenhum id que a peça não defina. Recusa com `campo: "itens"` e a frase com o
  rótulo e o nome da peça («Escreva o ano em «Enfeite Meu Primeiro Natal».»).
- A linha da encomenda guarda `personalizacao: [{ "rotulo": "O nome", "valor": "Amália" }, { "rotulo": "O ano", "valor": "2026" }]`
  (e o `texto` de sempre). Os emails (cliente e dono), a `/obrigado/`, a `/pagar/` e a ficha do painel mostram-na.

## 4. O que cada peça faz

- **O site**: a pílula «Festas | Personalizados» no topo, o menu do telemóvel com as duas linhas, `/personalizados/` com
  as ocasiões, a ficha de um personalizado (as fotografias, só «Comprar», os campos, o prazo, a linha do envio, «Outros
  personalizados»), o bloco na página inicial, o rodapé com as duas colunas, `/loja/personalizados/` → `/personalizados/`
  (página de reencaminhamento), o envio por correio no finalizar quando se oferece. Sem nenhum personalizado no site, a
  página diz que estão a chegar e como encomendar (o WhatsApp), e o bloco da página inicial não aparece.
- **O Worker**: os campos (§3), a `personalizacao` na encomenda e nos emails, o envio por correio no `/checkout`.
- **O painel**: «Nova peça» pergunta a linha (Festas: como hoje; Personalizado: só venda, com as fotografias, os campos
  e as ocasiões); a ficha de um personalizado edita as fotografias, o rótulo, o máximo de letras, o exemplo, os extras e
  as ocasiões, e não mostra o aluguer nem nada do 3D; «Loja › Entregas» ganha o «Envio por correio» (preço, vazio = desligado, e grátis a partir de); a ficha
  de uma encomenda mostra a `personalizacao` de cada linha. As regras do conteúdo vêm do site (`src/lib/regras.mjs`, a
  cópia byte a byte em `estatico/js/regras.js`).

## 5. O que se acertou ao construir (1 dez 2026)

- **As regras do conteúdo** (`src/lib/regras.mjs`, a cópia do painel), pela chave e pela classe:
  - as ocasiões da categoria: `categoria:<id>:temas:forma` e `categoria:<id>:temas.<n>:forma` (bloqueia: sem a forma
    de lista, sem código, repetidas); `categoria:<id>:tema:<tema>:nome` (avisa: vazio ou mais de 30 letras);
  - as de uma peça: `peca:<id>:temas:forma`, `peca:<id>:tema:<tema>` (não existe) e `peca:<id>:temas:so-personalizados`
    (uma peça das Festas com ocasiões), todas avisa;
  - a fotografia: `peca:<id>:personalizado:sem-fotografia` (neutraliza, «Um personalizado precisa de pelo menos uma
    fotografia.»; num personalizado é esta, e não a `peca:<id>:sem-imagem` das outras peças), e `temTresD` é falso num
    personalizado (o modelo 3D escrito nele não conta);
  - o aluguer num personalizado: `peca:<id>:personalizado:aluguer` (avisa; o gerador não o publica e o Worker nunca o
    aluga) e `peca:<id>:personalizado:so-aluguer` (neutraliza: sem venda);
  - o que se escreve: `peca:<id>:personalizavel.rotulo` (avisa, até 30 letras); `peca:<id>:personalizavel.extras`
    (neutraliza: mais de 3, ou não é uma lista), `…extras.<n>:forma` (neutraliza: o código, `RE_EXTRA`, falta ou
    repete-se), `…extras.<id>:rotulo` e `…extras.<id>:maxLetras` (neutraliza), `…extras.<id>:numerico` e
    `…extras.<id>:exemplo` (avisa);
  - o correio: `entregas:envioCorreio:forma`, `entregas:envioCorreio.nome`, `entregas:envioCorreio.preco` (0 a 1000 €)
    e `entregas:envioCorreio.gratisAcima`, todas avisa.
  - Novos no ficheiro: `PERSONALIZADOS`, `ROTULO_POR_OMISSAO`, `RE_EXTRA`, `TECTOS.extras`, `TAMANHOS.rotulo` e
    `TAMANHOS.nomeTema`, `ePersonalizado`, `temasDe`, `rotuloDe`; os endereços `personalizados` e `procurar` ficam
    reservados.
- **O painel, além do §4:** marca «enviada» uma encomenda `correio` (o Worker aceita-o, como na transportadora) e
  mostra o `correio` como «Envio por correio» na lista e na ficha; o código de um campo a mais faz-se a partir do
  rótulo («O ano» → `ano`, `RE_EXTRA`), e o cliente nunca o vê; um campo a mais pede sempre o máximo de letras.
- **A frase da recusa** do campo principal fica a de antes («Falta o nome para «…». Junte-a outra vez ao carrinho, a
  partir da ficha.», e «O nome em «…» tem mais de 12 letras.»); a dos campos a mais é a do §3. O site usa as mesmas
  (`faltaNaPersonalizacao`, em `src/scripts/regras.js`): um carrinho de antes de um campo novo diz o que falta e não
  segue para o Worker.
- **O site:** o «Ver todos os resultados» da procura é a `/procurar/?q=…` (as duas linhas, fora do Google);
  `/loja/personalizados/` reencaminha para `/personalizados/` (com o `#tema`); num carrinho só de personalizados, o
  finalizar mostra o levantamento, o correio (quando se oferece) e a transportadora, sem a entrega e a montagem.
