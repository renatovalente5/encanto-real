// Inspiração (o blog), ajuda, sobre, contactos, páginas legais e 404. O mapa do site e o robots.txt fazem-se no fim do
// build (src/build.mjs), com as páginas que ficaram no Google.
import { h, raw } from '../lib/html.mjs';
import { icone } from './icones.mjs';
import { u, pagina, cartao, imgProduto, imgCena, fundoDe, ogDaFotografia, festasBrevemente } from './base.mjs';
import { grafo, ldArtigo, ldMigalhas, dataGit } from '../lib/seo.mjs';
import { euros, DESCONTO_SEMANA, correioLigado } from '../scripts/regras.js';
import { ralHtml, livroReclamacoes, destinatarios, destinatariosHtml, esc as escLegal, DIREITOS, CNPD_URL, LIVRE_RESOLUCAO, SEM_LIVRE_RESOLUCAO_PERSONALIZADO, FORMULARIO_LIVRE_RESOLUCAO, formularioLivreResolucao, GARANTIA_BENS, telefoneHtml, tipoDeLinha } from '../../legal-comum/index.mjs';

/* O telefone da loja (Loja › Contactos no painel), com a nota do custo da chamada logo a seguir (DL 59/2021). Só um
   número português que se sabe de que rede é (2…, 9…, 800…): sem a nota, não se mostra. */
const telefoneDaLoja = (site) => (site.telefone && tipoDeLinha(site.telefone) !== 'desconhecido'
  ? raw(telefoneHtml(site.telefone, { comIndicativo: false, frase: 'com-a' })) : null);

const PC = (t) => h`<span class="por-confirmar">[por confirmar: ${t}]</span>`;
/* A ligação sem o «https://www.» e com um ponto de quebra depois do domínio: num telemóvel estreito, a conta passa
   inteira para a linha de baixo, em vez de sair do cartão. */
const ligacaoVisivel = (url) => {
  const [dominio, ...resto] = url.replace(/^https?:\/\/(www\.)?/, '').split('/');
  return resto.length ? h`${dominio}/<wbr>${resto.join('/')}` : h`${dominio}`;
};
/* As menções de uma sociedade no site (CSC, art. 171.º): a conservatória, a matrícula (que é o NIPC) e o capital social.
   Num empresário em nome individual não há nenhuma, e a frase não aparece. */
const SOCIEDADE = /\b(lda|l\.da|limitada|unipessoal)\b|\bS\.?\s?A\.?\s*$/i;
const registoDaSociedade = (e) => (e.conservatoria || e.capital || SOCIEDADE.test(e.nome || '')
  ? h` Matriculada na ${e.conservatoria || PC('conservatória do registo comercial')} sob o número único de matrícula e de pessoa coletiva ${e.nif || PC('NIF')}, com o capital social de ${e.capital ? euros(e.capital) : PC('capital social')}.`
  : '');
const DATA = (s) => new Date(s + 'T12:00:00').toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });

function paginaTexto(ctx, { caminho, titulo, frase, corpo, indexar = true, classe = '', atual, descricao }) {
  const c = h`<article class="contentor texto-pagina ${classe}">
  <header class="pagina__cabeca"><h1 class="pagina__titulo">${titulo}</h1>${frase ? h`<p class="pagina__frase">${frase}</p>` : ''}</header>
  <div class="texto">${corpo}</div>
</article>`;
  return pagina(ctx, { titulo, descricao: descricao || frase, caminho, corpo: c, indexar, atual, classe: `pagina-texto ${classe}` });
}

// ------------------------------------------------------------------------------------------- inspiração
function capaArtigo(ctx, a, { sizes, prioridade } = {}) {
  if (a.capa.cena) return imgCena(ctx, a.capa.cena, 'quadrado', { sizes, prioridade, alt: '' });
  const p = ctx.dados.porId[a.capa.produto];
  return imgProduto(ctx, p, { cor: a.capa.cor || p.cor, sizes, prioridade, alt: '' });
}

function paginaInspiracao(ctx) {
  const { artigos, porId } = ctx.dados;
  const corpo = h`<div class="contentor inspiracao">
  <header class="pagina__cabeca"><h1 class="pagina__titulo">Inspiração</h1><p class="pagina__frase">Ideias, medidas e paletas para a festa. Em breve, também as festas montadas com as nossas peças.</p></header>
  <div class="artigos">
    ${artigos.map((a, i) => h`<article class="artigo-cartao${i === 0 ? ' artigo-cartao--destaque' : ''}">
      <div class="artigo-cartao__imagem" style="--fundo:${raw(a.capa.cena ? 'var(--azulejo-champanhe)' : fundoDe(porId[a.capa.produto]))}">${capaArtigo(ctx, a, { sizes: i === 0 ? '(min-width: 900px) 60vw, 100vw' : '(min-width: 900px) 30vw, 100vw', prioridade: i === 0 })}</div>
      <div class="artigo-cartao__texto">
        <p class="sobretitulo">${DATA(a.data)}</p>
        <h2><a href="${u(ctx, `/inspiracao/${a.id}/`)}">${a.titulo}</a></h2>
        <p>${a.resumo}</p>
      </div>
    </article>`)}
  </div>
</div>`;
  return pagina(ctx, { titulo: 'Inspiração para festas', descricao: 'Ideias para decorar festas com arcos, painéis e cilindros em MDF: como escolher o arco, paletas que ficam bem nas fotografias e quando alugar ou comprar.', caminho: '/inspiracao/', corpo, atual: 'inspiracao', classe: 'pagina-inspiracao' });
}

