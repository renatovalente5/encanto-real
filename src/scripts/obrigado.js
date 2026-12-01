// A página depois de pagar: o número, o que acontece a seguir e (sem conta) o convite para criar uma.
// Com ?e=<encomenda>&c=<chave> (os pagamentos ligados: a /pagar/ e os emails trazem para aqui), a encomenda a sério
// lida no Worker (GET /encomenda, docs/ENCOMENDAS.md §5): as linhas, as datas da festa, o que está pago e o que falta,
// e a caução, que se paga na entrega. Ainda por pagar, segue para a /pagar/. Sem eles, a encomenda de
// pré-visualização guardada neste browser, como sempre.
import { guardado, BASE, API, catalogo } from './estado.js';
import { euros, dataLonga, dataCurta, janelaAluguer, restoAte, deIso, DESCONTO_SEMANA, textoDaPersonalizacao } from './regras.js';
import { srcDaPeca, extraDaImagem } from './imagens.js';

const raiz = document.querySelector('[data-obrigado]');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const q = new URLSearchParams(location.search);

if (raiz && q.get('e') && q.get('c')) encomendaReal(q.get('e'), q.get('c'));
else if (raiz) encomendaDePreVisualizacao();

// ------------------------------------------------------------------------------------------- a encomenda a sério
async function encomendaReal(e, c) {
  const ligacao = (base) => `${base}?e=${encodeURIComponent(e)}&c=${encodeURIComponent(c)}`;
  const aviso = (titulo, texto, accao = '') => {
    raiz.innerHTML = `<div class="obrigado__cabeca"><span class="obrigado__selo obrigado__selo--aviso"><svg class="icone"><use href="#i-aviso"/></svg></span><h1 class="pagina__titulo">${titulo}</h1><p class="pagina__frase">${texto}</p>${accao}</div>`;
  };
  let r = null;
  try { r = await fetch(`${API}/encomenda?e=${encodeURIComponent(e)}&c=${encodeURIComponent(c)}`, { cache: 'no-store' }); } catch { r = null; }
  if (r && (r.status === 404 || r.status === 400)) {
    aviso('Não encontrámos esta encomenda', `Abra a ligação do email que lhe enviámos, ou <a href="${BASE}/contactos/">fale connosco</a>.`);
    return;
  }
  const enc = r?.ok ? await r.json().catch(() => null) : null;
  if (!enc?.encomenda) {
    aviso('Não conseguimos carregar a encomenda', 'Verifique a ligação à internet e tente outra vez.', `<p class="obrigado__fim"><button type="button" class="botao botao--verde" data-outra-vez>Tentar outra vez</button></p>`);
    raiz.querySelector('[data-outra-vez]').addEventListener('click', () => { raiz.innerHTML = '<p>A carregar…</p>'; encomendaReal(e, c); });
    return;
  }
  // ainda à espera do primeiro pagamento: é na página de pagamento que se paga (e se vê o pagamento entrar)
  if (enc.estado === 'pendente') { location.replace(ligacao(`${BASE}/pagar/`)); return; }
  const cat = await catalogo().catch(() => null);
  pintarReal(enc, cat, ligacao);
}

const eurosDe = (cents) => euros((Number(cents) || 0) / 100, { semCentimosRedondos: false });
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaDaData = (rotulo, s, classe = '') => `<li${classe ? ` class="${classe}"` : ''}><span>${rotulo}</span><strong>${dataCurta(s)}</strong><span>${SEMANA[deIso(s).getDay()]}</span></li>`;
const NOMES_METODOS = { MBWAY: 'MB WAY', MB: 'Multibanco', CCARD: 'cartão' };
const NOMES_PARTES = { T: 'Pago', S: 'Sinal pago', R: 'Resto pago' };

// a imagem de uma linha: pela peça do catálogo (o id, se o Worker o mandar; senão o nome) e pela cor (o id, ou o nome)
function imagemDaLinha(l, cat) {
  const p = cat && (cat.porId[l.id] || cat.produtos.find((x) => x.nome === l.nome));
  if (!p) return null;
  const nomeCor = String(l.cor || '').toLowerCase();
  const cor = l.cor_id
    || p.combinacoes?.find((x) => x.nome.toLowerCase() === nomeCor)?.id
    || (p.cores || []).find((id) => (cat.acabamentos[id]?.nome || '').toLowerCase() === nomeCor)
    || p.cor;
  return { src: srcDaPeca(p, cor, 480), extra: extraDaImagem(p), fundo: p.fundo || 'areia' };
}

