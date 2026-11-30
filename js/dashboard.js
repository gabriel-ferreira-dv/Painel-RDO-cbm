let grafico = null;

const LINHAS_VISIVEIS = 5;

let atividadesExpandidas = false;

let cacheRegistros = [];
let cacheFotos = [];

let periodoCarregado = { inicio: new Date(), fim: new Date() };

let recorteAtual = { registros: [], fotos: [] };

function mostrarDashboard(user) {
  document.getElementById('tela-login').style.display = 'none';
  document.getElementById('dashboard').style.display = 'block';
  document.getElementById('nome-usuario').textContent =
    user.nomeExibicao || user.email;

  aplicarAtalhoPeriodo('mes');
  mostrarLinkAdmin();
  abrirMapaSeNoEndereco();
}

function intervaloDoAtalho(atalho) {
  const hoje = new Date();
  const inicio = new Date(hoje);
  if (atalho === '7dias') inicio.setDate(inicio.getDate() - 6);
  else if (atalho === '30dias') inicio.setDate(inicio.getDate() - 29);
  else if (atalho === 'mes') inicio.setDate(1);
  return [chaveDia(inicio), chaveDia(hoje)];
}

function aplicarAtalhoPeriodo(atalho) {
  const [inicio, fim] = intervaloDoAtalho(atalho);
  document.getElementById('filtro-inicio').value = inicio;
  document.getElementById('filtro-fim').value = fim;
  marcarAtalhoPeriodo();
  carregarTudo();
}

function marcarAtalhoPeriodo() {
  const inicio = document.getElementById('filtro-inicio').value;
  const fim = document.getElementById('filtro-fim').value;
  for (const botao of document.querySelectorAll('#atalhos-periodo button')) {
    const [i, f] = intervaloDoAtalho(botao.dataset.periodo);
    const ativo = i === inicio && f === fim;
    botao.classList.toggle('ativo', ativo);
    botao.setAttribute('aria-pressed', String(ativo));
  }
}

function preencherSelect(id, valores, rotuloTodos) {
  const sel = document.getElementById(id);
  const opcoes = valores.map(v => Array.isArray(v) ? v : [v, v]);
  if (sel.multiple) {
    const escolhidos = new Set(valoresDoFiltro(id));
    sel.innerHTML = opcoes.map(([v, r]) =>
      `<option value="${escaparHtml(v)}"${escolhidos.has(v) ? ' selected' : ''}>${escaparHtml(r)}</option>`).join('');
    return;
  }
  const escolhido = sel.value;
  sel.innerHTML = `<option value="">${rotuloTodos}</option>` +
    opcoes.map(([v, r]) => `<option value="${escaparHtml(v)}">${escaparHtml(r)}</option>`).join('');
  sel.value = opcoes.some(([v]) => v === escolhido) ? escolhido : '';
}

function valoresDoFiltro(id) {
  const sel = document.getElementById(id);
  if (sel.multiple) return [...sel.selectedOptions].map(o => o.value).filter(Boolean);
  return sel.value ? [sel.value] : [];
}

function rotulosDoFiltro(id) {
  const sel = document.getElementById(id);
  return [...sel.selectedOptions].filter(o => o.value).map(o => o.text);
}

function ordenados(campo, registros = cacheRegistros) {
  return [...new Set(registros.map(r => r[campo]).filter(Boolean))].sort();
}

function popularSelectsDeFiltro() {
  preencherSelect('filtro-trecho', ordenados('trecho'), 'Todos');
  popularKms();
  preencherSelect('filtro-encarregado', encarregadosOrdenados(), 'Todos');
  preencherSelect('filtro-atividade', ordenados('atividade'), 'Todas');
  popularServicos();
}

function encarregadosOrdenados() {
  const porChave = new Map(cacheRegistros.map(r => [r.encarregado_chave, r.encarregado]));
  return [...porChave].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
}

function registroCobreAlgumKm(r, kms) {
  return kms.length === 0 || kms.some(km => registroCobreKm(r, km));
}

