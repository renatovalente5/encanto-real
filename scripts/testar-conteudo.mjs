// A prova do que o painel pode fazer ao conteúdo, numa CÓPIA do site (o repositório não muda):
//   node scripts/testar-conteudo.mjs            (precisa de um python com o Pillow: PYTHON=…, por omissão python3)
// - uma peça nova só com fotografias (sem 3D): tem página, cartão, partilha e entra no catálogo com a fotografia;
// - uma peça escondida («Publicado no site» desligado) sai da loja, do mapa, do «Monta» e do catálogo; no cenário que
//   a usa continua, mas sem ligação;
// - uma fotografia que já não existe não aparece, e a peça fica;
// - uma peça com 3D e uma fotografia: a fotografia entra na galeria a seguir às vistas do estúdio;
// - a ordem (o arrastar do painel) muda a posição na categoria;
// - uma peça só de aluguer (o que o painel cria por omissão) publica-se: sem Product nos dados estruturados, e as
//   medidas sem a profundidade escrevem-se «L × A cm»;
// - o selo «Poupa …» de um cenário faz a conta (um selo escrito com outra poupança não passa para o site);
// - o telefone da loja aparece nos Contactos e nos Termos, com a nota do custo da chamada;
// - um conteúdo que bloqueia (uma categoria sem nome) pára o build;
// - os Personalizados (docs/PERSONALIZADOS.md), com peças de ensaio (as da loja podem não estar lá): só com
//   fotografias, nunca em 3D (um modelo escrito num não conta, e sem fotografia fica fora); o envio por correio com o
//   preço do dono (a ficha e as entregas dizem-no); um aluguer escrito num (aviso, e não chega ao catálogo); um campo a
//   mais estragado (fica fora); «A frase», um campo a mais e a ocasião «Casa e família» (botão e rodapé); sem nenhum,
//   a página diz que estão a chegar (com o WhatsApp) e o início não tem o bloco; e as regras do conteúdo, uma a uma.
// - uma peça com tamanhos que deixou de se vender publica-se, sem o preço de compra;
// - um nome comprido (60 letras, o que o painel deixa) publica-se: o título para o Google fica só com o nome.
// AS PROVAS NÃO DEPENDEM DO QUE A DONA TEM HOJE NO SITE (o que ela grava no painel não pode parar a publicação): as peças em
// que se apoiam publicam-se na cópia, acabadas e com os preços das provas; as ocasiões e o WhatsApp também são os daqui.
// Com PLAYWRIGHT=<pasta do playwright>, abre a ficha da peça nova no Chromium e no WebKit e junta-a ao carrinho.
import { cp, mkdir, readFile, writeFile, symlink, rm, readdir } from 'node:fs/promises';
import { euros } from '../src/scripts/regras.js';
import { validar } from '../src/lib/regras.mjs';
import { existsSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const RAIZ = resolve(fileURLToPath(import.meta.url), '../..');
const PYTHON = process.env.PYTHON || 'python3';
const T = join(tmpdir(), `encanto-real-conteudo-${process.pid}`);
let falhas = 0, provas = 0;
const prova = (ok, m) => { provas++; if (!ok) { falhas++; console.log(`FALHA ${m}`); } };

// a cópia (sem o .git, a _site e a .cache; o node_modules por ligação)
await rm(T, { recursive: true, force: true });
await mkdir(T, { recursive: true });
for (const d of ['src', 'content', 'media', 'scripts', 'legal-comum', 'package.json']) await cp(join(RAIZ, d), join(T, d), { recursive: true });
await symlink(join(RAIZ, 'node_modules'), join(T, 'node_modules'));
const lerJ = async (f) => JSON.parse(await readFile(join(T, f), 'utf8'));
const gravarJ = (f, v) => writeFile(join(T, f), JSON.stringify(v, null, 2) + '\n');

// duas fotografias de faz-de-conta (o painel grava JPEG até 2048 px, sem EXIF)
await mkdir(join(T, 'media/fotos'), { recursive: true });
execFileSync(PYTHON, ['-c', `
from PIL import Image, ImageDraw
for nome, cor, (w, h) in (('mesa-teste-1', (214, 190, 160), (1600, 1200)), ('mesa-teste-2', (190, 210, 200), (1200, 1600)), ('arco-na-festa', (240, 220, 215), (1500, 1000)), ('arco-de-aluguer-1', (230, 214, 225), (1200, 1500))):
    im = Image.new('RGB', (w, h), cor); d = ImageDraw.Draw(im); d.ellipse((w*0.3, h*0.3, w*0.7, h*0.7), fill=(90, 100, 70))
    im.save('${join(T, 'media/fotos')}/' + nome + '.jpg', 'JPEG', quality=85)
`]);
const fotos = await lerJ('content/fotos.json');
Object.assign(fotos, {
  'mesa-teste-1': { alt: 'Mesa de teste, de frente', foco: '50% 40%' },
  'mesa-teste-2': { alt: 'Mesa de teste, de lado', foco: '50% 50%' },
  'arco-na-festa': { alt: 'O arco triplo numa festa', foco: '50% 50%' },
  'arco-de-aluguer-1': { alt: 'Arco de aluguer, de frente', foco: '50% 45%' },
});
await gravarJ('content/fotos.json', fotos);

// a peça nova, só com fotografias, à frente da categoria (a dona pode ter posto outra no lugar 0 ou 1 à mão)
for (const f of await readdir(join(T, 'content/produtos'))) {
  const p = await lerJ(`content/produtos/${f}`);
  if (p.categoria === 'cilindros-e-mesas' && typeof p.ordem === 'number' && p.ordem < 1) await gravarJ(`content/produtos/${f}`, { ...p, ordem: 1 });
}
await gravarJ('content/produtos/mesa-teste.json', {
  nome: 'Mesa de Teste', resumo: 'Uma mesa só com fotografias, criada no painel.', categoria: 'cilindros-e-mesas',
  ocasioes: ['aniversario'], material: 'MDF', medidas: { l: 80, a: 75, p: 40 },
  aluguer: { preco: 25, caucao: 20, stock: 2 }, venda: { preco: 120, prazo: 10 },
  fundo: 'areia', fotos: ['mesa-teste-1', 'mesa-teste-2'], ordem: 0,
});
// uma com o nome mais comprido que o painel deixa
const NOME_COMPRIDO = 'Arco em Degrau com Colunas, Grinalda de Flores e Luzes Leds';
await gravarJ('content/produtos/arco-comprido.json', {
  nome: NOME_COMPRIDO, resumo: 'Um arco com um nome comprido, criado no painel.', categoria: 'arcos-e-paineis', ocasioes: ['batizado'], material: 'MDF lacado',
  aluguer: { preco: 45, caucao: 30, stock: 1 }, venda: { preco: 160, prazo: 10 }, fundo: 'rosa', fotos: ['arco-de-aluguer-1'],
});
// uma peça nova só de aluguer, com as medidas sem a profundidade
await gravarJ('content/produtos/arco-de-aluguer.json', {
  nome: 'Arco de Aluguer', resumo: 'Um arco que só se aluga, criado no painel com uma fotografia.', categoria: 'arcos-e-paineis',
  ocasioes: ['batizado'], material: 'MDF lacado', medidas: { l: 120, a: 200 },
  aluguer: { preco: 33, caucao: 30, stock: 1 }, fundo: 'rosa', fotos: ['arco-de-aluguer-1'],
});
// as peças em que as provas se apoiam publicam-se na cópia, acabadas (fora do site, a dona pode tê-las sem nome, frase ou preço)
const publicar = async (id, mais = {}) => {
  const p = await lerJ(`content/produtos/${id}.json`);
  await gravarJ(`content/produtos/${id}.json`, { ...p, nome: p.nome || id, resumo: p.resumo || `A peça ${id}, nas provas.`, aluguer: { preco: 30, caucao: 0, stock: 1 }, venda: null, publicado: true, ...mais });
};
// uma peça escondida que um cenário usa
const mesa = await lerJ('content/produtos/mesa-ripas.json');
await gravarJ('content/produtos/mesa-ripas.json', { ...mesa, publicado: false });
await publicar('cenario-encanto');
// uma fotografia que já não existe, numa peça com 3D
await publicar('arco-simples', { fotos: ['nao-existe'] });
// uma peça com 3D e uma fotografia verdadeira
await publicar('arco-triplo-real', { fotos: ['arco-na-festa'] });
// um cenário com um selo «Poupa …» que já não bate com os preços: cada peça dele a 40 €, e o cenário por menos 10 € do que todas
const doJardim = (await lerJ('content/produtos/cenario-jardim.json')).componentes.map((c) => c.id);
for (const id of new Set(doJardim)) {
  const p = await lerJ(`content/produtos/${id}.json`);
  await gravarJ(`content/produtos/${id}.json`, { ...p, aluguer: { preco: 40, caucao: 0, stock: 1 }, ...(p.tamanhos ? { tamanhos: p.tamanhos.map((t) => ({ ...t, aluguer: 40 })) } : {}) });
}
// uma peça com tamanhos que deixou de se vender (os tamanhos ficam com o preço de compra: volta quando a dona a ligar outra vez)
await publicar('painel-redondo', { aluguer: { preco: 40, caucao: 0, stock: 1 }, venda: null });
await publicar('cenario-jardim', { selo: 'Poupa 99 €', aluguer: { preco: doJardim.length * 40 - 10, caucao: 0, stock: 1 } });
// o telefone e o WhatsApp da loja
await gravarJ('content/site.json', { ...(await lerJ('content/site.json')), telefone: '253 000 000', whatsapp: '351912000000' });
// as ocasiões dos Personalizados que as peças daqui têm (a dona tira e junta as dela no painel)
const cats0 = await lerJ('content/categorias.json');
const dosPersonalizados = cats0.find((c) => c.id === 'personalizados');
dosPersonalizados.temas = [...(dosPersonalizados.temas || [])];
for (const [id, nome] of [['natal', 'Natal'], ['bebe', 'Bebé'], ['casa', 'Casa e família']]) if (!dosPersonalizados.temas.some((t) => t.id === id)) dosPersonalizados.temas.push({ id, nome });
await gravarJ('content/categorias.json', cats0);
// os Personalizados: o correio com preço; uma peça com um campo a mais estragado; uma sem fotografia (com um modelo 3D,
// que nos Personalizados não conta); uma com a frase, a data, a ocasião «Casa e família», um aluguer escrito à mão e um
// modelo 3D (fica com a fotografia, sem 3D e sem aluguer)
await gravarJ('content/entregas.json', { ...(await lerJ('content/entregas.json')), envioCorreio: { nome: 'Envio por correio', preco: 4.5, gratisAcima: 60 } });
await gravarJ('content/produtos/postal-teste.json', {
  nome: 'Postal de Teste', resumo: 'Um personalizado sem fotografia, só com um modelo 3D.', categoria: 'personalizados', venda: { preco: 5, prazo: 3 },
  modelo3d: { id: 'arco-simples' }, temas: ['natal'],
});
await gravarJ('content/produtos/caneca-teste.json', {
  nome: 'Caneca de Teste', resumo: 'Uma caneca com um campo a mais estragado.', categoria: 'personalizados', venda: { preco: 12, prazo: 5 },
  personalizavel: { maxLetras: 10, exemplo: 'Rui', extras: [{ id: 'Ano!', rotulo: 'O ano', maxLetras: 4 }] }, fotos: ['mesa-teste-1'], temas: ['natal'],
});
await gravarJ('content/produtos/placa-teste.json', {
  nome: 'Placa de Teste', resumo: 'Uma placa com uma frase e a data, criada no painel.', categoria: 'personalizados', material: 'Madeira',
  venda: { preco: 18, prazo: 5 }, aluguer: { preco: 10, caucao: 0, stock: 1 }, modelo3d: { id: 'arco-simples' }, fundo: 'areia', fotos: ['mesa-teste-2'], temas: ['casa', 'bebe'],
  personalizavel: { rotulo: 'A frase', maxLetras: 40, exemplo: 'Que nunca nos falte fé', extras: [{ id: 'data', rotulo: 'A data', exemplo: '2026', maxLetras: 10 }] },
});

const correr = (cmd, args) => spawnSync(cmd, args, { cwd: T, encoding: 'utf8' });
let r = correr(PYTHON, ['scripts/fotos.py']);
prova(r.status === 0, `fotos.py: ${r.stderr || r.stdout}`);
r = correr('node', ['src/build.mjs']);
prova(r.status === 0, `build: ${r.stderr}`);
const avisosDoBuild = r.stdout || '';
const S = (f) => join(T, '_site', f);
const ler = async (f) => (existsSync(S(f)) ? readFile(S(f), 'utf8') : '');

// a peça nova
const nova = await ler('loja/mesa-teste/index.html');
prova(nova.includes('<h1 class="ficha__titulo">Mesa de Teste</h1>'), 'a peça nova tem página');
const srcPrincipal = nova.match(/<img[^>]*class="img-foto galeria__imagem"[^>]*src="([^"]+)"/)?.[1];
prova(srcPrincipal && existsSync(S(srcPrincipal.slice(1))), `a imagem principal da peça nova é a fotografia e existe (${srcPrincipal})`);
prova(!nova.includes('data-ver-3d') && !nova.includes('data-vista="3d"'), 'a peça nova não tem 3D');
prova((nova.match(/data-vista="foto"/g) || []).length === 2, 'as duas fotografias nas miniaturas');
const og = nova.match(/<meta property="og:image" content="([^"]+)"/)?.[1] || '';
prova(/\/assets\/fotos\/mesa-teste-1-[0-9a-f]{10}-partilha\.jpg$/.test(og) && existsSync(S(og.replace('https://encantoreal.pt/', ''))), `a partilha da peça nova é o JPEG da fotografia (${og})`);
prova((await ler('loja/cilindros-e-mesas/index.html')).includes('data-produto="mesa-teste"'), 'a peça nova está na categoria');
const cat = JSON.parse(await ler('assets/catalogo.json'));
const pNova = cat.produtos.find((p) => p.id === 'mesa-teste');
prova(pNova?.imagem?.tipo === 'foto' && pNova.tresD === false && pNova.fotos.length === 2, 'a peça nova entra no catálogo com a fotografia');
prova(existsSync(S('assets/fotos/miniatura-mesa-teste-1.webp')) && existsSync(S('assets/fotos/grande-mesa-teste-1.webp')), 'as imagens do painel (miniatura e grande)');
// a ordem: a peça nova (ordem 1) é a primeira da categoria
const ids = [...(await ler('loja/cilindros-e-mesas/index.html')).matchAll(/data-produto="([^"]+)"/g)].map((m) => m[1]);
prova(ids[0] === 'mesa-teste', `a ordem do painel manda (primeira: ${ids[0]})`);

