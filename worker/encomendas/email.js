/* OS EMAILS DAS ENCOMENDAS (docs/ENCOMENDAS.md, §10), pela Cloudflare (Email Sending na zona
 * encantoreal.pt, o binding EMAIL, só de encomendas@encantoreal.pt, «Responder para» o STORE_EMAIL). Texto
 * E HTML, em português de Portugal, curtos (memória emails-de-encomenda-curtos): o logótipo, o número, as
 * peças, as datas da festa (levantar · festa · devolver), a entrega, o que está pago e o que falta, a
 * caução («paga-se na entrega»: não entra no total) e os contactos. Ao cliente, nas confirmações, uma
 * linha sobre desistir (os Termos: §5 nas compras, 14 dias; §4 no aluguer), sem empurrar ninguém a
 * desistir (memória nunca-incentivar-a-desistencia). Nunca a frase do botão da lei.
 *
 * Sem o binding não se manda nada e a encomenda fica gravada na mesma. Sem STORE_EMAIL, o email ao dono não
 * se manda. O `text` nunca se omite: a versão de texto de um email que é documento é deliberada, não um
 * subproduto do HTML. O desenho é o da LF Mobile (lfmobile/worker/encomendas/email.js).
 *
 * Cada momento é uma entrada de AVISOS; os de uma parte levam-na no nome («multibanco:S», «paga-fora:R»),
 * para cada parte ter a sua marca em enc.avisos. Quem os chama: o /checkout e o /pagar (multibanco), a
 * confirmação da ifthenpay (pagamento.js: confirmada, reservada, resto, paga-fora, pago-a-mais, expirou), os
 * lembretes (lembrete, atraso) e o painel (confirmada ou resto, pronta, enviada, anulada, reembolsada).
 * `avisar()` manda e devolve o que aconteceu a cada destinatário. */

import { documento, tabelaArtigos, tabelaDados, caixaMultibanco, botao, separador, bloco, destaque, h2, p, pequeno, ligacao, esc } from './email-html.js';
import { primeiroNome, letrasDe, saldada, temAlugueres } from './encomenda.js';
import { pedirAoObjecto } from './objecto.js';
import { siteUrl } from './catalogo.js';
import { dataLonga, DESCONTO_SEMANA, textoDaPersonalizacao } from '../../src/scripts/regras.js';

export const eur = (c) => `${(c / 100).toFixed(2).replace('.', ',')} €`;
const dataPT = (iso) => {
  try { return new Date(iso).toLocaleDateString('pt-PT', { timeZone: 'Europe/Lisbon', day: 'numeric', month: 'long', year: 'numeric' }); } catch { return ''; }
};
/* Um dia (AAAA-MM-DD) por extenso, lido à mão, para o fuso não o mudar de dia: «9 de janeiro de 2027». */
export function diaPT(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  try { return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)).toLocaleDateString('pt-PT', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }); } catch { return iso; }
}
export const referenciaLegivel = (r) => String(r || '').replace(/\D/g, '').replace(/(\d{3})(?=\d)/g, '$1 ');

const NOMES_METODO = { MBWAY: 'MB WAY', MB: 'Multibanco', CCARD: 'cartão' };
const metodoDito = (m) => NOMES_METODO[m] || m || '—';
/* A nota do custo da chamada junto do número (DL 59/2021, art. 3.º, n.º 3), como no site. */
const telefoneComNota = (n) => (n ? `${n} (chamada para a rede móvel nacional)` : '');
export const logoDe = (env) => env.LOGO_URL || `${siteUrl(env)}/media/marca/icone-192.png`;
export const marcaDe = (env) => env.STORE_NAME || 'Encanto Real';
const urlDaEncomenda = (env, enc) => `${siteUrl(env)}/obrigado/?e=${encodeURIComponent(enc.encomenda)}&c=${encodeURIComponent(enc.chave)}`;
const urlDePagar = (env, enc) => `${siteUrl(env)}/pagar/?e=${encodeURIComponent(enc.encomenda)}&c=${encodeURIComponent(enc.chave)}`;
const parteDe = (enc, l) => (enc.partes && enc.partes[l]) || {};

/* ---------------------------------------------------------------- as peças comuns */

/* As escolhas de uma linha: aluguer ou compra, a cor, o tamanho, o que se escreveu (a `personalizacao`, com o rótulo
   de cada campo: «O nome «Amália» · O ano «2026»»; numa encomenda de antes, o texto), o número. */
