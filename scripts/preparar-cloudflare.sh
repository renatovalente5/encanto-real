#!/usr/bin/env bash
# O QUE A CLOUDFLARE PRECISA NA _site, além das páginas. Corre no CI, no passo «Preparar para a
# Cloudflare» do .github/workflows/pre-visualizacao.yml. Uso: scripts/preparar-cloudflare.sh _site
#
# O site é servido por um Worker só de ficheiros (sem código), com html_handling «none»: as moradas
# servem-se tal como estão. O que o GitHub Pages resolvia sozinho passa a estar no _redirects, gerado
# a partir das páginas que EXISTEM (uma página nova entra sem ninguém se lembrar):
#   · a raiz e cada pasta com index.html: reescrita (200) para o index.html dela;
#   · a pasta sem barra (/loja): 301 para a pasta com barra (/loja/), como fazia o GitHub.
# As regras do _redirects aplicam-se ANTES dos ficheiros: por isso nunca há uma regra genérica, que
# apanharia o robots.txt e o sitemap.xml. O 404 é o 404.html da raiz (not_found_handling «404-page»).
#
# O _headers: as imagens levam o resumo do conteúdo no nome (scripts/imagens.py), por isso ficam um ano
# na cache do browser; as letras, um dia; o resto (as páginas, o CSS, o JS e o catálogo, que o painel
# muda) revalida sempre, como a Cloudflare faz por omissão. Nenhuma regra repete o Cache-Control: duas
# regras que apanhem o mesmo ficheiro JUNTAM os valores.
#
# O LIMITE: a Cloudflare lê no máximo 2000 regras estáticas no _redirects (duas por pasta). Passar daí parava em
# silêncio as moradas a mais; por isso o passo falha antes, com a razão.
set -euo pipefail
SITE="${1:?uso: scripts/preparar-cloudflare.sh <pasta>}"
cd "$SITE"
test -f index.html || { echo "::error title=Publicação::Falta o index.html em ${SITE}."; exit 1; }
test -f 404.html   || { echo "::error title=Publicação::Falta o 404.html em ${SITE}."; exit 1; }
rm -f .nojekyll

{
  echo "# Gerado por scripts/preparar-cloudflare.sh no CI — não editar à mão."
  echo "/ /index.html 200"
  find . -mindepth 2 -name index.html | sed 's|^\./||; s|/index\.html$||' | LC_ALL=C sort | while read -r pasta; do
    echo "/$pasta/ /$pasta/index.html 200"
    echo "/$pasta /$pasta/ 301"
  done
} > _redirects
REGRAS="$(grep -c '^/' _redirects)"
if [ "$REGRAS" -gt 2000 ]; then
  echo "::error title=Publicação::O _redirects tem ${REGRAS} regras e a Cloudflare só lê 2000 (scripts/preparar-cloudflare.sh)."
  exit 1
fi

cat > _headers <<'H'
/assets/img/*
  Cache-Control: public, max-age=31536000, immutable
/assets/fontes/*
  Cache-Control: public, max-age=86400
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
H

echo "_redirects: $(grep -c '^/' _redirects) regras; _headers: $(grep -c '^/' _headers) regras"
