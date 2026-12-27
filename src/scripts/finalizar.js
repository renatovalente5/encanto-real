// Finalizar: dados, entrega (zona pelo código postal), data da festa, sinal ou tudo, forma de pagamento.
// Com os pagamentos «desligados» (content/site.json → pagamentos.modo; a pré-visualização) não se cobra nada: o
// «Pagar» abre uma janela que o explica e simula o pagamento. Com eles «online» (o catálogo diz), o «Pagar» manda a
// encomenda ao Worker (POST /checkout, docs/ENCOMENDAS.md §3): o carrinho esvazia-se e segue-se para a página de
// pagamento (/pagar/) ou para o formulário do cartão.
import { guardado, guardar, BASE, API, catalogo, ouvir, escreverTexto, escreverHtml } from './estado.js';
import { calcular, euros, zonaDoCodigoPostal, validarCodigoPostal, dataLonga, dataCurta, janelaAluguer, cents, restoAte, primeiraDataPossivel, iso, personalizacaoDe, textoDaPersonalizacao, faltaNaPersonalizacao, pecaDeFesta, FESTAS_BREVEMENTE } from './regras.js';
import { escolherData } from './calendario.js';
import { itens, festa, totaisHtml, cupaoParaOWorker, fraseDoCupao } from './carrinho.js';
import { srcDaPeca, extraDaImagem } from './imagens.js';
import { juntarFalta } from './ocupacao.js';

const raiz = document.querySelector('[data-finalizar]');
const form = raiz?.querySelector('[data-form-finalizar]');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let ultimo = null;
let online = false; // o modo do catálogo: decide-se no primeiro recalcular, antes de qualquer «Pagar»
let enviando = false; // o pedido ao Worker está no ar: o botão fica como está
let saindo = false; // o Worker aceitou: o carrinho esvazia-se e a página sai, sem se redesenhar vazia

// a forma de pagamento no site e o código do Worker (e da ifthenpay)
const METODOS = { mbway: 'MBWAY', multibanco: 'MB', cartao: 'CCARD' };
const eurosDe = (c) => euros((Number(c) || 0) / 100, { semCentimosRedondos: false });

// O 409 «precos» traz os totais do Worker. Se, com o catálogo de agora, as contas daqui não lhes chegam (um cupão que
// depende das encomendas anteriores, que só o Worker sabe), valem os dele: diz-se «O total certo é…», o botão passa
// a dizê-lo, e o envio seguinte leva-os (senão batia sempre no mesmo 409). Só enquanto o que conta para o total não
// muda (as peças, a festa, a entrega, o cupão, o sinal, o email); mudou, valem outra vez as contas daqui.
let totaisDoServidor = null; // { chave, total_cents, agora_cents }
let avisoDoTotal = false;
let avisoDaPersonalizacao = false; // o aviso de cima é o de uma peça a que falta o que se escreve (validar)
const chaveDasContas = (c) => JSON.stringify([c.itens, c.festa, c.entrega.escolha, c.entrega.codigoPostal, c.cupao, c.pagamento, c.cliente.email]);
function totaisQueValem(r, ent, cat) {
  if (!totaisDoServidor) return null;
  if (totaisDoServidor.chave === chaveDasContas(corpoDoCheckout(r, ent, cat, { soDaqui: true }))) return totaisDoServidor;
  totaisDoServidor = null;
  if (avisoDoTotal) { avisoDoTotal = false; erroGeral(null); }
  return null;
}
const A_PEDIR = { MBWAY: 'A enviar o pedido MB WAY…', MB: 'A gerar a referência…', CCARD: 'A abrir o pagamento…' };

function valor(nome) { return (form.elements[nome]?.value || '').trim(); }
function escolhido(nome) { return form.querySelector(`input[name="${nome}"]:checked`)?.value; }

// o dia de hoje em Lisboa: o mesmo com que o Worker refaz as contas
function hojeEmLisboa() {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    if (p.year && p.month && p.day) return `${p.year}-${p.month}-${p.day}`;
  } catch { /* sem fusos horários: fica o do aparelho */ }
  return iso(new Date());
}

// o algarismo de controlo do NIF (a mesma conta de src/lib/regras.mjs e do Worker)
function nifValido(n) {
  if (!/^\d{9}$/.test(n)) return false;
  const d = n.split('').map(Number);
  const r = d.slice(0, 8).reduce((s, x, i) => s + x * (9 - i), 0) % 11;
  return (r < 2 ? 0 : 11 - r) === d[8];
}

function entregaAtual() {
  const modo = escolhido('entrega');
  const cp = valor('codigo-postal');
  const zona = zonaDoCodigoPostal(cp);
  return {
    modo: modo === 'montagem' ? 'entrega' : modo,
    montagem: modo === 'montagem',
    zona: zona && zona !== 'fora' ? zona : null,
    fora: zona === 'fora',
    escolha: modo,
  };
}

