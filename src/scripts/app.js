// O que todas as páginas fazem: gavetas (menu, carrinho, procura), favoritos, contadores, carrossel da capa,
// filas que deslizam, procura instantânea, menu da conta e as entradas ao descer.
import { guardado, guardar, BASE, catalogo, aviso, ouvir } from './estado.js';
import { srcDaPeca, extraDaImagem } from './imagens.js';
import { procurar } from './procurar.js';

/* As visitas do site: a página e de onde se veio, sem cookies nem nada guardado no browser. Recarregar ou voltar atrás não é outra visita. */
try { if (!navigator.webdriver) navigator.sendBeacon('/visita', JSON.stringify({ c: location.pathname, o: /^(reload|back_forward)$/.test((performance.getEntriesByType('navigation')[0] || {}).type) ? location.hostname : document.referrer ? new URL(document.referrer).hostname : '' })); } catch (e) { /* contar nunca estraga a página */ }

// ------------------------------------------------------------------------------------------- gavetas
const gavetas = Object.fromEntries([...document.querySelectorAll('[data-gaveta]')].map((d) => [d.dataset.gaveta, d]));

export function abrirGaveta(nome) {
  const d = gavetas[nome];
  if (!d || d.open) return;
  d.showModal();
  document.documentElement.classList.add('com-gaveta');
  if (nome === 'carrinho') import('./carrinho.js').then((m) => m.desenharGaveta(d.querySelector('[data-carrinho-gaveta]')));
  if (nome === 'procura') d.querySelector('input')?.focus();
}
window.abrirGaveta = abrirGaveta;

for (const d of Object.values(gavetas)) {
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close(); // toque fora (no fundo)
    if (e.target.closest('[data-fechar]')) d.close();
  });
  d.addEventListener('close', () => document.documentElement.classList.remove('com-gaveta'));
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-abrir]');
  if (b) { e.preventDefault(); abrirGaveta(b.dataset.abrir); }
});

// ------------------------------------------------------------------------------------------- favoritos
export function favoritos() { return guardado('favoritos', []); }

function pintarFavoritos() {
  const f = new Set(favoritos());
  document.querySelectorAll('[data-favorito]').forEach((b) => {
    const sim = f.has(b.dataset.favorito);
    b.setAttribute('aria-pressed', sim ? 'true' : 'false');
  });
  contador('favoritos', f.size);
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-favorito]');
  if (!b) return;
  e.preventDefault();
  const id = b.dataset.favorito;
  const f = favoritos();
  const i = f.indexOf(id);
  if (i >= 0) f.splice(i, 1); else f.unshift(id);
  guardar('favoritos', f);
  pintarFavoritos();
  if (i < 0) aviso('Guardado nos favoritos', { acao: 'Ver', href: `${BASE}/favoritos/` });
  else aviso('Tirado dos favoritos', { acao: 'Desfazer', fn: () => { const g = favoritos(); g.unshift(id); guardar('favoritos', g); pintarFavoritos(); } });
});

// ------------------------------------------------------------------------------------------- contadores
function contador(nome, n) {
  document.querySelectorAll(`[data-contador="${nome}"]`).forEach((c) => {
    c.textContent = n > 99 ? '99+' : String(n);
    c.hidden = !n;
  });
}
export function pintarCarrinho() {
  const itens = guardado('carrinho', []);
  contador('carrinho', itens.reduce((s, i) => s + (i.qtd || 1), 0));
}
ouvir((chave) => {
  if (chave === 'carrinho') pintarCarrinho();
  if (chave === 'favoritos') pintarFavoritos();
  if (chave === 'sessao') pintarConta();
});

