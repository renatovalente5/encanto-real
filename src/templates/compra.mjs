// Carrinho, finalizar e obrigado.
import { h, attrs } from '../lib/html.mjs';
import { icone } from './icones.mjs';
import { u, pagina } from './base.mjs';
import { euros } from '../scripts/regras.js';

/* AS MARCAS DOS MÉTODOS DE PAGAMENTO (1 dez 2026, o Renato: «tens de meter os logos certos»): a obra-de-arte oficial de
   cada dono, em media/pagamentos/ (o LEIA.md de lá diz de onde veio e as regras). Nunca se esticam: o CSS só lhes dá a
   altura, e o object-fit guarda a proporção. Pela ordem da SIBS: o MB WAY primeiro, ao lado do Multibanco. */
const MARCAS = {
  mbway: [['mbway', 'MB WAY', 57, 28]],
  mb: [['multibanco', 'Multibanco', 132, 28]],
  cartao: [['visa', 'Visa', 57, 28], ['mastercard', 'Mastercard', 40, 28]],
};
const marcasDe = (ctx, qual) => h`<span class="metodo__logo">${MARCAS[qual].map(([f, nome, w, a]) => h`<img src="${u(ctx, `/media/pagamentos/${f}.svg`)}" alt="${nome}" width="${w}" height="${a}" decoding="async">`)}</span>`;
/* Os três métodos, com os valores que cada página usa (o finalizar: mbway/multibanco/cartao; a /pagar/: os da
   ifthenpay). `marcado`: o que vem escolhido. */
function metodosHtml(ctx, { mbway, mb, cartao, marcado = null }) {
  const um = (dados, valor, qual, texto) => h`<label class="metodo" data-metodo="${dados}"><input type="radio" name="metodo" value="${valor}"${marcado === valor ? h` checked` : ''}><span>${marcasDe(ctx, qual)}<span class="metodo__texto">${texto}</span></span></label>`;
  return h`<div class="metodos" role="radiogroup" aria-label="Forma de pagamento">${um('MBWAY', mbway, 'mbway', 'Telemóvel')}${um('MB', mb, 'mb', 'Referência')}${um('CCARD', cartao, 'cartao', 'Cartão')}</div>`;
}

/* A PAUSA DOS PAGAMENTOS (content/site.json → pagamentos.modo = "pausa", o interruptor do painel): o aviso do dono,
   ou a frase por omissão, no carrinho e no finalizar. Nada de encomendas novas; quem já encomendou paga na /pagar/. */
const avisoDaPausa = (ctx) => (ctx.pagamentos?.modo !== 'pausa' ? '' : h`<div class="aviso-pausa" role="status" data-aviso-pausa>${icone('info')}<p><strong>Os pagamentos no site estão em pausa.</strong> ${ctx.pagamentos.aviso || 'Pode juntar peças ao carrinho e encomendar daqui a uns dias.'} <a href="${u(ctx, '/contactos/')}">Falar connosco</a></p></div>`);

function paginaCarrinho(ctx) {
  const corpo = h`<div class="contentor carrinho-pagina">
  <header class="pagina__cabeca"><h1 class="pagina__titulo">Carrinho</h1></header>
  ${avisoDaPausa(ctx)}
  <div class="carrinho-pagina__corpo" data-carrinho-pagina><p>A carregar…</p></div>
</div>`;
  return pagina(ctx, { titulo: 'Carrinho', caminho: '/carrinho/', corpo, indexar: false, classe: 'pagina-carrinho', scripts: ['carrinho.js'] });
}

function campo({ id, rotulo, tipo = 'text', auto, obrigatorio = true, extra = {}, ajuda, classe = '' }) {
  return h`<div class="campo-grupo ${classe}">
  <label for="${id}">${rotulo}${obrigatorio ? '' : h` <span class="opcional">(opcional)</span>`}</label>
  <input class="campo" id="${id}" name="${id}" type="${tipo}"${attrs({ autocomplete: auto, required: obrigatorio, 'aria-describedby': ajuda ? `${id}-ajuda` : null, ...extra })}>
  ${ajuda ? h`<p class="campo-ajuda" id="${id}-ajuda">${ajuda}</p>` : ''}
  <p class="campo-erro" id="${id}-erro" hidden></p>
</div>`;
}