const escritoDe = (l) => (Array.isArray(l.personalizacao) && l.personalizacao.length ? textoDaPersonalizacao(l.personalizacao) : l.texto ? `«${l.texto}»` : null);
export const opcoesDe = (l) => [l.modo === 'aluguer' ? 'Aluguer' : 'Compra', l.cor_nome, l.tamanho_nome, escritoDe(l), l.digito !== null && l.digito !== undefined ? `n.º ${l.digito}` : null].filter(Boolean).join(' · ');
const linhaTexto = (l) => `  ${l.qtd} × ${l.nome} (${opcoesDe(l)}) — ${eur(l.total_cents)}`;

const ROTULO_ENTREGA = { levantamento: 'Levantamento', entrega: 'Entrega e recolha', montagem: 'Entrega, montagem e recolha', transportadora: 'Envio pela transportadora', correio: 'Envio por correio' };

/* Os totais como o site os mostra; a caução fica fora do total. */
function totais(enc) {
  const e = enc.entrega || {};
  return [
    { rotulo: 'Subtotal', valor: eur(enc.subtotal_cents) },
    enc.desconto_cents ? { rotulo: enc.motivo_desconto === 'semana' ? `Festa em dia de semana (−${DESCONTO_SEMANA} %)` : `Cupão ${enc.cupao || ''}`.trim(), valor: `−${eur(enc.desconto_cents)}` } : null,
    { rotulo: ROTULO_ENTREGA[e.escolha] || 'Entrega', valor: enc.envio_cents ? eur(enc.envio_cents) : 'grátis' },
    { rotulo: 'Total', valor: eur(enc.total_cents), forte: true },
  ].filter(Boolean);
}
export const fraseCaucao = (enc) => (enc.caucao_cents ? `Caução: ${eur(enc.caucao_cents)}, paga-se na entrega das peças e devolve-se quando voltam (não entra no total).` : null);

function pecasTexto(enc) {
  return ['PEÇAS', ...(enc.linhas || []).map(linhaTexto), ...totais(enc).map((t) => `  ${t.rotulo}: ${t.valor}`), ...(fraseCaucao(enc) ? [`  ${fraseCaucao(enc)}`] : [])];
}

/* O que está pago e o que falta, parte a parte (o que falta só enquanto se espera). `ids`: com o id do
   pagamento na ifthenpay (o email ao dono). */
function pagamentoLinhas(enc, { ids = false } = {}) {
  const out = [];
  const espera = ['pendente', 'reservada'].includes(enc.estado);
  for (const l of letrasDe(enc)) {
    const x = enc.partes[l];
    const pago = { T: 'Pago', S: 'Sinal pago', R: 'Resto pago' }[l];
    const falta = { T: 'Por pagar', S: 'Sinal por pagar', R: 'Falta pagar' }[l];
    if (saldada(x)) out.push([pago, x.pago_em ? `${eur(x.pago_cents || x.cents)} (${metodoDito(x.metodo_pago)}${ids ? `, ifthenpay ${x.id}` : ''})` : `${eur(x.cents)} (recebido à mão)`]);
    else if (espera) out.push([falta, `${eur(x.cents)}${x.ate ? ` até ${diaPT(x.ate)}` : ''}`]);
  }
  return out;
}

/* As datas da festa: levantar (ou a entrega) · festa · devolver (ou a recolha). */
function festaLinhas(enc, { dono = false } = {}) {
  if (!enc.festa) return [];
  const e = enc.entrega || {};
  const lev = e.escolha === 'levantamento';
  const janela = e.janela === 'manha' ? ' (de manhã)' : e.janela === 'tarde' ? ' (à tarde)' : '';
  return [
    [lev ? 'Levanta' : dono ? 'Entregar' : 'Entregamos', `${dataLonga(enc.festa.levantar)}${lev ? '' : janela}`],
    ['Festa', dataLonga(enc.festa.data)],
    [lev ? 'Devolve' : dono ? 'Recolher' : 'Recolhemos', dataLonga(enc.festa.devolver)],
  ];
}
const tituloFesta = (enc) => (enc.festa && enc.festa.nome ? `Festa — ${enc.festa.nome}` : 'Festa');

const moradaDe = (e) => [e.morada, [e.codigoPostal, e.localidade].filter(Boolean).join(' ')].filter(Boolean).join(', ');