// as peças alugadas do carrinho (para o calendário mostrar só os dias em que há todas)
function pecasAlugadas(cat) {
  const qtd = {};
  for (const it of itens()) if (it.modo === 'aluguer' && cat.porId[it.id]) qtd[it.id] = (qtd[it.id] || 0) + (it.qtd || 1);
  return Object.entries(qtd).map(([id, n]) => ({ produto: cat.porId[id], qtd: n }));
}
async function abrirCalendario(atual) {
  const cat = await catalogo();
  const nova = await escolherData(online ? { atual, pecas: pecasAlugadas(cat) } : { atual });
  if (nova) { guardar('festa', nova); erroGeral(null); erroEmBloco('festa-erro', null); }
  return nova;
}

// Em pausa (o interruptor do painel): o aviso está na página (compra.mjs, avisoDaPausa); o «Pagar» não segue e a
// janela da pré-visualização nunca abre — os clientes são a sério.
const emPausa = () => document.body?.dataset.pagamentos === 'pausa';
// As festas ainda não (content/site.json → pagamentos.festas = "brevemente", a marca no <body>): com uma peça de festa
// no carrinho o «Pagar» não segue, e a frase (a da recusa do Worker) fica por cima dele com «Rever o carrinho».
const festasNoCarrinho = (lista, cat) => document.body?.dataset.festas === 'brevemente' && lista.some((it) => pecaDeFesta(it, cat.porId));
let paradoPelasFestas = false;