// o nome comprido
prova((await ler('loja/arco-comprido/index.html')).includes(`<title>${NOME_COMPRIDO} | Encanto Real</title>`), 'com um nome comprido, o título para o Google é só o nome');

// a peça só de aluguer
const aluga = await ler('loja/arco-de-aluguer/index.html');
prova(aluga.includes('<h1 class="ficha__titulo">Arco de Aluguer</h1>'), 'a peça só de aluguer tem página');
const ldAluga = [...aluga.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => { const j = JSON.parse(m[1]); return j['@graph'] || [j]; });
prova(!ldAluga.some((n) => n['@type'] === 'Product') && ldAluga.some((n) => n['@type'] === 'BreadcrumbList'), 'a peça só de aluguer não tem Product (só as migalhas)');
prova(aluga.includes('120 × 200 cm (largura × altura)') && !aluga.includes('undefined'), 'as medidas sem a profundidade');
const redondo = await ler('loja/painel-redondo/index.html');
prova(redondo.includes('40 €') && !/"@type":"Product"/.test(redondo) && (await lerJ('content/produtos/painel-redondo.json')).tamanhos.some((x) => x.venda != null), 'uma peça com tamanhos que deixou de se vender: também sem Product (o preço de compra dos tamanhos não conta)');
const pAluga = cat.produtos.find((p) => p.id === 'arco-de-aluguer');
prova(pAluga && !pAluga.venda && /\/evento$/.test(pAluga.precoTexto), `a peça só de aluguer está no catálogo com o preço por evento (${pAluga?.precoTexto})`);

