// A página de pagamento (/pagar/?e=<encomenda>&c=<chave>, e &cartao=ok|erro|cancelado quando o formulário do cartão
// da ifthenpay volta): docs/ENCOMENDAS.md §3 a §5. Lê a encomenda no Worker (GET /encomenda) e mostra um estado de
// cada vez no mesmo cartão: o pedido MB WAY à espera (com os 4 minutos), a referência Multibanco, o regresso do
// cartão, a reserva com o resto por pagar, o que não se concluiu, tudo pago, ou o fim (expirou, anulada).
// Pagar outra vez, de outra forma, ou o resto: POST /pagar, na MESMA encomenda.
// Pergunta de 1,5 em 1,5 s com um pedido MB WAY à espera (alguém está a olhar para o telemóvel), de 15 s no cartão e
// de 20 s no resto; com a página escondida não pergunta nada, e volta a perguntar logo que se vê outra vez.
// Acessível: um só <h1>, que muda com o estado; cada mudança diz-se numa região viva; se o foco estava num botão que
// desapareceu, passa para o título. Os blocos trocam-se no mesmo sítio, sem empurrar o que já se via.
import { API, guardado } from './estado.js';
import { euros, dataLonga, iso, textoDaPersonalizacao } from './regras.js';

const raiz = document.querySelector('[data-pagar]');
if (raiz) iniciar(raiz);