function paginaFinalizar(ctx) {
  const { entregas, site } = ctx.dados;
  const corpo = h`<div class="contentor finalizar" data-finalizar>
  <header class="pagina__cabeca pagina__cabeca--compacta">
    <a class="ligacao-seta ligacao-seta--voltar" href="${u(ctx, '/carrinho/')}">${icone('setaEsq')} Carrinho</a>
    <h1 class="pagina__titulo">Finalizar encomenda</h1>
  </header>
  ${avisoDaPausa(ctx)}
  <div class="finalizar__grelha">
    <details class="finalizar__resumo-movel" data-resumo-movel>
      <summary><span>${icone('saco')} Resumo</span><strong data-total-movel></strong></summary>
      <div data-resumo-linhas-movel></div>
    </details>
    <form class="finalizar__form" data-form-finalizar novalidate>
      <section class="passo" aria-labelledby="p1">
        <h2 class="passo__titulo" id="p1"><span>1</span>Os seus dados</h2>
        ${ctx.contas ? h`<p class="passo__nota" data-sem-sessao>Já tem conta? <a href="${u(ctx, '/conta/entrar/?voltar=/finalizar/')}">Entrar</a> e os dados ficam preenchidos.</p>` : ''}
        <div class="campos campos--2">
          ${campo({ id: 'email', rotulo: 'Email', tipo: 'email', auto: 'email', extra: { inputmode: 'email', spellcheck: 'false' }, ajuda: 'Para a confirmação e a fatura.' })}
          ${campo({ id: 'nome', rotulo: 'Nome', auto: 'name', extra: { autocapitalize: 'words', maxlength: 80 } })}
          ${campo({ id: 'telemovel', rotulo: 'Telemóvel', tipo: 'tel', auto: 'tel-national', extra: { inputmode: 'tel', placeholder: '912 345 678' }, ajuda: 'Para combinarmos a entrega.' })}
          ${campo({ id: 'nif', rotulo: 'NIF para a fatura', auto: 'off', obrigatorio: false, extra: { inputmode: 'numeric', maxlength: 9 } })}
        </div>
      </section>

      <section class="passo" aria-labelledby="p2">
        <h2 class="passo__titulo" id="p2"><span>2</span>Entrega</h2>
        <div class="opcoes-entrega" role="radiogroup" aria-labelledby="p2">
          <label class="opcao-cartao"><input type="radio" name="entrega" value="levantamento" checked><span class="opcao-cartao__corpo">${icone('casa')}<span><strong>Levantar em ${site.localidade}</strong><small>Com hora marcada. Ajudamos a carregar.</small></span><em>Grátis</em></span></label>
          <label class="opcao-cartao" data-so-festas><input type="radio" name="entrega" value="entrega"><span class="opcao-cartao__corpo">${icone('camiao')}<span><strong>Entrega e recolha</strong><small>Levamos na véspera e vamos buscar depois.</small></span><em data-preco-entrega>desde ${euros(Math.min(...entregas.zonas.map((z) => z.preco)))}</em></span></label>
          <label class="opcao-cartao" data-so-festas><input type="radio" name="entrega" value="montagem"><span class="opcao-cartao__corpo">${icone('festa')}<span><strong>Entrega, montagem e recolha</strong><small>Deixamos tudo montado no sítio da festa.</small></span><em data-preco-montagem>+ ${euros(entregas.montagem)}</em></span></label>
          <label class="opcao-cartao" data-so-correio hidden><input type="radio" name="entrega" value="correio"><span class="opcao-cartao__corpo">${icone('presente')}<span><strong data-nome-correio>Envio por correio</strong><small data-nota-correio>Para os personalizados.</small></span><em data-preco-correio></em></span></label>
          <label class="opcao-cartao" data-so-compra hidden><input type="radio" name="entrega" value="transportadora"><span class="opcao-cartao__corpo">${icone('pacote')}<span><strong>Envio por transportadora</strong><small>Só para peças compradas. Grátis a partir de ${euros(entregas.envioCompra.gratisAcima)}.</small></span><em>${euros(entregas.envioCompra.preco)}</em></span></label>
        </div>
        <p class="campo-erro" id="entrega-erro" hidden></p>
        <div class="morada" data-morada hidden>
          <div class="campos campos--morada">
            ${campo({ id: 'morada', rotulo: 'Morada', auto: 'street-address', classe: 'campo-grupo--largo' })}
            ${campo({ id: 'codigo-postal', rotulo: 'Código postal', auto: 'postal-code', extra: { inputmode: 'numeric', placeholder: '0000-000', maxlength: 8, pattern: '\\d{4}-\\d{3}' } })}
            ${campo({ id: 'localidade', rotulo: 'Localidade', auto: 'address-level2' })}
          </div>
          <p class="zona" data-zona aria-live="polite"></p>
          <fieldset class="janelas" data-janelas>
            <legend>Hora da entrega</legend>
            <div class="pilulas pilulas--opcao">
              ${entregas.janelas.map((j, i) => h`<label class="pilula-opcao"><input type="radio" name="janela" value="${j.id}"${attrs({ checked: i === 0 })}><span>${j.nome}</span></label>`)}
            </div>
          </fieldset>
        </div>
      </section>

      <section class="passo" aria-labelledby="p3" data-so-aluguer hidden>
        <h2 class="passo__titulo" id="p3"><span>3</span>A festa</h2>
        <button type="button" class="campo-data campo-data--grande" data-abrir-calendario="finalizar" aria-describedby="festa-erro">${icone('calendario')}<span><strong data-data-texto>Escolher a data</strong><small data-janela>Levanta na véspera e devolve no dia a seguir</small></span>${icone('chevronBaixo')}</button>
        <p class="campo-erro" id="festa-erro" hidden></p>
        ${campo({ id: 'nome-festa', rotulo: 'Nome da festa', obrigatorio: false, extra: { placeholder: 'Ex.: 1.º aniversário da Sofia', maxlength: 80 }, ajuda: ctx.contas ? 'Fica na sua conta, em «As minhas festas».' : undefined })}
      </section>

      <section class="passo" aria-labelledby="p4">
        <h2 class="passo__titulo" id="p4"><span data-n-pagamento>4</span>Pagamento</h2>
        <div class="opcoes-sinal" data-opcoes-sinal hidden>
          <label class="opcao-cartao opcao-cartao--simples"><input type="radio" name="pagamento" value="total" checked><span class="opcao-cartao__corpo"><span><strong>Pagar tudo agora</strong></span><em data-valor-total></em></span></label>
          <label class="opcao-cartao opcao-cartao--simples"><input type="radio" name="pagamento" value="sinal"><span class="opcao-cartao__corpo"><span><strong>Pagar ${entregas.aluguer.sinal} % agora</strong><small>O resto e a entrega no site, até ${entregas.aluguer.restoDiasAntes} dias antes da festa.</small></span><em data-valor-sinal></em></span></label>
        </div>
        ${metodosHtml(ctx, { mbway: 'mbway', mb: 'multibanco', cartao: 'cartao', marcado: 'mbway' })}
        <p class="passo__nota" data-sem-metodos hidden>${icone('info')} O pagamento no site está em pausa. Tente daqui a pouco, ou fale connosco.</p>
        <p class="campo-erro" id="pagamento-erro" hidden></p>
        <div data-metodo-mbway>${campo({ id: 'telemovel-mbway', rotulo: 'Telemóvel do MB WAY', tipo: 'tel', auto: 'tel-national', extra: { inputmode: 'tel', placeholder: '912 345 678' }, ajuda: 'Recebe o pedido na app e aceita em 4 minutos.' })}</div>
        <p class="passo__nota" data-metodo-cartao hidden>${icone('escudo')} Abre a página segura de pagamento para os dados do cartão. Não guardamos o número.</p>
        <p class="passo__nota" data-metodo-multibanco hidden>${icone('info')} Damos a entidade e a referência. As peças ficam guardadas enquanto a referência valer (até 2 dias).</p>
      </section>

      <section class="passo passo--fim">
        <div class="campo-grupo">
          <label for="notas">Notas para nós <span class="opcional">(opcional)</span></label>
          <textarea class="campo" id="notas" name="notas" rows="3" maxlength="500" placeholder="Ex.: o salão fica no 1.º andar, com elevador."></textarea>
          <p class="campo-erro" id="notas-erro" hidden></p>
        </div>
        <label class="caixa"><input type="checkbox" name="termos" required data-termos><span>Li e aceito os <a href="${u(ctx, '/termos/')}" target="_blank">Termos e condições</a> do aluguer e da venda.</span></label>
        <p class="campo-erro" data-erro-termos hidden>Para encomendar, aceite os termos.</p>
        <div class="finalizar__total-movel" data-total-botao></div>
        <div class="finalizar__erro" data-erro-pagar-caixa hidden>
          <p data-erro-pagar role="alert"></p>
          <div class="finalizar__erro-accoes" data-erro-accoes hidden></div>
        </div>
        <button class="botao botao--verde botao--largo botao--grande" type="submit" data-pagar>Pagar</button>
        <p class="finalizar__seguro">${icone('escudo')} Pagamento seguro.</p>
      </section>
    </form>
    <aside class="finalizar__resumo" aria-label="Resumo da encomenda" data-resumo-finalizar><p>A carregar…</p></aside>
  </div>
</div>`;
  return pagina(ctx, { titulo: 'Finalizar encomenda', caminho: '/finalizar/', corpo, indexar: false, classe: 'pagina-finalizar', scripts: ['finalizar.js'] });
}

