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

/* ——— assinatura-r-digital 1.3.1: vem de ~/Websites/_ferramentas/assinatura-r-digital; atualiza-se com o instalar.mjs de lá ——— */
/* No iPhone, por trás da barra do Safari via-se a cor da página, e a faixa parecia cortada. O Safari pinta essa zona com a cor do que estiver fixo no
   fundo do ecrã, mas não a lê enquanto a página ressalta no fim: por isso a cor entra mal o rodapé lá chega, numa tira de 12 px, e já está certa quando
   a faixa aparece. Por baixo da faixa vai mais um bocado da mesma cor, que só se vê no ressalto. Noutros programas do iPhone, sem essa zona, a tira só
   entra quando a faixa a tapa. O fundo da página não se muda, porque o Safari usa-o também na faixa da hora. Num rodapé em cartão não faz nada.
   Em todos os aparelhos, o <html> tem a classe assinatura-rd-rodape enquanto o rodapé está no ecrã, e assinatura-rd-vista enquanto está a faixa: com a
   primeira sai a barra de compra, com a segunda desviam-se os botões. O ponto e vírgula do princípio separa-o do que o site tiver antes. */
;(function () {
  var html = document.documentElement, faixa = document.querySelector('.assinatura-rd'), rodape, cedo, tira, cauda, fechada = false, posta = false, pressa = 0, toques, dedo, onde = 0, quando = 0, impulso = 0, largou = 0, calma;
  if (!faixa || !window.IntersectionObserver) return;
  rodape = faixa.closest('footer') || faixa;
  function diz(quem, classe) { new IntersectionObserver(function (es) { html.classList.toggle(classe, es[es.length - 1].isIntersecting); }).observe(quem); }
  diz(rodape, 'assinatura-rd-rodape'); diz(faixa, 'assinatura-rd-vista');
  if (!window.CSS || !CSS.supports('-webkit-touch-callout', 'none')) return;
  cedo = /iPhone.+Version\/(2[6-9]|[3-9]\d)\./.test(navigator.userAgent); // o Safari com a barra por cima da página: desde o iOS 26
  // a cor da faixa tal como se vê: o véu dela por cima do que tiver atrás
  function cor() {
    var soma = [0, 0, 0], falta = 1, e, c, n, k, i;
    for (e = faixa; falta > .001; e = e && e.parentElement) {
      c = e ? getComputedStyle(e).backgroundColor : 'rgb(255, 255, 255)';
      n = (c.match(/[\d.]+(?:e-?\d+)?/g) || []).map(Number); k = /^rgb/.test(c) ? 1 : /^color\(srgb /.test(c) ? 255 : 0;
      if (!k || n.length < 3) return '';
      if (n.length < 4) n[3] = 1;
      for (i = 0; i < 3; i++) soma[i] += n[i] * k * n[3] * falta;
      falta *= 1 - n[3];
    }
    return 'rgb(' + soma.map(Math.round).join(', ') + ')';
  }
  // entra na página e sai dela (display), e não só da vista: o Safari só torna a ler quando uma peça fixa entra ou sai
  function por(c) { tira.style.backgroundColor = c; tira.style.display = c ? 'block' : 'none'; }
  function ver() {
    // a faixa tem de fechar a página, de lado a lado. No Safari a tira entra já com 48 px de rodapé: com menos, via-se por baixo dos cantos redondos
    var f = faixa.getBoundingClientRect(), chao = rodape.getBoundingClientRect().top, c,
      fecha = f.bottom + scrollY >= html.scrollHeight - 1 && f.width >= html.clientWidth - 1,
      quer = fecha && (posta && pressa > 0 || (cedo ? chao - pressa * 120 : f.top) <= innerHeight - (cedo ? 48 : 12) + .5); // depois de entrar, fica enquanto a página descer: há notícias mal medidas, e a cor piscava
    if (fecha === fechada && quer === posta) return;
    c = fecha ? cor() : '';
    cauda.style.color = c; cauda.style.display = c ? 'block' : 'none'; // a cauda está sempre posta: a meio de um impulso, o Safari já não a mostrava a tempo
    if (quer !== posta) {
      html.classList.toggle('assinatura-rd-rodape', quer || chao < innerHeight); // já, e não quando o observador avisar: a barra de compra tem de largar o sítio antes de o Safari ler
      por(quer ? c : '');
    }
    fechada = fecha; posta = quer;
  }
  function peca(nome) { var e = document.createElement('i'); e.className = 'assinatura-rd__' + nome; e.setAttribute('aria-hidden', 'true'); return faixa.appendChild(e); }
  tira = peca('tira'); cauda = peca('cauda'); por(''); cauda.style.display = 'none';
  new IntersectionObserver(ver, { threshold: [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1] }).observe(rodape);
  addEventListener('resize', ver);
  // Enquanto encolhe a barra dele, o Safari só diz por onde vai a página de 100 em 100 ms. Num rodapé curto, com um impulso forte, a primeira notícia já
  // vinha do ressalto, tarde demais para ele ler. Por isso conta-se com a pressa do dedo, em px por ms: se o rodapé lá chega antes da notícia seguinte,
  // a cor entra já. Se afinal a página parar antes, sai. Logo depois de levantar o dedo vale a pressa dele: as primeiras notícias ainda vêm atrasadas
  function corre(v) { pressa = Math.max(0, Math.min(v, 12)); ver(); clearTimeout(calma); calma = setTimeout(function () { pressa = 0; if (!toques) dedo = false; ver(); }, 200); }
  addEventListener('scroll', function () {
    var t = performance.now(), v = (scrollY - onde) / Math.max(16, Math.min(t - quando, 100));
    onde = scrollY; quando = t;
    if (dedo && v) corre(t - largou < 200 ? Math.max(v, impulso) : v); else ver();
  }, { passive: true });
  if (cedo) ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach(function (nome, i) {
    addEventListener(nome, function (e) {
      var a;
      if (i < 1) { toques = []; dedo = true; impulso = 0; }
      if (i < 2) { toques = (toques || []).concat([[e.timeStamp, e.touches[0].screenY]]).slice(-4); return; }
      a = toques; toques = null; largou = performance.now();
      if (i < 3 && a && a[1]) impulso = (a[0][1] - a[a.length - 1][1]) / Math.max(16, e.timeStamp - a[0][0]);
      dedo = impulso > .3; // um toque num link não é impulso: o salto que se segue é da própria página
      if (dedo) corre(impulso);
    }, { passive: true });
  });
  // acabou de sair o que estava fixo por cima (a barra de compra, o aviso dos cookies): a tira torna a entrar, para o Safari a ler
  addEventListener('transitionend', function (e) {
    if (posta && e.target.nodeType === 1 && getComputedStyle(e.target).position === 'fixed') { por(''); tira.getBoundingClientRect(); por(cor()); }
  });
})();
/* ——— fim da assinatura-r-digital ——— */