function paginaArtigo(ctx, a) {
  const { porId, site } = ctx.dados;
  const blocos = a.blocos.map((b) => {
    if (b.p) return h`<p>${b.p}</p>`;
    if (b.h) return h`<h2>${b.h}</h2>`;
    if (b.cena) return h`<figure class="texto__figura">${imgCena(ctx, b.cena, 'largo', { sizes: '(min-width: 900px) 760px, 100vw', alt: b.legenda })}<figcaption>${b.legenda}</figcaption></figure>`;
    if (b.produtos) return h`<div class="texto__produtos">${b.produtos.map((id) => cartao(ctx, porId[id], { sizes: '(min-width: 900px) 180px, 44vw' }))}</div>`;
    if (b.cta) return h`<p class="texto__cta"><a class="botao botao--verde" href="${u(ctx, b.cta[1])}">${b.cta[0]}</a></p>`;
    return '';
  });
  const corpo = h`<article class="contentor artigo">
  <nav class="migalhas" aria-label="Está aqui"><ol><li><a href="${u(ctx, '/inspiracao/')}">Inspiração</a></li><li aria-current="page">${a.titulo}</li></ol></nav>
  <header class="artigo__cabeca">
    <p class="sobretitulo">${DATA(a.data)}</p>
    <h1 class="pagina__titulo">${a.titulo}</h1>
    <p class="pagina__frase">${a.resumo}</p>
  </header>
  <div class="artigo__capa" style="--fundo:${raw(a.capa.cena ? 'var(--azulejo-champanhe)' : fundoDe(porId[a.capa.produto]))}">${a.capa.cena ? imgCena(ctx, a.capa.cena, 'largo', { sizes: '(min-width: 900px) 900px, 100vw', prioridade: true, alt: '' }) : capaArtigo(ctx, a, { sizes: '(min-width: 900px) 420px, 100vw', prioridade: true })}</div>
  <div class="texto texto--artigo">${blocos}</div>
</article>`;
  // partilha e imagem do artigo: a capa dele (uma peça numa cor, no fundo da peça); uma capa de cena usa o cartão geral
  const capa = a.capa.produto && porId[a.capa.produto];
  const og = capa ? ogDaFotografia(ctx, { produto: capa.id, cor: a.capa.cor || capa.cor, fundo: capa.fundo, alt: a.titulo })
    : a.capa.cena ? ogDaFotografia(ctx, { cena: a.capa.cena, alt: a.titulo }) : null;
  const imagem = og?.imagem || `${site.url}/media/marca/encanto-real-decoracao-de-festas-partilha.jpg`;
  const modificado = dataGit(ctx.raiz, [`content/inspiracao/${a.id}.json`]);
  return pagina(ctx, {
    titulo: a.titulo, descricao: a.resumo, caminho: `/inspiracao/${a.id}/`, corpo, atual: 'inspiracao', classe: 'pagina-artigo',
    og: { ...(og || {}), tipo: 'article' },
    esquema: grafo(
      ldArtigo(site, a, imagem, modificado && modificado.slice(0, 10) > a.data ? modificado : null),
      ldMigalhas(site, [['Início', '/'], ['Inspiração', '/inspiracao/'], [a.titulo, `/inspiracao/${a.id}/`]]),
    ),
  });
}

// ------------------------------------------------------------------------------------------- ajuda
/* Com as festas ainda fechadas não se mostram regras: as de baixo são uma proposta nossa, e só valem quando a dona as
   confirmar (ao abrir as festas, a construção avisa). */
function comoAlugarBrevemente(ctx) {
  const corpo = h`<p>O aluguer das peças de festa ainda não abriu. As condições (a reserva, a caução, a entrega e as desistências) ficam nesta página nesse dia.</p>
  <p>Já pode encomendar os <a href="${u(ctx, '/personalizados/')}">presentes personalizados</a>, ou <a href="${u(ctx, '/monta/')}">montar o seu cenário em 3D</a> para ver como fica.</p>`;
  return paginaTexto(ctx, {
    caminho: '/ajuda/como-alugar/', titulo: 'Como funciona o aluguer', frase: 'Brevemente.', corpo, classe: 'pagina-ajuda',
    descricao: 'O aluguer de decoração de festas da Encanto Real abre brevemente. Já pode encomendar os presentes personalizados e montar o seu cenário em 3D.',
  });
}