function popularKms() {
  const trechos = new Set(valoresDoFiltro('filtro-trecho'));
  const base = trechos.size ? cacheRegistros.filter(r => trechos.has(r.trecho)) : cacheRegistros;
  const kms = new Set();
  for (const r of base) {
    if (r.km) kms.add(String(r.km).trim());
    const kmFinal = String(r.km_final || '').trim();
    if (kmFinal) kms.add(kmFinal);
  }
  const lista = [...kms].sort((a, b) => (Number(a) - Number(b)) || a.localeCompare(b));
  preencherSelect('filtro-km', lista.map(k => [k, `KM ${k}`]), 'Todos');
  const comKm = temKmNosRegistros(cacheRegistros);
  document.getElementById('filtro-km').closest('.campo-km').hidden = !comKm;
  document.getElementById('th-local').textContent = comKm ? 'KM / Estaca' : 'Estaca';
  popularEstacas();
}

function popularEstacas() {
  const trechos = new Set(valoresDoFiltro('filtro-trecho'));
  const kms = valoresDoFiltro('filtro-km');
  const base = cacheRegistros.filter(r =>
    (!trechos.size || trechos.has(r.trecho)) && registroCobreAlgumKm(r, kms));
  const estacas = new Map();
  for (const r of base) {
    for (const e of [r.estaca_inicial, r.estaca_final]) {
      const n = estacaEmNumero(e);
      if (!Number.isNaN(n) && !estacas.has(n)) estacas.set(n, String(e).trim());
    }
  }
  const lista = [...estacas].sort((a, b) => a[0] - b[0]).map(([n, txt]) => [String(n), txt]);
  preencherSelect('filtro-estaca-de', lista, 'Início');
  preencherSelect('filtro-estaca-ate', lista, 'Fim');
}

function lerFiltroEstaca(id) {
  const v = document.getElementById(id).value;
  return v === '' ? NaN : Number(v);
}

const IDS_FILTROS_LOCAIS = [
  'filtro-trecho', 'filtro-km', 'filtro-estaca-de', 'filtro-estaca-ate',
  'filtro-encarregado', 'filtro-atividade', 'filtro-servico',
];

function limparFiltros() {
  for (const id of IDS_FILTROS_LOCAIS) {
    const sel = document.getElementById(id);
    if (sel.multiple) for (const o of sel.options) o.selected = false;
    else sel.value = '';
  }
  popularKms();
  popularServicos();
  aplicarFiltrosLocais();
}

function popularServicos() {
  const atividades = new Set(valoresDoFiltro('filtro-atividade'));
  const base = atividades.size
    ? cacheRegistros.filter(r => atividades.has(r.atividade))
    : cacheRegistros;
  preencherSelect('filtro-servico', ordenados('servico_notavel', base), 'Todos');
}

const CHAVE_ORDEM = 'painel_rdo_ordem';
let ordemDosDados = 'desc';

function lerOrdemSalva() {
  try {
    if (localStorage.getItem(CHAVE_ORDEM) === 'asc') ordemDosDados = 'asc';
  } catch {}
  marcarOrdem();
}

function marcarOrdem() {
  for (const b of document.querySelectorAll('#ordem-data button')) {
    const ativo = b.dataset.ordem === ordemDosDados;
    b.classList.toggle('ativo', ativo);
    b.setAttribute('aria-pressed', String(ativo));
  }
}

function escolherOrdem(ordem) {
  if (ordem === ordemDosDados) return;
  ordemDosDados = ordem;
  try { localStorage.setItem(CHAVE_ORDEM, ordem); } catch {}
  marcarOrdem();
  aplicarFiltrosLocais();
}

function naOrdemEscolhida(lista) {
  const sinal = ordemDosDados === 'asc' ? 1 : -1;
  return [...lista].sort((a, b) =>
    sinal * (String(a.criado_em).localeCompare(String(b.criado_em)) || (a.id || 0) - (b.id || 0)));
}

