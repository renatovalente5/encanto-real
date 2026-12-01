// Quantas unidades de cada peça alugada estão seguras em cada dia. Na pré-visualização (pagamentos «desligados»), as
// reservas de exemplo de sempre (ocupadasExemplo). Com os pagamentos ligados, a ocupação a sério do Worker
// (GET /ocupacao, docs/ENCOMENDAS.md §5): pede-se uma vez por página, quando faz falta, e fica em memória.
// Sem resposta, nada aparece esgotado e a data escolhe-se na mesma: o Worker confere ao pagar.
import { API, pagamentosOnline } from './estado.js';
import { iso, somarDias, ocupadasExemplo, disponiveis } from './regras.js';

const DIAS = 370; // as festas vão até daqui a um ano; a janela (levantar → devolver) passa um ou dois dias
const ESPERA_MS = 8000;
let mapa = null; // { <id da peça>: { 'AAAA-MM-DD': unidades } }
let estado = pagamentosOnline() ? 'por-pedir' : 'exemplo'; // 'exemplo' | 'por-pedir' | 'a-carregar' | 'pronta' | 'falhou'
let pedido = null;
const ouvintes = new Set();

// a função que o disponiveis() das regras recebe
export function ocupadas(id, dia) {
  if (!pagamentosOnline()) return ocupadasExemplo(id, dia);
  return Number(mapa?.[id]?.[dia]) || 0;
}

export const disponiveisAgora = (prod, dia) => disponiveis(prod, dia, ocupadas);

// 'exemplo' e 'pronta': os números valem; 'a-carregar' e 'por-pedir': ainda não se sabe; 'falhou': não se sabe
export const estadoOcupacao = () => estado;
export const ocupacaoConhecida = () => estado === 'exemplo' || estado === 'pronta';

// quem tem de se redesenhar quando a ocupação chega (o calendário aberto, a ficha, a grelha da loja)
export function quandoMudar(f) { ouvintes.add(f); return () => ouvintes.delete(f); }
const avisar = () => ouvintes.forEach((f) => { try { f(); } catch (e) { console.warn(e); } });

// junta duas ocupações dia a dia (fica o maior: o que o 409 disse e o /ocupacao ainda não sabia)
function juntar(a, b) {
  const junto = {};
  for (const fonte of [a, b]) {
    for (const [id, dias] of Object.entries(fonte || {})) {
      if (!dias || typeof dias !== 'object') continue;
      junto[id] ||= {};
      for (const [dia, n] of Object.entries(dias)) junto[id][dia] = Math.max(junto[id][dia] || 0, Number(n) || 0);
    }
  }
  return junto;
}

export function pedirOcupacao() {
  if (!pagamentosOnline()) return Promise.resolve();
  if (!API) { estado = 'falhou'; return Promise.resolve(); }
  pedido ||= (async () => {
    estado = 'a-carregar'; // quem pediu já mostra «a ver…»: só se avisa quando chegar
    const hoje = iso(new Date());
    const parar = new AbortController();
    const relogio = setTimeout(() => parar.abort(), ESPERA_MS);
    try {
      const r = await fetch(`${API}/ocupacao?de=${hoje}&ate=${somarDias(hoje, DIAS)}`, { signal: parar.signal });
      if (!r.ok) throw new Error(`ocupação: ${r.status}`);
      const j = await r.json();
      mapa = juntar(j && typeof j.ocupacao === 'object' ? j.ocupacao : {}, mapa);
      estado = 'pronta';
    } catch {
      mapa ||= {};
      estado = 'falhou';
    } finally {
      clearTimeout(relogio);
    }
    avisar();
  })();
  return pedido;
}

// O 409 «disponibilidade» do checkout diz o que falta: { id, dia, livres }. Fica na ocupação desta página (por cima do
// que veio do /ocupacao, que tem até 60 s de cache), para o calendário mostrar esse dia como está.
export function juntarFalta(falta, porId) {
  if (!Array.isArray(falta)) return;
  const novo = {};
  for (const f of falta) {
    const stock = porId?.[f?.id]?.aluguer?.stock;
    if (!stock || !/^\d{4}-\d{2}-\d{2}$/.test(f.dia || '')) continue;
    (novo[f.id] ||= {})[f.dia] = Math.max(0, stock - Math.max(0, Number(f.livres) || 0));
  }
  mapa = juntar(mapa, novo);
  avisar();
}
