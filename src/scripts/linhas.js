// As duas linhas da loja (docs/PERSONALIZADOS.md; a pedido da Elizangela, 1 dez 2026: «outro ícone pra eu vender
// outros itens sem ser a decoração de festas»):
//   · FESTAS: o que já havia — peças para alugar no dia da festa ou comprar, os cenários, o «Monta o teu» e a inspiração;
//   · PERSONALIZADOS: presentes feitos à medida, que só se compram (nada de datas, sinal nem caução) e que aparecem como
//     nas fotografias dela, nunca em 3D (o Renato: «É só para meteres os artigos como nas fotos que ela manda»).
// Uma peça é dos Personalizados pela categoria «personalizados» (linhaDe, em regras.js, que o Worker também usa).
// Um só ficheiro para o gerador e para o browser.
import { PERSONALIZADOS, linhaDe } from './regras.js';

export { PERSONALIZADOS };
export const eDosPersonalizados = (p) => linhaDe(p) === PERSONALIZADOS;
// (só o que se pode comprar: nesta linha não há alugueres)
export const nosPersonalizados = (p) => eDosPersonalizados(p) && Boolean(p?.venda);
export const nasFestas = (p) => !eDosPersonalizados(p);
export const categoriasDasFestas = (categorias) => categorias.filter((c) => c.id !== PERSONALIZADOS);