// ------------------------------------------------------------------------------------------- carrossel da capa
for (const caixa of document.querySelectorAll('[data-diapositivos]')) {
  const slides = [...caixa.querySelectorAll('[data-diapositivo]')];
  let atual = 0;
  const ir = (n, foco) => {
    atual = (n + slides.length) % slides.length;
    slides.forEach((s, i) => { s.hidden = i !== atual; });
    caixa.querySelectorAll('[data-ir]').forEach((b) => b.setAttribute('aria-current', Number(b.dataset.ir) === atual ? 'true' : 'false'));
    if (foco) slides[atual].querySelector(foco)?.focus();
  };
  caixa.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ir]');
    if (b) ir(Number(b.dataset.ir), `[data-ir="${b.dataset.ir}"]`);
    if (e.target.closest('[data-seguinte]')) ir(atual + 1, '[data-seguinte]');
  });
  // deslizar com o dedo no mosaico
  let x0 = null;
  caixa.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  caixa.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 60 && e.target.closest('.mosaico')) ir(atual + (dx < 0 ? 1 : -1));
    x0 = null;
  });
}

// ------------------------------------------------------------------------------------------- filas
for (const fila of document.querySelectorAll('[data-fila]')) {
  const lista = fila.querySelector('.fila__lista');
  const ant = fila.querySelector('[data-fila-anterior]');
  const seg = fila.querySelector('[data-fila-seguinte]');
  if (!lista || !ant || !seg) continue;
  const atualizar = () => {
    const max = lista.scrollWidth - lista.clientWidth;
    ant.hidden = lista.scrollLeft < 8;
    seg.hidden = lista.scrollLeft > max - 8 || max < 8;
  };
  const passo = () => lista.clientWidth * 0.75;
  ant.addEventListener('click', () => lista.scrollBy({ left: -passo(), behavior: 'smooth' }));
  seg.addEventListener('click', () => lista.scrollBy({ left: passo(), behavior: 'smooth' }));
  lista.addEventListener('scroll', atualizar, { passive: true });
  new ResizeObserver(atualizar).observe(lista);
  atualizar();
}

// ------------------------------------------------------------------------------------------- procura instantânea
// nas duas linhas da loja (procurar.js); «Ver todos os resultados» é a página /procurar/, com as Festas e os Personalizados
for (const form of document.querySelectorAll('[data-procura]')) {
  const campo = form.querySelector('input[type="search"]');
  const caixa = form.querySelector('[data-resultados]');
  let lista = null;
  const mostrar = async () => {
    if (campo.value.trim().length < 2) { caixa.hidden = true; return; }
    const cat = await catalogo();
    lista = procurar(cat, campo.value).slice(0, 6);
    caixa.innerHTML = lista.length
      ? lista.map((p) => `<a class="procura__item" href="${BASE}/loja/${p.id}/"><img src="${srcDaPeca(p, p.cor, 480)}"${extraDaImagem(p)} alt="" style="--fundo:var(--azulejo-${p.fundo || 'areia'})" loading="lazy"><span><strong>${p.nome}</strong><small>${p.categoriaNome}</small></span><span>${p.precoTexto}</span></a>`).join('') + `<a class="procura__todos" href="${BASE}/procurar/?q=${encodeURIComponent(campo.value.trim())}">Ver todos os resultados</a>`
      : `<p class="procura__nada">Nada com «${campo.value.trim().replace(/[<>&]/g, '')}». Experimente «arco», «cilindro» ou «nome».</p>`;
    caixa.hidden = false;
  };
  campo.addEventListener('input', mostrar);
  campo.addEventListener('focus', mostrar);
  campo.addEventListener('keydown', (e) => { if (e.key === 'Escape') { caixa.hidden = true; } });
  document.addEventListener('click', (e) => { if (!form.contains(e.target)) caixa.hidden = true; });
}