function paginaObrigado(ctx) {
  const corpo = h`<div class="contentor obrigado" data-obrigado>
  <p>A carregar…</p>
</div>`;
  return pagina(ctx, { titulo: 'Obrigado', caminho: '/obrigado/', corpo, indexar: false, classe: 'pagina-obrigado', scripts: ['obrigado.js'] });
}

/* A PÁGINA DE PAGAMENTO (/pagar/?e=<encomenda>&c=<chave>, e &cartao=ok|erro|cancelado quando o formulário do cartão
   volta): o cliente fica no site. O pagar.js lê a encomenda no Worker (GET /encomenda, de 1,5 em 1,5 s com um pedido
   MB WAY à espera, de 15 a 20 s nos outros casos, e nada com a página escondida) e mostra um estado de cada vez no
   mesmo cartão: a espera do MB WAY com os 4 minutos, a referência Multibanco, o regresso do cartão, a reserva com o
   resto por pagar, o que não se concluiu, tudo pago, ou o fim (expirou, anulada). Pagar outra vez, por outro método ou
   o resto: POST /pagar. Um só <h1>, que muda com o estado; as mudanças dizem-se numa região viva. Fora do Google. */
function paginaPagar(ctx) {
  const copiar = (qual, rotulo) => h`<button class="pagar__copiar" type="button" data-copiar="${qual}" aria-label="Copiar ${rotulo}">${icone('copiar')}<span>Copiar</span></button>`;
  const corpo = h`<div class="contentor pagar" data-pagar data-obrigado="${u(ctx, '/obrigado/')}" data-loja="${u(ctx, '/loja/')}" data-contactos="${u(ctx, '/contactos/')}">
  <div class="pagar__cartao" data-pagar-cartao aria-busy="true">
    <div class="pagar__cabeca">
      <span class="pagar__selo" data-pagar-selo aria-hidden="true"><svg class="icone" aria-hidden="true" focusable="false"><use href="#i-relogio"/></svg></span>
      <p class="sobretitulo pagar__numero" data-pagar-numero></p>
      <h1 class="pagar__titulo" data-pagar-titulo tabindex="-1">A carregar o pagamento…</h1>
      <p class="pagar__texto" data-pagar-texto></p>
    </div>
    <p class="so-leitor" role="status" data-pagar-anuncio></p>
    <div class="pagar__bloco pagar__relogio" data-pagar-bloco="mbway" hidden>
      <span id="pagar-relogio-rotulo">Tempo para aceitar</span>
      <strong role="timer" aria-labelledby="pagar-relogio-rotulo" data-pagar-relogio>4:00</strong>
    </div>
    <div class="pagar__bloco" data-pagar-bloco="mb" hidden>
      <dl class="pagar__referencia">
        <div><dt>Entidade</dt><dd data-pagar-entidade></dd>${copiar('entidade', 'a entidade')}</div>
        <div><dt>Referência</dt><dd data-pagar-referencia></dd>${copiar('referencia', 'a referência')}</div>
        <div><dt>Valor</dt><dd data-pagar-valor></dd>${copiar('valor', 'o valor')}</div>
      </dl>
    </div>
    <p class="pagar__nota" data-pagar-nota hidden></p>
    <section class="pagar__personalizacao" data-pagar-personalizacao aria-labelledby="pagar-personalizacao-titulo" hidden>
      <h2 class="pagar__subtitulo" id="pagar-personalizacao-titulo">O que vai escrito</h2>
      <ul data-pagar-personalizacao-lista></ul>
    </section>
    <section class="pagar__escolha" data-pagar-escolha hidden>
      <button type="button" class="pagar__abrir" data-pagar-abrir aria-expanded="false" aria-controls="pagar-form"><span data-pagar-abrir-texto>Pagar de outra forma</span>${icone('chevronBaixo')}</button>
      <h2 class="pagar__subtitulo" data-pagar-escolha-titulo hidden>Pagar de outra forma</h2>
      <form class="pagar__form" id="pagar-form" data-pagar-form novalidate hidden>
        ${metodosHtml(ctx, { mbway: 'MBWAY', mb: 'MB', cartao: 'CCARD' })}
        <div data-pagar-mbway hidden>${campo({ id: 'pagar-telemovel', rotulo: 'Telemóvel do MB WAY', tipo: 'tel', auto: 'tel-national', extra: { inputmode: 'tel', placeholder: '912 345 678' }, ajuda: 'Recebe o pedido na app e aceita em 4 minutos.' })}</div>
        <div class="finalizar__erro" data-pagar-erro-caixa hidden><p data-pagar-erro role="alert"></p></div>
        <button class="botao botao--verde botao--largo" type="submit" data-pagar-botao>Pagar</button>
      </form>
    </section>
    <a class="botao botao--verde botao--largo" data-pagar-seguir href="${u(ctx, '/loja/')}" hidden>Ir à loja</a>
  </div>
  <noscript><p class="pagar__nota">O pagamento precisa de JavaScript. Se não o puder ligar, <a href="${u(ctx, '/contactos/')}">fale connosco</a>.</p></noscript>
</div>`;
  return pagina(ctx, { titulo: 'Pagamento', descricao: 'O pagamento da sua encomenda na Encanto Real: MB WAY, referência Multibanco ou cartão.', caminho: '/pagar/', corpo, indexar: false, classe: 'pagina-pagar', scripts: ['pagar.js'] });
}

export function gerarCompra(ctx) {
  return [['/carrinho/', paginaCarrinho(ctx)], ['/finalizar/', paginaFinalizar(ctx)], ['/pagar/', paginaPagar(ctx)], ['/obrigado/', paginaObrigado(ctx)]];
}