function paginaComoAlugar(ctx) {
  if (festasBrevemente(ctx)) return comoAlugarBrevemente(ctx);
  const { entregas } = ctx.dados;
  const a = entregas.aluguer;
  const passos = [
    ['calendario', 'Escolha a data da festa', 'A loja mostra o que está livre nesse dia. De segunda a quinta, o aluguer tem −' + DESCONTO_SEMANA + ' %.'],
    ['saco', 'Escolha as peças e as cores', 'Uma a uma, um cenário completo, ou monte o seu em 3D.'],
    ['escudo', 'Pague no site', `Tudo, ou ${a.sinal} % agora e o resto até ${a.restoDiasAntes} dias antes. MB WAY, cartão ou Multibanco.`],
    ['camiao', 'Levante ou receba', 'Na véspera, em Esposende, ou entregamos e montamos. A caução paga-se nessa altura.'],
    ['girar', 'Devolva no dia a seguir', 'Sem lavar nada. A caução é devolvida na recolha.'],
  ];
  const corpo = h`<ol class="passos">${passos.map(([i, t, d]) => h`<li class="passo-cartao">${icone(i, 'icone icone--circulo-claro')}<div><h2>${t}</h2><p>${d}</p></div></li>`)}</ol>
  <h2>As regras do aluguer</h2>
  <dl class="regras-lista">
    <div><dt>Período</dt><dd>Levanta (ou entregamos) na véspera da festa e devolve no dia a seguir. Se o dia a seguir for domingo, devolve na segunda.</dd></div>
    <div><dt>Antecedência</dt><dd>Reservas até ${a.antecedenciaMinimaDias} dias antes da festa. Entre dois alugueres da mesma peça fica ${a.folgaDias} dia de folga, para a revermos.</dd></div>
    <div><dt>Sinal</dt><dd>Com a festa a mais de ${a.restoDiasAntes} dias, pode pagar só ${a.sinal} % do aluguer ao reservar. O resto, com a entrega, paga-se no site até ${a.restoDiasAntes} dias antes da festa, pela ligação que enviamos por email.</dd></div>
    <div><dt>Caução</dt><dd>Não se paga no site: paga-se na entrega (ou quando levanta as peças) e é devolvida na recolha, por inteiro se as peças voltarem bem.</dd></div>
    <div><dt>Limpeza</dt><dd>Não precisa de lavar. Pedimos só que tire fitas-cola, pregos e restos de balões.</dd></div>
    <div><dt>Danos</dt><dd>Riscos e marcas de uso normal não se pagam. Uma peça partida ou pintada desconta-se da caução, pelo valor da reparação (exemplos: uma ripa, 15 €; repintar um cilindro, 25 €). Fotografamos as peças à saída e à chegada.</dd></div>
    <div><dt>Atrasos</dt><dd>Cada dia de atraso na devolução custa ${euros(a.atrasoPorDia)}. Avise-nos e tentamos ajustar.</dd></div>
    <div><dt>Desistir ou mudar a data</dt><dd>Devolvemos tudo até ${a.cancelamento.total} dias antes da festa e metade até ${a.cancelamento.metade} dias antes. Mudar a data uma vez é grátis, se a peça estiver livre.</dd></div>
    <div><dt>Comprar depois</dt><dd>Se gostar e comprar a mesma peça até 30 dias depois da festa, descontamos o que pagou pelo aluguer.</dd></div>
  </dl>`;
  return paginaTexto(ctx, {
    caminho: '/ajuda/como-alugar/', titulo: 'Como funciona o aluguer', frase: 'Cinco passos, e as regras em linguagem simples.', corpo, classe: 'pagina-ajuda',
    descricao: 'Como alugar decoração de festas na Encanto Real: escolha as peças e a data, pague no site e receba tudo montado. Caução, prazos e cancelamentos.',
  });
}

/* Quanto tempo leva a chegar: sem outra data combinada, os 30 dias da lei (Lei 24/96, art. 9.º-B). */
const LIMITE_DA_ENTREGA = 'Sem outra data combinada, entregamos no máximo em 30 dias.';