// ------------------------------------------------------------------------------------------- menu da conta
function pintarConta() {
  const zona = document.querySelector('[data-conta-menu]');
  if (!zona) return;
  const sessao = guardado('sessao', null);
  zona.querySelector('.conta-menu__painel')?.remove();
  const botao = zona.querySelector('[data-conta-botao]');
  botao.setAttribute('aria-label', sessao ? `A minha conta (${sessao.nome || sessao.email})` : 'Entrar na conta');
  botao.toggleAttribute('aria-expanded', false);
  if (!sessao) { botao.removeAttribute('aria-expanded'); return; }
  botao.setAttribute('aria-expanded', 'false');
}
document.addEventListener('click', (e) => {
  const zona = document.querySelector('[data-conta-menu]');
  const botao = e.target.closest('[data-conta-botao]');
  const painel = zona?.querySelector('.conta-menu__painel');
  if (painel && !zona.contains(e.target)) { painel.remove(); zona.querySelector('[data-conta-botao]').setAttribute('aria-expanded', 'false'); return; }
  if (!botao) return;
  const sessao = guardado('sessao', null);
  if (!sessao) return; // sem sessão, é a ligação para entrar
  e.preventDefault();
  if (painel) { painel.remove(); botao.setAttribute('aria-expanded', 'false'); return; }
  const div = document.createElement('div');
  div.className = 'conta-menu__painel';
  div.innerHTML = `<div class="conta-menu__quem"><strong>Olá, ${(sessao.nome || '').split(' ')[0] || 'olá'}</strong><span>${sessao.email}</span></div>
    <a href="${BASE}/conta/"><svg class="icone"><use href="#i-pessoa"/></svg>A minha conta</a>
    <a href="${BASE}/conta/#encomendas"><svg class="icone"><use href="#i-pacote"/></svg>As minhas encomendas</a>
    <a href="${BASE}/favoritos/"><svg class="icone"><use href="#i-coracao"/></svg>Favoritos</a>
    <button type="button" data-sair><svg class="icone"><use href="#i-sair"/></svg>Sair</button>`;
  zona.appendChild(div);
  botao.setAttribute('aria-expanded', 'true');
  div.querySelector('a').focus();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const painel = document.querySelector('.conta-menu__painel');
  if (painel) { painel.remove(); const b = document.querySelector('[data-conta-botao]'); b.setAttribute('aria-expanded', 'false'); b.focus(); }
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-sair]')) return;
  guardar('sessao', null);
  location.href = `${BASE}/conta/entrar/`;
});

// ------------------------------------------------------------------------------------------- entradas ao descer
if (matchMedia('(prefers-reduced-motion: no-preference)').matches && 'IntersectionObserver' in window) {
  const alvos = [...document.querySelectorAll('.seccao__cabeca, .seccao .fila, .monta-faixa, .pilulas, .grelha-produtos > *, [data-revelar]')]
    .filter((el) => el.getBoundingClientRect().top >= innerHeight && el.getBoundingClientRect().width > 0)
    .filter((el, _, todos) => !todos.some((o) => o !== el && o.contains(el)));
  const io = new IntersectionObserver((entradas) => {
    let d = 0;
    for (const e of entradas) {
      if (!e.isIntersecting) continue;
      e.target.style.setProperty('--d', `${Math.min(d, 0.5)}s`);
      e.target.classList.add('revelar--visto');
      d += 0.08;
      io.unobserve(e.target);
      e.target.addEventListener('transitionend', () => e.target.classList.remove('revelar', 'revelar--visto'), { once: true });
    }
  }, { rootMargin: '0px 0px -10% 0px' });
  alvos.forEach((el) => { el.classList.add('revelar'); io.observe(el); });
}

pintarFavoritos();
pintarCarrinho();
pintarConta();
try {
  const pendente = sessionStorage.getItem('er:aviso');
  if (pendente) { sessionStorage.removeItem('er:aviso'); aviso(pendente); }
} catch { /* sem armazenamento */ }