/* A entrega numa frase: o levantamento com o sítio e o horário do catálogo (o de agora, se houver; senão o
   do dia da encomenda), ou a morada que a pessoa escreveu. */
export function entregaFrase(enc, cat = null) {
  const e = enc.entrega || {};
  if (e.escolha === 'levantamento') {
    const of = (cat && cat.entregas && cat.entregas.oficina) || {};
    const local = of.nome || e.local || 'Esposende';
    const horario = of.horario || e.horario;
    return `Levantamento em ${local}${horario ? ` (${horario})` : ''}.`;
  }
  if (e.escolha === 'transportadora') return `Envio pela transportadora para ${moradaDe(e)}.`;
  if (e.escolha === 'correio') return `Envio por correio para ${moradaDe(e)}.`;
  return `${e.escolha === 'montagem' ? 'Entrega, montagem e recolha' : 'Entrega e recolha'} em ${moradaDe(e)}.`;
}

/* As peças compradas fazem-se por encomenda (o prazo de cada uma no catálogo, em dias úteis). */
function notaCompras(enc) {
  const dias = (enc.linhas || []).filter((l) => l.modo === 'compra').map((l) => l.prazo_dias || 0);
  if (!dias.length) return null;
  const max = Math.max(...dias);
  return `As peças compradas fazem-se por encomenda${max ? ` (até ${max} dias úteis)` : ''}: avisamos quando estiverem prontas.`;
}

/* (22 nov 2026, o Renato) O prazo e onde estão as condições, sem empurrar o cliente para desistir: nada de
   «sem dar justificação» nem «veja como». Os Termos: §5 nas compras (14 dias, salvo as peças feitas com o
   nome da pessoa), §4 no aluguer. */
function desistencia(enc) {
  const frases = [];
  const compras = (enc.linhas || []).filter((l) => l.modo === 'compra');
  if (compras.length) {
    const comNome = compras.filter((l) => l.texto).length;
    frases.push(comNome === compras.length
      ? 'As peças com nome, feitas para si, não têm prazo para desistir da compra.'
      : `O prazo para desistir da compra é de 14 dias depois de receber as peças${comNome ? ' (as peças com nome, feitas para si, não têm este prazo)' : ''}.`);
  }
  if (temAlugueres(enc)) frases.push('As condições para desistir do aluguer estão no ponto 4 dos termos.');
  return frases.join(' ');
}
const termosUrl = (env) => `${siteUrl(env)}/termos/`;

function contactosTexto(env) {
  return [marcaDe(env), telefoneComNota(env.STORE_PHONE), env.STORE_EMAIL].filter(Boolean).join(' · ');
}
function contactosHtml(env) {
  return [esc(marcaDe(env)), esc(telefoneComNota(env.STORE_PHONE)), env.STORE_EMAIL ? ligacao(`mailto:${env.STORE_EMAIL}`, env.STORE_EMAIL) : ''].filter(Boolean).join(' · ');
}

const linhasParaHtml = (enc) => (enc.linhas || []).map((l) => ({ qtd: l.qtd, nome: l.nome, opcoes: opcoesDe(l), total_cents: l.total_cents }));
const dadosHtml = (linhas) => linhas.map(([r, v]) => [r, esc(v)]);

/* O email ao cliente, inteiro: a saudação, a frase do momento, as peças e os totais, o pagamento, a festa,
   a entrega, a caixa Multibanco (se a houver), o botão, e o rodapé com os contactos (e, nas confirmações, a
   linha sobre desistir). */