/* Com as festas ainda fechadas: só os portes que a loja cobra hoje, sem as zonas nem a montagem (que são do aluguer). */
function entregasBrevemente(ctx) {
  const { entregas, site } = ctx.dados;
  const porte = (e) => h`${e.preco ? euros(e.preco) : 'Grátis'}${e.preco && typeof e.gratisAcima === 'number' ? h`<small> · grátis a partir de ${euros(e.gratisAcima)}</small>` : ''}`;
  const corpo = h`<div class="tabela-rolar"><table class="tabela">
    <caption class="so-leitor">Preços de entrega</caption>
    <thead><tr><th scope="col">Entrega</th><th scope="col">Onde</th><th scope="col">Preço</th></tr></thead>
    <tbody>
      <tr><th scope="row">Levantamento</th><td>${site.localidade}, com hora marcada</td><td>Grátis</td></tr>
      ${correioLigado(entregas) ? h`<tr><th scope="row">Correio</th><td>Todo o país</td><td>${porte(entregas.envioCorreio)}</td></tr>` : h`<tr><th scope="row">Transportadora</th><td>Todo o país</td><td>${porte(entregas.envioCompra)}</td></tr>`}
    </tbody>
  </table></div>
  <p>O tempo que levamos a fazer cada peça está na página dela. ${LIMITE_DA_ENTREGA}</p>
  <p>A entrega e a montagem das peças de festa abrem com o aluguer, brevemente.</p>`;
  return paginaTexto(ctx, { caminho: '/ajuda/entregas/', titulo: 'Entregas', frase: `Enviamos para todo o país. Em ${site.localidade}, pode levantar.`, corpo, indexar: false, classe: 'pagina-ajuda' });
}

function paginaEntregas(ctx) {
  if (festasBrevemente(ctx)) return entregasBrevemente(ctx);
  const { entregas, site } = ctx.dados;
  const corpo = h`<div class="tabela-rolar"><table class="tabela">
    <caption class="so-leitor">Preços de entrega por zona</caption>
    <thead><tr><th scope="col">Zona</th><th scope="col">Onde</th><th scope="col">Entrega e recolha</th></tr></thead>
    <tbody>
      <tr><th scope="row">Levantamento</th><td>${site.localidade}, com hora marcada</td><td>Grátis</td></tr>
      ${entregas.zonas.map((z) => h`<tr><th scope="row">${z.nome}</th><td>${z.descricao}</td><td>${euros(z.preco)}${z.id === 'z1' ? h`<small> · grátis a partir de ${euros(entregas.gratisZona1Acima)}</small>` : ''}</td></tr>`)}
    </tbody>
  </table></div>
  <ul class="lista-icones">
    <li>${icone('festa')}<span><strong>Montagem:</strong> mais ${euros(entregas.montagem)} por encomenda. Deixamos tudo montado e voltamos para desmontar.</span></li>
    <li>${icone('relogio')}<span><strong>Hora:</strong> escolhe manhã (9h–13h) ou tarde (14h–19h). Ligamos 30 minutos antes.</span></li>
    <li>${icone('pacote')}<span><strong>Peças compradas:</strong> envio por transportadora para todo o país, ${euros(entregas.envioCompra.preco)} (grátis a partir de ${euros(entregas.envioCompra.gratisAcima)}), ou levantamento em ${site.localidade}.</span></li>
    ${correioLigado(entregas) ? h`<li>${icone('presente')}<span><strong>Personalizados:</strong> envio por correio para todo o país, ${entregas.envioCorreio.preco ? euros(entregas.envioCorreio.preco) : 'grátis'}${entregas.envioCorreio.preco && typeof entregas.envioCorreio.gratisAcima === 'number' ? ` (grátis a partir de ${euros(entregas.envioCorreio.gratisAcima)})` : ''}, ou levantamento em ${site.localidade}.</span></li>` : ''}
    <li>${icone('pin')}<span><strong>Fora destas zonas:</strong> fale connosco e fazemos um orçamento.</span></li>
  </ul>
  <p>Nas compras: ${LIMITE_DA_ENTREGA.toLowerCase()}</p>`;
  // é a política de envios: fica no site e no rodapé, mas fora do Google (como os termos)
  return paginaTexto(ctx, { caminho: '/ajuda/entregas/', titulo: 'Entregas e montagem', frase: 'Levamos na véspera e vamos buscar no dia a seguir. Em Esposende, pode levantar.', corpo, indexar: false, classe: 'pagina-ajuda' });
}

/* As perguntas com as festas ainda fechadas: só o que hoje se pode fazer no site. */
const PERGUNTAS_BREVEMENTE = (ctx) => [
  ['Já posso alugar ou comprar as peças de festa?', 'Ainda não: abre brevemente, aqui no site. Já pode encomendar os presentes personalizados.'],
  ['Em quanto tempo recebo a encomenda?', `Cada peça diz em quantos dias úteis a fazemos; depois segue o envio. ${LIMITE_DA_ENTREGA}`],
  ['Que formas de pagamento aceitam?', 'MB WAY, cartão (Visa e Mastercard) e referência Multibanco.'],
  ['Posso levantar a encomenda?', `Sim, em ${ctx.dados.site.localidade}, com hora marcada e sem custos.`],
  ['Posso desistir da compra?', 'Tem 14 dias, a contar da entrega. Nas peças feitas à medida (com o nome, a data ou a frase que escolher) não há devolução.'],
  ['Passam fatura?', 'Sim, com o seu NIF, se o escrever ao encomendar.'],
  ['Preciso de criar conta?', 'Não. Encomenda-se sem conta.'],
];