// o selo «Poupa …» de um cenário
const jardim = cat.produtos.find((p) => p.id === 'cenario-jardim');
const seloCerto = jardim ? `Poupa ${euros(jardim.poupanca)}` : '?';
prova(jardim?.poupanca === 10 && jardim.selo === seloCerto, `o selo do cenário faz a conta (${jardim?.selo}; a poupança é ${seloCerto})`);
prova((await ler('loja/cenario-jardim/index.html')).includes(seloCerto) && !(await ler('loja/cenario-jardim/index.html')).includes('Poupa 99'), 'a ficha do cenário mostra a poupança verdadeira');
prova(!(await ler('loja/cenarios/index.html')).includes('Poupa 99'), 'e o cartão do cenário também');

// o telefone da loja
const contactos = await ler('contactos/index.html');
prova(contactos.includes('href="tel:+351253000000"') && contactos.includes('(Chamada para a rede fixa nacional)'), 'o telefone nos Contactos, com a nota da chamada');
prova((await ler('termos/index.html')).includes('href="tel:+351253000000"'), 'e nos Termos');

// a peça escondida
prova(!existsSync(S('loja/mesa-ripas/index.html')), 'a peça escondida não tem página');
prova(!(await ler('sitemap.xml')).includes('/loja/mesa-ripas/'), 'a peça escondida sai do mapa');
prova(!cat.produtos.some((p) => p.id === 'mesa-ripas'), 'a peça escondida sai do catálogo');
prova(!(await ler('monta/index.html')).includes('value="mesa-ripas"'), 'a peça escondida sai do «Monta»');
const cenario = await ler('loja/cenario-encanto/index.html');
prova(cenario.includes('<span class="componente">') && !cenario.includes('href="/loja/mesa-ripas/"'), 'no cenário, a peça escondida fica sem ligação');
prova(!(await ler('index.html')).includes('href="/loja/mesa-ripas/"'), 'a peça escondida não aparece no início');

