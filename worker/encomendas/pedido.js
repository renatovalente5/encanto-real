/* O PEDIDO DO /checkout (docs/ENCOMENDAS.md, §3): as validações e as contas.
 *
 * O site manda as linhas do carrinho tal como o `calcular` as recebe, a festa, a entrega, o cliente, o
 * cupão e o que mostrou como total. O Worker refaz TUDO do seu lado com o catálogo publicado e as MESMAS
 * regras do site (src/scripts/regras.js, importadas, nunca copiadas): nunca se cobra o que o browser diz.
 * Quando discordam (um preço mudou entretanto) o Worker responde 409 e o site redesenha.
 *
 * O `calcular` conta em euros; aqui passa-se a cêntimos inteiros (`cents`) logo à saída. Como o site faz
 * as mesmas contas com a mesma função, os mesmos números dão os mesmos cêntimos. O «hoje» é o de Lisboa
 * (a data mínima da festa, a validade dos cupões, o sinal). A caução NÃO entra no total: paga-se na
 * entrega (regras.js, 1 dez 2026).
 *
 * Cada recusa é um ErroDoPedido com a frase para o site mostrar tal e qual e o `campo` a marcar:
 * itens, festa, nomeFesta, entrega, morada, codigoPostal, localidade, nome, email, telefone, nif, notas,
 * termos, cupao, pagamento (e, no index.js, metodo, telemovel, precos, disponibilidade). */

import {
  calcular, validarCupao, zonaDoCodigoPostal, validarCodigoPostal, janelaAluguer, primeiraDataPossivel, restoAte,
  cents, podeAlugar, podeComprar, somarDias, linhaDe, PERSONALIZADOS, ROTULO_POR_OMISSAO, personalizacaoDe,
  faltaNaPersonalizacao, oferecerCorreio, correioLigado,
} from '../../src/scripts/regras.js';
import { produtosPorId, componentesDe } from './catalogo.js';

export const MAX_QTD = 20;          // a mesma do carrinho (carrinho.js, mudarQtd)
export const MAX_LINHAS = 30;       // mais do que isto não é um carrinho, é um script
export const MAX_LETRAS = 40;       // o nome numa peça personalizada (contrato, §3; e o maxLetras da peça)
// o correio só com personalizados comprados e com o preço do dono (docs/PERSONALIZADOS.md, §3)
export const ESCOLHAS_ENTREGA = Object.freeze(['levantamento', 'entrega', 'montagem', 'transportadora', 'correio']);

export class ErroDoPedido extends Error {
  constructor(mensagem, { campo = null, status = 400 } = {}) {
    super(mensagem);
    this.name = 'ErroDoPedido';
    this.campo = campo;
    this.status = status;
  }
}
const recusa = (mensagem, campo) => { throw new ErroDoPedido(mensagem, { campo }); };

/* ---------------------------------------------------------------- limpar e conferir */

/* Tira os caracteres de controlo e os invisíveis (um nome só de espaços de largura zero passava num
   trim(): memória trim-nao-tira-invisiveis), junta os espaços e corta ao tamanho. */