async function recalcular() {
  if (saindo) return;
  const cat = await catalogo();
  if (cat.pagamentos?.modo === 'online' && !online) { online = true; ligarOnline(); }
  if (emPausa()) { mostrarMetodos([], { semRecalcular: true }); const b = raiz.querySelector('[data-pagar]'); b.disabled = true; escreverTexto(b, 'Pagamentos em pausa'); }
  const lista = itens();
  const resumoEl = raiz.querySelector('[data-resumo-finalizar]');
  if (!lista.length) {
    raiz.querySelector('.finalizar__grelha').innerHTML = `<div class="carrinho__vazio"><p><strong>O carrinho está vazio.</strong></p><a class="botao botao--verde" href="${BASE}/loja/">Ir à loja</a></div>`;
    return;
  }
  const ent = entregaAtual();
  const r = calcular(lista, {
    produtosPorId: cat.porId, entregas: cat.entregas, cupoes: cat.cupoes, codigo: guardado('cupao', null), festa: festa(),
    entrega: ent, pagamento: escolhido('pagamento') || 'total',
    // com os pagamentos ligados, quem sabe se é a primeira encomenda é o Worker (e o dia é o de Lisboa, como lá)
    ...(online ? { hoje: hojeEmLisboa() } : { primeiraEncomenda: !(guardado('encomendas', []).some((e) => e.email === valor('email'))) }),
  });
  ultimo = { r, cat, ent };
  // o que aparece consoante o carrinho
  raiz.querySelectorAll('[data-so-aluguer]').forEach((el) => { el.hidden = !r.temAluguer; });
  raiz.querySelectorAll('[data-so-compra]').forEach((el) => { el.hidden = r.temAluguer; });
  // só presentes personalizados: levanta-se, vai por correio (quando o dono lhe pôs o preço) ou pela transportadora; a
  // entrega e a montagem são das festas
  raiz.querySelectorAll('[data-so-festas]').forEach((el) => { el.hidden = r.soPersonalizados; });
  // o envio por correio: só quando o calcular o oferece (o preço do dono, no catálogo, e só personalizados comprados)
  raiz.querySelectorAll('[data-so-correio]').forEach((el) => { el.hidden = r.correio == null; });
  if (r.correio != null) {
    const ec = cat.entregas.envioCorreio;
    escreverTexto(raiz.querySelector('[data-nome-correio]'), ec.nome || 'Envio por correio');
    escreverTexto(raiz.querySelector('[data-nota-correio]'), `Para os personalizados.${typeof ec.gratisAcima === 'number' && ec.preco > 0 ? ` Grátis a partir de ${euros(ec.gratisAcima)}.` : ''}`);
    escreverTexto(raiz.querySelector('[data-preco-correio]'), r.correio === 0 ? 'Grátis' : euros(r.correio));
  }
  // a escolhida deixou de se oferecer (o carrinho mudou): volta ao levantamento
  const escolhida = form.querySelector('input[name="entrega"]:checked');
  if (escolhida && escolhida.closest('label')?.hidden) {
    form.querySelector('input[name="entrega"][value="levantamento"]').checked = true;
    return recalcular();
  }
  escreverTexto(raiz.querySelector('[data-n-pagamento]'), r.temAluguer ? '4' : '3');
  raiz.querySelector('[data-opcoes-sinal]').hidden = !r.sinalPossivel;
  if (!r.sinalPossivel && escolhido('pagamento') === 'sinal') form.querySelector('input[name="pagamento"][value="total"]').checked = true;
  // a morada: para levar (entrega, montagem) e para enviar (transportadora, correio: sem hora de entrega)
  raiz.querySelector('[data-morada]').hidden = !['entrega', 'montagem', 'transportadora', 'correio'].includes(ent.escolha);
  raiz.querySelector('[data-janelas]').hidden = ['transportadora', 'correio'].includes(ent.escolha);
  // zona
  const zonaEl = raiz.querySelector('[data-zona]');
  const cp = valor('codigo-postal');
  if (['entrega', 'montagem'].includes(ent.escolha) && validarCodigoPostal(cp)) {
    if (ent.fora) { zonaEl.className = 'zona zona--fora'; escreverTexto(zonaEl, 'Esta morada fica fora das nossas zonas. Escolha levantar em Esposende, ou fale connosco para um orçamento.'); }
    else { const z = cat.entregas.zonas.find((x) => x.id === ent.zona); zonaEl.className = 'zona'; escreverTexto(zonaEl, `${z.nome} (${z.descricao}): ${r.envio === 0 ? 'entrega grátis' : euros(r.envio)}${ent.montagem ? ', com montagem' : ''}.`); }
  } else escreverTexto(zonaEl, '');
  // data
  const f = festa();
  if (r.temAluguer) {
    escreverTexto(raiz.querySelector('[data-data-texto]'), f ? dataLonga(f) : 'Escolher a data');
    const j = f ? janelaAluguer(f) : null;
    escreverTexto(raiz.querySelector('[data-janela]'), j ? `${ent.escolha === 'levantamento' ? 'Levanta' : 'Entregamos'} ${dataCurta(j.levantar)} · ${ent.escolha === 'levantamento' ? 'devolve' : 'recolhemos'} ${dataCurta(j.devolver)}` : 'Levanta na véspera e devolve no dia a seguir');
  }
  // sinal
  escreverTexto(raiz.querySelector('[data-valor-total]'), euros(r.total, { semCentimosRedondos: false }));
  escreverTexto(raiz.querySelector('[data-valor-sinal]'), euros(Math.round((r.subtotalAluguer - r.desconto) * 50) / 100, { semCentimosRedondos: false }));
  // resumo
  const entregaTexto = { levantamento: 'Levantamento', transportadora: 'Envio', correio: 'Envio por correio' }[ent.escolha] || (ent.montagem ? 'Entrega e montagem' : 'Entrega e recolha');
  const linhasHtml = r.linhas.map((l) => {
    const p = cat.porId[l.id];
    const corNome = p.combinacoes ? p.combinacoes.find((c) => c.id === l.cor)?.nome : (l.cor && l.cor !== 'base' ? cat.acabamentos[l.cor]?.nome : '');
    return `<li class="mini-linha"><span class="mini-linha__imagem" style="--fundo:var(--azulejo-${p.fundo || 'areia'})"><img src="${srcDaPeca(p, l.cor, 480)}"${extraDaImagem(p)} alt="" width="56" height="70"><b>${l.qtd}</b></span><span><strong>${esc(p.nome)}</strong><small>${[l.modo === 'aluguer' ? 'Aluguer' : 'Compra', corNome, l.digito != null && p.digitos ? `n.º ${l.digito}` : '', textoDaPersonalizacao(personalizacaoDe(p, l))].filter(Boolean).map(esc).join(' · ')}</small></span><span>${euros(l.total)}</span></li>`;
  }).join('');
  const cupaoHtml = `<form class="cupao cupao--compacto" data-cupao-finalizar><label for="cupao-f" class="so-leitor">Código de desconto</label><div class="cupao__campo"><input class="campo" id="cupao-f" placeholder="Código de desconto" autocomplete="off" autocapitalize="characters" value="${esc(guardado('cupao', '') || '')}"><button type="submit" class="botao botao--contorno">Aplicar</button></div>${fraseDoCupao(r, cat, { hoje: online ? hojeEmLisboa() : iso(new Date()) })}</form>`;
  // com o sinal: o que se paga agora e o resto, até `restoDiasAntes` dias antes da festa (restoAte, a regra do Worker)
  const diasResto = cat.entregas?.aluguer?.restoDiasAntes;
  const agora = r.aPagarAgora < r.total ? `<p class="totais__agora">Agora: <strong>${euros(r.aPagarAgora, { semCentimosRedondos: false })}</strong> · até ${f ? dataCurta(restoAte(f, diasResto)) : `${diasResto || 7} dias antes da festa`}: ${euros(r.total - r.aPagarAgora, { semCentimosRedondos: false })}</p>` : '';
  escreverHtml(resumoEl, `<h2 class="finalizar__resumo-titulo">A sua encomenda</h2><ul class="mini-linhas">${linhasHtml}</ul>${cupaoHtml}${totaisHtml(r, { comEntrega: true, entregaTexto, depoisDoTotal: agora })}`);
  escreverHtml(raiz.querySelector('[data-resumo-linhas-movel]'), `<ul class="mini-linhas">${linhasHtml}</ul>${totaisHtml(r, { comEntrega: true, entregaTexto, depoisDoTotal: agora })}`);
  escreverTexto(raiz.querySelector('[data-total-movel]'), euros(r.total, { semCentimosRedondos: false }));
  // por cima do botão e no botão: o total e o que se paga agora (os do Worker, se for o caso: ver totaisDoServidor)
  const dele = online ? totaisQueValem(r, ent, cat) : null;
  const total = dele ? eurosDe(dele.total_cents) : euros(r.total, { semCentimosRedondos: false });
  const agoraJa = dele ? eurosDe(dele.agora_cents) : euros(r.aPagarAgora, { semCentimosRedondos: false });
  escreverHtml(raiz.querySelector('[data-total-botao]'), `<span>Total</span><strong>${total}</strong>${agoraJa !== total ? `<small>Agora ${agoraJa}</small>` : ''}`);
  if (!enviando && !emPausa()) escreverTexto(raiz.querySelector('[data-pagar]'), `Pagar ${agoraJa}`);
  // (em pausa fica a frase da pausa; e se a peça de festa sair do carrinho noutro separador, o «Pagar» volta)
  if (!emPausa() && festasNoCarrinho(lista, cat)) {
    const b = raiz.querySelector('[data-pagar]');
    b.disabled = true;
    escreverTexto(b, 'Só os Personalizados');
    erroGeral(FESTAS_BREVEMENTE, [ligacaoAccao('Rever o carrinho', `${BASE}/carrinho/`)]);
    paradoPelasFestas = true;
  } else if (paradoPelasFestas) {
    paradoPelasFestas = false;
    raiz.querySelector('[data-pagar]').disabled = semMetodos;
    erroGeral(null);
  }
  // métodos
  const m = escolhido('metodo');
  raiz.querySelector('[data-metodo-mbway]').hidden = m !== 'mbway';
  raiz.querySelector('[data-metodo-cartao]').hidden = m !== 'cartao';
  raiz.querySelector('[data-metodo-multibanco]').hidden = m !== 'multibanco';
}