// a fotografia que não existe, e a de uma peça com 3D
prova(existsSync(S('loja/arco-simples/index.html')) && !(await ler('loja/arco-simples/index.html')).includes('nao-existe'), 'a fotografia que não existe não aparece, e a peça fica');
const arcoHtml = await ler('loja/arco-triplo-real/index.html');
prova(arcoHtml.includes('data-foto="arco-na-festa"') && arcoHtml.includes('data-vista="3d"') && arcoHtml.indexOf('data-vista="escala"') < arcoHtml.indexOf('data-foto="arco-na-festa"'), 'a fotografia de uma peça com 3D vem depois das vistas');

// os Personalizados: só fotografias
const placa = await ler('loja/placa-teste/index.html');
const pPlaca = cat.produtos.find((p) => p.id === 'placa-teste');
prova(pPlaca?.tresD === false && pPlaca.imagem?.tipo === 'foto' && !placa.includes('data-ver-3d') && !placa.includes('data-vista="3d"') && !placa.includes('/media/produtos/placa-teste/'), 'um personalizado só com a fotografia: sem 3D, mesmo com um modelo escrito');
prova(/<img[^>]*class="img-foto galeria__imagem"[^>]*src="\/assets\/fotos\/mesa-teste-2-/.test(placa) && /\/assets\/fotos\/mesa-teste-2-[0-9a-f]{10}-partilha\.jpg/.test(placa.match(/<meta property="og:image" content="([^"]+)"/)?.[1] || ''), 'a fotografia na ficha e na partilha');
prova(!existsSync(S('loja/postal-teste/index.html')) && !cat.produtos.some((p) => p.id === 'postal-teste') && /Um personalizado precisa de pelo menos uma fotografia\./.test(avisosDoBuild), 'um personalizado sem fotografia fica fora do site');
prova(placa.includes('Envio por correio por 4,50 € (grátis a partir de 60 €), ou levantamento grátis em Esposende.'), 'com o preço do correio, a ficha diz o envio por correio');
const entregasHtml = (await ler('ajuda/entregas/index.html')).replace(/\u00a0/g, ' ');
prova(cat.pagamentos?.festas === 'brevemente' // com as festas fechadas, a página só diz o que se cobra hoje
  ? /Correio<\/th><td>Todo o país<\/td><td>4,50 €<small> · grátis a partir de 60 €<\/small>/.test(entregasHtml) && !entregasHtml.includes('Zona 1')
  : entregasHtml.includes('<strong>Personalizados:</strong> envio por correio para todo o país, 4,50 € (grátis a partir de 60 €), ou levantamento em Esposende.'), 'e as entregas também');