// os estados em que a encomenda está de pé (paga, ou reservada com o sinal); os outros (expirou, anulada, reembolsada)
const DE_PE = ['paga', 'pronta', 'enviada', 'entregue', 'devolvida', 'reservada'];

function pintarReal(enc, cat, ligacao) {
  const bem = DE_PE.includes(enc.estado);
  const primeiroNome = esc(String(enc.cliente?.nome || '').split(' ')[0]);
  const f = enc.festa?.data ? { data: enc.festa.data, levantar: enc.festa.levantar, devolver: enc.festa.devolver, nome: enc.festa.nome, ...(enc.festa.levantar ? {} : janelaAluguer(enc.festa.data)) } : null;
  const levantar = enc.entrega === 'levantamento';
  const partes = Array.isArray(enc.partes) ? enc.partes : [];
  const sinal = partes.find((p) => p.parte === 'S' && p.paga);
  const apagar = enc.a_pagar && enc.a_pagar.cents > 0 ? enc.a_pagar : null;
  const ateResto = apagar?.ate || (apagar && f ? restoAte(f.data) : null);
  const FRASES = {
    paga: 'O pagamento está feito. A confirmação seguiu por email.',
    reservada: `O sinal${sinal ? ` de ${eurosDe(sinal.cents)}` : ''} está pago e a reserva está feita. A confirmação seguiu por email.`,
    pronta: 'A encomenda está pronta para levantar.',
    enviada: enc.entrega === 'correio' ? 'A encomenda já seguiu pelo correio.' : 'A encomenda já seguiu pela transportadora.',
    entregue: 'A encomenda foi entregue.',
    devolvida: 'As peças já voltaram. Obrigado pela festa!',
    expirou: 'O prazo para pagar acabou e nada foi cobrado.',
    anulada: 'Esta encomenda foi anulada. Se tiver dúvidas, fale connosco.',
    reembolsada: 'Esta encomenda foi reembolsada. Se tiver dúvidas, fale connosco.',
  };
  // o que acontece agora
  const passos = [];
  if (apagar) passos.push(`Falta pagar <strong>${eurosDe(apagar.cents)}</strong>${ateResto ? ` até <strong>${dataLonga(ateResto)}</strong>` : ''}. Enviamos a ligação por email, e pode pagar já aqui.`);
  if (bem && f && !['entregue', 'devolvida'].includes(enc.estado)) {
    passos.push(levantar ? `Levanta as peças em Esposende <strong>${dataLonga(f.levantar)}</strong>. Combinamos a hora consigo.` : `Entregamos <strong>${dataLonga(f.levantar)}</strong>${enc.entrega === 'montagem' ? ', e deixamos tudo montado' : ''}.`);
    if (enc.caucao_cents > 0) passos.push(`A caução de ${eurosDe(enc.caucao_cents)} paga-se ${levantar ? 'quando levanta as peças' : 'na entrega'} e volta ${levantar ? 'quando as devolve' : 'na recolha'}.`);
    passos.push(levantar ? `Devolve <strong>${dataLonga(f.devolver)}</strong>.` : `Recolhemos <strong>${dataLonga(f.devolver)}</strong>.`);
  }
  if (bem && (enc.linhas || []).some((l) => l.modo === 'compra') && ['paga', 'reservada'].includes(enc.estado)) passos.push('As peças compradas começam a ser feitas. Avisamos quando estiverem prontas.');
  // as linhas e as contas
  const linhas = (enc.linhas || []).map((l) => {
    const img = imagemDaLinha(l, cat);
    // o que se escreveu, com o rótulo de cada campo (a `personalizacao` da encomenda; numa de antes, só o texto)
    const escrito = Array.isArray(l.personalizacao) && l.personalizacao.length ? textoDaPersonalizacao(l.personalizacao) : l.texto ? `«${l.texto}»` : '';
    const det = [l.modo === 'aluguer' ? 'Aluguer' : 'Compra', l.cor, l.tamanho, l.digito != null ? `n.º ${l.digito}` : '', escrito].filter(Boolean).map(esc).join(' · ');
    return `<li class="mini-linha"><span class="mini-linha__imagem"${img ? ` style="--fundo:var(--azulejo-${img.fundo})"` : ''}>${img ? `<img src="${img.src}"${img.extra} alt="" width="56" height="70">` : ''}<b>${Number(l.qtd) || 1}</b></span><span><strong>${esc(l.nome)}</strong><small>${det}</small></span><span>${eurosDe(l.total_cents)}</span></li>`;
  }).join('');
  const entregaTexto = levantar ? 'Levantamento' : { transportadora: 'Envio', correio: 'Envio por correio' }[enc.entrega] || (enc.entrega === 'montagem' ? 'Entrega e montagem' : 'Entrega e recolha');
  const totais = [`<div><dt>Subtotal</dt><dd>${eurosDe(enc.subtotal_cents)}</dd></div>`];
  if (enc.desconto_cents > 0) totais.push(`<div class="totais__desconto"><dt>${enc.motivo_desconto === 'semana' ? `Festa em dia de semana (−${DESCONTO_SEMANA} %)` : enc.cupao ? `Cupão ${esc(enc.cupao)}` : 'Desconto'}</dt><dd>−${eurosDe(enc.desconto_cents)}</dd></div>`);
  totais.push(`<div><dt>${entregaTexto}</dt><dd>${enc.envio_cents > 0 ? eurosDe(enc.envio_cents) : 'Grátis'}</dd></div>`);
  totais.push(`<div class="totais__total"><dt>Total</dt><dd>${eurosDe(enc.total_cents)}</dd></div>`);
  const pagos = partes.filter((p) => p.paga).map((p) => `<div><dt>${NOMES_PARTES[p.parte] || 'Pago'}${NOMES_METODOS[p.pagamento?.metodo_pago] ? ` <small>(${NOMES_METODOS[p.pagamento.metodo_pago]})</small>` : ''}</dt><dd>${eurosDe(p.cents)}</dd></div>`);
  const falta = apagar ? `<div class="obrigado__falta"><dt>Falta${ateResto ? ` <small>(até ${dataCurta(ateResto)})</small>` : ''}</dt><dd>${eurosDe(apagar.cents)}</dd></div>` : '';
  const caucao = enc.caucao_cents > 0 ? `<p class="totais__caucao"><span>Caução <small>(paga-se na entrega)</small></span><span>${eurosDe(enc.caucao_cents)}</span></p>` : '';
  const datas = f ? `<ol class="festa-datas" aria-label="As datas da festa">${diaDaData(levantar ? 'Levanta' : 'Entregamos', f.levantar)}${diaDaData('Festa', f.data, 'festa-datas__festa')}${diaDaData(levantar ? 'Devolve' : 'Recolhemos', f.devolver)}</ol>` : '';
  raiz.innerHTML = `<div class="obrigado__cabeca">
      <span class="obrigado__selo${bem ? '' : ' obrigado__selo--aviso'}"><svg class="icone"><use href="#i-${bem ? 'check' : 'aviso'}"/></svg></span>
      <p class="sobretitulo">Encomenda ${esc(enc.encomenda)}</p>
      <h1 class="pagina__titulo">${bem && primeiroNome ? `Obrigado, ${primeiroNome}!` : bem ? 'Obrigado!' : 'A sua encomenda'}</h1>
      <p class="pagina__frase">${FRASES[enc.estado] || 'Se tiver dúvidas, fale connosco.'}</p>
      ${apagar ? `<a class="botao botao--verde" href="${ligacao(`${BASE}/pagar/`)}">Pagar o resto, ${eurosDe(apagar.cents)}</a>` : ''}
    </div>
    <div class="obrigado__grelha">
      ${passos.length ? `<section class="cartao-info"><h2>O que acontece agora</h2><ol class="passos-lista">${passos.map((p) => `<li>${p}</li>`).join('')}</ol></section>` : ''}
      <section class="cartao-info"><h2>${f?.nome ? esc(f.nome) : 'A sua encomenda'}</h2>
        ${datas}
        <ul class="mini-linhas">${linhas}</ul>
        <dl class="totais obrigado__totais">${totais.join('')}</dl>
        ${pagos.length || falta ? `<dl class="totais obrigado__pagamentos">${pagos.join('')}${falta}</dl>` : ''}
        ${caucao}
      </section>
    </div>
    <p class="obrigado__fim"><a class="ligacao-seta" href="${BASE}/loja/">Voltar à loja <svg class="icone"><use href="#i-seta"/></svg></a></p>`;
}