// Os erros que o Worker deu a um campo ficam até se mudar o valor, e saem enquanto se escreve: se saíssem ao sair do
// campo (o focusout que valida), o «Pagar» subia debaixo do dedo entre o toque e o largar, e o clique perdia-se.
const doServidor = new Map(); // o campo → o valor que o Worker recusou
function erroDoServidor(nome, msg) {
  erroEm(nome, msg);
  doServidor.set(nome, form.elements[nome]?.value);
}

function erroEm(nome, msg) {
  const input = form.elements[nome];
  const el = form.querySelector(`#${nome}-erro`);
  if (!input || !el) return;
  input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  if (msg) { el.textContent = msg; el.hidden = false; input.setAttribute('aria-errormessage', `${nome}-erro`); }
  else { el.hidden = true; input.removeAttribute('aria-errormessage'); }
}

// um erro que não é de um campo (a data da festa, a entrega, o pagamento): o parágrafo dele, por baixo do bloco
function erroEmBloco(id, msg) {
  const el = form?.querySelector(`#${id}`);
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}

// o aviso por cima do «Pagar» (o que o Worker respondeu), com o que se pode fazer a seguir
function erroGeral(msg, accoes = []) {
  const caixa = raiz?.querySelector('[data-erro-pagar-caixa]');
  if (!caixa) return;
  escreverTexto(caixa.querySelector('[data-erro-pagar]'), msg || '');
  const zona = caixa.querySelector('[data-erro-accoes]');
  zona.replaceChildren(...(msg ? accoes : []));
  zona.hidden = !msg || !accoes.length;
  caixa.hidden = !msg;
}
const botaoAccao = (texto, fn) => Object.assign(document.createElement('button'), { type: 'button', className: 'botao botao--contorno botao--pequeno', textContent: texto, onclick: fn });
const ligacaoAccao = (texto, href) => Object.assign(document.createElement('a'), { className: 'ligacao-simples', href, textContent: texto });

function validar() {
  const erros = [];
  const email = valor('email');
  const tel = valor('telemovel').replace(/\s+/g, '');
  const checar = (nome, ok, msg) => {
    if (ok && doServidor.has(nome) && doServidor.get(nome) === form.elements[nome]?.value) return; // fica o do Worker
    erroEm(nome, ok ? null : msg);
    if (!ok) erros.push(nome);
  };
  checar('email', /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email), 'Escreva o email completo, por exemplo ana@gmail.com.');
  checar('nome', valor('nome').length >= 2, 'Escreva o seu nome.');
  checar('telemovel', /^(\+351)?[29]\d{8}$/.test(tel), 'Escreva o telemóvel com 9 algarismos.');
  if (valor('nif')) checar('nif', nifValido(valor('nif')), /^\d{9}$/.test(valor('nif')) ? 'Este NIF não é válido. Confira-o, ou deixe em branco.' : 'O NIF tem 9 algarismos.');
  const ent = entregaAtual();
  if (['entrega', 'montagem', 'transportadora', 'correio'].includes(ent.escolha)) {
    checar('morada', valor('morada').length >= 4, 'Escreva a morada.');
    const cp = valor('codigo-postal');
    // a transportadora e o correio vão a todo o país; a entrega e a montagem, só às nossas zonas
    const fora = ['entrega', 'montagem'].includes(ent.escolha) && ent.fora;
    checar('codigo-postal', validarCodigoPostal(cp) && !fora, validarCodigoPostal(cp) ? 'Fora das nossas zonas: escolha levantar em Esposende.' : 'O código postal tem este formato: 4740-000.');
    checar('localidade', valor('localidade').length >= 2, 'Escreva a localidade.');
  }
  if (escolhido('metodo') === 'mbway') checar('telemovel-mbway', /^9\d{8}$/.test(valor('telemovel-mbway').replace(/\s+/g, '').replace(/^\+351/, '')), 'O MB WAY usa um telemóvel começado por 9, com 9 algarismos.');
  const termos = form.querySelector('[data-termos]');
  form.querySelector('[data-erro-termos]').hidden = termos.checked;
  if (!termos.checked) erros.push('termos');
  // a data da festa: falta, ou já passou o prazo para reservar (uma data escolhida há dias)
  if (ultimo?.r.temAluguer && (!festa() || festa() < primeiraDataPossivel(online ? hojeEmLisboa() : iso(new Date()), ultimo.cat?.entregas?.aluguer?.antecedenciaMinimaDias ?? 3))) erros.push('festa');
  // uma peça personalizada sem o que se escreve (um carrinho de antes de a peça ter um campo novo): volta-se à ficha
  const falta = ultimo ? ultimo.r.linhas.map((l) => faltaNaPersonalizacao(ultimo.cat.porId[l.id], l)).find(Boolean) : null;
  if (falta) { erroGeral(falta.frase, [ligacaoAccao('Rever o carrinho', `${BASE}/carrinho/`)]); avisoDaPersonalizacao = true; erros.push('personalizacao'); }
  else if (avisoDaPersonalizacao) { avisoDaPersonalizacao = false; erroGeral(null); }
  return erros;
}