function emailCliente(env, enc, {
  assunto, titulo, frase, extra = [], comPecas = true, comPagamento = true, comFesta = true, comEntrega = true,
  multibanco = null, botaoTexto = 'Ver a encomenda', botaoUrl = null, semBotao = false, comDesistencia = false, cat = null,
}) {
  const nome = primeiroNome((enc.cliente || {}).nome);
  const subtitulo = `Encomenda ${enc.encomenda} · ${dataPT(enc.criada_em)}`;
  const url = semBotao || !enc.chave ? null : (botaoUrl || urlDaEncomenda(env, enc));
  const pagamento = comPagamento ? pagamentoLinhas(enc) : [];
  const festa = comFesta ? festaLinhas(enc) : [];
  const fraseDesistir = comDesistencia ? desistencia(enc) : '';
  const texto = [
    `Olá${nome ? ` ${nome}` : ''},`,
    '',
    frase,
    ...extra,
    '',
    ...(comPecas ? [...pecasTexto(enc), ''] : []),
    ...(pagamento.length ? ['PAGAMENTO', ...pagamento.map(([r, v]) => `  ${r}: ${v}`), ''] : []),
    ...(festa.length ? [tituloFesta(enc).toUpperCase(), ...festa.map(([r, v]) => `  ${r}: ${v}`), ''] : []),
    ...(comEntrega ? ['ENTREGA', `  ${entregaFrase(enc, cat)}`, ''] : []),
    ...(multibanco ? ['PAGAR POR MULTIBANCO', `  Entidade: ${multibanco.entidade}`, `  Referência: ${referenciaLegivel(multibanco.referencia)}`, `  Valor: ${eur(multibanco.cents)}`, ...(multibanco.expira ? [`  Válida até: ${diaPT(multibanco.expira)}`] : []), ''] : []),
    ...(url ? [`${botaoTexto}: ${url}`, ''] : []),
    ...(fraseDesistir ? [`${fraseDesistir} Termos e condições: ${termosUrl(env)}`, ''] : []),
    contactosTexto(env),
  ].join('\n');
  const corpo = [
    bloco(p(`Olá${nome ? ` ${esc(nome)}` : ''},`) + p(esc(frase), !extra.length) + extra.map((x, i) => p(esc(x), i === extra.length - 1)).join('')),
    comPecas ? tabelaArtigos(linhasParaHtml(enc), totais(enc), fraseCaucao(enc)) : '',
    pagamento.length ? tabelaDados('Pagamento', dadosHtml(pagamento)) : '',
    festa.length ? tabelaDados(tituloFesta(enc), dadosHtml(festa)) : '',
    comEntrega ? bloco(h2('Entrega') + p(esc(entregaFrase(enc, cat)), true), '18px 40px 2px 40px') : '',
    multibanco ? caixaMultibanco(multibanco, multibanco.cents) : '',
    url ? botao(url, botaoTexto) : '',
    separador(),
    bloco((fraseDesistir ? pequeno(`${esc(fraseDesistir)} ${ligacao(termosUrl(env), 'Termos e condições')}.`) : '') + pequeno(contactosHtml(env), true), '14px 40px 0 40px'),
  ].join('');
  const html = documento({ assunto, preheader: frase, titulo, subtitulo, corpo, logo: logoDe(env), marca: marcaDe(env), site: siteUrl(env) });
  return { assunto, texto, html };
}

/* O email ao dono: o que tem de fazer à cabeça, o cliente (o telefone e o email tocam-se), a festa, a
   entrega, as peças e o pagamento. Texto e HTML com os mesmos factos. */