const PERGUNTAS = [
  ['Com quanta antecedência devo reservar?', 'Pode reservar até 3 dias antes da festa. Para sábados de maio a outubro e de dezembro, reserve com algumas semanas.'],
  ['Como sei se uma peça está livre no meu dia?', 'Escolha a data da festa no topo da loja: os cartões mostram «Livre» ou «Esgotado», e pode ver só o que está livre.'],
  ['As peças cabem no meu carro?', 'Cilindros, mesas e figuras cabem num carro normal. Os arcos e os painéis grandes têm mais de 1,80 m: para esses, escolha a entrega.'],
  ['Montam o cenário no local?', `Sim. Escolha «Entrega, montagem e recolha» no fim da encomenda (mais ${'20 €'}).`],
  ['Tenho de pagar tudo de uma vez?', 'Nos alugueres, pode pagar 50 % ao reservar e o resto no site até 7 dias antes da festa, pela ligação que lhe enviamos por email. Nas compras, paga ao encomendar.'],
  ['Que formas de pagamento aceitam?', 'MB WAY, cartão (Visa e Mastercard) e referência Multibanco. A caução não se paga no site: paga-se na entrega.'],
  ['E se a festa for cancelada?', 'Devolvemos tudo até 30 dias antes e metade até 7 dias antes. Mudar a data uma vez é grátis.'],
  ['Posso pedir uma cor que não está na loja?', 'Na compra, sim: fazemos as peças por encomenda. Fale connosco e dizemos o prazo.'],
  ['Passam fatura?', 'Sim, com o seu NIF, se o escrever ao encomendar.'],
  ['Preciso de criar conta?', 'Não. Encomenda-se sem conta.'],
];