function janelaPreVisualizacao(r, metodo) {
  return new Promise((resolver) => {
    const d = document.createElement('dialog');
    d.className = 'janela';
    const textos = {
      mbway: `Na loja a sério, chegava agora um pedido de ${euros(r.aPagarAgora, { semCentimosRedondos: false })} à app MB WAY do telemóvel ${esc(valor('telemovel-mbway'))}.`,
      cartao: 'Na loja a sério, abria agora a página segura do banco para os dados do cartão.',
      multibanco: 'Na loja a sério, aparecia agora a entidade e a referência Multibanco, e o mesmo por email.',
    };
    d.innerHTML = `<div class="janela__caixa">
      <h2>Pré-visualização</h2>
      <p>${textos[metodo] || textos.cartao}</p>
      <p>Este site ainda não cobra nada. Pode simular o pagamento para ver o que acontece depois.</p>
      <div class="janela__botoes"><button type="button" class="botao botao--contorno" data-nao>Cancelar</button><button type="button" class="botao botao--verde" data-sim>Simular pagamento aceite</button></div>
    </div>`;
    document.body.append(d);
    const fim = (v) => { d.close(); d.remove(); resolver(v); };
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-nao]')) fim(false); if (e.target.closest('[data-sim]')) fim(true); });
    d.addEventListener('cancel', (e) => { e.preventDefault(); fim(false); });
    d.showModal();
    d.querySelector('[data-nao]').focus();
  });
}

function novoNumero() {
  const n = (guardado('sequencia', 41) || 41) + 1;
  guardar('sequencia', n);
  return `ER-${new Date().getFullYear()}-${String(n).padStart(4, '0')}`;
}

// ------------------------------------------------------------------------------------------- pagamentos online
// Os métodos que o Worker tem ligados (GET /metodos): os outros escondem-se. Sem resposta, ficam os três (o Worker
// recusa um que não esteja ligado). Sem nenhum, o «Pagar» não segue.
let semMetodos = false;
function mostrarMetodos(lista, { semRecalcular = false } = {}) {
  if (!Array.isArray(lista)) return;
  for (const l of raiz.querySelectorAll('[data-metodo]')) {
    const fora = !lista.includes(l.dataset.metodo);
    l.hidden = fora;
    const r = l.querySelector('input');
    r.disabled = fora;
    if (fora && r.checked) r.checked = false;
  }
  if (!form.querySelector('input[name="metodo"]:checked')) {
    const primeiro = form.querySelector('input[name="metodo"]:not(:disabled)');
    if (primeiro) primeiro.checked = true;
  }
  semMetodos = !lista.length;
  // em pausa o aviso de cima já diz tudo: a nota «em pausa» dos métodos não se repete
  raiz.querySelector('[data-sem-metodos]').hidden = !semMetodos || emPausa();
  raiz.querySelector('[data-pagar]').disabled = semMetodos;
  if (!semRecalcular) recalcular();
}
function ligarOnline() {
  if (!API) { mostrarMetodos([]); return; }
  fetch(`${API}/metodos`).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (j && Array.isArray(j.metodos)) mostrarMetodos(j.modo && j.modo !== 'online' ? [] : j.metodos);
  }).catch(() => { /* sem resposta: ficam os três */ });
}

