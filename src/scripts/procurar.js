// A procura, nas duas linhas da loja (as Festas e os Personalizados): a instantânea do cabeçalho (app.js) e a página
// /procurar/?q=… (o «Ver todos os resultados» e o Enter). O texto de cada peça é o nome, a frase, a categoria, as
// ocasiões e (nos Personalizados) as ocasiões de lá: «bebé» encontra o balão, «natal» o enfeite.
// O app.js carrega este ficheiro em todas as páginas; a parte da página só corre em /procurar/.
import { catalogo, escreverTexto } from './estado.js';
import { PERSONALIZADOS } from './regras.js';

export const normalizar = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function textoDaPeca(p, cat) {
  const temas = cat.categorias?.find((c) => c.id === PERSONALIZADOS)?.temas || [];
  const nomesTemas = (p.temas || []).map((id) => temas.find((t) => t.id === id)?.nome).filter(Boolean);
  return normalizar(`${p.nome} ${p.resumo} ${p.categoriaNome} ${(p.ocasioesNomes || []).join(' ')} ${nomesTemas.join(' ')}`);
}
// as peças que batem com o que se escreveu (a partir de 2 letras), pela ordem do catálogo
export function procurar(cat, q) {
  const n = normalizar(String(q || '').trim());
  return n.length < 2 ? [] : cat.produtos.filter((p) => textoDaPeca(p, cat).includes(n));
}

// ------------------------------------------------------------------------------------------- a página
const pagina = document.querySelector('[data-procura-pagina]');
if (pagina) {
  const q = (new URLSearchParams(location.search).get('q') || '').trim();
  for (const campo of document.querySelectorAll('input[type="search"]')) campo.value = q;
  if (q.length >= 2) {
    catalogo().then((cat) => {
      const ids = new Set(procurar(cat, q).map((p) => p.id));
      let n = 0;
      for (const c of pagina.querySelectorAll('[data-grelha] .cartao')) {
        c.hidden = !ids.has(c.dataset.produto);
        if (!c.hidden) n++;
      }
      escreverTexto(pagina.querySelector('[data-contagem]'), `${n} ${n === 1 ? 'peça' : 'peças'} com «${q}»`);
      escreverTexto(pagina.querySelector('[data-procura-nada]'), `Nada com «${q}». Experimente outra palavra, ou veja as duas lojas.`);
      pagina.querySelector('[data-vazia]').hidden = n > 0;
    });
  }
}