function iniciar(raiz) {
  const $ = (s) => raiz.querySelector(s);
  const $$ = (s) => [...raiz.querySelectorAll(s)];
  const q = new URLSearchParams(location.search);
  const e = (q.get('e') || '').trim();
  const c = (q.get('c') || '').trim();
  let cartao = q.get('cartao'); // como voltou o formulário do cartão: ok | erro | cancelado
  const MBWAY_SEGUNDOS = 240; // 4 minutos para aceitar na app
  const MBWAY_FOLGA = 120; // o Worker ainda espera 2 minutos pela resposta da SIBS
  const NOMES = { MBWAY: 'MB WAY', MB: 'Multibanco', CCARD: 'cartão' };
  const A_PEDIR = { MBWAY: 'A enviar o pedido MB WAY…', MB: 'A gerar a referência…', CCARD: 'A abrir o pagamento…' };
  const FALHA_DO_PEDIDO = {
    MBWAY: 'Não conseguimos enviar o pedido MB WAY. Confirme que o número tem MB WAY, ou pague de outra forma.',
    MB: 'Não conseguimos gerar a referência Multibanco. Tente outra vez daqui a um minuto, ou pague de outra forma.',
    CCARD: 'Não conseguimos abrir o pagamento com cartão. Tente outra vez daqui a um minuto, ou pague de outra forma.',
  };
  const PAGA = ['paga', 'pronta', 'enviada', 'entregue', 'devolvida'];
  const eurosDe = (cents) => euros((Number(cents) || 0) / 100, { semCentimosRedondos: false });
  const enderecoDaEncomenda = (base) => `${base}?e=${encodeURIComponent(e)}&c=${encodeURIComponent(c)}`;
  const obrigado = enderecoDaEncomenda(raiz.dataset.obrigado || '/obrigado/');

  const cartaoEl = $('[data-pagar-cartao]');
  const titulo = $('[data-pagar-titulo]');
  const escolha = $('[data-pagar-escolha]');
  const form = $('[data-pagar-form]');
  const abrir = $('[data-pagar-abrir]');
  const botao = $('[data-pagar-botao]');
  const telemovel = $('#pagar-telemovel');
  const escrever = (sel, t) => { const x = typeof sel === 'string' ? $(sel) : sel; if (x && x.textContent !== String(t ?? '')) x.textContent = String(t ?? ''); };
  const anunciar = (t) => {
    const r = $('[data-pagar-anuncio]');
    r.textContent = '';
    setTimeout(() => { r.textContent = t; }, 60); // um texto novo numa região que já existe: lê-se sempre
  };

  // ------------------------------------------------------------------ os métodos ligados (GET /metodos)
  let metodos = ['MBWAY', 'MB', 'CCARD']; // sem resposta, os três: o Worker recusa um que não esteja ligado
  const pedirMetodos = API && e && c ? fetch(`${API}/metodos`).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (j && Array.isArray(j.metodos)) metodos = j.metodos.filter((m) => m in NOMES);
  }).catch(() => {}) : Promise.resolve();

  // ------------------------------------------------------------------ copiar a entidade, a referência e o valor
  const copiaveis = {};
  const COPIADO = { entidade: 'Entidade copiada.', referencia: 'Referência copiada.', valor: 'Valor copiado.' };
  for (const b of $$('[data-copiar]')) {
    b.addEventListener('click', async () => {
      const texto = copiaveis[b.dataset.copiar];
      if (!texto) return;
      let feito = false;
      try { await navigator.clipboard.writeText(texto); feito = true; } catch {
        try {
          const t = Object.assign(document.createElement('textarea'), { value: texto });
          t.setAttribute('readonly', '');
          t.style.cssText = 'position:fixed;top:-100px;opacity:0';
          document.body.append(t);
          t.select();
          feito = document.execCommand('copy');
          t.remove();
        } catch { feito = false; }
      }
      const rotulo = b.querySelector('span');
      rotulo.textContent = feito ? 'Copiado' : 'Selecione';
      if (feito) anunciar(COPIADO[b.dataset.copiar]);
      setTimeout(() => { rotulo.textContent = 'Copiar'; }, 2000);
    });
  }

  // ------------------------------------------------------------------ o relógio do MB WAY
  let relogio = null;
  let umMinutoDito = '';
  const pararRelogio = () => { clearInterval(relogio); relogio = null; };
  const segundosDesde = (quando) => {
    const t = Date.parse(quando || '');
    return Number.isFinite(t) ? Math.floor((Date.now() - t) / 1000) : 0;
  };
  function contar(desde) {
    pararRelogio();
    const pintar = () => {
      const faltam = Math.min(MBWAY_SEGUNDOS, Math.max(0, MBWAY_SEGUNDOS - segundosDesde(desde)));
      escrever('[data-pagar-relogio]', `${Math.floor(faltam / 60)}:${String(faltam % 60).padStart(2, '0')}`);
      if (faltam === 60 && umMinutoDito !== desde) { umMinutoDito = desde; anunciar('Falta um minuto para aceitar no MB WAY.'); }
      if (faltam === 0) { pararRelogio(); if (encAgora) mudarPara(vistaDe(encAgora)); } // o tempo acabou: muda o que se diz
    };
    pintar();
    relogio = setInterval(pintar, 1000);
  }

  // ------------------------------------------------------------------ o que se mostra, por estado
  const escolher = (pg, o) => (pg && pg.pode_pedir === false ? null : o);
  function notaDaCaucao(enc) {
    return enc.caucao_cents > 0 ? `A caução (${eurosDe(enc.caucao_cents)}) não se paga aqui, mas na entrega.` : '';
  }
  function vistaDe(enc) {
    const numero = `Encomenda ${enc.encomenda}`;
    if (PAGA.includes(enc.estado)) {
      return { chave: 'paga', numero, selo: 'check', tom: 'certo', titulo: 'Está tudo pago', texto: 'Recebemos o pagamento. A confirmação seguiu por email.', seguir: { href: obrigado, texto: 'Ver a encomenda' } };
    }
    if (enc.estado === 'expirou') {
      return { chave: 'expirou', numero, selo: 'aviso', tom: 'aviso', titulo: 'O prazo para pagar acabou', texto: 'Nada foi cobrado, e as peças voltaram a ficar livres. Se ainda as quiser, faça a encomenda outra vez.', seguir: { href: raiz.dataset.loja, texto: 'Ir à loja' } };
    }
    if (enc.estado === 'anulada' || enc.estado === 'reembolsada') {
      return { chave: enc.estado, numero, selo: 'aviso', tom: 'aviso', titulo: enc.estado === 'anulada' ? 'Esta encomenda foi anulada' : 'Esta encomenda foi reembolsada', texto: enc.estado === 'anulada' ? 'Já não espera pagamento. Se tiver dúvidas, fale connosco.' : 'Devolvemos o que pagou no site. Se tiver dúvidas, fale connosco.', seguir: { href: raiz.dataset.contactos, texto: 'Falar connosco' } };
    }
    const ap = enc.a_pagar;
    if (!['pendente', 'reservada'].includes(enc.estado) || !ap) {
      return { chave: `sem-nada-${enc.estado}`, numero, selo: 'info', tom: 'info', titulo: 'Não há nada para pagar agora', texto: 'Se tiver dúvidas, fale connosco.', seguir: { href: obrigado, texto: 'Ver a encomenda' } };
    }
    const parte = (enc.partes || []).find((p) => p.parte === ap.parte) || {};
    const pg = parte.pagamento || null;
    const valor = eurosDe(ap.cents);
    const deQue = ap.parte === 'R' ? ' (o resto)' : ap.parte === 'S' ? ' (o sinal)' : '';
    const base = { numero, parte: ap.parte, valor };
    // a reserva feita, com o resto por pedir: escolher como pagar o resto
    if (ap.parte === 'R' && !pg) {
      const atrasado = ap.ate && ap.ate < iso(new Date());
      return { ...base, chave: 'resto', selo: 'check', tom: 'certo', titulo: 'A reserva está feita',
        texto: ap.ate ? (atrasado ? `O sinal está pago. O resto, ${valor}, era para pagar até ${dataLonga(ap.ate)}: ainda o pode pagar aqui.` : `O sinal está pago. Falta pagar ${valor} até ${dataLonga(ap.ate)}.`) : `O sinal está pago. Falta pagar ${valor}.`,
        nota: notaDaCaucao(enc), escolha: { aberta: true, titulo: 'Pagar o resto' }, intervalo: 20000 };
    }
    if (!pg) return { ...base, chave: 'escolher', selo: 'info', tom: 'info', titulo: 'Falta o pagamento', texto: `Escolha como quer pagar ${valor}${deQue}.`, escolha: { aberta: true, titulo: 'Como quer pagar' }, intervalo: 20000 };
    if (pg.ultimo_falhou) {
      return { ...base, chave: `falhou-${pg.ultimo_falhou}`, selo: 'aviso', tom: 'aviso', titulo: 'Não conseguimos pedir o pagamento', texto: FALHA_DO_PEDIDO[pg.ultimo_falhou] || 'Tente outra vez, ou pague de outra forma.', escolha: escolher(pg, { aberta: true, titulo: 'Tentar outra vez', metodo: pg.ultimo_falhou }), intervalo: 20000 };
    }
    if (pg.metodo === 'MBWAY') {
      const mw = pg.mbway || {};
      if (mw.estado === 'recusado' || mw.estado === 'expirado') {
        return { ...base, chave: `mbway-${mw.estado}-${mw.pedido_em}`, selo: 'aviso', tom: 'aviso', titulo: mw.estado === 'recusado' ? 'O pagamento foi recusado no MB WAY' : 'O pedido MB WAY expirou', texto: 'Nada foi cobrado. Pode enviar outro pedido, ou pagar de outra forma.', escolha: escolher(pg, { aberta: true, titulo: 'Tentar outra vez', metodo: 'MBWAY' }), intervalo: 20000 };
      }
      const passou = segundosDesde(mw.pedido_em);
      if (passou >= MBWAY_SEGUNDOS) {
        return { ...base, chave: `mbway-tempo-${mw.pedido_em}`, selo: 'telemovel', tom: 'espera', titulo: 'O tempo para aceitar acabou', texto: 'Se já aceitou no MB WAY, espere um momento. Se não, envie outro pedido ou pague de outra forma.', escolha: escolher(pg, { aberta: true, titulo: 'Tentar outra vez', metodo: 'MBWAY' }), intervalo: passou < MBWAY_SEGUNDOS + MBWAY_FOLGA ? 1500 : 15000 };
      }
      return { ...base, chave: `mbway-${mw.pedido_em}`, selo: 'telemovel', tom: 'espera', titulo: 'Aceite o pagamento no MB WAY', texto: `Enviámos um pedido de ${valor}${deQue} para a app MB WAY do seu telemóvel. Abra-a e aceite.`, bloco: 'mbway', relogio: mw.pedido_em, escolha: escolher(pg, { aberta: false, sem: 'MBWAY', titulo: 'Pagar de outra forma' }), intervalo: 1500 };
    }
    if (pg.metodo === 'MB' && pg.multibanco) {
      const mb = pg.multibanco;
      return { ...base, chave: `mb-${mb.referencia}`, selo: 'recibo', tom: 'info', titulo: ap.parte === 'R' ? 'Pague o resto por Multibanco' : 'Pague por Multibanco', texto: 'Num multibanco ou no homebanking, com estes três dados. Também os enviámos por email.', bloco: 'mb', mb, nota: `${mb.expira ? `A referência vale até ${dataLonga(mb.expira)}. ` : ''}Confirmamos assim que o pagamento entrar.`, escolha: escolher(pg, { aberta: false, sem: 'MB', titulo: 'Pagar de outra forma' }), intervalo: 20000 };
    }
    if (pg.metodo === 'CCARD') {
      if (cartao === 'erro' || cartao === 'cancelado') {
        return { ...base, chave: `cartao-${cartao}`, selo: 'aviso', tom: 'aviso', titulo: cartao === 'cancelado' ? 'O pagamento com cartão foi cancelado' : 'O pagamento com cartão não se concluiu', texto: 'Nada foi cobrado. Pode tentar outra vez, ou pagar de outra forma.', escolha: escolher(pg, { aberta: true, titulo: 'Tentar outra vez', metodo: 'CCARD' }), intervalo: 15000 };
      }
      if (cartao === 'ok') return { ...base, chave: 'cartao-ok', selo: 'cartao', tom: 'espera', titulo: 'A confirmar o pagamento', texto: 'Estamos a confirmar o pagamento com cartão. Pode demorar alguns segundos: não precisa de fazer nada.', intervalo: 15000 };
      return { ...base, chave: 'cartao', selo: 'cartao', tom: 'info', titulo: 'O pagamento com cartão ainda não entrou', texto: 'Se já pagou, espere um momento. Se não, abra outra vez a página do cartão, ou pague de outra forma.', escolha: escolher(pg, { aberta: true, titulo: 'Pagar agora', metodo: 'CCARD' }), intervalo: 15000 };
    }
    return { ...base, chave: 'escolher', selo: 'info', tom: 'info', titulo: 'Falta o pagamento', texto: `Escolha como quer pagar ${valor}${deQue}.`, escolha: escolher(pg, { aberta: true, titulo: 'Como quer pagar' }), intervalo: 20000 };
  }
  const NAO_HA = { chave: 'nao-ha', selo: 'aviso', tom: 'aviso', titulo: 'Não encontrámos esta encomenda', texto: 'Abra a ligação do email que lhe enviámos, ou fale connosco.' };
  const SEM_LIGACAO = { chave: 'sem-ligacao', selo: 'aviso', tom: 'aviso', titulo: 'Não conseguimos carregar o pagamento', texto: 'Verifique a ligação à internet. Tentamos outra vez daqui a pouco.', intervalo: 10000 };

  // ------------------------------------------------------------------ pintar um estado
  let chaveAtual = null;
  let vistaAtual = null;
  let intervaloAtual = null;
  let escolhaAtual = null;
  let focarDepois = false;
  // Um estado novo desenha-se de fresco: o que está por baixo do título sai, passa um frame, e só então entra o do
  // estado novo. Assim nada do que se via muda de sítio (o que aparece é novo), e a página não salta quando o
  // pagamento entra ou o pedido expira. O foco fica onde estava (ou vai para o título, se o sítio dele sumiu).
  const umFrame = () => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 100); });
  let mudancas = 0;
  async function mudarPara(v) {
    if (chaveAtual === null || v.chave === chaveAtual) { aplicar(v); return; }
    const vez = ++mudancas;
    const focado = document.activeElement;
    for (const el of [$('[data-pagar-texto]'), ...$$('[data-pagar-bloco]'), $('[data-pagar-nota]'), $('[data-pagar-personalizacao]'), escolha, $('[data-pagar-seguir]')]) el.hidden = true;
    await umFrame();
    if (vez === mudancas) aplicar(v, { focado });
  }

  function aplicar(v, { calado = false, focado = null } = {}) {
    const mudou = v.chave !== chaveAtual;
    vistaAtual = v;
    cartaoEl.removeAttribute('aria-busy');
    escrever('[data-pagar-numero]', v.numero || '');
    const selo = $('[data-pagar-selo]');
    selo.dataset.tom = v.tom || 'info';
    const uso = selo.querySelector('use');
    if (uso.getAttribute('href') !== `#i-${v.selo}`) uso.setAttribute('href', `#i-${v.selo}`);
    escrever(titulo, v.titulo);
    const textoEl = $('[data-pagar-texto]');
    escrever(textoEl, v.texto);
    textoEl.hidden = !v.texto;
    // o MB WAY: o relógio conta desde o pedido (recarregar a página não devolve os 4 minutos)
    $('[data-pagar-bloco="mbway"]').hidden = v.bloco !== 'mbway';
    if (v.bloco === 'mbway') { if (mudou || !relogio) contar(v.relogio); } else pararRelogio();
    // a referência Multibanco: em grupos de 3 para ler; copia-se sem espaços
    $('[data-pagar-bloco="mb"]').hidden = v.bloco !== 'mb';
    if (v.bloco === 'mb') {
      const ref = String(v.mb.referencia || '').replace(/\D/g, '');
      copiaveis.entidade = String(v.mb.entidade || '');
      copiaveis.referencia = ref;
      copiaveis.valor = (Number(encAgora?.a_pagar?.cents || 0) / 100).toFixed(2).replace('.', ',');
      escrever('[data-pagar-entidade]', v.mb.entidade);
      escrever('[data-pagar-referencia]', ref.replace(/(\d{3})(?=\d)/g, '$1 '));
      escrever('[data-pagar-valor]', v.valor);
    }
    const nota = $('[data-pagar-nota]');
    escrever(nota, v.nota || '');
    nota.hidden = !v.nota;
    pintarPersonalizacao(v.numero ? encAgora : null);
    pintarEscolha(v, mudou);
    const seguir = $('[data-pagar-seguir]');
    seguir.hidden = !v.seguir;
    if (v.seguir) { seguir.href = v.seguir.href; escrever(seguir, v.seguir.texto); }
    if (mudou) { if (!calado) anunciar(`${v.titulo}. ${v.texto}`); chaveAtual = v.chave; }
    intervaloAtual = v.intervalo || null;
    // o foco vai para o título depois de um pedido, ou se estava num botão que desapareceu; nunca ao abrir a página
    // nem quando ninguém mexeu (aí a região viva chega), e nunca se tira de um campo
    const ativo = focado || document.activeElement;
    const perdido = ativo && ativo !== document.body && raiz.contains(ativo) && !ativo.getClientRects().length;
    if ((mudou && perdido) || focarDepois) { focarDepois = false; titulo.focus(); }
    else if (focado && focado !== document.activeElement && raiz.contains(focado) && focado.getClientRects().length) focado.focus({ preventScroll: true });
  }

  // o que vai escrito nas peças personalizadas (a `personalizacao` de cada linha): confere-se antes de pagar
  function pintarPersonalizacao(enc) {
    const bloco = $('[data-pagar-personalizacao]');
    const linhas = (enc?.linhas || []).filter((l) => Array.isArray(l.personalizacao) && l.personalizacao.length);
    bloco.hidden = !linhas.length;
    if (!linhas.length) return;
    const lista = bloco.querySelector('[data-pagar-personalizacao-lista]');
    const itens = linhas.map((l) => [`${l.qtd > 1 ? `${l.qtd} × ` : ''}${l.nome}`, textoDaPersonalizacao(l.personalizacao)]);
    if (lista.dataset.feito === JSON.stringify(itens)) return;
    lista.dataset.feito = JSON.stringify(itens);
    lista.replaceChildren(...itens.map(([nome, escrito]) => {
      const li = document.createElement('li');
      li.append(Object.assign(document.createElement('strong'), { textContent: nome }), Object.assign(document.createElement('span'), { textContent: escrito }));
      return li;
    }));
  }

  function pintarEscolha(v, mudou) {
    const o = v.escolha;
    escolhaAtual = o ? { ...o, parte: v.parte, valor: v.valor } : null;
    escolha.hidden = !o;
    if (!o) return;
    const ve = metodos.filter((m) => m !== o.sem);
    for (const l of $$('[data-metodo]')) {
      const fora = !ve.includes(l.dataset.metodo);
      l.hidden = fora;
      l.querySelector('input').disabled = fora;
    }
    if (!ve.length) { escolha.hidden = true; return; }
    // abre-se (ou fecha-se) só quando o estado muda: a cada pergunta ao Worker, não se fechava a quem a abriu
    if (mudou) {
      const r = form.querySelector(`input[value="${o.metodo}"]:not(:disabled)`) || form.querySelector('input[name="metodo"]:checked:not(:disabled)') || form.querySelector('input[name="metodo"]:not(:disabled)');
      if (r) r.checked = true;
      abrirEscolha(o.aberta);
      erroDoForm(null);
    }
    abrir.hidden = !!o.aberta;
    escrever('[data-pagar-abrir-texto]', o.titulo);
    const t = $('[data-pagar-escolha-titulo]');
    escrever(t, o.titulo);
    t.hidden = !o.aberta;
    pintarMetodo();
  }
  function abrirEscolha(sim) {
    form.hidden = !sim;
    abrir.setAttribute('aria-expanded', String(sim));
  }
  function pintarMetodo() {
    if (!escolhaAtual) return;
    const m = form.querySelector('input[name="metodo"]:checked')?.value;
    $('[data-pagar-mbway]').hidden = m !== 'MBWAY';
    if (!enviando) escrever(botao, `Pagar ${escolhaAtual.valor}`);
  }
  abrir.addEventListener('click', () => {
    const sim = form.hidden;
    abrirEscolha(sim);
    if (sim) form.querySelector('input[name="metodo"]:checked')?.focus();
  });
  form.addEventListener('change', pintarMetodo);
  // o telemóvel do rascunho do finalizar (neste browser), se for um telemóvel
  const doRascunho = String(guardado('rascunho-finalizar', {})?.telemovel || '').replace(/\s+/g, '').replace(/^\+351/, '');
  if (/^9\d{8}$/.test(doRascunho)) telemovel.value = doRascunho;

  function erroDoForm(msg, campo = null) {
    const caixa = $('[data-pagar-erro-caixa]');
    escrever('[data-pagar-erro]', msg || '');
    caixa.hidden = !msg;
    telemovel.setAttribute('aria-invalid', campo === 'telemovel' ? 'true' : 'false');
    const erroCampo = $('#pagar-telemovel-erro');
    erroCampo.hidden = campo !== 'telemovel';
    erroCampo.textContent = campo === 'telemovel' ? msg : '';
    if (campo === 'telemovel') { caixa.hidden = true; telemovel.setAttribute('aria-errormessage', 'pagar-telemovel-erro'); } else telemovel.removeAttribute('aria-errormessage');
  }

  // ------------------------------------------------------------------ pedir o pagamento (POST /pagar)
  let enviando = false;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (enviando || !escolhaAtual) return;
    const metodo = form.querySelector('input[name="metodo"]:checked:not(:disabled)')?.value;
    if (!metodo) { erroDoForm('Escolha como quer pagar.'); return; }
    const corpo = { e, c, parte: escolhaAtual.parte, metodo };
    if (metodo === 'MBWAY') {
      const tel = telemovel.value.replace(/\s+/g, '').replace(/^\+351/, '');
      if (!/^9\d{8}$/.test(tel)) { erroDoForm('O MB WAY usa um telemóvel começado por 9, com 9 algarismos.', 'telemovel'); telemovel.focus(); return; }
      corpo.telemovel = tel;
    }
    erroDoForm(null);
    enviando = true; // trava o segundo toque (e as perguntas ao Worker até à resposta)
    // Logo ao toque, o cartão passa a «a pedir»: o formulário fecha-se já. Quem tocou vê que alguma coisa está a
    // acontecer, e quando a resposta chega só aparece o que é novo, sem empurrar o que já se via.
    const antes = vistaAtual;
    aplicar({ chave: 'a-pedir', numero: antes?.numero, selo: antes?.selo || 'relogio', tom: 'espera', titulo: A_PEDIR[metodo], texto: 'Um momento.' });
    let r = null;
    let j = {};
    try {
      r = await fetch(`${API}/pagar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
      j = await r.json().catch(() => ({}));
    } catch { r = null; }
    enviando = false;
    if (r?.ok && j.sai && /^(https:\/\/|http:\/\/localhost[:/]|\/(?!\/))/.test(String(j.proxima || ''))) { location.href = j.proxima; return; }
    if (r?.ok) {
      // outro pedido na mesma encomenda: o endereço perde o «cartao=» de um regresso anterior
      cartao = null;
      try { history.replaceState(null, '', enderecoDaEncomenda(location.pathname)); } catch { /* fica o endereço */ }
      focarDepois = true;
      recomecar();
      return;
    }
    // não seguiu: volta o que estava (sem o dizer outra vez), com a escolha aberta no método escolhido, e o erro
    if (antes) aplicar({ ...antes, escolha: antes.escolha && { ...antes.escolha, aberta: true } }, { calado: true });
    const r0 = form.querySelector(`input[name="metodo"][value="${metodo}"]:not(:disabled)`);
    if (r0) r0.checked = true;
    pintarMetodo();
    const msg = typeof j?.erro === 'string' && j.erro ? j.erro : null;
    if (!r) erroDoForm('Sem ligação. Verifique a internet e tente outra vez.');
    else if (r.status === 429) erroDoForm('Muitos pedidos seguidos. Espere um minuto e tente outra vez.');
    else if (r.status === 503) erroDoForm(msg || 'O pagamento no site está em pausa. Tente daqui a pouco, ou fale connosco.');
    else if (j?.campo === 'telemovel') { erroDoForm(msg || 'Confira o telemóvel do MB WAY.', 'telemovel'); telemovel.focus(); }
    else erroDoForm(msg || 'Não conseguimos pedir o pagamento. Tente outra vez.');
    if (r && r.status === 409) recomecar(); // a encomenda mudou entretanto: mostra-se a de agora
  });

  // ------------------------------------------------------------------ perguntar ao Worker
  let encAgora = null;
  let temporizador = null;
  let voltas = 0;
  let pausada = false;
  async function ver() {
    if (!e || !c || !API) { aplicar(NAO_HA); return null; }
    let r;
    try { r = await fetch(`${API}/encomenda?e=${encodeURIComponent(e)}&c=${encodeURIComponent(c)}`, { cache: 'no-store' }); } catch { r = null; }
    if (r && (r.status === 404 || r.status === 400)) { encAgora = null; await mudarPara(NAO_HA); return null; }
    const enc = r?.ok ? await r.json().catch(() => null) : null;
    if (!enc || !enc.encomenda) {
      // sem rede ou sem resposta: o que já se via fica (não se tira a referência a quem a está a copiar), e tenta-se
      // outra vez um pouco mais devagar
      if (chaveAtual === null || chaveAtual === 'sem-ligacao') await mudarPara(SEM_LIGACAO);
      return Math.max(intervaloAtual || SEM_LIGACAO.intervalo, 3000);
    }
    encAgora = enc;
    await pedirMetodos;
    const v = vistaDe(enc);
    if (enviando) return v.intervalo || null; // a meio de um pedido: é a resposta dele que manda
    await mudarPara(v);
    return v.intervalo || null;
  }
  async function volta() {
    temporizador = null;
    if (document.hidden) { pausada = true; return; }
    if (enviando) { temporizador = setTimeout(volta, 1000); return; } // a meio de um pedido: a resposta decide
    const espera = await ver();
    voltas++;
    if (!espera || document.hidden) { pausada = !!espera; return; }
    // a 1,5 s só enquanto há um pedido MB WAY à espera; o resto pára ao fim de uns 10 minutos (volta ao ver a página)
    if (espera > 1500 && voltas > 30) { pausada = true; return; }
    temporizador = setTimeout(volta, espera);
  }
  function recomecar() {
    clearTimeout(temporizador);
    temporizador = null;
    voltas = 0;
    pausada = false;
    volta();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (temporizador) { clearTimeout(temporizador); temporizador = null; pausada = true; } return; }
    if (pausada) recomecar();
  });
  addEventListener('focus', () => { if (pausada && !document.hidden) recomecar(); }); // parada ao fim de 10 minutos
  addEventListener('pageshow', (ev) => { if (ev.persisted) recomecar(); }); // voltou do formulário do cartão pela seta

  volta();
}