// A tentativa de encomenda: o mesmo identificador enquanto o carrinho, a entrega e os dados não mudam. Se a resposta
// se perder e a pessoa carregar outra vez, o Worker devolve a MESMA encomenda em vez de fazer outra. Uma semente por
// separador (sessionStorage), renovada depois de a encomenda seguir.
const SEMENTE = 'er:tentativa';
function idDaTentativa(corpo) {
  let semente = '';
  try { semente = sessionStorage.getItem(SEMENTE) || ''; } catch { /* sem armazenamento */ }
  if (!/^[0-9a-f]{18}$/.test(semente)) {
    semente = Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join('');
    try { sessionStorage.setItem(SEMENTE, semente); } catch { /* uma por página */ }
  }
  let h = 0x811c9dc5; // FNV-1a do corpo do pedido
  const s = JSON.stringify(corpo);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${semente}-${h.toString(16).padStart(8, '0')}`;
}
function novaTentativa() { try { sessionStorage.removeItem(SEMENTE); } catch { /* sem armazenamento */ } }

// o corpo do POST /checkout (§3): as linhas do carrinho tal como o calcular as recebe (as que ele aceitou), e os
// totais que o site mostrou, em cêntimos
function corpoDoCheckout(r, ent, cat, { soDaqui = false } = {}) {
  const metodo = METODOS[escolhido('metodo')];
  const comMorada = ['entrega', 'montagem', 'transportadora', 'correio'].includes(ent.escolha);
  const corpo = {
    // (os campos a mais de uma peça personalizada só vão quando a linha os tem: { ano: '2026' })
    itens: r.linhas.map((l) => ({ id: l.id, modo: l.modo, cor: l.cor ?? null, tamanho: l.tamanho ?? null, texto: l.texto ?? null, digito: l.digito ?? null, ...(l.extras && typeof l.extras === 'object' ? { extras: l.extras } : {}), qtd: l.qtd })),
    festa: r.temAluguer ? festa() : null,
    nomeFesta: r.temAluguer ? valor('nome-festa') || null : null,
    entrega: {
      escolha: ent.escolha,
      morada: comMorada ? valor('morada') : null,
      codigoPostal: comMorada ? valor('codigo-postal') : null,
      localidade: comMorada ? valor('localidade') : null,
      janela: ['entrega', 'montagem'].includes(ent.escolha) ? escolhido('janela') || null : null,
    },
    cliente: { nome: valor('nome'), email: valor('email').toLowerCase(), telefone: valor('telemovel').replace(/\s+/g, ''), nif: valor('nif') || null },
    notas: valor('notas') || null,
    // o cupão que conta (um que perde para o desconto de dia de semana não vai), e o «para clientes» que só o
    // Worker pode confirmar (carrinho.js, cupaoParaOWorker)
    cupao: cupaoParaOWorker(r, cat, { hoje: hojeEmLisboa() }),
    pagamento: r.sinalPossivel && escolhido('pagamento') === 'sinal' ? 'sinal' : 'total',
    metodo,
    telemovel: metodo === 'MBWAY' ? valor('telemovel-mbway').replace(/\s+/g, '').replace(/^\+351/, '') : null,
    termos: true,
    total_cents: cents(r.total),
    agora_cents: cents(r.aPagarAgora),
  };
  // os totais do Worker, enquanto valem para isto mesmo (ver totaisDoServidor)
  if (!soDaqui && totaisDoServidor && totaisDoServidor.chave === chaveDasContas(corpo)) {
    corpo.total_cents = totaisDoServidor.total_cents;
    corpo.agora_cents = totaisDoServidor.agora_cents;
  }
  return corpo;
}

// o campo do formulário de cada «campo» das respostas do Worker
const CAMPOS = { nome: 'nome', email: 'email', telefone: 'telemovel', nif: 'nif', morada: 'morada', codigoPostal: 'codigo-postal', localidade: 'localidade', notas: 'notas', nomeFesta: 'nome-festa', telemovel: 'telemovel-mbway' };

async function pagarOnline({ r, cat, ent }) {
  const botao = raiz.querySelector('[data-pagar]');
  if (enviando || semMetodos) return;
  const corpo = corpoDoCheckout(r, ent, cat);
  if (!corpo.metodo) { erroEmBloco('pagamento-erro', 'Escolha como quer pagar.'); form.querySelector('input[name="metodo"]:not(:disabled)')?.focus(); return; }
  erroGeral(null);
  // o botão não se desliga (o foco ficava perdido): o «enviando» trava o segundo toque
  enviando = true;
  botao.setAttribute('aria-busy', 'true');
  form.setAttribute('aria-busy', 'true');
  escreverTexto(botao, A_PEDIR[corpo.metodo] || 'A enviar…');
  let resp = null;
  let j = {};
  try {
    resp = await fetch(`${API}/checkout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...corpo, pedido: idDaTentativa(corpo) }) });
    j = await resp.json().catch(() => ({}));
  } catch { resp = null; }
  if (resp?.ok && j?.encomenda) {
    // a encomenda existe (pendente): o que falta faz-se na página de pagamento, na MESMA encomenda
    saindo = true;
    novaTentativa();
    const reais = guardado('encomendas-reais', []).filter((x) => x?.encomenda !== j.encomenda);
    reais.unshift({ encomenda: j.encomenda, chave: j.chave, festa: corpo.festa, criada: new Date().toISOString() });
    guardar('encomendas-reais', reais.slice(0, 20));
    guardar('carrinho', []);
    guardar('cupao', null);
    const pagar = `${BASE}/pagar/?e=${encodeURIComponent(j.encomenda)}&c=${encodeURIComponent(j.chave || '')}`;
    // a «proxima» do Worker (a /pagar/ ou o formulário do cartão): só um endereço https, ou um caminho deste site
    location.href = typeof j.proxima === 'string' && /^(https:\/\/|http:\/\/localhost[:/]|\/(?!\/))/.test(j.proxima) ? j.proxima : pagar;
    return;
  }
  enviando = false;
  botao.removeAttribute('aria-busy');
  form.removeAttribute('aria-busy');
  await tratarResposta(resp, j || {}, cat);
  await recalcular(); // o botão volta a dizer o que se paga
}