// ------------------------------------------------------------------------------------------- pré-visualização
function encomendaDePreVisualizacao() {
  const numero = decodeURIComponent(location.hash.slice(1)) || guardado('ultima-encomenda', null);
  const e = guardado('encomendas', []).find((x) => x.numero === numero);
  if (!e) {
    raiz.innerHTML = `<h1 class="pagina__titulo">Não encontrámos esta encomenda</h1><p>Se acabou de pagar, veja o email de confirmação ou <a href="${BASE}/contactos/">fale connosco</a>.</p>`;
  } else {
    const sessao = guardado('sessao', null);
    const primeiroNome = esc(e.nome.split(' ')[0]);
    const j = e.festa?.data ? janelaAluguer(e.festa.data) : null;
    const levantar = e.entrega.escolha === 'levantamento';
    const passos = [];
    if (e.pagamento.metodo === 'multibanco') passos.push(`Pague a referência Multibanco que enviámos para <strong>${esc(e.email)}</strong> nas próximas 48 horas.`);
    if (j) passos.push(levantar ? `Levanta as peças em Esposende <strong>${dataLonga(j.levantar)}</strong>. Marcamos a hora por SMS.` : `Entregamos <strong>${dataLonga(j.levantar)}</strong>, ${e.entrega.janela === 'tarde' ? 'à tarde' : 'de manhã'}${e.entrega.escolha === 'montagem' ? ', e deixamos tudo montado' : ''}.`);
    if (j && e.totais.caucao > 0) passos.push(`A caução de ${euros(e.totais.caucao, { semCentimosRedondos: false })} paga-se ${levantar ? 'quando levanta as peças' : 'na entrega'} e volta ${levantar ? 'quando as devolve' : 'na recolha'}.`);
    if (j) passos.push(levantar ? `Devolve <strong>${dataLonga(j.devolver)}</strong>.` : `Recolhemos <strong>${dataLonga(j.devolver)}</strong>.`);
    if (e.pagamento.falta > 0 && j) passos.push(`Faltam ${euros(e.pagamento.falta, { semCentimosRedondos: false })}, a pagar no site até ${dataCurta(restoAte(e.festa.data))}. Enviamos a ligação por email.`);
    if (e.linhas.some((l) => l.modo === 'compra')) passos.push('As peças compradas começam hoje a ser feitas. Avisamos quando estiverem prontas.');
    raiz.innerHTML = `<div class="obrigado__cabeca">
        <span class="obrigado__selo"><svg class="icone"><use href="#i-check"/></svg></span>
        <p class="sobretitulo">Encomenda ${esc(e.numero)}</p>
        <h1 class="pagina__titulo">Obrigado, ${primeiroNome}!</h1>
        <p class="pagina__frase">${e.estado === 'sinal' ? `O sinal de ${euros(e.pagamento.pago, { semCentimosRedondos: false })} está pago e a reserva está feita.` : 'O pagamento está feito.'} A confirmação seguiu para ${esc(e.email)}.</p>
      </div>
      <div class="obrigado__grelha">
        <section class="cartao-info"><h2>O que acontece agora</h2><ol class="passos-lista">${passos.map((p) => `<li>${p}</li>`).join('')}</ol></section>
        <section class="cartao-info"><h2>${e.festa?.nome ? esc(e.festa.nome) : 'A sua encomenda'}</h2><ul class="mini-linhas">${e.linhas.map((l) => `<li class="mini-linha"><span class="mini-linha__imagem"><img src="${l.img || `${BASE}/media/produtos/${l.id}/principal-${l.cor || 'base'}-480.webp`}"${l.img && !l.img.includes('/media/produtos/') ? ' class="img-foto"' : ''} alt="" width="56" height="70"><b>${l.qtd}</b></span><span><strong>${esc(l.nome)}</strong><small>${[l.modo === 'aluguer' ? 'Aluguer' : 'Compra', l.corNome, textoDaPersonalizacao(l.personalizacao)].filter(Boolean).map(esc).join(' · ')}</small></span><span>${euros(l.total)}</span></li>`).join('')}</ul><p class="obrigado__total">Total <strong>${euros(e.totais.total, { semCentimosRedondos: false })}</strong></p></section>
      </div>
      ${sessao ? `<p class="obrigado__fim"><a class="botao botao--verde" href="${BASE}/conta/#encomendas">Ver na minha conta</a></p>`
        : `<section class="convite-conta"><h2>Guarde esta festa na sua conta</h2><p>Para acompanhar a encomenda, repetir a festa para o ano e ter 10 % na próxima.</p><a class="botao botao--verde" href="${BASE}/conta/criar/#da-encomenda">Criar conta</a></section>`}`;
  }
}
