// As duas linhas da loja (proposta de 1 dez 2026, a pedido da Elizangela: «outro ícone pra eu vender outros itens sem
// ser a decoração de festas»):
//   · FESTAS: o que já havia — peças para alugar no dia da festa ou comprar, os cenários, o «Monta o teu» e a inspiração;
//   · PERSONALIZADOS: presentes feitos à medida, que só se compram (nada de datas, sinal nem caução).
// Uma peça é dos Personalizados pela categoria «personalizados». Uma peça de festa também pode aparecer lá, com
// «temas» (o Nome em MDF, nos «Nomes»): continua a ser de festa (a ficha dela é a de sempre).
// Um só ficheiro para o gerador e para o browser, sem dependências.
export const PERSONALIZADOS = 'personalizados';

export const eDosPersonalizados = (p) => p?.categoria === PERSONALIZADOS;
// (só o que se pode comprar: nesta linha não há alugueres)
export const nosPersonalizados = (p) => Boolean(p?.venda) && (eDosPersonalizados(p) || (Array.isArray(p?.temas) && p.temas.length > 0));
export const nasFestas = (p) => !eDosPersonalizados(p);
export const categoriasDasFestas = (categorias) => categorias.filter((c) => c.id !== PERSONALIZADOS);

// Nos Personalizados, a fotografia verdadeira vem à frente das vistas do estúdio 3D (nas Festas fica depois delas).
export const fotoAFrente = (p, temFotos) => Boolean(temFotos) && eDosPersonalizados(p);