async function tratarResposta(resp, j, cat) {
  const msg = typeof j.erro === 'string' && j.erro ? j.erro : null;
  if (!resp) { erroGeral('Sem ligação. Verifique a internet e carregue outra vez em «Pagar».'); return; }
  if (resp.status === 429) { erroGeral('Muitas tentativas seguidas. Espere um minuto e tente outra vez.'); return; }
  if (resp.status === 503) { erroGeral(msg || 'O pagamento no site está em pausa. Tente daqui a pouco, ou fale connosco.', [ligacaoAccao('Contactos', `${BASE}/contactos/`)]); return; }
  const campo = String(j.campo || '').replace(/^(cliente|entrega)\./, '');
  // os preços mudaram entretanto: o catálogo de agora, por cima das caches, e as contas outra vez
  if (campo === 'precos') {
    try { await catalogo({ fresco: true }); } catch { /* fica o que havia: a frase diz para ver o total */ }
    totaisDoServidor = null;
    await recalcular();
    const { r, ent, cat: agora } = ultimo;
    const daqui = corpoDoCheckout(r, ent, agora, { soDaqui: true });
    const dele = Number.isInteger(j.total_cents) ? { total_cents: j.total_cents, agora_cents: Number.isInteger(j.agora_cents) ? j.agora_cents : j.total_cents } : null;
    if (dele && (dele.total_cents !== daqui.total_cents || dele.agora_cents !== daqui.agora_cents)) {
      // as contas daqui não chegam aos totais do Worker: valem os dele (e o botão passa a dizê-los)
      totaisDoServidor = { chave: chaveDasContas(daqui), ...dele };
      await recalcular();
      avisoDoTotal = true;
      erroGeral(`O total certo é ${eurosDe(dele.total_cents)}${dele.agora_cents < dele.total_cents ? `, e agora paga ${eurosDe(dele.agora_cents)}` : ''}. Carregue outra vez em Pagar.`);
      return;
    }
    erroGeral(msg || 'Os preços mudaram entretanto. Veja o total outra vez e carregue em Pagar.');
    return;
  }
  // uma peça já não está livre nesse dia: o calendário passa a mostrá-lo, e escolhe-se outra data (ou outra peça)
  if (campo === 'disponibilidade') {
    juntarFalta(j.falta, cat.porId);
    erroGeral(msg || 'Uma das peças já não está livre nesse dia. Escolha outra data ou outra peça.', [
      botaoAccao('Escolher outra data', () => abrirCalendario(festa())),
      ligacaoAccao('Mudar as peças', `${BASE}/carrinho/`),
    ]);
    return;
  }
  // o cupão já não vale para este email (o Worker sabe as encomendas de cada um): sai, e as contas refazem-se
  if (campo === 'cupao') {
    guardar('cupao', null);
    await recalcular();
    erroGeral(`${msg || 'Este código não se pode usar.'} Tirámo-lo: veja o total outra vez e carregue em Pagar.`);
    return;
  }
  if (CAMPOS[campo] && form.elements[CAMPOS[campo]]) {
    erroDoServidor(CAMPOS[campo], msg || 'Confira este campo.');
    form.elements[CAMPOS[campo]].focus();
    return;
  }
  if (campo === 'termos') {
    const p = form.querySelector('[data-erro-termos]');
    p.textContent = msg || 'Para encomendar, aceite os termos.';
    p.hidden = false;
    form.querySelector('[data-termos]').focus();
    return;
  }
  if (campo === 'festa') {
    erroEmBloco('festa-erro', msg || 'Escolha outra data para a festa.');
    form.querySelector('[data-abrir-calendario]').focus();
    return;
  }
  if (campo === 'entrega' || campo === 'escolha') {
    erroEmBloco('entrega-erro', msg || 'Escolha outra forma de entrega.');
    form.querySelector('input[name="entrega"]:checked')?.focus();
    return;
  }
  if (campo === 'pagamento' || campo === 'metodo') {
    if (Array.isArray(j.metodos)) mostrarMetodos(j.metodos);
    erroEmBloco('pagamento-erro', msg || 'Escolha outra forma de pagamento.');
    form.querySelector(`input[name="${campo === 'pagamento' && !raiz.querySelector('[data-opcoes-sinal]').hidden ? 'pagamento' : 'metodo'}"]:checked`)?.focus();
    return;
  }
  if (campo === 'itens') { erroGeral(msg || 'Uma das peças do carrinho já não se pode encomendar assim.', [ligacaoAccao('Rever o carrinho', `${BASE}/carrinho/`)]); return; }
  erroGeral(msg || 'Não conseguimos registar a encomenda. Tente outra vez daqui a pouco, ou fale connosco.');
}

