// Avisos de segurança para as fichas dos produtos (Reg. (UE) 2023/988, «GPSR», art. 19.º, al. d): na venda à distância,
// os «alertas ou informações de segurança» têm de estar na oferta, claros e à vista, na língua do país).
//
// São frases nossas, curtas, a partir das notas de `research_notes/Multas reais e leis dos sites` (22 dez 2026): a
// campanha europeia dos porta-chupetas (CASP 2024), a Decisão 2010/376/UE (artigos para o berço), a lista das
// «imitações perigosas» da ASAE e as normas das velas. A lei não fixa as palavras. Um aviso não torna segura uma peça que
// não o é: o ensaio, o rótulo e a marcação CE são de quem a faz ou a vende.
//
// Vão no infinitivo («Não deixar…»), como nos rótulos: serve um site que trata por «tu» e outro que trata por «você».

export const AVISOS = Object.freeze({
  // ——— bebé ———
  'prende-chupeta': 'Ver a peça antes de cada uso e deitá-la fora ao primeiro sinal de dano. Nunca a prolongar com fitas, cordões ou laços. Não a deixar no berço nem com o bebé sozinho.',
  'protetor-de-berco': 'Confirmar que serve no berço e prender todos os laços por fora das grades, justos e com as pontas fora do alcance do bebé. Tirar quando o bebé já se sentar sozinho.',
  'roupa-de-berco': 'Não usar com bebés de menos de 12 meses a dormir: pode tapar-lhes a cara.',
  ninho: 'Usar só com um adulto a ver. Não deixar o bebé a dormir sozinho no ninho, nem pôr o ninho dentro do berço ou na cama dos pais. Fitas fora do alcance do bebé.',
  almofada: 'Almofada de decoração: tirar do berço quando o bebé dorme.',
  'manta-saco': 'Cara do bebé sempre destapada e fitas fora do alcance dele. Não deixar o bebé a dormir sozinho dentro da manta.',
  'tapa-ovo': 'Usar por cima dos cintos, nunca por baixo. Não tapar a cara do bebé. Tirar dentro do carro e em sítios quentes.',
  bandeirolas: 'Decoração, não é um brinquedo. Pendurar na parede, fora do alcance das crianças.',
  'decoracao-infantil': 'Decoração, não é um brinquedo. Manter fora do alcance das crianças.',
  // ——— chama e cera ———
  vela: 'Não deixar a vela acesa sem ninguém a ver. Usar numa base estável que aguente o calor, longe de crianças, animais e tudo o que arda.',
  'vela-enfeitada': 'Afastar da chama os laços, as flores e os outros enfeites antes de acender. Não deixar a vela acesa sem ninguém a ver, nem perto de crianças, animais ou de algo que arda.',
  chama: 'Leva chama e fica quente. Usar numa base estável que aguente o calor, longe de crianças, animais e tudo o que arda, e nunca sem ninguém a ver.',
  'cera-que-parece-comida': 'É cera, não se come. Manter fora do alcance das crianças e dos animais.',
  // ——— lembranças ———
  'nao-se-come': 'Não se come. Manter fora do alcance das crianças pequenas.',
  ambientador: 'Não beber. Manter fora do alcance das crianças e dos animais.',
  iman: 'Tem um íman: não é um brinquedo. Manter fora do alcance das crianças pequenas.',
});

/**
 * O texto de um ou mais avisos, sem repetir frases iguais.
 * @param {string|string[]} chaves as chaves de AVISOS (uma ou várias)
 * @param {{ extra?: string }} [opcoes] uma frase própria da peça (a medida, por exemplo), que vai no fim
 * @returns {string} texto simples; quem o põe na página escapa-o como o resto
 */
export function avisoDe(chaves, { extra = '' } = {}) {
  const lista = (Array.isArray(chaves) ? chaves : [chaves]).filter(Boolean);
  if (!lista.length) throw new Error('avisoDe precisa de pelo menos uma chave de AVISOS');
  const frases = [];
  for (const c of lista) {
    if (!Object.hasOwn(AVISOS, c)) throw new Error(`Aviso desconhecido: ${c} (há ${Object.keys(AVISOS).join(', ')})`);
    for (const f of AVISOS[c].match(/[^.]+\./g)) if (!frases.includes(f.trim())) frases.push(f.trim());
  }
  if (extra.trim()) frases.push(extra.trim());
  return frases.join(' ');
}