prova(pPlaca?.aluguer === null && /Os personalizados só se vendem: tire o aluguer/.test(avisosDoBuild) && !placa.includes('value="aluguer"'), `um aluguer num personalizado: aviso, e não chega ao catálogo nem à ficha (${JSON.stringify(pPlaca?.aluguer)})`);
prova(!existsSync(S('loja/caneca-teste/index.html')) && !cat.produtos.some((p) => p.id === 'caneca-teste'), 'um campo a mais estragado tira a peça do site');
prova(/<label class="opcao__rotulo" for="texto-nome">A frase /.test(placa) && placa.includes('<label class="opcao__rotulo" for="extra-data">A data</label>') && placa.includes('maxlength="10"'), 'a peça nova: «A frase» e o campo a mais, com o máximo de letras');
const pers = await ler('personalizados/index.html');
prova(pers.includes('data-tema="casa"') && pers.includes('data-produto="placa-teste"'), 'a ocasião «Casa e família» ganha botão quando tem peças');
prova(pers.includes('href="/personalizados/#tema=casa"'), 'e lugar no rodapé');
prova((await ler('index.html')).includes('href="/personalizados/#tema=casa"'), 'o rodapé é o mesmo em todas as páginas');
// as regras do conteúdo, uma a uma (as mesmas do painel)
const base = { categorias: await lerJ('content/categorias.json'), entregas: await lerJ('content/entregas.json') };
const chaves = (dados) => validar(dados).map((p) => `${p.classe} ${p.chave}`);
const comPeca = (p) => chaves({ categorias: base.categorias, produtos: { x: { nome: 'X', resumo: 'Uma peça.', categoria: 'personalizados', venda: { preco: 9, prazo: 5 }, fotos: ['x'], ...p } } });
prova(comPeca({ temas: ['natal', 'feriados'] }).includes('avisa peca:x:tema:feriados'), 'uma ocasião que não existe nos Personalizados: aviso');
prova(comPeca({ categoria: 'figuras-e-letras', temas: ['natal'] }).includes('avisa peca:x:temas:so-personalizados'), 'as ocasiões são só dos personalizados');
prova(comPeca({ fotos: [], modelo3d: { id: 'x' } }).includes('neutraliza peca:x:personalizado:sem-fotografia') && !comPeca({ fotos: [], modelo3d: { id: 'x' } }).includes('neutraliza peca:x:sem-imagem'), 'um personalizado sem fotografia: fora do site (o 3D não conta)');
prova(!comPeca({}).some((k) => k.includes('sem-fotografia') || k.includes('sem-imagem')), 'com uma fotografia, nada a dizer');
prova(comPeca({ aluguer: { preco: 5, stock: 1 } }).includes('avisa peca:x:personalizado:aluguer') && comPeca({ venda: null, aluguer: { preco: 5, stock: 1 } }).includes('neutraliza peca:x:personalizado:so-aluguer'), 'um personalizado com aluguer: aviso; só com aluguer: fora do site');
const extra = (x) => comPeca({ personalizavel: { maxLetras: 12, exemplo: 'Tomás', extras: [x] } });
prova(extra({ id: 'ano', rotulo: 'O ano', maxLetras: 4, exemplo: '2026', numerico: true }).every((k) => !k.includes('extras')), 'um campo a mais certo: nada a dizer');
prova(extra({ id: 'Ano', rotulo: 'O ano', maxLetras: 4 }).includes('neutraliza peca:x:personalizavel.extras.0:forma'), 'o código de um campo a mais');
prova(extra({ id: 'ano', rotulo: '', maxLetras: 4 }).includes('neutraliza peca:x:personalizavel.extras.ano:rotulo') && extra({ id: 'ano', rotulo: 'O ano' }).includes('neutraliza peca:x:personalizavel.extras.ano:maxLetras'), 'o nome e o máximo de letras de um campo a mais');
prova(extra({ id: 'ano', rotulo: 'O ano', maxLetras: 4, exemplo: '20a6', numerico: true }).includes('avisa peca:x:personalizavel.extras.ano:exemplo'), 'o exemplo de um campo de algarismos');
prova(comPeca({ personalizavel: { maxLetras: 12, exemplo: 'A', extras: [1, 2, 3, 4].map((i) => ({ id: `c${i}`, rotulo: `C${i}`, maxLetras: 4 })) } }).includes('neutraliza peca:x:personalizavel.extras'), 'até 3 campos a mais');
prova(comPeca({ personalizavel: { maxLetras: 40, exemplo: 'Olá', rotulo: '' } }).includes('avisa peca:x:personalizavel.rotulo'), 'o rótulo do campo principal');
const comTemas = structuredClone(base.categorias);
// a repetida vai para o fim: a posição é a de agora (a dona pode ter juntado ocasiões no painel)
const temasP = comTemas.find((c) => c.id === 'personalizados').temas;
temasP.push({ id: temasP[0]?.id || 'natal', nome: 'Outra vez' });
prova(chaves({ categorias: comTemas }).some((k) => k === `bloqueia categoria:personalizados:temas.${temasP.length - 1}:forma`), 'uma ocasião repetida pára a publicação');
prova(chaves({ entregas: { ...base.entregas, envioCorreio: { nome: 'Correio', preco: 5000 } } }).includes('avisa entregas:envioCorreio.preco') && !chaves({ entregas: { ...base.entregas, envioCorreio: { nome: 'Correio', preco: null } } }).some((k) => k.includes('envioCorreio')), 'o preço do correio: de 0 a 1000 €, ou vazio (desligado)');