/* ——— assinatura-r-digital 1.5.0: vem de ~/Websites/_ferramentas/assinatura-r-digital; atualiza-se com o instalar.mjs de lá ——— */
/* No iPhone, por trás da barra do Safari vê-se a página até ao fundo do ecrã; por baixo do fim dela, só a cor de fundo da página: a faixa parecia cortada.
   Ao chegar devagar, o fundo da página passa a ser o da faixa, e a cor de sempre fica por cima dele, numa imagem lisa: à vista não muda nada, e por baixo
   da faixa a cor segue. Mas o Safari mostra o fundo em tudo o que ainda não pintou, e mudá-lo obriga-o a pintar tudo: num impulso, o ecrã ficava escuro 0,1 s.
   Por isso, num impulso até ao fim, e com a página parada nele, a cor vem de uma tira fixa de 12 px, que o Safari estica até ao fundo do ecrã.
   Nos outros programas do iPhone, e com ele deitado, em que os lados também mostram o fundo, há só a tira, que entra quando a faixa a tapa. Por baixo da
   faixa vai mais um bocado da mesma cor, que só se vê no ressalto. Num rodapé em cartão não faz nada.
   Em todos os aparelhos, o <html> tem a classe assinatura-rd-rodape enquanto o rodapé está no ecrã, e assinatura-rd-vista enquanto está a faixa: com a
   primeira sai a barra de compra, com a segunda desviam-se os botões. O ponto e vírgula do princípio separa-o do que o site tiver antes. */
