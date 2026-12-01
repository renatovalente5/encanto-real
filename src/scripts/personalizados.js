// Os Personalizados (/personalizados/): os temas (Bebé, Natal, Casa e família, Nomes) trocam as peças no sítio, sem
// voltar ao topo. O tema vai no fragmento (#tema=natal), nunca em ?parâmetros: o rodapé e as partilhas abrem a página
// já nele.
const pagina = document.querySelector('[data-personalizados]');

if (pagina) {
  const botoes = [...pagina.querySelectorAll('[data-tema]')];
  const cartoes = [...pagina.querySelectorAll('[data-grelha] .cartao')];
  const contagem = pagina.querySelector('[data-contagem]');
  const temaDoFragmento = () => new URLSearchParams(location.hash.slice(1)).get('tema') || '';

  const mostrar = (pedido, { anunciar = true } = {}) => {
    const tema = botoes.some((b) => b.dataset.tema === pedido) ? pedido : '';
    let n = 0;
    for (const c of cartoes) {
      const ok = !tema || (c.dataset.temas || '').split(' ').includes(tema);
      c.hidden = !ok;
      if (ok) n++;
    }
    botoes.forEach((b) => b.setAttribute('aria-pressed', b.dataset.tema === tema ? 'true' : 'false'));
    if (anunciar && contagem) contagem.textContent = `${n} ${n === 1 ? 'peça' : 'peças'}`;
  };

  pagina.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tema]');
    if (!b) return;
    const tema = b.dataset.tema;
    history.replaceState(null, '', location.pathname + (tema ? `#tema=${tema}` : ''));
    mostrar(tema);
  });

  // um tema do rodapé, nesta mesma página: muda as peças e mostra-as
  addEventListener('hashchange', () => {
    mostrar(temaDoFragmento());
    const temas = pagina.querySelector('.temas') || pagina;
    const r = temas.getBoundingClientRect();
    if (r.top < 0 || r.top > innerHeight * 0.6) temas.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });

  mostrar(temaDoFragmento(), { anunciar: false });
}