function emailDono(env, enc, { assunto, titulo, aviso, rodape = [] }) {
  const c = enc.cliente || {};
  const festa = festaLinhas(enc, { dono: true });
  const pagamento = pagamentoLinhas(enc, { ids: true });
  const e = enc.entrega || {};
  const entrega = e.zona ? entregaFrase(enc).replace(/\.$/, ` (zona ${String(e.zona).replace(/^z/, '')}).`) : entregaFrase(enc);
  const clienteLinhas = [
    ['Nome', c.nome || '—'],
    ['Telemóvel', c.telefone || '—'],
    ['Email', c.email || '—'],
    ['NIF', c.nif || '(não indicado)'],
    ...(enc.notas ? [['Notas', enc.notas]] : []),
  ];
  const painel = env.PAINEL_URL ? String(env.PAINEL_URL).replace(/\/+$/, '') : null;
  const texto = [
    `${titulo.toUpperCase()} — ${enc.encomenda}`,
    aviso,
    '',
    'CLIENTE', ...clienteLinhas.map(([r, v]) => `  ${r}: ${String(v).replace(/\n/g, '\n         ')}`), '',
    ...(festa.length ? [tituloFesta(enc).toUpperCase(), ...festa.map(([r, v]) => `  ${r}: ${v}`), ''] : []),
    'ENTREGA', `  ${entrega}`, '',
    ...pecasTexto(enc), '',
    ...(pagamento.length ? ['PAGAMENTO', ...pagamento.map(([r, v]) => `  ${r}: ${v}`), ''] : []),
    ...(rodape.length ? [...rodape, ''] : []),
    ...(painel ? [`Painel: ${painel}`] : []),
  ].join('\n');
  const tel = c.telefone ? `<a href="tel:+351${esc(String(c.telefone).replace(/\D/g, ''))}" style="color:#7A5C22;">${esc(c.telefone)}</a>` : '—';
  const corpo = [
    destaque(esc(aviso)),
    tabelaDados('Cliente', [['Nome', esc(c.nome || '—')], ['Telemóvel', tel], ['Email', c.email ? ligacao(`mailto:${c.email}`, c.email) : '—'], ['NIF', esc(c.nif || '(não indicado)')], ...(enc.notas ? [['Notas', esc(enc.notas).replace(/\n/g, '<br>')]] : [])]),
    festa.length ? tabelaDados(tituloFesta(enc), dadosHtml(festa)) : '',
    bloco(h2('Entrega') + p(esc(entrega), true), '18px 40px 2px 40px'),
    tabelaArtigos(linhasParaHtml(enc), totais(enc), fraseCaucao(enc)),
    pagamento.length ? tabelaDados('Pagamento', dadosHtml(pagamento)) : '',
    rodape.length ? bloco(rodape.map((x, i) => p(esc(x), i === rodape.length - 1)).join('')) : '',
    painel ? botao(painel, 'Abrir o painel') : '',
  ].join('');
  const html = documento({ assunto, preheader: aviso, titulo, subtitulo: `Encomenda ${enc.encomenda} · ${dataPT(enc.criada_em)}`, corpo, logo: logoDe(env), marca: marcaDe(env), site: siteUrl(env), rodape: `Aviso da loja ${marcaDe(env)} sobre uma encomenda feita no site.` });
  return { assunto, texto, html };
}

/* Para onde foi o dinheiro de um reembolso, parte a parte. */
function fraseReembolso(enc) {
  const destino = (m) => (m === 'MBWAY' ? 'à conta MB WAY com que pagou' : m === 'CCARD' ? 'ao cartão com que pagou' : 'por transferência bancária, para o IBAN que nos indicou');
  const partes = letrasDe(enc).map((l) => enc.partes[l]).filter((x) => x.reembolsado_cents > 0);
  if (!partes.length) return 'O reembolso da sua encomenda está feito. O banco pode demorar alguns dias a mostrá-lo.';
  const ditas = partes.map((x) => `${eur(x.reembolsado_cents)} ${destino(x.metodo_pago)}`);
  return `Devolvemos ${ditas.length > 1 ? `${ditas.slice(0, -1).join(', ')} e ${ditas[ditas.length - 1]}` : ditas[0]}. O banco pode demorar alguns dias a mostrá-lo.`;
}

const prepararAte = (enc) => (enc.festa ? `Prepare as peças para ${dataLonga(enc.festa.levantar)}.` : 'Prepare as peças compradas.');

/* ---------------------------------------------------------------- os momentos */