;(function () {
  var html = document.documentElement, body = document.body, faixa = document.querySelector('.assinatura-rd'), rodape, safari, tira, cauda, cimo, pagina = '', escrito, fechada = false, posta = false, dentro = false,
    suja = false, olhou = -1e3, prazo = 0, vez, desce = false, calmo = true, pressa = 0, sobe = 0, toques, andou, dedo, passos = [[0, 0]], seguidas = 0, impulso = 0, partida = 0, tocou = 0, entrada = 0, vem, calma,
    capa, menu, corDoMenu, atento, quadro, espera;
  if (!faixa || !window.IntersectionObserver) return;
  rodape = faixa.closest('footer') || faixa;
  function diz(quem, classe) { new IntersectionObserver(function (es) { html.classList.toggle(classe, es[es.length - 1].isIntersecting); }).observe(quem); }
  diz(faixa, 'assinatura-rd-vista');
  if (!window.CSS || !CSS.supports('-webkit-touch-callout', 'none')) return diz(rodape, 'assinatura-rd-rodape'); // no iPhone é o ver() que a põe
  safari = /iPhone.+Version\/(2[6-9]|[3-9]\d)\./.test(navigator.userAgent); // o Safari com a barra por cima da página: desde o iOS 26
  // a cor de um elemento tal como se vê: o véu dele por cima do que tiver atrás
  function cor(e) {
    var soma = [0, 0, 0], falta = 1, c, n, k, i;
    for (; falta > .001; e = e && e.parentElement) {
      c = e === body && pagina || (e ? getComputedStyle(e).backgroundColor : 'rgb(255, 255, 255)');
      n = (c.match(/[\d.]+(?:e-?\d+)?/g) || []).map(Number); k = /^rgb/.test(c) ? 1 : /^color\(srgb /.test(c) ? 255 : 0;
      if (!k || n.length < 3) return '';
      if (n.length < 4) n[3] = 1;
      for (i = 0; i < 3; i++) soma[i] += n[i] * k * n[3] * falta;
      falta *= 1 - n[3];
    }
    return 'rgb(' + soma.map(Math.round).join(', ') + ')';
  }
  // o que está preso a uma altura do ecrã, de lado a lado: é a meio dela que o Safari lê
  function largo(e) { return e.offsetWidth >= innerWidth * .9; }
  function preso(e) { return largo(e) && /fixed|sticky/.test(getComputedStyle(e).position); }
  function presoEm(y) { for (var e = document.elementFromPoint(innerWidth / 2, y); e; e = e.parentElement) if (e !== tira && preso(e)) return e; }
  // A faixa da hora é ele que a pinta, com a cor do que estiver preso no cimo. Mas se essa cor for meio transparente, ou se houver desfoque, entra nela a do
  // fundo da página: enquanto essa for a da faixa, uma peça que não se vê, por cima do cabeçalho, dá-lhe a cor que lá estava. Por baixo de um menu aberto, não.
  // Num cabeçalho sem cor nenhuma ele não a pinta (vê-se a página a passar), e a peça não entra
  function doCimo() {
    var e = document.elementFromPoint(innerWidth / 2, 4), z = 'auto', turva, c, s;
    if (!presoEm(4)) e = [].find.call(document.querySelectorAll('header'), function (h) { var r = h.getBoundingClientRect(); return preso(h) && r.top < 4 && r.bottom > 4; }); // não se deixa tocar
    for (;; e = e.parentElement) {
      if (!e || e === body) return;
      s = getComputedStyle(e);
      if ((s.backdropFilter || s.webkitBackdropFilter || 'none') !== 'none') turva = true;
      else if (!c && largo(e) && !/, 0\)$/.test(s.backgroundColor)) c = e;
      if ((turva || c) && preso(e)) break;
    }
    if (!turva && /^rgb\(/.test(getComputedStyle(c).backgroundColor)) return;
    cimo.style.backgroundColor = cor(turva ? body : c);
    for (; e; e = e.parentElement) if ((s = getComputedStyle(e).zIndex) !== 'auto') z = s;
    cimo.style.zIndex = z; cimo.style.display = 'block';
  }
  // Por baixo do fim da página o Safari mostra a cor do <body> por cima da do <html>, e às imagens não liga: por isso a cor de sempre passa a imagem, no
  // <html>, que fica atrás de tudo
  function fundo(c) {
    var i = getComputedStyle(html).backgroundImage, d = c && cor(body), h = html.style, b = body.style;
    if (!c === !pagina || c && !d) return;
    cimo.style.display = 'none';
    if (c) { doCimo(); escrito = [h.backgroundColor, h.backgroundImage, b.backgroundColor]; }
    pagina = d;
    h.backgroundColor = c || escrito[0]; b.backgroundColor = c ? 'transparent' : escrito[2];
    h.backgroundImage = c ? (i === 'none' ? '' : i + ', ') + 'linear-gradient(' + d + ', ' + d + ')' : escrito[1];
  }
  // A tira entra na página e sai dela (display), e não só da vista: o Safari só torna a ler o que está fixo na borda de baixo quando uma peça fixa entra ou sai
  function por(c) {
    tira.style.display = 'none';
    if (!c) return;
    tira.getBoundingClientRect(); tira.style.backgroundColor = c; tira.style.display = 'block';
  }
  function presa() { return !!presoEm(innerHeight - 4); }
  // Uma barra de compra ou um aviso que saem a deslizar continuam a existir, e o Safari guardava a cor deles por trás da barra dele. Com o sítio livre, e fora
  // do ressalto (onde não lê), a tira entra um instante com a cor do que lá está a passar e sai: ele larga a cor, e torna a ver-se a página. Se ela for a
  // caminho do fim num impulso, espera: a tira vai entrar para ficar, e faz o mesmo
  function larga() {
    cancelAnimationFrame(vez); if (!posta) por(''); prazo = performance.now() + 2000;
    vez = requestAnimationFrame(function tenta() {
      if (!dentro || posta) return;
      if (presa() || pressa > 4 && entrada < 1 / 0 || scrollY > html.scrollHeight - innerHeight + .5) { if (performance.now() < prazo) vez = requestAnimationFrame(tenta); return; }
      por(cor([faixa, rodape].filter(function (e) { return e.getBoundingClientRect().top < innerHeight + 30; })[0] || body));
      vez = requestAnimationFrame(function () { if (posta) return; por(''); suja = presa(); if (suja) vez = requestAnimationFrame(tenta); });
    });
  }
  // De pé, no Safari, de onde vem a cor: 1 do fundo da página, 2 da tira, 0 de lado nenhum. Até 4 px por ms é o fundo, que só muda com o rodapé a entrar (ou
  // um pouco antes, se ele for baixo): o que aparece por pintar enquanto o Safari pinta tudo outra vez já é o rodapé, e não a página clara
  function sitio(falta, vista, ressalta) {
    var ja = posta ? 2 : pagina ? 1 : 0, livre = scrollY > 0 || !scrollY && (calmo || desce); // em cima, ao puxar a página para baixo, também se vê o fundo
    if (ressalta) return ja || 1; // aqui o Safari não lê a tira: não se troca nada
    if (calmo) return falta > 160 ? 0 : falta > 1 && livre ? 1 : 2;
    if (desce) return ja || (pressa > 4 ? performance.now() > entrada ? 2 : 0 : vista || falta < pressa * 150 + 130 ? 1 : 0);
    // a subir devagar, já é o fundo; num impulso, é a tira até o fim da página sair de trás da barra
    return !ja || falta > 160 ? 0 : livre && sobe < (posta ? .5 : 2) ? 1 : falta < 120 ? 2 : 0;
  }
  function ver() {
    var f = faixa.getBoundingClientRect(), topo = rodape.getBoundingClientRect().top, alto = html.scrollHeight, dePe = safari && innerHeight > innerWidth, t = performance.now(), tapada = f.top <= innerHeight - 11.5, c,
      fecha = f.bottom + scrollY >= alto - 1 && f.width >= html.clientWidth - 1, // a faixa tem de fechar a página, de lado a lado
      lugar = !fecha ? 0 : dePe ? sitio(f.bottom - innerHeight, topo - pressa * 40 < innerHeight, scrollY > alto - innerHeight + .5) : tapada ? 2 : 0, quer = lugar > 1,
      entra = dePe && quer || topo - pressa * 120 < innerHeight && (dentro || !dePe || pressa <= 4 || entrada === 1 / 0); // com a tira a caminho, é quando ela entrar
    if (safari && !suja && (entra !== dentro || t - olhou > 250)) { olhou = t; suja = presa(); }
    if (entra !== dentro) { // já, e não quando o observador avisar: a barra de compra tem de largar o sítio antes de o Safari ler
      html.classList.toggle('assinatura-rd-rodape', dentro = entra);
      if (suja && entra) larga();
    }
    c = fecha ? cor(faixa) : '';
    fundo(lugar === 1 ? c : '');
    if (fecha !== fechada || quer !== posta) { cauda.style.color = c; cauda.style.display = c ? 'block' : 'none'; } // a cauda está sempre posta: a meio de um impulso, o Safari já não a mostrava a tempo
    fechada = fecha;
    if (quer === posta) return;
    posta = quer; por(quer ? c : '');
    if (safari && !quer) { suja = presa(); if (suja && dentro) larga(); }
  }
  function peca(nome, onde) { var e = document.createElement('i'); e.className = 'assinatura-rd__' + nome; e.setAttribute('aria-hidden', 'true'); e.style.display = 'none'; return onde.appendChild(e); }
  tira = peca('tira', faixa); cauda = peca('cauda', faixa); cimo = peca('cimo', body);
  new IntersectionObserver(ver, { threshold: [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1] }).observe(rodape);
  addEventListener('resize', ver);
  // Num impulso forte, o Safari só diz por onde vai a página de 100 em 100 ms, ou menos vezes ainda: a primeira notícia já vinha do fim. Por isso conta-se com a
  // pressa e faz-se a conta às horas: um impulso a tantos px por ms ainda anda 499 vezes isso, sempre a abrandar. A tira entra com o rodapé, mas nunca mais de
  // 0,2 s nem menos de 0,11 s antes de a página chegar ao fim. Se afinal ela parar antes, volta tudo atrás; acabado de largar o dedo espera-se mais, que com o
  // telemóvel ocupado ela pode demorar a mexer-se
  function corre(v, largou) {
    var t = performance.now(), x, fim;
    function hora(d) { return d <= 0 ? t : d < x ? t + Math.log(x / (x - d)) * 499 : 1 / 0; } // a que horas já terá andado d px
    calmo = false; pressa = Math.max(0, Math.min(v, 12)); sobe = Math.max(0, -v); x = pressa * 499; fim = hora(faixa.getBoundingClientRect().bottom - innerHeight);
    entrada = Math.max(fim - 200, Math.min(fim - 110, hora(rodape.getBoundingClientRect().top - innerHeight)));
    ver(); clearTimeout(vem); clearTimeout(calma);
    if (entrada > t && entrada < t + 300) vem = setTimeout(ver, entrada - t + 5); // mais do que isto sem notícias é a página que ainda não arrancou
    calma = setTimeout(function () { clearTimeout(vem); calmo = true; pressa = sobe = 0; ver(); }, Math.abs(v) > 1 ? largou ? 1000 : 400 : 200);
  }
  // Sem dedo há pouco tempo, é a própria página que anda: ao deslizar, com um link do menu, avisa a cada desenho; um salto de uma vez só não tem pressa.
  // A pressa mede-se em 60 ms, ou na última notícia se vier de mais longe: entre duas seguidas, um atraso do telemóvel fazia-a parecer metade, ou o dobro.
  // Depois de um impulso do dedo há uma conta mais segura, que não depende das horas: por cada 499 px andados perdeu 1 px por ms. Vale a maior das duas
  addEventListener('scroll', function () {
    var t = performance.now(), u = passos[passos.length - 1], d = scrollY - u[1], w = impulso - (scrollY - partida) / 499, a, v;
    passos = passos.filter(function (x) { return x === u || t - x[0] < 60 && (u[1] - x[1]) * d > 0; }).concat([[t, scrollY]]);
    a = passos[0]; v = (scrollY - a[1]) / Math.max(16, Math.min(t - a[0], calmo ? 100 : 400)); // parada, não se sabe quando arrancou
    if (d && !toques && u[1] >= 0 && u[1] <= html.scrollHeight - innerHeight) desce = d > 0; // o regresso de um ressalto não conta
    if (!toques && t - Math.max(u[0], tocou) > 1500) dedo = false;
    seguidas = t - u[0] < 40 ? seguidas + 1 : 0;
    if (d && (dedo || seguidas > 1)) corre(w * impulso > 0 && w / v > 1 ? w : v); else ver();
  }, { passive: true });
  if (safari) ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach(function (nome, i) {
    addEventListener(nome, function (e) {
      var y = i < 2 ? e.touches[0].clientY : 0, d, a; // o clientY, que é a posição do dedo no ecrã: o pageY e o screenY andam com a página
      if (i < 1) { toques = []; andou = false; dedo = true; impulso = 0; }
      if (i < 2) {
        toques = (toques || []).concat([[e.timeStamp, y]]).slice(-6); d = toques[0][1] - y;
        if (Math.abs(d) <= 10) return; // um dedo a tremer
        andou = true; desce = d > 0;
      }
      a = (toques || []).filter(function (x) { return e.timeStamp - x[0] < 100; }); if (i > 1) toques = null; tocou = performance.now(); partida = scrollY;
      dedo = i < 2 || i < 3 && andou; // um toque num link não é impulso: o salto que se segue é da própria página
      impulso = dedo && a[1] ? (a[0][1] - a[a.length - 1][1]) / Math.max(16, e.timeStamp - a[0][0]) : 0;
      if (andou) corre(impulso, i > 1);
    }, { passive: true });
  });
  // Um menu que vai de cima a baixo do ecrã fica com a cor que o Safari já tiver para a borda de baixo, em vez de lhe dar a dele: aberto no fim da página, ficava
  // por baixo dele uma barra da cor da faixa. E se só mudar de sítio ou de opacidade, sem entrar na página nem sair dela, o Safari nem torna a ler. Por isso,
  // depois de cada toque olha-se para a borda e, no desenho em que o menu lá chega, entra por cima dele uma peça da cor dele, que não se vê nem se deixa tocar:
  // a essa o Safari lê-a sempre. Quando o menu já não se vê, a peça sai, e ele torna a ler o que lá estava.
  // O visto() diz se um menu chega à borda, a meio dela, e se tem mais do que tanto de opacidade. O elementFromPoint não chega para isso: num <dialog>, também dá
  // com o véu que ele põe à volta, e não dá com um menu que, ao fechar, já não se deixa tocar
  function visto(e, tanto) {
    var r = e.getBoundingClientRect(), s = getComputedStyle(e), x = innerWidth / 2, y = innerHeight - 4;
    if (r.left > x || r.right < x || r.top > y || r.bottom < y || s.visibility !== 'visible') return;
    if (s.clipPath !== 'none' && s.pointerEvents !== 'none' && !e.contains(document.elementFromPoint(x, y))) return; // um que se feche em círculo larga a borda antes de sair
    for (y = 1; e; e = e.parentElement) y *= getComputedStyle(e).opacity;
    return y > tanto;
  }
  function alto(e) { return e.offsetHeight > innerHeight * .8; }
  function tapa() {
    for (var e = document.elementFromPoint(innerWidth / 2, innerHeight - 4), c, s; e; e = e.parentElement) {
      s = getComputedStyle(e);
      if (!c && e.offsetWidth > innerWidth / 2 && /^rgb\(|^color\([^/]+$|[,/] 0?\.9\d*\)$/.test(s.backgroundColor)) c = e; // um véu, que deixa ver a página, não conta
      // preso ao ecrã, ou pendurado de um cabeçalho que o está; uma secção que pare a meio da página (sticky, da altura do ecrã) não é um menu
      if (c && (s.position === 'fixed' || s.position === 'sticky' && !alto(e) && alto(c))) return (alto(e) || alto(c)) && visto(c, .5) && { menu: c, cor: cor(c) };
    }
  }
  // Por cima de um <dialog> só fica o que está dentro dele (um popover também ficaria, mas o Safari não o lê). O estilo vai aqui, para o do menu não lhe chegar
  function cobre(c) {
    corDoMenu = c;
    if (capa) capa.remove();
    if (!c) return;
    capa = peca('capa', menu.closest('dialog') || body);
    capa.style.cssText = ['all:initial', 'position:fixed', 'inset:auto 0 0', 'z-index:2147483647', 'height:12px', 'pointer-events:none', '-webkit-background-clip:text', 'background-clip:text', 'background-color:' + c, ''].join('!important;');
  }
  function olha() {
    var t = tapa();
    if (t && t.cor) { if (t.menu !== menu || t.cor !== corDoMenu) { menu = t.menu; cobre(t.cor); } } else if (menu && !visto(menu, .05)) { menu = null; cobre(''); }
    clearTimeout(espera); cancelAnimationFrame(quadro);
    if (performance.now() < atento) quadro = requestAnimationFrame(olha); else if (menu) espera = setTimeout(olha, 150); // com ele aberto, para o caso de se fechar sem um toque
  }
  if (safari) addEventListener('click', function () { atento = performance.now() + 1500; cancelAnimationFrame(quadro); quadro = requestAnimationFrame(olha); }, true);
  // acabou de sair o que estava fixo por cima: o Safari tem de tornar a ler
  addEventListener('transitionend', function (e) {
    var q = e.target;
    if (q.nodeType !== 1 || getComputedStyle(q).position !== 'fixed') return;
    if (posta) por(cor(faixa));
    else if (safari && q.offsetWidth >= innerWidth * .9 && q.getBoundingClientRect().top > innerHeight / 2) { suja = true; larga(); }
  });
})();
/* ——— fim da assinatura-r-digital ——— */