if (form) {
  // preencher com a sessão ou com o rascunho
  const sessao = guardado('sessao', null);
  const contas = guardado('contas', {});
  const conta = sessao ? contas[sessao.email] : null;
  const rasc = guardado('rascunho-finalizar', {});
  const pre = { email: conta?.email || rasc.email, nome: conta?.nome || rasc.nome, telemovel: conta?.telemovel || rasc.telemovel, nif: conta?.nif || rasc.nif, morada: conta?.morada?.morada || rasc.morada, 'codigo-postal': conta?.morada?.cp || rasc['codigo-postal'], localidade: conta?.morada?.localidade || rasc.localidade };
  for (const [k, v] of Object.entries(pre)) if (v && form.elements[k]) form.elements[k].value = v;
  const semSessao = raiz.querySelector('[data-sem-sessao]'); // (não existe com a conta de cliente escondida)
  if (sessao && semSessao) semSessao.hidden = true;

  form.addEventListener('input', (e) => {
    if (e.target.name === 'codigo-postal') {
      const so = e.target.value.replace(/\D/g, '').slice(0, 7);
      e.target.value = so.length > 4 ? `${so.slice(0, 4)}-${so.slice(4)}` : so;
    }
    const guardaveis = ['email', 'nome', 'telemovel', 'nif', 'morada', 'codigo-postal', 'localidade'];
    if (guardaveis.includes(e.target.name)) guardar('rascunho-finalizar', Object.fromEntries(guardaveis.map((k) => [k, valor(k)])));
    // um erro do Worker sai quando se escreve (e não ao sair do campo: ver doServidor)
    if (doServidor.has(e.target.name)) { doServidor.delete(e.target.name); erroEm(e.target.name, null); }
    if (['codigo-postal', 'email'].includes(e.target.name)) recalcular();
  });
  form.addEventListener('change', (e) => {
    if (e.target.name === 'entrega') erroEmBloco('entrega-erro', null);
    if (['pagamento', 'metodo'].includes(e.target.name)) erroEmBloco('pagamento-erro', null);
    recalcular();
  });
  form.addEventListener('focusout', (e) => {
    // validar ao sair do campo, só se já tem alguma coisa escrita (sem apagar nada)
    if (e.target.matches('input.campo') && e.target.value && e.target.getAttribute('aria-invalid') === 'true') validar();
  });
  raiz.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-abrir-calendario]')) return;
    await abrirCalendario(festa());
  });
  raiz.addEventListener('submit', (e) => {
    if (!e.target.closest('[data-cupao-finalizar]')) return;
    e.preventDefault();
    guardar('cupao', e.target.querySelector('input').value.trim().toUpperCase() || null);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (enviando || emPausa()) return; // em pausa nada segue (e a janela da pré-visualização nunca abre)
    await recalcular();
    if (paradoPelasFestas) { raiz.querySelector('[data-erro-accoes] a')?.focus(); return; }
    const erros = validar();
    if (erros.length) {
      if (erros[0] === 'festa') { await abrirCalendario(null); return; }
      if (erros[0] === 'personalizacao') { raiz.querySelector('[data-erro-accoes] a')?.focus(); return; }
      const alvo = erros[0] === 'termos' ? form.querySelector('[data-termos]') : form.elements[erros[0]];
      alvo?.focus();
      return;
    }
    if (online) { await pagarOnline(ultimo); return; }
    const { r, cat, ent } = ultimo;
    const metodo = escolhido('metodo');
    if (!(await janelaPreVisualizacao(r, metodo))) return;
    const encomenda = {
      numero: novoNumero(),
      criada: new Date().toISOString(),
      email: valor('email').toLowerCase(), nome: valor('nome'), telemovel: valor('telemovel'), nif: valor('nif') || null,
      entrega: { escolha: ent.escolha, zona: ent.zona, morada: valor('morada'), cp: valor('codigo-postal'), localidade: valor('localidade'), janela: escolhido('janela') },
      festa: r.temAluguer ? { data: festa(), nome: valor('nome-festa') || null } : null,
      pagamento: { metodo, modo: escolhido('pagamento') || 'total', pago: r.aPagarAgora, falta: Math.round((r.total - r.aPagarAgora) * 100) / 100 },
      linhas: r.linhas.map((l) => ({ ...l, img: srcDaPeca(cat.porId[l.id], l.cor, 480), nome: cat.porId[l.id].nome, corNome: cat.porId[l.id].combinacoes ? cat.porId[l.id].combinacoes.find((c) => c.id === l.cor)?.nome : cat.acabamentos[l.cor]?.nome || null, personalizacao: personalizacaoDe(cat.porId[l.id], l) })),
      totais: { subtotal: r.subtotal, desconto: r.desconto, motivoDesconto: r.motivoDesconto, cupao: r.motivoDesconto === 'cupao' ? r.cupao?.codigo : null, envio: r.envio, caucao: r.caucao, total: r.total },
      notas: valor('notas') || null,
      estado: r.aPagarAgora < r.total ? 'sinal' : 'paga',
    };
    const todas = guardado('encomendas', []);
    todas.unshift(encomenda);
    guardar('encomendas', todas);
    guardar('carrinho', []);
    guardar('cupao', null);
    guardar('ultima-encomenda', encomenda.numero);
    location.href = `${BASE}/obrigado/#${encomenda.numero}`;
  });
  ouvir((chave) => { if (['carrinho', 'festa', 'cupao'].includes(chave)) recalcular(); });
  recalcular();
}