const AVISOS = {
  // T paga (ou o dono marcou-a paga à mão: só ao cliente)
  confirmada: (env, enc, { origem, cat }) => ({
    cliente: emailCliente(env, enc, {
      assunto: `Encomenda confirmada — ${enc.encomenda}`,
      titulo: 'Encomenda confirmada',
      frase: temAlugueres(enc) ? 'Recebemos o pagamento. As peças estão reservadas para a sua festa.' : 'Recebemos o pagamento. A sua encomenda está confirmada.',
      extra: [notaCompras(enc)].filter(Boolean),
      comDesistencia: true,
      cat,
    }),
    dono: origem !== 'painel' ? emailDono(env, enc, {
      assunto: `Nova encomenda ${enc.encomenda} (paga) — ${eur(enc.total_cents)}`,
      titulo: 'Nova encomenda (paga)',
      aviso: prepararAte(enc),
    }) : null,
  }),
  // S paga: a reserva, e o resto até `ate`, com a ligação para o pagar
  reservada: (env, enc, { origem, cat }) => {
    const S = parteDe(enc, 'S'), R = parteDe(enc, 'R');
    return {
      cliente: emailCliente(env, enc, {
        assunto: `Reserva confirmada — ${enc.encomenda}`,
        titulo: 'Reserva confirmada',
        frase: `Recebemos o sinal de ${eur(S.pago_cents || S.cents)}. As peças estão reservadas para a sua festa.`,
        extra: [`Falta pagar ${eur(R.cents)} até ${diaPT(R.ate)}. Pode pagar quando quiser, na página da encomenda.`],
        botaoTexto: 'Pagar o resto',
        botaoUrl: urlDePagar(env, enc),
        comDesistencia: true,
        cat,
      }),
      dono: origem !== 'painel' ? emailDono(env, enc, {
        assunto: `Nova reserva ${enc.encomenda} (sinal pago) — ${eur(S.pago_cents || S.cents)} de ${eur(enc.total_cents)}`,
        titulo: 'Nova reserva (sinal pago)',
        aviso: `${prepararAte(enc)} O resto (${eur(R.cents)}) paga-se no site até ${diaPT(R.ate)}.`,
      }) : null,
    };
  },
  // R paga: está tudo pago
  resto: (env, enc, { origem }) => {
    const R = parteDe(enc, 'R');
    return {
      cliente: emailCliente(env, enc, {
        assunto: `Pagamento recebido: está tudo pago — ${enc.encomenda}`,
        titulo: 'Está tudo pago',
        frase: R.pago_em ? `Recebemos o resto, ${eur(R.pago_cents || R.cents)}. Está tudo pago.` : 'Recebemos o resto. Está tudo pago.',
        comPecas: false,
      }),
      dono: origem !== 'painel' ? emailDono(env, enc, {
        assunto: `Resto pago ${enc.encomenda} — ${eur(R.pago_cents || R.cents)}`,
        titulo: 'Resto pago',
        aviso: `A encomenda está toda paga. ${prepararAte(enc)}`,
      }) : null,
    };
  },
  // a referência Multibanco de uma parte (é também a cópia que o cliente leva)
  multibanco: (env, enc, { parte }) => {
    const x = parteDe(enc, parte);
    const mb = x.multibanco || {};
    const ate = mb.expira ? ` até ${diaPT(mb.expira)}` : '';
    return {
      cliente: emailCliente(env, enc, {
        assunto: `Falta pagar: referência Multibanco — ${enc.encomenda}`,
        titulo: 'Falta pagar',
        frase: parte === 'R'
          ? `Para pagar o resto, use a referência Multibanco abaixo${ate}, num multibanco ou no homebanking.`
          : `Para concluir ${parte === 'S' ? 'a reserva' : 'a encomenda'}, pague a referência Multibanco abaixo${ate}, num multibanco ou no homebanking.${temAlugueres(enc) ? ' As peças ficam guardadas até lá.' : ''}`,
        multibanco: { ...mb, cents: x.cents },
        comPagamento: false,
        botaoTexto: 'Ver o pagamento',
        botaoUrl: urlDePagar(env, enc),
      }),
      dono: null,
    };
  },
  // 3 dias antes do `ate`, sem o resto pago
  lembrete: (env, enc) => {
    const R = parteDe(enc, 'R');
    return {
      cliente: emailCliente(env, enc, {
        assunto: `Falta pagar o resto até ${diaPT(R.ate)} — ${enc.encomenda}`,
        titulo: 'Falta pagar o resto',
        frase: `Falta pagar ${eur(R.cents)} da sua reserva até ${diaPT(R.ate)}. Pode pagar por MB WAY, cartão ou Multibanco, na página da encomenda.`,
        comPecas: false,
        comEntrega: false,
        botaoTexto: 'Pagar o resto',
        botaoUrl: urlDePagar(env, enc),
      }),
      dono: null,
    };
  },
  // no dia a seguir ao `ate`, sem o resto pago: só ao dono (nada se anula sozinho)
  atraso: (env, enc) => {
    const R = parteDe(enc, 'R');
    return {
      cliente: null,
      dono: emailDono(env, enc, {
        assunto: `O resto da ${enc.encomenda} não foi pago (era até ${diaPT(R.ate)})`,
        titulo: 'O resto não foi pago',
        aviso: `Faltam ${eur(R.cents)}, que eram para pagar até ${diaPT(R.ate)}. Nada se anulou: fale com o cliente e decida no painel.`,
      }),
    };
  },
  pronta: (env, enc, { cat, nota }) => ({
    cliente: emailCliente(env, enc, {
      assunto: `Pode levantar a encomenda ${enc.encomenda}`,
      titulo: 'Pode levantar',
      frase: `A sua encomenda está pronta. ${entregaFrase(enc, cat)}${enc.festa ? ` As peças levantam-se ${dataLonga(enc.festa.levantar)}.` : ''}${nota ? ` ${nota}` : ''}`,
      extra: [`Morada e horário: ${siteUrl(env)}/contactos/`],
      comPagamento: false,
      comEntrega: false,
      cat,
    }),
    dono: null,
  }),
  enviada: (env, enc, { nota }) => ({
    cliente: emailCliente(env, enc, {
      assunto: `A sua encomenda ${enc.encomenda} seguiu`,
      titulo: 'A sua encomenda seguiu',
      frase: `A sua encomenda seguiu ${(enc.entrega || {}).escolha === 'correio' ? 'pelo correio' : 'pela transportadora'} para ${moradaDe(enc.entrega || {})}.${nota ? ` ${nota}` : ''}`,
      comPagamento: false,
      comEntrega: false,
    }),
    dono: null,
  }),
  anulada: (env, enc, { nota }) => ({
    cliente: emailCliente(env, enc, {
      assunto: `A encomenda ${enc.encomenda} foi anulada`,
      titulo: 'Encomenda anulada',
      frase: `A sua encomenda foi anulada.${nota ? ` ${nota}` : ''} Se tiver dúvidas, fale connosco.`,
      comPagamento: false,
      comEntrega: false,
    }),
    dono: null,
  }),
  reembolsada: (env, enc) => ({
    cliente: emailCliente(env, enc, {
      assunto: `Reembolso feito — ${enc.encomenda}`,
      titulo: 'Reembolso feito',
      frase: fraseReembolso(enc),
      comPecas: false,
      comPagamento: false,
      comFesta: false,
      comEntrega: false,
    }),
    dono: null,
  }),
  // o prazo do primeiro pagamento acabou: só ao cliente (ao dono não pede nada; o painel mostra-a)
  expirou: (env, enc) => ({
    cliente: emailCliente(env, enc, {
      assunto: `O pagamento da encomenda ${enc.encomenda} não se concluiu`,
      titulo: 'O pagamento não se concluiu',
      frase: `O prazo para pagar acabou sem o pagamento. Nada foi cobrado${temAlugueres(enc) ? ' e as peças ficaram livres outra vez' : ''}. Pode voltar a encomendar no site.`,
      comPagamento: false,
      comEntrega: false,
      semBotao: true,
    }),
    dono: null,
  }),
  // um pagamento que chegou com a encomenda anulada, paga à mão ou expirada sem peças: só ao dono
  'paga-fora': (env, enc, { parte }) => {
    const x = parteDe(enc, parte);
    return {
      cliente: null,
      dono: emailDono(env, enc, {
        assunto: `Pagamento recebido numa encomenda «${enc.estado}»: ${enc.encomenda} — ${eur(x.pago_cents || x.cents || 0)}`,
        titulo: 'Pagamento numa encomenda que já não o esperava',
        aviso: `A ifthenpay recebeu ${eur(x.pago_cents || x.cents || 0)} (${metodoDito(x.metodo_pago)}) com a encomenda «${enc.estado}» no painel. Se não segue, devolva o dinheiro ao cliente (no painel, na ficha da encomenda).`,
        rodape: [`Pagamento ${x.id || '—'} na ifthenpay.`],
      }),
    };
  },
  // dois pagamentos para a mesma parte (o MB WAY e depois a referência, por exemplo): só ao dono
  'pago-a-mais': (env, enc, { parte }) => {
    const x = parteDe(enc, parte);
    const mais = Math.max(0, (x.recebido_cents || 0) - (x.cents || 0));
    return {
      cliente: null,
      dono: emailDono(env, enc, {
        assunto: `Pagamento a mais na encomenda ${enc.encomenda}: ${eur(mais)}`,
        titulo: 'Pagamento a mais',
        aviso: `${{ T: 'O pagamento', S: 'O sinal', R: 'O resto' }[parte] || 'Uma parte'} (${eur(x.cents || 0)}) recebeu ${x.pagamentos || 2} pagamentos na ifthenpay, ${eur(x.recebido_cents || 0)} ao todo. Devolva ${eur(mais)} ao cliente: na área de cliente da ifthenpay (MB WAY e cartão) ou por transferência (Multibanco).`,
        rodape: [`Pagamento ${x.id || '—'} na ifthenpay.`],
      }),
    };
  },
};