function paginaPerguntas(ctx) {
  const perguntas = festasBrevemente(ctx) ? PERGUNTAS_BREVEMENTE(ctx) : PERGUNTAS;
  const corpo = h`<div class="perguntas">${perguntas.map(([p, r]) => h`<details class="pergunta"><summary class="pergunta__titulo">${p}${icone('chevronBaixo')}</summary><p>${r}</p></details>`)}</div>
  <p>Não encontrou a resposta? <a href="${u(ctx, '/contactos/')}">Fale connosco</a>.</p>`;
  return pagina(ctx, {
    titulo: 'Perguntas frequentes', descricao: festasBrevemente(ctx) ? 'Prazos, entregas, pagamentos, devoluções e faturas: as respostas às perguntas mais comuns.' : 'Reservas, entregas, pagamentos, cancelamentos e faturas: as respostas às perguntas mais comuns.', caminho: '/ajuda/perguntas/', classe: 'pagina-texto pagina-ajuda',
    corpo: h`<article class="contentor texto-pagina"><header class="pagina__cabeca"><h1 class="pagina__titulo">Perguntas frequentes</h1></header><div class="texto">${corpo}</div></article>`,
    esquema: { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: perguntas.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  });
}

function paginaLitigios(ctx) {
  const corpo = h`${raw(ralHtml({ ambito: 'local', concelhos: ['Esposende', 'Barcelos', 'Póvoa de Varzim', 'Viana do Castelo', 'Braga', 'Vila do Conde', 'Porto', 'Vila Nova de Famalicão', 'Guimarães'] }))}
  <h2>Livro de Reclamações</h2>
  <p>Pode reclamar no Livro de Reclamações Eletrónico: ${raw(livroReclamacoes({ classe: 'lr-discreto' }))}</p>`;
  return paginaTexto(ctx, { caminho: '/ajuda/litigios/', titulo: 'Resolução de litígios', corpo, indexar: false, classe: 'pagina-legal' });
}

// ------------------------------------------------------------------------------------------- sobre e contactos
function paginaSobre(ctx) {
  const { site } = ctx.dados;
  const brevemente = festasBrevemente(ctx);
  const corpo = h`<div class="contentor sobre">
  <div class="sobre__grelha">
    <div class="sobre__texto">
      <h1 class="pagina__titulo">A Encanto Real</h1>
      <p class="pagina__frase">${brevemente ? `Fazemos presentes personalizados em ${site.localidade}. Brevemente, também peças de festa, para alugar ou comprar.` : `Desenhamos e fazemos peças de festa em MDF, em ${site.localidade}, para alugar no dia da festa ou comprar para ficar.`}</p>
      <ul class="factos">
        <li>${icone('casa')}<span>Fabrico próprio em ${site.localidade}</span></li>
        ${brevemente ? h`<li>${icone('presente')}<span>Com o nome, a data ou a frase que escolher</span></li>
        <li>${icone('pacote')}<span>Envio para todo o país</span></li>` : h`<li>${icone('calendario')}<span>Aluguer com a data da festa, pago no site</span></li>
        <li>${icone('camiao')}<span>Entrega e montagem no Norte</span></li>`}
      </ul>
      <div class="sobre__accoes"><a class="botao botao--verde" href="${u(ctx, brevemente ? '/personalizados/' : '/loja/')}">${brevemente ? 'Ver os personalizados' : 'Ver as peças'}</a><a class="ligacao-seta" href="${u(ctx, '/contactos/')}">Contactos ${icone('seta')}</a></div>
    </div>
    <div class="sobre__imagem">${imgCena(ctx, 'palco-branco', 'quadrado', { sizes: '(min-width: 900px) 40vw, 100vw', alt: 'Cenário em branco: arco triplo, balões, cilindros e mesa de ripas' })}</div>
  </div>
</div>`;
  return pagina(ctx, { titulo: 'A Encanto Real', descricao: brevemente ? `A Encanto Real faz presentes personalizados em ${site.localidade}, com envio para todo o país. Brevemente, também peças de festa para alugar ou comprar.` : `A Encanto Real desenha e faz em ${site.localidade} arcos, painéis, cilindros e figuras em MDF para festas, para alugar no dia da festa ou comprar.`, caminho: '/sobre/', corpo, classe: 'pagina-sobre' });
}

function paginaContactos(ctx) {
  const { site } = ctx.dados;
  const e = site.empresa;
  const telefone = telefoneDaLoja(site);
  const corpo = h`<div class="contactos">
    <ul class="contactos__lista">
      <li>${icone('whatsapp', 'icone icone--circulo-claro')}<div><h2>WhatsApp</h2><p>${site.whatsapp ? h`<a href="https://wa.me/${site.whatsapp}">Enviar uma mensagem</a>` : PC('número')}</p></div></li>
      ${telefone ? h`<li>${icone('telefone', 'icone icone--circulo-claro')}<div><h2>Telefone</h2><p>${telefone}</p></div></li>` : ''}
      <li>${icone('email', 'icone icone--circulo-claro')}<div><h2>Email</h2><p>${site.email ? h`<a href="mailto:${site.email}">${site.email}</a>` : PC('email')}</p></div></li>
      <li>${icone('instagram', 'icone icone--circulo-claro')}<div><h2>Instagram</h2><p>${site.instagram ? h`<a href="${site.instagram}" rel="noopener">${ligacaoVisivel(site.instagram)}</a>` : PC('conta')}</p></div></li>
      <li>${icone('pin', 'icone icone--circulo-claro')}<div><h2>Oficina</h2><p>${site.localidade}, com hora marcada. ${e.morada ? e.morada : PC('morada')}</p></div></li>
    </ul>
    <p class="contactos__empresa">${e.nome || PC('nome da empresa')} · NIF ${e.nif || PC('NIF')} · ${e.morada || PC('morada')}, ${e.codigoPostal || '[código postal]'} ${e.localidade || ''}</p>
  </div>`;
  return paginaTexto(ctx, {
    caminho: '/contactos/', titulo: 'Contactos', frase: 'Respondemos no próprio dia, de segunda a sábado.', corpo, classe: 'pagina-contactos',
    descricao: festasBrevemente(ctx) ? `Fale com a Encanto Real, em ${site.localidade}: presentes personalizados, encomendas, entregas e as peças de festa que abrem brevemente.` : `Fale com a Encanto Real, em ${site.localidade}: datas livres, orçamentos de aluguer e de compra, entregas e montagem de decoração de festas no Norte.`,
  });
}

// ------------------------------------------------------------------------------------------- legais
function paginaTermos(ctx) {
  const { site, entregas } = ctx.dados;
  const e = site.empresa;
  const a = entregas.aluguer;
  // o formulário de livre resolução (DL 24/2014, anexo, parte B) com os dados da loja; sem eles, o modelo por preencher
  const formulario = e.nome && e.morada && site.email
    ? formularioLivreResolucao({ nome: e.nome, morada: [e.morada, [e.codigoPostal, e.localidade].filter(Boolean).join(' ')].filter(Boolean).join(', '), email: site.email })
    : FORMULARIO_LIVRE_RESOLUCAO;
  const brevemente = festasBrevemente(ctx); // as festas ainda não abriram: os Termos são só os da venda dos Personalizados
  const corpo = h`<p class="atualizado">Atualizado a 27 de dezembro de 2026.</p>
  <h2>1. Quem vende${brevemente ? '' : ' e aluga'}</h2>
  <p>${e.nome || PC('nome ou firma')}, NIF ${e.nif || PC('NIF')}, com sede em ${e.morada || PC('morada')}, ${e.codigoPostal ? `${e.codigoPostal} ` : ''}${e.localidade}.${registoDaSociedade(e)} Email: ${site.email || PC('email')}.${telefoneDaLoja(site) ? h` Telefone: ${telefoneDaLoja(site)}.` : ''}</p>
  <h2>2. Preços e pagamento</h2>
  <p>Os preços incluem IVA à taxa legal. ${brevemente ? 'Os portes mostram-se à parte' : 'A entrega e a montagem mostram-se à parte'} antes de pagar. No site paga-se por MB WAY, cartão ou referência Multibanco, através da ifthenpay.${brevemente ? '' : ' A caução dos alugueres não se paga no site (ponto 4).'}</p>
  <h2>3. Como se faz a encomenda</h2>
  <p>Escolhe as peças${brevemente ? '' : ', a data (nos alugueres)'} e a entrega, revê o resumo e carrega em «Pagar». A encomenda fica feita quando o pagamento${brevemente ? '' : ' (ou o sinal)'} é aceite, e enviamos a confirmação por email. Pode corrigir os dados até carregar em «Pagar».</p>
  <h2>4. Aluguer</h2>
  ${brevemente ? h`<p>O aluguer e a venda das peças de festa ainda não abriram no site. As condições ficam aqui nesse dia.</p>` : h`<p>O aluguer é para o dia da festa: as peças levantam-se (ou entregamos) na véspera e devolvem-se no dia seguinte. Pode pagar tudo ao reservar ou, com a festa a mais de ${a.restoDiasAntes} dias, só o sinal: ${a.sinal} % do aluguer, sem a entrega nem a caução. O resto (os outros ${100 - a.sinal} % e a entrega) paga-se no site até ${a.restoDiasAntes} dias antes da festa, pela ligação que enviamos por email; se não for pago nesse prazo, a reserva pode ser anulada.</p>
  <p>A caução paga-se à parte, quando as peças são entregues ou levantadas, e é devolvida na recolha; os danos para além do uso normal descontam-se da caução pelo valor da reparação, e cada dia de atraso custa ${euros(a.atrasoPorDia)}. Desistência: reembolso total até ${a.cancelamento.total} dias antes, 50 % até ${a.cancelamento.metade} dias antes; uma mudança de data é grátis, se houver disponibilidade.</p>`}
  <h2>5. Compra</h2>
  <p>As peças compradas fazem-se por encomenda, no prazo indicado em cada ficha. ${LIMITE_DA_ENTREGA}</p>
  <p>${LIVRE_RESOLUCAO}</p>
  <p>${SEM_LIVRE_RESOLUCAO_PERSONALIZADO}</p>
  <p>Para desistir, pode usar este formulário:</p>
  <pre>${formulario}</pre>
  <p>${GARANTIA_BENS}</p>
  <h2>6. Reclamações</h2>
  <p>Pode reclamar por email, no <a href="https://www.livroreclamacoes.pt/inicio" rel="noopener">Livro de Reclamações Eletrónico</a> ou junto de um centro de arbitragem (ver <a href="${u(ctx, '/ajuda/litigios/')}">Resolução de litígios</a>).</p>
  <h2>7. Lei aplicável</h2>
  <p>Estes termos regem-se pela lei portuguesa.</p>`;
  return paginaTexto(ctx, { caminho: '/termos/', titulo: 'Termos e condições', frase: brevemente ? 'Da venda no site.' : 'Do aluguer e da venda.', corpo, indexar: false, classe: 'pagina-legal' });
}

/* Quem trata dados por nós (RGPD, art. 28.º): a Cloudflare (o site, o servidor das encomendas e os emails delas), a
   ifthenpay (os pagamentos), a Google (a caixa de correio da loja), a Meta (o WhatsApp e o Instagram) e a R-Digital, que
   mantém o site. A entidade, o país e a base da transferência vêm do legal-comum; a finalidade é a desta
   loja, porque o legal-comum só conhece a Cloudflare a alojar o site e a ifthenpay sem o cartão. Se a lista dele
   deixar de trazer a frase tal e qual, o build pára (em vez de publicar a finalidade dele). */
const subcontratantesDe = (site) => ({
  alojamento: 'cloudflare', pagamentos: ['ifthenpay'],
  ...(/@gmail\.com$/i.test(site.email || '') ? { email: 'google' } : {}),
  whatsapp: Boolean(site.whatsapp), instagram: Boolean(site.instagram),
  manutencao: { nome: 'R-Digital' },
});
const FINALIDADES = {
  cloudflare: 'o alojamento do site, o servidor das encomendas e o envio dos emails das encomendas',
  ifthenpay: 'os pagamentos no site, por MB WAY, cartão e referência Multibanco',
};
function subcontratantesHtml(site) {
  const config = subcontratantesDe(site);
  let html = destinatariosHtml(config, { formato: 'lista' });
  for (const d of destinatarios(config)) {
    if (!FINALIDADES[d.chave]) continue;
    if (!html.includes(escLegal(d.finalidade))) throw new Error(`privacidade: o legal-comum mudou a frase de ${d.chave}`);
    html = html.replace(escLegal(d.finalidade), escLegal(FINALIDADES[d.chave]));
  }
  return html;
}

function paginaPrivacidade(ctx) {
  const { site } = ctx.dados;
  const e = site.empresa;
  const corpo = h`<p class="atualizado">Atualizado a 27 de dezembro de 2026.</p>
  <h2>Quem trata os seus dados</h2>
  <p>${e.nome || PC('nome ou firma')}, NIF ${e.nif || PC('NIF')}, ${e.morada || PC('morada')}. Contacto: ${site.email || PC('email')}.</p>
  <h2>Que dados e para quê</h2>
  <ul>
    <li><strong>Encomendas:</strong> nome, email, telemóvel, morada de entrega, NIF (se o der), as peças e as datas. Para cumprir o contrato e passar a fatura (RGPD, art. 6.º, n.º 1, b) e c)).</li>
    <li><strong>Mensagens:</strong> o que nos escrever por email, WhatsApp ou Instagram. Para lhe responder (art. 6.º, n.º 1, b) e f)).</li>
    <li><strong>Visitas:</strong> as páginas vistas, contadas no próprio site, sem guardar nada no seu browser nem o endereço IP: só a página, de onde veio a visita (por exemplo, do Google) e o país. Para saber quantas visitas o site tem, por interesse legítimo (art. 6.º, n.º 1, f)).</li>
  </ul>
  <h2>Quanto tempo</h2>
  <p>Encomendas: o tempo que a lei obriga. Faturas: 10 anos. Mensagens: enquanto fizerem falta para responder e tratar do pedido.</p>
  <h2>Com quem os partilhamos</h2>
  ${raw(subcontratantesHtml(site))}
  <p>A transportadora ou os correios que fazem a entrega recebem o nome, a morada e o telemóvel. A Autoridade Tributária recebe os dados das faturas, como a lei obriga.</p>
  <h2>No seu browser</h2>
  <p>O carrinho, os favoritos, a data da festa, os dados que escreve ao encomendar e a ligação para as encomendas que fez guardam-se no seu browser (armazenamento local), só para o site funcionar. Não usamos cookies de publicidade nem de estatística.</p>
  <h2>Os seus direitos</h2>
  <ul>${DIREITOS.map((d) => h`<li><strong>${d.nome}:</strong> ${d.descricao}</li>`)}</ul>
  <p>Pode exercê-los por email. Se achar que o tratamento não cumpre a lei, pode reclamar à <a href="${CNPD_URL}" rel="noopener">Comissão Nacional de Proteção de Dados</a>.</p>`;
  return paginaTexto(ctx, { caminho: '/privacidade/', titulo: 'Política de privacidade', corpo, indexar: false, classe: 'pagina-legal' });
}

function pagina404(ctx) {
  const corpo = h`<div class="contentor vazio vazio--404">
  <img src="${u(ctx, '/media/marca/coroa-verde.svg')}" width="98" height="109" alt="" class="vazio__coroa">
  <h1 class="pagina__titulo">Esta página não existe</h1>
  <p class="pagina__frase">Pode ter mudado de sítio. As peças estão todas na loja.</p>
  <div class="vazio__accoes"><a class="botao botao--verde" href="${u(ctx, '/loja/')}">Ir à loja</a><a class="ligacao-seta" href="${u(ctx, '/')}">Página inicial ${icone('seta')}</a></div>
</div>`;
  return pagina(ctx, { titulo: 'Página não encontrada', caminho: '/404.html', corpo, indexar: false, classe: 'pagina-404' });
}

export function gerarConteudo(ctx) {
  const { artigos, produtos, categorias } = ctx.dados;
  const out = [
    ['/inspiracao/', paginaInspiracao(ctx)],
    ...artigos.map((a) => [`/inspiracao/${a.id}/`, paginaArtigo(ctx, a)]),
    ['/ajuda/como-alugar/', paginaComoAlugar(ctx)],
    ['/ajuda/entregas/', paginaEntregas(ctx)],
    ['/ajuda/perguntas/', paginaPerguntas(ctx)],
    ['/ajuda/litigios/', paginaLitigios(ctx)],
    ['/sobre/', paginaSobre(ctx)],
    ['/contactos/', paginaContactos(ctx)],
    ['/termos/', paginaTermos(ctx)],
    ['/privacidade/', paginaPrivacidade(ctx)],
    ['404.html', pagina404(ctx)],
  ];
  return out;
}