// as provas do SEO na cópia (o mapa sem datas: a cópia não tem git)
r = correr('node', ['scripts/testar.mjs']);
prova(r.status === 0, `testar.mjs na cópia:\n${r.stdout}`);

// no browser: a ficha da peça nova abre, as fotografias trocam, junta-se ao carrinho e o carrinho mostra a fotografia
if (process.env.PLAYWRIGHT) {
  const pw = await import(join(process.env.PLAYWRIGHT, 'index.mjs'));
  const TIPOS = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2' };
  const ORIGEM = 'http://localhost:4321';
  for (const nome of ['chromium', 'webkit']) {
    const b = await pw[nome].launch();
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
    await ctx.route(`${ORIGEM}/**`, async (route) => {
      let f = S(decodeURIComponent(new URL(route.request().url()).pathname).slice(1));
      if (existsSync(join(f, 'index.html'))) f = join(f, 'index.html');
      if (!existsSync(f)) return route.fulfill({ status: 404, body: 'x' });
      return route.fulfill({ status: 200, body: await readFile(f), contentType: TIPOS[extname(f)] || 'application/octet-stream' });
    });
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(e.message));
    page.on('response', (res) => { if (res.status() >= 400) erros.push(`${res.status()} ${res.url()}`); });
    await page.goto(`${ORIGEM}/loja/mesa-teste/`);
    await page.click('[data-vista="foto"][data-foto="mesa-teste-2"]');
    const src = await page.evaluate(() => document.querySelector('.galeria__imagem').currentSrc || document.querySelector('.galeria__imagem').src);
    prova(src.includes('mesa-teste-2-'), `${nome}: a segunda fotografia aparece ao tocar (${src})`);
    await page.check('input[name="modo"][value="compra"]');
    await page.click('[data-botao-juntar]');
    await page.waitForTimeout(500);
    await page.goto(`${ORIGEM}/carrinho/`);
    await page.waitForTimeout(800);
    const imgCarrinho = await page.evaluate(() => document.querySelector('.linha__imagem img')?.getAttribute('src') || '');
    prova(imgCarrinho.includes('/assets/fotos/mesa-teste-1-'), `${nome}: o carrinho mostra a fotografia (${imgCarrinho})`);
    prova(!erros.length, `${nome}: sem erros (${erros.join(' | ')})`);
    await b.close();
  }
}