function aplicarFiltrosLocais() {
  const trechos = new Set(valoresDoFiltro('filtro-trecho'));
  const kms = valoresDoFiltro('filtro-km');
  const estacaDe = lerFiltroEstaca('filtro-estaca-de');
  const estacaAte = lerFiltroEstaca('filtro-estaca-ate');
  const filtrarEstaca = !Number.isNaN(estacaDe) || !Number.isNaN(estacaAte);
  const encarregados = new Set(valoresDoFiltro('filtro-encarregado'));
  const atividades = new Set(valoresDoFiltro('filtro-atividade'));
  const servicos = new Set(valoresDoFiltro('filtro-servico'));

  const registrosFiltrados = naOrdemEscolhida(cacheRegistros).filter(r =>
    (!trechos.size || trechos.has(r.trecho))
    && registroCobreAlgumKm(r, kms)
    && (!filtrarEstaca || registroCobreEstacas(r, estacaDe, estacaAte))
    && (!encarregados.size || encarregados.has(r.encarregado_chave))
    && (!atividades.size || atividades.has(r.atividade))
    && (!servicos.size || servicos.has(r.servico_notavel)));

  document.getElementById('botao-limpar-filtros').hidden =
    IDS_FILTROS_LOCAIS.every(id => valoresDoFiltro(id).length === 0);
  atualizarTextosDosSeletores();

  const chavesRegistros = new Set(registrosFiltrados.map(r => `${r.dispositivo_id}|${r.id_local}`));
  const fotosFiltradas = naOrdemEscolhida(cacheFotos).filter(f => chavesRegistros.has(`${f.dispositivo_id}|${f.registro_id_local}`));
  recorteAtual = { registros: registrosFiltrados, fotos: fotosFiltradas };

  atualizarKpis(registrosFiltrados, fotosFiltradas);
  atualizarGrafico(registrosFiltrados);
  atualizarTabela(registrosFiltrados);
  atualizarFotos(fotosFiltradas, registrosFiltrados);
  atualizarMapaAtividades(registrosFiltrados);
}

function atualizarKpis(registros, fotos) {
  document.getElementById('kpi-registros').textContent = registros.length;
  document.getElementById('kpi-fotos').textContent = fotos.length;
  const encarregados = new Set(registros.filter(ehEncarregadoDoPainel).map(r => r.encarregado_chave));
  document.getElementById('kpi-encarregados').textContent = encarregados.size;
}

function corDoTema(nome) {
  return getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
}

let registrosNoGrafico = [];

function redesenharGrafico() {
  if (grafico) atualizarGrafico(registrosNoGrafico);
}

function atualizarGrafico(registros) {
  registrosNoGrafico = registros;
  const dias = [];
  const d = inicioDoDia(periodoCarregado.inicio);
  const ultimo = inicioDoDia(periodoCarregado.fim);
  while (d <= ultimo) {
    dias.push(chaveDia(d));
    d.setDate(d.getDate() + 1);
  }
  const fmt = x => x.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  document.getElementById('periodo-grafico').textContent = dias.length === 1
    ? fmt(periodoCarregado.inicio)
    : `${fmt(periodoCarregado.inicio)} a ${fmt(periodoCarregado.fim)} · ${dias.length} dias`;
  const contagem = Object.fromEntries(dias.map(d => [d, 0]));
  for (const r of registros) {
    const k = chaveDia(new Date(r.criado_em));
    if (k in contagem) contagem[k]++;
  }

  const ctx = document.getElementById('grafico-dias').getContext('2d');
  const dadosGrafico = dias.map(d => contagem[d]);
  const rotulos = dias.map(d => {
    const [, m, dd] = d.split('-');
    return `${dd}/${m}`;
  });

  const corTexto = corDoTema('--texto-suave');
  const corGrade = corDoTema('--borda');

  if (grafico) grafico.destroy();
  grafico = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: rotulos,
      datasets: [{
        label: 'Registros',
        data: dadosGrafico,
        backgroundColor: corDoTema('--laranja'),
        borderRadius: 4,
        maxBarThickness: 28,
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false } },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { precision: 0, color: corTexto },
          grid: { color: corGrade },
        },
        x: {
          ticks: { color: corTexto },
          grid: { display: false },
        },
      }
    }
  });
}