const RE_INVISIVEIS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‍⁠﻿­]/g;
export function limpar(v, max, { linhas = false } = {}) {
  let s = String(v == null ? '' : v).replace(RE_INVISIVEIS, ' ');
  s = linhas ? s.replace(/[ \t\r]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  return s.trim().slice(0, max).trim();
}

export const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;          // a mesma do finalizar
export const emailValido = (v) => typeof v === 'string' && v.length <= 160 && RE_EMAIL.test(v);

/* O telefone de contacto: 9 algarismos começados por 2 ou 9, com ou sem +351 (o finalizar) → os 9. */
export function telefoneNacional(t) {
  const m = /^(?:\+351|00351)?([29]\d{8})$/.exec(String(t == null ? '' : t).replace(/[\s.()-]/g, ''));
  return m ? m[1] : null;
}

/* NIF português: 9 algarismos, o primeiro nunca é 0, e o de controlo (módulo 11). */
export function nifValido(nif) {
  const s = String(nif ?? '').replace(/\s/g, '');
  if (!/^[1-9][0-9]{8}$/.test(s)) return false;
  let soma = 0;
  for (let i = 0; i < 8; i++) soma += Number(s[i]) * (9 - i);
  const resto = soma % 11;
  return (resto < 2 ? 0 : 11 - resto) === Number(s[8]);
}

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
export const diaValido = (s) => typeof s === 'string' && RE_DIA.test(s) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/* «16 de janeiro» (o dia por extenso, sem o ano), lido à mão: o fuso nunca o muda. */
export const diaCurtoPT = (s) => { const [, m, d] = String(s).split('-').map(Number); return `${d} de ${MESES[m - 1]}`; };

/* ---------------------------------------------------------------- as linhas */

/* As cores de uma peça: as `cores`, os ids das `combinacoes`, ou `base` (os cenários). */
const coresDe = (p) => new Set([...(Array.isArray(p.cores) ? p.cores : []), ...(Array.isArray(p.combinacoes) ? p.combinacoes.map((c) => c && c.id) : []), 'base']);
export function nomeDaCor(p, cor, cat) {
  if (!cor || cor === 'base') return null;
  if (Array.isArray(p.combinacoes)) { const c = p.combinacoes.find((x) => x && x.id === cor); if (c) return c.nome; }
  return (cat.acabamentos && cat.acabamentos[cor] && cat.acabamentos[cor].nome) || cor;
}

/* As linhas do carrinho conferidas com o catálogo, na forma que o `calcular` recebe. */
export function validarItens(bruto, porId) {
  if (!Array.isArray(bruto) || !bruto.length) recusa('O carrinho está vazio.', 'itens');
  if (bruto.length > MAX_LINHAS) recusa('O carrinho tem peças a mais. Divida a encomenda em duas.', 'itens');
  return bruto.map((it) => {
    if (!it || typeof it !== 'object' || typeof it.id !== 'string') recusa('Uma peça do carrinho não se reconhece. Veja o carrinho outra vez.', 'itens');
    const p = Object.prototype.hasOwnProperty.call(porId, it.id) ? porId[it.id] : null;
    if (!p) recusa('Uma peça do carrinho já não está na loja. Tire-a do carrinho para continuar.', 'itens');
    if (it.modo !== 'aluguer' && it.modo !== 'compra') recusa(`Escolha se quer alugar ou comprar «${p.nome}».`, 'itens');
    // um personalizado nunca se aluga, diga o catálogo o que disser
    if (it.modo === 'aluguer' && (!podeAlugar(p) || linhaDe(p) === PERSONALIZADOS)) recusa(`«${p.nome}» não se aluga: só se compra. Mude-a no carrinho.`, 'itens');
    if (it.modo === 'compra' && !podeComprar(p)) recusa(`«${p.nome}» não se vende: só se aluga. Mude-a no carrinho.`, 'itens');
    if (!Number.isInteger(it.qtd) || it.qtd < 1 || it.qtd > MAX_QTD) recusa(`A quantidade de cada peça vai de 1 a ${MAX_QTD}.`, 'itens');
    const cor = it.cor === undefined || it.cor === null || it.cor === '' ? p.cor : it.cor;
    if (typeof cor !== 'string' || !coresDe(p).has(cor)) recusa(`Essa cor não existe em «${p.nome}». Escolha outra na ficha da peça.`, 'itens');
    let tamanho = null;
    if (Array.isArray(p.tamanhos) && p.tamanhos.length) {
      tamanho = it.tamanho === undefined || it.tamanho === null || it.tamanho === '' ? p.tamanhos[0].id : it.tamanho;
      if (!p.tamanhos.some((t) => t && t.id === tamanho)) recusa(`Esse tamanho não existe em «${p.nome}». Escolha outro na ficha da peça.`, 'itens');
    } else if (it.tamanho !== undefined && it.tamanho !== null && it.tamanho !== '') recusa(`«${p.nome}» não tem tamanhos. Junte-a outra vez ao carrinho, a partir da ficha.`, 'itens');
    // O que o cliente escreveu (docs/PERSONALIZADOS.md, §3): o campo principal (`texto`) e os campos a mais da peça
    // (`extras`, { ano: '2026' }), todos obrigatórios, até ao `maxLetras` de cada um, os `numerico` só com algarismos, e
    // nenhum que a peça não tenha. A frase diz o rótulo e o nome da peça (faltaNaPersonalizacao, a mesma do site).
    let texto = null;
    let extras = null;
    const pe = p.personalizavel;
    const vindos = it.extras === undefined || it.extras === null ? {} : it.extras;
    if (typeof vindos !== 'object' || Array.isArray(vindos)) recusa(`O que se escreveu em «${p.nome}» não se reconhece. Junte-a outra vez ao carrinho, a partir da ficha.`, 'itens');
    const definidos = pe && Array.isArray(pe.extras) ? pe.extras.filter((x) => x && typeof x.id === 'string') : [];
    for (const k of Object.keys(vindos)) {
      if (!definidos.some((x) => x.id === k)) recusa(`«${p.nome}» não tem o campo «${limpar(k, 30)}». Junte-a outra vez ao carrinho, a partir da ficha.`, 'itens');
    }
    if (pe) {
      texto = limpar(it.texto, 200);
      const rotulo = limpar(pe.rotulo, 60) || ROTULO_POR_OMISSAO;
      if (texto && (texto.replace(/\s+/g, '').length > MAX_LETRAS || texto.length > MAX_LETRAS + 20)) recusa(`${rotulo} em «${p.nome}» tem mais de ${MAX_LETRAS} letras.`, 'itens');
      for (const x of definidos) {
        const v = vindos[x.id];
        const valor = typeof v === 'string' || typeof v === 'number' ? limpar(v, 200) : '';
        if (valor) (extras ||= {})[x.id] = valor;
      }
      const falta = faltaNaPersonalizacao(p, { texto, extras });
      if (falta) recusa(falta.frase, 'itens');
    }
    let digito = null;
    if (p.digitos) {
      if (!Number.isInteger(it.digito) || it.digito < 0 || it.digito > 9) recusa(`Escolha o número (de 0 a 9) de «${p.nome}».`, 'itens');
      digito = it.digito;
    }
    return { id: p.id, modo: it.modo, cor, tamanho, texto: texto || null, digito, ...(extras ? { extras } : {}), qtd: it.qtd };
  });
}

/* ---------------------------------------------------------------- o pedido inteiro */

/* Confere o corpo do /checkout e faz as contas. `indice` é o índice do cliente (clientes.js: as
   encomendas pagas e os cupões usados), lido antes só quando há cupão. → { itens, festa, entrega, cliente,
   notas, cupao, pagamento, contas } ou lança ErroDoPedido. */
export function validarPedido(corpo, cat, { hoje, indice = null }) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) throw new ErroDoPedido('Pedido inválido.');
  const porId = produtosPorId(cat);
  const itens = validarItens(corpo.itens, porId);
  const temAluguer = itens.some((i) => i.modo === 'aluguer');

  // a festa: obrigatória com algum aluguer, de daqui a 3 dias até um ano; sem aluguer não conta
  let festa = null;
  if (temAluguer) {
    const data = typeof corpo.festa === 'string' ? corpo.festa.trim() : '';
    if (!diaValido(data)) recusa('Escolha a data da festa.', 'festa');
    // a antecedência, a folga entre alugueres e o prazo do resto vêm do conteúdo (entregas.aluguer; o painel
    // muda-os e os Termos dizem-nos): o que se aplica é o que está escrito
    const al = (cat.entregas && cat.entregas.aluguer) || {};
    const antecedencia = Number.isInteger(al.antecedenciaMinimaDias) && al.antecedenciaMinimaDias >= 0 && al.antecedenciaMinimaDias <= 60 ? al.antecedenciaMinimaDias : 3;
    const minimo = primeiraDataPossivel(hoje, antecedencia);
    if (data < minimo) recusa(`A festa tem de ser a ${diaCurtoPT(minimo)} ou depois: precisamos de ${antecedencia} ${antecedencia === 1 ? 'dia' : 'dias'} para preparar as peças.`, 'festa');
    if (data > somarDias(hoje, 365)) recusa('Só reservamos até um ano antes da festa. Escolha uma data mais perto.', 'festa');
    const nome = limpar(corpo.nomeFesta, 200);
    if (nome.length > 80) recusa('O nome da festa tem no máximo 80 letras.', 'nomeFesta');
    const j = janelaAluguer(data);
    const folga = Number.isInteger(al.folgaDias) && al.folgaDias >= 0 && al.folgaDias <= 7 ? al.folgaDias : 0;
    festa = { data, levantar: j.levantar, devolver: j.devolver, nome: nome || null, folga, ate_resto: restoAte(data, al.restoDiasAntes) };
  }

  // a entrega
  const e = corpo.entrega && typeof corpo.entrega === 'object' ? corpo.entrega : {};
  const escolha = e.escolha;
  if (!ESCOLHAS_ENTREGA.includes(escolha)) recusa('Escolha como recebe as peças.', 'entrega');
  if (escolha === 'transportadora' && temAluguer) recusa('As peças alugadas não vão pela transportadora: escolha o levantamento em Esposende ou a entrega.', 'entrega');
  // o envio por correio: só com o preço do dono e só num carrinho de personalizados comprados (o site só o mostra assim)
  if (escolha === 'correio' && !oferecerCorreio(itens, porId, cat.entregas)) {
    recusa(correioLigado(cat.entregas)
      ? 'O envio por correio é só para os personalizados. Escolha o levantamento em Esposende ou outra entrega.'
      : 'O envio por correio não está disponível. Escolha o levantamento em Esposende ou a transportadora.', 'entrega');
  }
  const entrega = { escolha };
  let zona = null;
  if (escolha === 'levantamento') {
    const of = (cat.entregas && cat.entregas.oficina) || {};
    if (of.nome) entrega.local = String(of.nome);
    if (of.horario) entrega.horario = String(of.horario);
  } else {
    const morada = limpar(e.morada, 300);
    if (morada.length < 4 || morada.length > 200) recusa('Escreva a morada.', 'morada');
    const codigoPostal = limpar(e.codigoPostal, 20);
    if (!validarCodigoPostal(codigoPostal)) recusa('O código postal tem este formato: 4740-000.', 'codigoPostal');
    if (escolha !== 'transportadora' && escolha !== 'correio') {
      zona = zonaDoCodigoPostal(codigoPostal);
      if (!zona || zona === 'fora') recusa('Esta morada fica fora das nossas zonas de entrega. Escolha levantar em Esposende, ou fale connosco para um orçamento.', 'codigoPostal');
    }
    const localidade = limpar(e.localidade, 200);
    if (localidade.length < 2 || localidade.length > 100) recusa('Escreva a localidade.', 'localidade');
    Object.assign(entrega, { morada, codigoPostal, localidade }, zona ? { zona } : {});
  }
  if (e.janela === 'manha' || e.janela === 'tarde') entrega.janela = e.janela;

  // o cliente
  const b = corpo.cliente && typeof corpo.cliente === 'object' ? corpo.cliente : {};
  const nome = limpar(b.nome, 200);
  if (nome.length < 2) recusa('Escreva o seu nome.', 'nome');
  if (nome.length > 80) recusa('O nome tem no máximo 80 letras.', 'nome');
  const email = limpar(b.email, 200).toLowerCase();
  if (!emailValido(email)) recusa('Escreva o email completo, por exemplo ana@gmail.com.', 'email');
  const telefone = telefoneNacional(b.telefone);
  if (!telefone) recusa('Escreva o telemóvel com 9 algarismos.', 'telefone');
  const cliente = { nome, email, telefone };
  const nif = limpar(b.nif, 30).replace(/\s/g, '');
  if (nif) {
    if (!nifValido(nif)) recusa('O NIF não está certo: confira os 9 algarismos, ou deixe em branco.', 'nif');
    cliente.nif = nif;
  }
  const notas = limpar(corpo.notas, 2000, { linhas: true });
  if (notas.length > 500) recusa('As notas têm no máximo 500 letras.', 'notas');

  if (corpo.termos !== true) recusa('Para continuar, aceite os termos e condições.', 'termos');

  // as contas (as do site), com o cupão conferido com o índice do cliente
  const codigo = typeof corpo.cupao === 'string' && corpo.cupao.trim() ? corpo.cupao.trim().toUpperCase().slice(0, 40) : null;
  const pagamento = corpo.pagamento === undefined || corpo.pagamento === null ? 'total' : corpo.pagamento;
  if (pagamento !== 'total' && pagamento !== 'sinal') recusa('Escolha se paga tudo agora ou só o sinal.', 'pagamento');
  const cupoes = Array.isArray(cat.cupoes) ? cat.cupoes : [];
  const primeiraEncomenda = !(indice && indice.pagas > 0);
  const usados = (indice && indice.cupoes) || [];
  const r = calcular(itens, {
    produtosPorId: porId, entregas: cat.entregas, cupoes, codigo,
    entrega: { modo: escolha === 'montagem' ? 'entrega' : escolha, zona, montagem: escolha === 'montagem' },
    festa: festa ? festa.data : null, pagamento, hoje, primeiraEncomenda, usados,
  });
  if (codigo) {
    const v = validarCupao(codigo, { cupoes, linhas: r.linhas, produtosPorId: porId, hoje, primeiraEncomenda, usados });
    if (!v.ok) recusa(v.motivo, 'cupao');
  }
  if (pagamento === 'sinal' && !r.sinalPossivel) recusa('O sinal só se paga num carrinho só de alugueres, com a festa daqui a mais de 7 dias. Escolha pagar tudo.', 'pagamento');
  if (r.envio === null || r.envio === undefined) recusa('Esta entrega não tem preço. Escolha o levantamento em Esposende, ou fale connosco.', 'entrega');
  if (r.linhas.length !== itens.length || !(r.total > 0)) recusa('Uma peça do carrinho não tem preço. Veja o carrinho outra vez.', 'itens');

  const linhas = r.linhas.map((l) => {
    const p = porId[l.id];
    const t = l.tamanho && Array.isArray(p.tamanhos) ? p.tamanhos.find((x) => x && x.id === l.tamanho) : null;
    // o que se escreveu, com os rótulos de hoje: o que o dono grava (o painel e os emails mostram-no tal e qual)
    const personalizacao = personalizacaoDe(p, l);
    return {
      id: l.id, nome: p.nome, modo: l.modo, qtd: l.qtd,
      cor: l.cor, cor_nome: nomeDaCor(p, l.cor, cat), tamanho: l.tamanho || null, tamanho_nome: t ? t.nome : null,
      digito: l.digito ?? null, texto: l.texto || null,
      ...(personalizacao.length ? { personalizacao } : {}),
      unidade_cents: cents(l.unit), total_cents: cents(l.total), caucao_cents: cents(l.caucao),
      ...(l.modo === 'compra' && p.venda && Number.isInteger(p.venda.prazo) ? { prazo_dias: p.venda.prazo } : {}),
      // um cenário alugado segura também as peças de que é feito (agenda.js, itensAlugados)
      ...(l.modo === 'aluguer' && componentesDe(p, porId).length ? { componentes: componentesDe(p, porId) } : {}),
    };
  });
  const contas = {
    linhas,
    subtotal_cents: cents(r.subtotal),
    desconto_cents: cents(r.desconto),
    motivo_desconto: r.motivoDesconto || null,
    // o cupão só fica na encomenda quando foi ele que deu o desconto (o de dia de semana é maior: fica esse)
    cupao: r.motivoDesconto === 'cupao' && r.cupao ? r.cupao.codigo : null,
    envio_cents: cents(r.envio),
    caucao_cents: cents(r.caucao),
    total_cents: cents(r.total),
    agora_cents: cents(r.aPagarAgora),
  };
  return { itens, festa, entrega, cliente, notas: notas || null, cupao: codigo, pagamento, contas };
}