// sem nenhum personalizado no site: a página diz que estão a chegar (com o WhatsApp), e o início não tem o bloco
for (const f of await readdir(join(T, 'content/produtos'))) {
  const p = await lerJ(`content/produtos/${f}`);
  if (p.categoria === 'personalizados') await gravarJ(`content/produtos/${f}`, { ...p, publicado: false });
}
r = correr('node', ['src/build.mjs', '--saida=_site3']);
prova(r.status === 0, `build sem personalizados: ${r.stderr}`);
const lerVazio = async (f) => (existsSync(join(T, '_site3', f)) ? readFile(join(T, '_site3', f), 'utf8') : '');
const semNenhum = await lerVazio('personalizados/index.html');
const { whatsapp } = await lerJ('content/site.json');
prova(semNenhum.includes('Os personalizados estão a chegar.') && semNenhum.includes(`href="https://wa.me/${whatsapp}"`) && !semNenhum.includes('class="cartao"'), 'sem nenhum personalizado: a página diz que estão a chegar, com o WhatsApp');
prova(!(await lerVazio('index.html')).includes('id="t-personalizados"'), 'e o início não tem o bloco dos Personalizados');

// um conteúdo que bloqueia pára o build (e o site fica como estava)
const cats = await lerJ('content/categorias.json');
cats[0].nome = '';
await gravarJ('content/categorias.json', cats);
r = correr('node', ['src/build.mjs', '--saida=_site2']);
prova(r.status !== 0 && /O nome da categoria/.test(r.stderr), 'uma categoria sem nome pára o build');

await rm(T, { recursive: true, force: true });
console.log(`${provas - falhas}/${provas} provas do conteúdo`);
process.exitCode = falhas ? 1 : 0;