function atualizarTabela(registros) {
  const corpo = document.getElementById('corpo-tabela-atividades');
  document.getElementById('contagem-atividades').textContent = `${registros.length} registro(s)`;

  if (registros.length === 0) {
    corpo.innerHTML = '<tr><td colspan="7" class="vazio">Nenhum registro no período/filtro selecionado.</td></tr>';
    ajustarAlturaAtividades();
    return;
  }

  corpo.innerHTML = registros.map(r => {
    const porTerceiro = capitalizarNome(r.registrado_por_nome);
    return `
      <tr>
        <td class="col-data">${formatarDataHora(r.criado_em)}</td>
        <td class="col-encarregado">${escaparHtml(r.encarregado)}${porTerceiro ? `<span class="tag-terceiro" title="Lançado por ${escaparHtml(porTerceiro)}">por terceiro</span>` : ''}</td>
        <td class="col-trecho" data-rotulo="Trecho">${escaparHtml(r.trecho)}${r.via ? ' · ' + escaparHtml(r.via) : ''}</td>
        <td class="col-km" data-rotulo="Local">${escaparHtml(descreverLocal(r))}</td>
        <td class="col-servico" data-rotulo="Serviço">${escaparHtml(descreverServico(r))}</td>
        <td class="col-medicao" data-rotulo="Medição">${escaparHtml(descreverMedicao(r))}</td>
        <td class="col-acoes"><button type="button" class="botao-editar-registro" data-editar-registro="${r.id}" title="Corrigir este registro">Editar</button> <button type="button" class="botao-excluir-registro" data-excluir-registro="${r.id}" title="Excluir este registro">Excluir</button></td>
      </tr>`;
  }).join('');

  ajustarAlturaAtividades();
}

function ajustarAlturaAtividades() {
  const wrap = document.getElementById('wrap-atividades');
  const botao = document.getElementById('botao-expandir-atividades');
  const linhas = wrap.querySelectorAll('tbody tr');

  wrap.classList.remove('recolhida');
  wrap.style.maxHeight = '';

  const total = linhas.length;
  const temLinhasDeDados = total > 0 && !linhas[0].querySelector('.vazio, .carregando');
  if (!temLinhasDeDados || total <= LINHAS_VISIVEIS) {
    botao.hidden = true;
    return;
  }

  botao.hidden = false;
  botao.textContent = atividadesExpandidas
      ? `Mostrar só as ${LINHAS_VISIVEIS} primeiras`
      : `Ver todos os ${total} registros`;
  if (atividadesExpandidas) return;

  const limite = linhas[LINHAS_VISIVEIS - 1].getBoundingClientRect().bottom
      - wrap.getBoundingClientRect().top;
  wrap.style.maxHeight = `${Math.round(limite)}px`;
  wrap.classList.add('recolhida');
}