/* As mensagens de um momento, sem as mandar (os testes lêem-nas). «multibanco:S» é o momento
   «multibanco» da parte S. */
export function mensagens(env, aviso, enc, extras = {}) {
  const [base, parte] = String(aviso).split(':');
  const f = AVISOS[base];
  return f ? f(env, enc, { ...extras, parte: extras.parte || parte || null }) : { cliente: null, dono: null };
}

/* ---------------------------------------------------------------- o envio */

/* O remetente do MAIL_FROM («Encanto Real <encomendas@encantoreal.pt>»), na forma do binding EMAIL. */
export function remetenteDe(env) {
  const v = String(env.MAIL_FROM || '').trim();
  const m = /^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(v);
  return m ? { email: m[2], name: m[1].replace(/^"|"$/g, '').trim() || undefined } : { email: v };
}

/* POR ONDE SAI UM EMAIL: pela Cloudflare (Email Sending, o binding EMAIL do wrangler.toml). Sem ele não se
   manda nada. */
export async function enviar(env, { para, assunto, texto, html, responderA }) {
  if (!env.EMAIL || typeof env.EMAIL.send !== 'function') { console.log('email não enviado (sem o binding EMAIL):', assunto); return 'sem ligação'; }
  try {
    await env.EMAIL.send({ from: remetenteDe(env), to: para, subject: assunto, text: texto, html: html || undefined, replyTo: responderA || undefined });
    return 'enviado';
  } catch (e) {
    console.error('a Cloudflare recusou o email', e && e.code, assunto, e && e.message);
    return 'falhou';
  }
}