function alternarAtividades() {
  atividadesExpandidas = !atividadesExpandidas;
  ajustarAlturaAtividades();
  if (!atividadesExpandidas) {
    document.getElementById('wrap-atividades')
        .scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

const FOTOS_POR_PAGINA = 48;

const linksDasFotos = new LinksAssinados();

let galeria = { itens: [], mostrados: 0, urls: linksDasFotos, colunas: 0, fotosPorDia: new Map() };

let indiceLightbox = -1;

function atualizarFotos(fotos, registros) {
  const porChave = new Map(registros.map(r => [`${r.dispositivo_id}|${r.id_local}`, r]));
  const itens = fotos.map(f => ({ foto: f, registro: porChave.get(`${f.dispositivo_id}|${f.registro_id_local}`) }));
  const fotosPorDia = new Map();
  for (const { foto } of itens) {
    const dia = chaveDia(foto.criado_em);
    fotosPorDia.set(dia, (fotosPorDia.get(dia) || 0) + 1);
  }
  galeria = { itens, mostrados: 0, urls: linksDasFotos, colunas: 0, fotosPorDia };
  fecharLightbox();

  document.getElementById('contagem-fotos').textContent = `${fotos.length} foto(s)`;
  const grade = document.getElementById('grade-fotos');
  if (fotos.length === 0) {
    grade.innerHTML = '<div class="vazio">Nenhuma foto no período/filtro selecionado.</div>';
    atualizarBotaoMaisFotos();
    return;
  }
  grade.innerHTML = '';
  carregarMaisFotos();
}

function carregarMaisFotos() {
  const g = galeria;
  if (!g.carregando) g.carregando = carregarLoteDeFotos(g).finally(() => { g.carregando = null; });
  return g.carregando;
}

async function carregarLoteDeFotos(g) {
  const grade = document.getElementById('grade-fotos');
  const botao = document.getElementById('botao-mais-fotos');
  let lote = g.itens.slice(g.mostrados, g.mostrados + FOTOS_POR_PAGINA);
  if (lote.length === 0) return;

  botao.disabled = true;
  botao.textContent = 'Carregando fotos…';
  const esqueletos = document.createElement('div');
  esqueletos.className = 'mosaico-esqueletos';
  esqueletos.style.setProperty('--colunas', colunasDoMosaico());
  for (let i = 0; i < Math.min(lote.length, 8); i++) {
    const el = document.createElement('div');
    el.className = 'foto-esqueleto';
    esqueletos.appendChild(el);
  }
  grade.appendChild(esqueletos);

  let erro = null;
  try {
    await completarFotos(lote.map(i => i.foto));
    const disponiveis = lote.filter(i => fotoDisponivel(i.foto));
    if (disponiveis.length < lote.length) g.itens.splice(g.mostrados, lote.length, ...disponiveis);
    lote = disponiveis;
    const caminhos = [...new Set(lote.map(i => i.foto.caminho_storage).filter(c => !g.urls.has(c)))];
    const originais = [...new Set(lote.map(i => caminhoSemCarimbo(i.foto)).filter(c => c && !urlsSemCarimbo.has(c)))];
    if (caminhos.length || originais.length) {
      const { data: assinadas, error } = await sb.storage
        .from(BUCKET_FOTOS)
        .createSignedUrls([...caminhos, ...originais], VALIDADE_DOS_LINKS_S);
      if (error) throw error;
      const ehOriginal = new Set(originais);
      for (const a of assinadas || []) {
        if (!a.signedUrl) continue;
        if (ehOriginal.has(a.path)) urlsSemCarimbo.set(a.path, a.signedUrl);
        else g.urls.set(a.path, a.signedUrl);
      }
    }
  } catch (e) {
    erro = e;
  } finally {
    esqueletos.remove();
  }
  if (g !== galeria) return;
  botao.disabled = false;

  if (erro) {
    grade.insertAdjacentHTML('beforeend',
      `<div class="vazio grade-linha-toda">Falha ao carregar as fotos: ${escaparHtml(erro.message || String(erro))}</div>`);
    atualizarBotaoMaisFotos();
    return;
  }

  const inicio = g.mostrados;
  g.mostrados += lote.length;
  inserirNoMosaico(grade, lote, inicio);
  atualizarBotaoMaisFotos();
}

function colunasDoMosaico() {
  const largura = document.getElementById('grade-fotos').clientWidth || window.innerWidth;
  return Math.max(2, Math.min(4, Math.floor(largura / 230)));
}

function montarColunas(bloco, n) {
  bloco.innerHTML = '';
  bloco.style.setProperty('--colunas', n);
  for (let i = 0; i < n; i++) {
    const coluna = document.createElement('div');
    coluna.className = 'coluna-mosaico';
    bloco.appendChild(coluna);
  }
}

function colunaMaisBaixa(bloco) {
  return [...bloco.children].reduce((menor, c) => (c.offsetHeight < menor.offsetHeight ? c : menor));
}

function criarBlocoDoDia(grade, foto) {
  const dia = chaveDia(foto.criado_em);
  const n = galeria.fotosPorDia.get(dia);
  grade.insertAdjacentHTML('beforeend', `<div class="dia-fotos">${formatarDiaExtenso(foto.criado_em)}
    <span>${n} foto${n === 1 ? '' : 's'}</span></div>`);
  const bloco = document.createElement('div');
  bloco.className = 'mosaico-dia';
  bloco.dataset.dia = dia;
  montarColunas(bloco, galeria.colunas);
  grade.appendChild(bloco);
  return bloco;
}

function inserirNoMosaico(grade, lote, inicio) {
  if (!galeria.colunas) galeria.colunas = colunasDoMosaico();
  const molde = document.createElement('template');
  lote.forEach((item, i) => {
    let bloco = grade.lastElementChild;
    if (!bloco || !bloco.classList.contains('mosaico-dia') || bloco.dataset.dia !== chaveDia(item.foto.criado_em)) {
      bloco = criarBlocoDoDia(grade, item.foto);
    }
    molde.innerHTML = htmlFoto(item, inicio + i).trim();
    colunaMaisBaixa(bloco).appendChild(molde.content.firstElementChild);
  });
}

function reorganizarMosaico() {
  const n = colunasDoMosaico();
  if (!galeria.colunas || n === galeria.colunas) return;
  galeria.colunas = n;
  for (const bloco of document.querySelectorAll('#grade-fotos .mosaico-dia')) {
    const fotos = [...bloco.querySelectorAll('.foto-item')]
      .sort((a, b) => Number(a.dataset.indice) - Number(b.dataset.indice));
    montarColunas(bloco, n);
    for (const f of fotos) colunaMaisBaixa(bloco).appendChild(f);
  }
}

async function renovarLinksDaGaleria() {
  const g = galeria;
  const pendentes = [...document.querySelectorAll('#grade-fotos .foto-item')]
    .filter(fig => !fig.querySelector('img.ok'))
    .map(fig => ({ fig, caminho: g.itens[Number(fig.dataset.indice)]?.foto.caminho_storage }))
    .filter(p => p.caminho && !g.urls.has(p.caminho));
  if (pendentes.length === 0) return;
  try {
    const caminhos = [...new Set(pendentes.map(p => p.caminho))];
    for (let i = 0; i < caminhos.length; i += 200) {
      const { data, error } = await sb.storage.from(BUCKET_FOTOS)
        .createSignedUrls(caminhos.slice(i, i + 200), VALIDADE_DOS_LINKS_S);
      if (error) throw error;
      for (const a of data || []) if (a.signedUrl) g.urls.set(a.path, a.signedUrl);
    }
  } catch (e) {
    console.warn('Não foi possível renovar os links das fotos:', e);
    return;
  }
  if (g !== galeria) return;
  for (const p of pendentes) {
    const url = g.urls.get(p.caminho);
    if (!url) continue;
    p.fig.querySelector('.foto-img').classList.remove('falhou');
    p.fig.querySelector('img').src = url;
  }
}

function atualizarBotaoMaisFotos() {
  const botao = document.getElementById('botao-mais-fotos');
  const restantes = galeria.itens.length - galeria.mostrados;
  botao.hidden = restantes <= 0;
  botao.textContent = `Carregar mais ${Math.min(restantes, FOTOS_POR_PAGINA)} fotos (${restantes} restantes)`;
}

function htmlFoto({ foto, registro }, indice) {
  const url = galeria.urls.get(foto.caminho_storage) || '';
  const nome = registro ? registro.encarregado : '';
  const servico = registro ? descreverServico(registro) : '';
  const local = registro
    ? [registro.trecho, descreverLocal(registro, 'Est.')].filter(Boolean).join(' · ')
    : '';
  return `
    <figure class="foto-item" data-indice="${indice}" tabindex="0" title="${escaparHtml(servico)}">
      <div class="foto-img">
        <img src="${escaparHtml(url)}" loading="lazy" alt="Foto: ${escaparHtml(servico || 'registro')}">
        <span class="foto-hora">${formatarHora(foto.criado_em)}</span>
      </div>
      <figcaption>
        <b>${escaparHtml(nome)}</b>
        <span class="foto-servico">${escaparHtml(servico)}</span>
        <span class="foto-local">${escaparHtml(local)}</span>
      </figcaption>
    </figure>`;
}

async function abrirLightbox(indice) {
  while (indice >= galeria.mostrados && indice < galeria.itens.length) {
    const g = galeria;
    const antes = g.mostrados;
    await carregarMaisFotos();
    if (g !== galeria || g.mostrados === antes) break;
  }
  const item = galeria.itens[indice];
  if (!item || indice >= galeria.mostrados) return;
  indiceLightbox = indice;

  const { foto, registro: r } = item;
  const versao = await versaoDaFotoParaMostrar(foto);
  if (indiceLightbox !== indice) return;
  const url = versao.url;
  const img = document.getElementById('lightbox-img');
  img.src = url;
  img.alt = (r ? descreverServico(r) : 'Foto do registro') + (versao.semCarimbo ? ' (sem carimbo)' : '');
  atualizarSeletorDeCarimbo(versao.temSemCarimbo, versao.semCarimbo);
  adiantarVersoesAoRedor(indice);
  atualizarPreviasDoLightbox(indice);
  document.getElementById('lightbox-editar').hidden = !(ehAdminPainel && r);

  const linhas = [];
  if (r) {
    linhas.push(`<b>${escaparHtml(r.encarregado)}</b>`);
    linhas.push(escaparHtml([r.atividade, descreverServico(r), descreverMedicao(r)].filter(Boolean).join(' · ')));
    linhas.push(escaparHtml([`${r.trecho}${r.via ? ' · ' + r.via : ''}`, descreverLocal(r, 'Estaca')].filter(Boolean).join(' · ')));
    if (r.editado_em) {
      linhas.push(`<span class="lb-editado">Corrigido em ${formatarDataHora(r.editado_em)}${r.editado_por_matricula ? ` por ${escaparHtml(quemCorrigiu(r.editado_por_matricula))}` : ''}</span>`);
    }
  }
  const extras = [formatarDataHora(foto.criado_em)];
  if (fotoTemLocal(item) || (r && r.estaca_inicial)) {
    extras.push('<button type="button" class="link-lightbox" data-acao="mapa-obra">Mapa da obra</button>');
  }
  if (fotoTemLocal(item)) {
    extras.push(`<a href="https://www.google.com/maps?q=${Number(foto.latitude)},${Number(foto.longitude)}" target="_blank" rel="noopener">Google Maps</a>`);
  }
  if (url) extras.push(`<a href="${escaparHtml(url)}" target="_blank" rel="noopener">abrir em tamanho original</a>`);
  linhas.push(`<span class="lb-extras">${extras.join(' · ')}</span>`);

  document.getElementById('lightbox-legenda').innerHTML =
    `<span class="lb-contador">${indice + 1} / ${galeria.itens.length}</span>` + linhas.join('<br>');
  document.getElementById('lightbox-anterior').disabled = indice <= 0;
  document.getElementById('lightbox-proxima').disabled = indice >= galeria.itens.length - 1;
  document.getElementById('lightbox').style.display = 'flex';
}

function navegarLightbox(passo) {
  if (indiceLightbox < 0) return;
  const destino = indiceLightbox + passo;
  if (destino >= 0 && destino < galeria.itens.length) abrirLightbox(destino);
}

function fecharLightbox() {
  indiceLightbox = -1;
  document.getElementById('lightbox').style.display = 'none';
}

function lightboxAberto() {
  return indiceLightbox >= 0;
}