/* Manda os emails de um momento e diz o que aconteceu a cada um:
   'enviado' | 'falhou' | 'sem ligação' | 'sem email' (o cliente) | 'sem destinatário' (o dono) |
   'não se aplica' (o momento não tem esse email) | 'travado: …' (extras.semCliente: o travão por endereço
   não deixou o do cliente). Com extras.apenas ('cliente' | 'dono') só esse sai (reenviar o que falhou sem
   repetir o que chegou). */
export async function avisar(env, aviso, enc, extras = {}) {
  const m = mensagens(env, aviso, enc, extras);
  const email = (enc.cliente || {}).email;
  const vai = (quem) => !extras.apenas || extras.apenas === quem;
  const [cliente, dono] = await Promise.all([
    !m.cliente || !vai('cliente') ? 'não se aplica' : !email ? 'sem email' : extras.semCliente ? String(extras.semCliente) : enviar(env, { para: email, ...m.cliente, responderA: env.STORE_EMAIL || undefined }),
    !m.dono || !vai('dono') ? 'não se aplica' : !env.STORE_EMAIL ? 'sem destinatário' : enviar(env, { para: env.STORE_EMAIL, ...m.dono, responderA: email || undefined }),
  ]);
  return { em: new Date().toISOString(), cliente, dono };
}

export const falhou = (r) => Boolean(r) && (r.cliente === 'falhou' || r.dono === 'falhou');

/* O TRAVÃO DOS EMAILS DE ENCOMENDAS POR PAGAR (o da LF Mobile e da Franja Kids). Qualquer pessoa pode
   encomendar com o email de outra, e o «falta pagar» do Multibanco e o «não se concluiu» levam a essa
   pessoa o nome, a festa e as notas que quem encomendou escreveu, a partir de encantoreal.pt. Por
   endereço, no máximo MAX_EMAILS_POR_PAGAR por dia; o do dono sai sempre, e os de uma encomenda com algo
   pago não têm travão (houve pagamento). Conta-se num objecto durável por endereço (o resumo SHA-256, nunca
   o email); se o contador falhar, o email segue (antes um a mais do que uma encomenda sem aviso). */
export const MAX_EMAILS_POR_PAGAR = 3;
export const TRAVADO = 'travado: emails de mais para este endereço hoje';
async function resumoDe(texto) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
export async function podeAvisarCliente(env, email) {
  if (!email || !env.CONTADOR) return true;
  try {
    const { ok } = await pedirAoObjecto(env, 'CONTADOR', `email:${await resumoDe(String(email).trim().toLowerCase())}`, { max: MAX_EMAILS_POR_PAGAR });
    return ok !== false;
  } catch (e) {
    console.error('o contador dos emails falhou (o email segue):', e.message);
    return true;
  }
}
