const PDFJS_SCRIPT = ['https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js', 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e'];
const PDFJS_WORKER = ['https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js', 'sha384-SnzOobpRMLXZ52iJvZm/C0fYw0OQemTXzTjIsdsfMcrCtCEe9qgzxTd3RSklO5x2'];
const FFLATE_SCRIPT = ['https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js', 'sha384-DT0Ls0mO7JmjTnT+oBuMhEJzYJO1zUqzuuMXNdnOmOQRIpN2BgSjvBV/j50NngIT'];
const SATELITE_PREVIA = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const LADO_MAXIMO_DO_BLOCO = 16384;
const AREA_MAXIMA_DO_BLOCO = 134000000;
const AREA_MAXIMA_DO_BLOCO_SEM_FOTO = 40000000;
const LADO_MAXIMO_DO_TILE = 2048;
const LARGURA_DA_VISAO = 1400;

const mapaPdf = {
  item: null,
  def: null,
  pdf: null,
  pagina: null,
  largura: 0,
  altura: 0,
  escala: 1,
  recorte: null,
  cancelado: false,
  gerando: false,
  tiles: null,
  montandoZip: null,
  visao: null,
  camada: null,
  mapa: null,
  ortofotos: [],
  versaoDaPreviaOrto: 0,
  origemDoRecorte: '',
  projetos: [],
  projeto: null,
  arquivoLocal: null,
  listaDeProjetos: null,
  abrindo: false,
  semWebp: false,
  numeroDaPagina: 1,
  recorteGerado: null,
};

let bibliotecasDoPdf = null;

function carregarScriptVerificado([url, integridade]) {
  return new Promise((resolver, rejeitar) => {
    const s = document.createElement('script');
    s.src = url;
    s.integrity = integridade;
    s.crossOrigin = 'anonymous';
    s.onload = resolver;
    s.onerror = () => rejeitar(new Error('não foi possível carregar ' + url.split('/npm/')[1]));
    document.head.appendChild(s);
  });
}

async function workerVerificado([url, integridade]) {
  const bytes = await (await fetch(url)).arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-384', bytes);
  const base64 = btoa(String.fromCharCode(...new Uint8Array(hash)));
  if (`sha384-${base64}` !== integridade) throw new Error('o leitor de PDF baixado não confere (integridade)');
  return URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
}

function carregarBibliotecasDoPdf() {
  if (!bibliotecasDoPdf) {
    bibliotecasDoPdf = (async () => {
      await Promise.all([carregarScriptVerificado(PDFJS_SCRIPT), carregarScriptVerificado(FFLATE_SCRIPT)]);
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = await workerVerificado(PDFJS_WORKER);
    })().catch(e => { bibliotecasDoPdf = null; throw e; });
  }
  return bibliotecasDoPdf;
}

function erroMapaPdf(texto) {
  const el = document.getElementById('erro-mapa-pdf');
  el.textContent = texto || '';
  el.hidden = !texto;
}

function validacaoMapaPdf(itens) {
  const ul = document.getElementById('validacao-mapa-pdf');
  ul.hidden = itens.length === 0;
  ul.innerHTML = itens.map(i => `<li class="${i.tipo}">${escaparHtml(i.texto)}</li>`).join('');
}

function progressoMapaPdf(texto, fracao) {
  document.getElementById('progresso-mapa-pdf').hidden = texto == null;
  document.getElementById('texto-progresso-mapa-pdf').textContent = texto || '';
  document.getElementById('barra-progresso-mapa-pdf').value = fracao || 0;
}

function etapaMapaPdf(etapa) {
  const gerado = etapa === 'gerado';
  document.getElementById('gerar-mapa-pdf').hidden = gerado;
  document.getElementById('publicar-mapa-pdf').hidden = !gerado;
  document.getElementById('baixar-mapa-pdf').hidden = !gerado;
  document.getElementById('refazer-mapa-pdf').hidden = !gerado;
  document.getElementById('area-recorte-pdf').hidden = gerado || !mapaPdf.pagina;
  document.getElementById('previa-satelite-pdf').hidden = !gerado;
  const ocupado = etapa === 'gerando' || mapaPdf.abrindo;
  const bloqueado = !mapaPdf.def || mapaPdf.semWebp;
  for (const id of ['arquivo-mapa-pdf', 'projeto-mapa-pdf', 'apagar-projeto-pdf', 'pagina-mapa-pdf', 'qualidade-mapa-pdf', 'transparente-mapa-pdf', 'ortofoto-mapa-pdf']) {
    document.getElementById(id).disabled = ocupado || gerado || (id === 'pagina-mapa-pdf' && !mapaPdf.pdf)
      || (['arquivo-mapa-pdf', 'projeto-mapa-pdf', 'ortofoto-mapa-pdf'].includes(id) && bloqueado)
      || (id === 'projeto-mapa-pdf' && mapaPdf.listaDeProjetos === null);
  }
  document.getElementById('titulo-projeto-pdf').disabled = ocupado;
  document.getElementById('salvar-projeto-pdf').disabled = ocupado || !mapaPdf.pagina;
  for (const b of document.querySelectorAll('#lista-ortofotos-pdf button')) b.disabled = ocupado || gerado || b.dataset.fixo === '1';
  document.getElementById('gerar-mapa-pdf').disabled = ocupado || !mapaPdf.pagina;
  document.getElementById('cancelar-mapa-pdf').textContent = etapa === 'gerando' ? 'Parar' : 'Cancelar';
}

async function defDoMapaDaObra(item) {
  const { data, error } = await sb.from('filiais').select('config').eq('id', item.filial_id).maybeSingle();
  if (error) throw error;
  const c = data?.config || {};
  const m = (Array.isArray(c.mapas) ? c.mapas : []).find(x => x && x.nome === item.nome);
  if (!m) throw new Error(`o mapa ${item.nome} não está na configuração da obra ${item.filial_id}`);
  const def = {
    nome: m.nome,
    swE: Number(m.sw_e), swN: Number(m.sw_n), neE: Number(m.ne_e), neN: Number(m.ne_n),
    linhas: Number(m.linhas), colunas: Number(m.colunas),
    fuso: Number(c.fuso_utm) || 24, sul: c.hemisferio_sul !== false,
  };
  if (![def.swE, def.swN, def.neE, def.neN].every(Number.isFinite) || def.neE <= def.swE || def.neN <= def.swN) {
    throw new Error(`as coordenadas do mapa ${item.nome} na configuração da obra estão incompletas`);
  }
  if (!(def.linhas > 0 && def.colunas > 0)) throw new Error(`a grade (linhas x colunas) do mapa ${item.nome} não está configurada`);
  return def;
}

function formatarNumero(n, casas = 0) {
  return n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
}

function descreverGrade() {
  const d = mapaPdf.def;
  const r = mapaPdf.recorte;
  const valor = document.getElementById('qualidade-mapa-pdf').value;
  const pontos = r ? r.x1 - r.x0 : null;
  if (!pontos) return null;
  const resDaOrtofoto = valor === 'orto' ? resolucaoDasOrtofotos() : null;
  const dpi = resDaOrtofoto ? Math.round((d.neE - d.swE) / resDaOrtofoto * 72 / pontos) : Number(valor);
  const res = resDaOrtofoto || (d.neE - d.swE) / (pontos * dpi / 72);
  if (!res || !dpi) return null;
  const largura = (d.neE - d.swE) / d.colunas;
  const altura = (d.neN - d.swN) / d.linhas;
  const fator = Math.min(1, LADO_MAXIMO_DO_TILE / (Math.max(largura, altura) / res));
  const tileW = Math.max(1, Math.round(largura / res * fator));
  const tileH = Math.max(1, Math.round(altura / res * fator));
  return { dpi, res, orto: !!resDaOrtofoto, largura, altura, tileW, tileH, total: tileW * d.colunas * tileH * d.linhas };
}

function resolucaoDasOrtofotos() {
  return mapaPdf.ortofotos.length ? Math.min(...mapaPdf.ortofotos.map(o => o.res)) : null;
}

async function abrirMapaPdf(item) {
  descartarTilesDoPdf();
  descartarOrtofotos();
  mapaPdf.pdf?.destroy?.();
  Object.assign(mapaPdf, {
    item, def: null, pdf: null, pagina: null, recorte: null, cancelado: false, dpiDaFoto: undefined, origemDoRecorte: '',
    projetos: [], projeto: null, arquivoLocal: null, listaDeProjetos: null, abrindo: false, semWebp: false,
    numeroDaPagina: 1, recorteGerado: null,
  });
  document.getElementById('titulo-mapa-pdf').textContent = `Gerar mapa: ${tituloDoMapa(item.rotulo, item.nome)}`;
  document.getElementById('info-mapa-pdf').textContent = 'Carregando a configuração do mapa…';
  document.getElementById('arquivo-mapa-pdf').value = '';
  document.getElementById('titulo-projeto-pdf').value = '';
  document.getElementById('projeto-mapa-pdf').innerHTML = '<option value="">Carregando os projetos…</option>';
  mostrarCamposDoProjeto();
  document.getElementById('ortofoto-mapa-pdf').value = '';
  document.getElementById('pagina-mapa-pdf').innerHTML = '';
  mostrarListaDeOrtofotos();
  oferecerResolucoes();
  erroMapaPdf('');
  validacaoMapaPdf([]);
  progressoMapaPdf(null);
  etapaMapaPdf('inicio');
  document.getElementById('dialogo-mapa-pdf').showModal();
  try {
    mapaPdf.def = await defDoMapaDaObra(item);
  } catch (e) {
    document.getElementById('info-mapa-pdf').textContent = '';
    erroMapaPdf(`Não dá para gerar: ${e.message}. O ADMapp ajusta isso na configuração da obra (Gestão → Filiais).`);
    document.getElementById('projeto-mapa-pdf').innerHTML = '';
    return;
  }
  if (!window.HTMLCanvasElement || !document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp')) {
    mapaPdf.semWebp = true;
    erroMapaPdf('Este navegador não gera imagens .webp. Use o Chrome ou o Edge no computador.');
  }
  etapaMapaPdf('inicio');
  atualizarInfoMapaPdf();
  await carregarProjetos();
}

function descricaoDoProjeto(p) {
  const data = p.enviado_em ? new Date(p.enviado_em).toLocaleDateString('pt-BR') : '';
  const tamanho = p.tamanho ? `${formatarNumero(p.tamanho / 1048576, 1)} MB` : '';
  return [p.titulo, data, tamanho, p.recorte ? 'encaixe salvo' : ''].filter(Boolean).join(' · ');
}

function mostrarCamposDoProjeto() {
  const valor = document.getElementById('projeto-mapa-pdf').value;
  document.getElementById('campo-arquivo-pdf').hidden = valor !== 'computador';
  document.getElementById('apagar-projeto-pdf').hidden = !mapaPdf.projeto;
  document.getElementById('guardar-projeto-pdf').hidden = !(valor === 'computador' && mapaPdf.arquivoLocal && mapaPdf.listaDeProjetos);
  const info = document.getElementById('info-projeto-pdf');
  const texto = mapaPdf.listaDeProjetos === false
    ? 'A lista de projetos ainda não está no banco: rode o arquivo projetos_da_obra.sql no SQL Editor do Supabase. Por enquanto, escolha o PDF no computador.'
    : (mapaPdf.listaDeProjetos && !mapaPdf.projetos.length && !mapaPdf.arquivoLocal
      ? 'Nenhum projeto guardado para este mapa ainda. Escolha o PDF no computador e guarde na lista para a próxima vez.' : '');
  info.textContent = texto;
  info.hidden = !texto;
}

function mostrarOpcoesDoProjeto(valor) {
  const select = document.getElementById('projeto-mapa-pdf');
  const lista = mapaPdf.projetos;
  const opcoes = lista.length ? ['<option value="">Escolha o projeto…</option>'] : [];
  for (const p of lista) opcoes.push(`<option value="${escaparHtml(p.id)}">${escaparHtml(descricaoDoProjeto(p))}</option>`);
  opcoes.push('<option value="computador">Outro PDF do computador…</option>');
  select.innerHTML = opcoes.join('');
  select.value = valor ?? (lista.length ? '' : 'computador');
  if (select.selectedIndex < 0) select.value = lista.length ? '' : 'computador';
  mostrarCamposDoProjeto();
  etapaMapaPdf(mapaPdf.tiles ? 'gerado' : 'inicio');
}

async function carregarProjetos(selecionar) {
  const item = mapaPdf.item;
  if (!item) return;
  let lista = [];
  let existe = true;
  try {
    const { data, error } = await sb.from('projetos_da_obra')
      .select('id, titulo, arquivo, tamanho, pagina, folha_largura, folha_altura, recorte, enviado_em')
      .eq('filial_id', item.filial_id)
      .eq('mapa', item.nome)
      .order('enviado_em', { ascending: false });
    if (error) throw error;
    lista = data || [];
  } catch (e) {
    existe = false;
    if (!/projetos_da_obra|does not exist|schema cache|PGRST205|42P01/i.test(`${e?.code || ''} ${e?.message || e}`)) {
      erroMapaPdf(`Não foi possível carregar a lista de projetos: ${e?.message || e}`);
    }
  }
  if (mapaPdf.item !== item) return;
  mapaPdf.listaDeProjetos = existe;
  mapaPdf.projetos = lista;
  mapaPdf.projeto = selecionar ? lista.find(p => p.id === selecionar) || null : null;
  mostrarOpcoesDoProjeto(mapaPdf.projeto ? mapaPdf.projeto.id : (mapaPdf.arquivoLocal ? 'computador' : undefined));
}

function textoDoErroDoProjeto(e) {
  const msg = String(e?.message || e || 'erro desconhecido');
  if (/could not find the function|projetos_registrar|projetos_apagar|projetos_salvar_recorte|bucket not found/i.test(msg)) {
    return 'o banco ainda não tem a lista de projetos. Rode o arquivo projetos_da_obra.sql no SQL Editor do Supabase.';
  }
  if (/row-level security|violates|unauthorized|42501/i.test(`${e?.code || ''} ${msg}`)) {
    return 'o Supabase recusou: confira se você administra os dados desta obra e se o arquivo projetos_da_obra.sql já foi rodado.';
  }
  return msg;
}

function limparPdf() {
  mapaPdf.pdf?.destroy?.();
  Object.assign(mapaPdf, { pdf: null, pagina: null, recorte: null, dpiDaFoto: undefined, origemDoRecorte: '' });
  document.getElementById('pagina-mapa-pdf').innerHTML = '';
  oferecerResolucoes();
  mostrarListaDeOrtofotos();
  atualizarInfoMapaPdf();
  desenharOrtofotoNoRecorte();
  etapaMapaPdf('inicio');
}

async function aoEscolherProjeto() {
  const valor = document.getElementById('projeto-mapa-pdf').value;
  erroMapaPdf('');
  mapaPdf.arquivoLocal = null;
  document.getElementById('arquivo-mapa-pdf').value = '';
  const p = mapaPdf.projetos.find(x => x.id === valor) || null;
  mapaPdf.projeto = p;
  mostrarCamposDoProjeto();
  limparPdf();
  if (!p) return;
  mapaPdf.abrindo = true;
  etapaMapaPdf('inicio');
  let blob = null;
  try {
    blob = await baixarDoStorage('projetos', p.arquivo, f => progressoMapaPdf(`Baixando o projeto… ${Math.round(f * 100)}%`, f));
  } catch (e) {
    erroMapaPdf(`Não foi possível baixar o projeto: ${textoDoErroDoProjeto(e)}`);
  } finally {
    mapaPdf.abrindo = false;
    progressoMapaPdf(null);
    etapaMapaPdf('inicio');
  }
  if (blob && mapaPdf.projeto === p) await abrirPdf(blob, p.pagina || 1);
}

async function guardarProjeto() {
  const arquivo = mapaPdf.arquivoLocal;
  const item = mapaPdf.item;
  if (!arquivo || !item || mapaPdf.abrindo || mapaPdf.gerando) return;
  const campo = document.getElementById('titulo-projeto-pdf');
  const titulo = campo.value.trim();
  if (!mapaPdf.pagina) {
    erroMapaPdf('Espere o PDF abrir antes de guardar.');
    return;
  }
  if (!titulo) {
    erroMapaPdf('Dê um nome ao projeto antes de guardar.');
    campo.focus();
    return;
  }
  const botao = document.getElementById('salvar-projeto-pdf');
  botao.disabled = true;
  erroMapaPdf('');
  const limpar = t => semAcento(t).replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '');
  const caminho = `${item.filial_id}/${limpar(item.nome) || 'mapa'}/${carimboDoEnvio()}-${(limpar(arquivo.name.replace(/\.pdf$/i, '')) || 'projeto').slice(0, 60)}.pdf`;
  try {
    await subirParaOStorage(caminho, arquivo, 'application/pdf', f => progressoMapaPdf(`Guardando o projeto… ${Math.round(f * 100)}%`, f), 'projetos');
    const g = mapaPdf.recorteGerado;
    const comEncaixe = g && g.pagina === mapaPdf.numeroDaPagina && Math.abs(g.largura - mapaPdf.largura) < 0.5 && Math.abs(g.altura - mapaPdf.altura) < 0.5;
    const { data: id, error } = await sb.rpc('projetos_registrar', {
      p_filial: item.filial_id,
      p_mapa: item.nome,
      p_titulo: titulo,
      p_arquivo: caminho,
      p_tamanho: arquivo.size,
      p_pagina: mapaPdf.numeroDaPagina || 1,
      p_folha_largura: mapaPdf.largura || null,
      p_folha_altura: mapaPdf.altura || null,
      p_recorte: comEncaixe ? { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 } : null,
    });
    if (error) throw error;
    mapaPdf.arquivoLocal = null;
    document.getElementById('arquivo-mapa-pdf').value = '';
    await carregarProjetos(id);
    const info = document.getElementById('info-projeto-pdf');
    info.textContent = `Projeto "${titulo}" guardado. Ele já aparece na lista deste mapa.`;
    info.hidden = false;
  } catch (e) {
    erroMapaPdf(`Não foi possível guardar o projeto: ${textoDoErroDoProjeto(e)}`);
  } finally {
    progressoMapaPdf(null);
    etapaMapaPdf(mapaPdf.tiles ? 'gerado' : 'inicio');
  }
}

async function apagarProjeto() {
  const p = mapaPdf.projeto;
  if (!p || mapaPdf.abrindo || mapaPdf.gerando) return;
  if (!confirm(`Apagar o projeto "${p.titulo}"? O PDF sai do Supabase para todos e não dá para desfazer.`)) return;
  const botao = document.getElementById('apagar-projeto-pdf');
  botao.disabled = true;
  erroMapaPdf('');
  try {
    const { data: arquivo, error } = await sb.rpc('projetos_apagar', { p_id: p.id });
    if (error) throw error;
    const { error: erroDoArquivo } = await sb.storage.from('projetos').remove([arquivo || p.arquivo]);
    mapaPdf.projeto = null;
    limparPdf();
    await carregarProjetos();
    if (erroDoArquivo) erroMapaPdf(`O projeto saiu da lista, mas o PDF continuou no Storage: ${erroDoArquivo.message}`);
  } catch (e) {
    erroMapaPdf(`Não foi possível apagar o projeto: ${textoDoErroDoProjeto(e)}`);
  } finally {
    botao.disabled = false;
    etapaMapaPdf('inicio');
  }
}

function recorteDoProjeto() {
  const p = mapaPdf.projeto;
  const r = p?.recorte;
  if (!r || !mapaPdf.pagina || (p.pagina || 1) !== mapaPdf.numeroDaPagina) return null;
  if (Math.abs((p.folha_largura || 0) - mapaPdf.largura) > 0.5 || Math.abs((p.folha_altura || 0) - mapaPdf.altura) > 0.5) return null;
  const v = { x0: Number(r.x0), y0: Number(r.y0), x1: Number(r.x1), y1: Number(r.y1) };
  return Object.values(v).every(Number.isFinite) && v.x1 - v.x0 > 10 && v.y1 - v.y0 > 10 ? v : null;
}

function acrescentarValidacaoMapaPdf(item) {
  const ul = document.getElementById('validacao-mapa-pdf');
  ul.insertAdjacentHTML('beforeend', `<li class="${item.tipo}">${escaparHtml(item.texto)}</li>`);
  ul.hidden = false;
}

async function guardarRecorteNoProjeto() {
  const p = mapaPdf.projeto;
  const g = mapaPdf.recorteGerado;
  if (!p || !g) return;
  const recorte = { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 };
  try {
    const { error } = await sb.rpc('projetos_salvar_recorte', {
      p_id: p.id, p_pagina: g.pagina, p_folha_largura: g.largura, p_folha_altura: g.altura, p_recorte: recorte,
    });
    if (error) throw error;
    Object.assign(p, { recorte, pagina: g.pagina, folha_largura: g.largura, folha_altura: g.altura });
    mostrarOpcoesDoProjeto(p.id);
    acrescentarValidacaoMapaPdf({ tipo: 'ok', texto: `Encaixe guardado no projeto "${p.titulo}": na próxima vez ele já vem no lugar.` });
  } catch (e) {
    acrescentarValidacaoMapaPdf({ tipo: 'aviso', texto: `Não deu para guardar o encaixe no projeto: ${textoDoErroDoProjeto(e)}` });
  }
}

function atualizarInfoMapaPdf() {
  const d = mapaPdf.def;
  if (!d) return;
  const g = descreverGrade();
  document.getElementById('info-mapa-pdf').textContent =
    `Obra ${mapaPdf.item.filial_id} · grade de ${d.linhas} linhas x ${d.colunas} colunas (${formatarNumero(d.linhas * d.colunas)} tiles). `
    + `Área: ${formatarNumero(d.neE - d.swE)} x ${formatarNumero(d.neN - d.swN)} m.`
    + (g ? ` ${g.orto ? 'Na resolução da ortofoto' : `Em ${g.dpi} DPI`}: ${formatarNumero(g.res * 100, 1)} cm por pixel, tiles de ${g.tileW} x ${g.tileH} px, `
      + `${formatarNumero(g.total / 1e6)} milhões de pixels no total.` : ' Escolha o PDF para ver a resolução.');
  atualizarInfoRecorte();
}

async function aoEscolherPdf() {
  const arquivo = document.getElementById('arquivo-mapa-pdf').files[0];
  erroMapaPdf('');
  mapaPdf.projeto = null;
  mapaPdf.arquivoLocal = arquivo || null;
  if (arquivo) document.getElementById('titulo-projeto-pdf').value = arquivo.name.replace(/\.pdf$/i, '').slice(0, 120);
  mostrarCamposDoProjeto();
  limparPdf();
  if (arquivo) await abrirPdf(arquivo, 1);
}

async function abrirPdf(arquivo, paginaInicial) {
  mapaPdf.abrindo = true;
  etapaMapaPdf('inicio');
  progressoMapaPdf('Abrindo o PDF…', 0);
  try {
    await carregarBibliotecasDoPdf();
    const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await arquivo.arrayBuffer()) }).promise;
    mapaPdf.pdf = pdf;
    const seletor = document.getElementById('pagina-mapa-pdf');
    seletor.innerHTML = Array.from({ length: pdf.numPages }, (_, i) => `<option value="${i + 1}">Página ${i + 1}</option>`).join('');
    const numero = Math.min(Math.max(1, paginaInicial || 1), pdf.numPages);
    seletor.value = String(numero);
    await mostrarPaginaDoPdf(numero);
  } catch (e) {
    erroMapaPdf(`Não foi possível abrir o PDF: ${e.message || e}`);
  } finally {
    mapaPdf.abrindo = false;
    progressoMapaPdf(null);
    etapaMapaPdf('inicio');
  }
}

async function mostrarPaginaDoPdf(numero) {
  const pagina = await mapaPdf.pdf.getPage(numero);
  const vp = pagina.getViewport({ scale: 1 });
  mapaPdf.pagina = pagina;
  mapaPdf.numeroDaPagina = numero;
  mapaPdf.largura = vp.width;
  mapaPdf.altura = vp.height;
  const moldura = document.getElementById('moldura-recorte-pdf');
  document.getElementById('area-recorte-pdf').hidden = false;
  const caixa = Math.min(moldura.parentElement.clientWidth || 760, 900);
  mapaPdf.escala = Math.min(caixa / vp.width, 560 / vp.height);
  await desenharFolhaDoPdf();
  mapaPdf.recorte = { x0: 0, y0: 0, x1: vp.width, y1: vp.height };
  mapaPdf.dpiDaFoto = undefined;
  desenharRecorte();
  await encaixarNoDesenho();
  const doProjeto = recorteDoProjeto();
  const salvo = recorteSalvo();
  if (doProjeto) {
    mapaPdf.recorte = doProjeto;
    mapaPdf.origemDoRecorte = 'projeto';
    desenharRecorte();
  } else if (!mapaPdf.dpiDaFoto && salvo) {
    mapaPdf.recorte = salvo;
    mapaPdf.origemDoRecorte = 'salvo';
    desenharRecorte();
  }
  desenharOrtofotoNoRecorte();
}

async function desenharFolhaDoPdf() {
  const pagina = mapaPdf.pagina;
  if (!pagina) return;
  const canvas = document.getElementById('previa-pagina-pdf');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(mapaPdf.largura * mapaPdf.escala * dpr);
  canvas.height = Math.round(mapaPdf.altura * mapaPdf.escala * dpr);
  canvas.style.width = `${Math.round(mapaPdf.largura * mapaPdf.escala)}px`;
  canvas.style.height = `${Math.round(mapaPdf.altura * mapaPdf.escala)}px`;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await pagina.render({
    canvasContext: ctx,
    viewport: pagina.getViewport({ scale: mapaPdf.escala * dpr }),
    background: 'rgba(0,0,0,0)',
    intent: 'print',
  }).promise;
  if (document.getElementById('transparente-mapa-pdf').checked) tornarBrancoTransparente(ctx, canvas.width, canvas.height);
}

function chaveDoRecorteSalvo() {
  return mapaPdf.item ? `recorte-mapa-pdf:${mapaPdf.item.filial_id}:${mapaPdf.item.nome}` : null;
}

function recorteSalvo() {
  try {
    const salvo = JSON.parse(localStorage.getItem(chaveDoRecorteSalvo()) || 'null');
    if (!salvo?.recorte || Math.abs(salvo.largura - mapaPdf.largura) > 0.5 || Math.abs(salvo.altura - mapaPdf.altura) > 0.5) return null;
    const r = salvo.recorte;
    return [r.x0, r.y0, r.x1, r.y1].every(Number.isFinite) && r.x1 - r.x0 > 10 && r.y1 - r.y0 > 10 ? { ...r } : null;
  } catch {
    return null;
  }
}

function salvarRecorte() {
  try {
    localStorage.setItem(chaveDoRecorteSalvo(), JSON.stringify({ largura: mapaPdf.largura, altura: mapaPdf.altura, recorte: mapaPdf.recorte }));
  } catch {
  }
}

function descartarOrtofotos() {
  for (const o of mapaPdf.ortofotos) limparCacheDaOrtofoto(o, true);
  mapaPdf.ortofotos = [];
  mapaPdf.versaoDaPreviaOrto++;
  const tela = document.getElementById('orto-recorte-pdf');
  tela.hidden = true;
  tela.width = 1;
  tela.height = 1;
  document.getElementById('moldura-recorte-pdf').classList.remove('com-orto');
}

async function aoEscolherOrtofotos() {
  const input = document.getElementById('ortofoto-mapa-pdf');
  const arquivos = [...input.files];
  input.value = '';
  if (!arquivos.length || !mapaPdf.def) return;
  const ehTiff = a => /\.tiff?$/i.test(a.name);
  const tiffs = arquivos.filter(ehTiff);
  const auxiliares = arquivos.filter(a => !ehTiff(a));
  if (!tiffs.length) {
    erroMapaPdf('Escolha o arquivo .tif da ortofoto (pode escolher junto o .tfw e o .prj).');
    return;
  }
  erroMapaPdf('');
  const problemas = [];
  const semExtensao = nome => nome.replace(/\.[^.]+$/, '').toLowerCase();
  for (const [i, a] of tiffs.entries()) {
    if (mapaPdf.ortofotos.some(o => o.nome === a.name && o.arquivo.size === a.size)) continue;
    progressoMapaPdf(`Lendo a ortofoto ${a.name}…`, i / tiffs.length);
    try {
      const doMesmoNome = re => auxiliares.find(x => semExtensao(x.name) === semExtensao(a.name) && re.test(x.name));
      const o = await abrirOrtofoto(a, { mundo: doMesmoNome(/\.(tfw|tifw|tiffw|wld)$/i), prj: doMesmoNome(/\.prj$/i) }, mapaPdf.def);
      mapaPdf.ortofotos.push(o);
    } catch (e) {
      problemas.push(`${a.name}: ${e.message || e}.`);
    }
  }
  progressoMapaPdf(null);
  mapaPdf.ortofotos.sort((p, q) => p.areaNaGrade - q.areaNaGrade);
  if (problemas.length) erroMapaPdf(`Ortofoto não usada. ${problemas.join(' ')}`);
  aoMudarOrtofotos();
}

function aoMudarOrtofotos() {
  mostrarListaDeOrtofotos();
  oferecerResolucoes();
  atualizarInfoMapaPdf();
  desenharOrtofotoNoRecorte();
  etapaMapaPdf('inicio');
}

function mostrarListaDeOrtofotos() {
  const ul = document.getElementById('lista-ortofotos-pdf');
  const lista = mapaPdf.ortofotos;
  ul.hidden = !lista.length;
  const itens = lista.map((o, i) => `<li>
      <div class="orto-texto"><b>${escaparHtml(o.nome)}</b><span>${formatarNumero(o.res * 100, 1)} cm por pixel · ${formatarNumero(Math.max(1, Math.round(o.cobertura * 100)))}% da área do mapa · ${formatarNumero(o.arquivo.size / 1048576)} MB${o.semSistema ? ' · sem o sistema de coordenadas no arquivo: conferido só pela posição' : ''}</span></div>
      <div class="orto-acoes">
        <button type="button" class="botao-editar-registro" data-orto-subir="${i}" data-fixo="${i === 0 ? 1 : 0}" title="Passar para cima" aria-label="Passar ${escaparHtml(o.nome)} para cima">↑</button>
        <button type="button" class="botao-editar-registro" data-orto-descer="${i}" data-fixo="${i === lista.length - 1 ? 1 : 0}" title="Passar para baixo" aria-label="Passar ${escaparHtml(o.nome)} para baixo">↓</button>
        <button type="button" class="botao-editar-registro" data-orto-tirar="${i}" aria-label="Tirar ${escaparHtml(o.nome)}">Tirar</button>
      </div>
    </li>`);
  if (lista.length > 1) itens.push('<li class="orto-dica">Onde as ortofotos se sobrepõem, a primeira da lista fica por cima.</li>');
  if (lista.length && mapaPdf.dpiDaFoto) {
    itens.push('<li class="orto-dica aviso">Este PDF também tem uma foto dentro, que fica por cima da ortofoto escolhida. Para usar só a ortofoto, exporte o PDF sem a foto.</li>');
  }
  ul.innerHTML = itens.join('');
}

function aoClicarNaListaDeOrtofotos(e) {
  const b = e.target.closest('button');
  if (!b || b.disabled || mapaPdf.gerando) return;
  const lista = mapaPdf.ortofotos;
  const trocar = (i, j) => { [lista[i], lista[j]] = [lista[j], lista[i]]; };
  if (b.dataset.ortoSubir) trocar(Number(b.dataset.ortoSubir), Number(b.dataset.ortoSubir) - 1);
  else if (b.dataset.ortoDescer) trocar(Number(b.dataset.ortoDescer), Number(b.dataset.ortoDescer) + 1);
  else if (b.dataset.ortoTirar) {
    const [tirada] = lista.splice(Number(b.dataset.ortoTirar), 1);
    if (tirada) limparCacheDaOrtofoto(tirada, true);
  } else return;
  aoMudarOrtofotos();
}

async function desenharOrtofotoNoRecorte() {
  const tela = document.getElementById('orto-recorte-pdf');
  const moldura = document.getElementById('moldura-recorte-pdf');
  const d = mapaPdf.def;
  const versao = ++mapaPdf.versaoDaPreviaOrto;
  if (!d || !mapaPdf.ortofotos.length || !mapaPdf.pagina) {
    tela.hidden = true;
    moldura.classList.remove('com-orto');
    return;
  }
  const lado = Math.round(Math.min(1400, 560 * Math.min(window.devicePixelRatio || 1, 2)));
  const proporcao = (d.neE - d.swE) / (d.neN - d.swN);
  const largura = Math.max(1, Math.round(proporcao >= 1 ? lado : lado * proporcao));
  const altura = Math.max(1, Math.round(proporcao >= 1 ? lado / proporcao : lado));
  const rascunho = document.createElement('canvas');
  rascunho.width = largura;
  rascunho.height = altura;
  try {
    await desenharOrtofotos(rascunho.getContext('2d'), mapaPdf.ortofotos, largura, altura, d.swE, d.neN, d.neE, d.swN);
  } catch (e) {
    if (versao === mapaPdf.versaoDaPreviaOrto) erroMapaPdf(`Não foi possível ler a ortofoto: ${e.message || e}`);
    return;
  }
  if (versao !== mapaPdf.versaoDaPreviaOrto) return;
  tela.width = largura;
  tela.height = altura;
  tela.getContext('2d').drawImage(rascunho, 0, 0);
  tela.hidden = false;
  moldura.classList.add('com-orto');
  desenharRecorte();
}

function multiplicarMatrizes(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

async function areaDoDesenho(pagina, viewport) {
  const OPS = window.pdfjsLib.OPS;
  const lista = await pagina.getOperatorList({ intent: 'print' });
  const imagens = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat]);
  const recortes = new Set([OPS.clip, OPS.eoClip]);
  let ctm = [1, 0, 0, 1, 0, 0];
  const pilha = [];
  const area = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  let foto = { pixels: 0, dpi: 0 };
  const incluir = (x, y) => {
    const ux = ctm[0] * x + ctm[2] * y + ctm[4];
    const uy = ctm[1] * x + ctm[3] * y + ctm[5];
    const [vx, vy] = viewport.convertToViewportPoint(ux, uy);
    area.x0 = Math.min(area.x0, vx);
    area.y0 = Math.min(area.y0, vy);
    area.x1 = Math.max(area.x1, vx);
    area.y1 = Math.max(area.y1, vy);
  };
  const { fnArray: ops, argsArray: args } = lista;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op === OPS.save) pilha.push(ctm);
    else if (op === OPS.restore) ctm = pilha.pop() || ctm;
    else if (op === OPS.transform) ctm = multiplicarMatrizes(ctm, args[i]);
    else if (op === OPS.paintFormXObjectBegin) {
      pilha.push(ctm);
      if (args[i][0]) ctm = multiplicarMatrizes(ctm, args[i][0]);
    } else if (op === OPS.paintFormXObjectEnd) ctm = pilha.pop() || ctm;
    else if (op === OPS.constructPath) {
      const minMax = args[i][2];
      if (!minMax || recortes.has(ops[i + 1])) continue;
      const [xMin, xMax, yMin, yMax] = minMax;
      if (![xMin, xMax, yMin, yMax].every(Number.isFinite)) continue;
      incluir(xMin, yMin);
      incluir(xMax, yMin);
      incluir(xMin, yMax);
      incluir(xMax, yMax);
    } else if (imagens.has(op)) {
      const a = args[i];
      const larguraPx = Number(a?.[1]) || Number(a?.[0]?.width) || 0;
      const alturaPx = Number(a?.[2]) || Number(a?.[0]?.height) || 0;
      const larguraPt = Math.hypot(ctm[0], ctm[1]) * viewport.scale;
      if (larguraPx * alturaPx > foto.pixels && larguraPt > 0) {
        foto = { pixels: larguraPx * alturaPx, dpi: larguraPx / larguraPt * 72 };
      }
      incluir(0, 0);
      incluir(1, 0);
      incluir(0, 1);
      incluir(1, 1);
    }
  }
  const largura = viewport.width, altura = viewport.height;
  const r = {
    x0: Math.max(0, area.x0), y0: Math.max(0, area.y0),
    x1: Math.min(largura, area.x1), y1: Math.min(altura, area.y1),
  };
  return {
    area: r.x1 - r.x0 > 10 && r.y1 - r.y0 > 10 ? r : null,
    dpiDaFoto: foto.pixels > 1e6 ? Math.min(2400, Math.round(foto.dpi / 10) * 10) : null,
  };
}

function oferecerResolucoes() {
  const select = document.getElementById('qualidade-mapa-pdf');
  const dpiDaFoto = mapaPdf.dpiDaFoto || null;
  const resDaOrtofoto = resolucaoDasOrtofotos();
  const opcoes = [];
  if (resDaOrtofoto) opcoes.push(['orto', `Resolução da ortofoto · ${formatarNumero(resDaOrtofoto * 100, 1)} cm por pixel`]);
  if (dpiDaFoto && ![1000, 600, 300].includes(dpiDaFoto)) {
    opcoes.push([dpiDaFoto, `${dpiDaFoto} DPI · resolução original do PDF`]);
  }
  opcoes.push([1000, dpiDaFoto === 1000 ? '1000 DPI · resolução original do PDF' : '1000 DPI']);
  opcoes.push([600, '600 DPI'], [300, '300 DPI']);
  select.innerHTML = opcoes.map(([v, r]) => `<option value="${v}">${escaparHtml(r)}</option>`).join('');
  select.value = String(opcoes[0][0]);
}

async function encaixarNoDesenho() {
  if (!mapaPdf.pagina) return;
  const botao = document.getElementById('encaixar-recorte-pdf');
  botao.disabled = true;
  try {
    const { area, dpiDaFoto } = await areaDoDesenho(mapaPdf.pagina, mapaPdf.pagina.getViewport({ scale: 1 }));
    if (mapaPdf.dpiDaFoto === undefined) {
      mapaPdf.dpiDaFoto = dpiDaFoto;
      oferecerResolucoes();
      mostrarListaDeOrtofotos();
    }
    if (area) {
      mapaPdf.recorte = area;
      mapaPdf.origemDoRecorte = dpiDaFoto ? 'foto' : 'linhas';
      desenharRecorte();
    } else {
      erroMapaPdf('Não encontrei o desenho nesta página. Ajuste o retângulo à mão.');
    }
  } catch (e) {
    erroMapaPdf(`Não foi possível encontrar o desenho: ${e.message || e}. Ajuste o retângulo à mão.`);
  } finally {
    botao.disabled = false;
  }
}

function desenharRecorte() {
  const r = mapaPdf.recorte;
  const el = document.getElementById('retangulo-recorte');
  const e = mapaPdf.escala;
  el.style.left = `${r.x0 * e}px`;
  el.style.top = `${r.y0 * e}px`;
  el.style.width = `${(r.x1 - r.x0) * e}px`;
  el.style.height = `${(r.y1 - r.y0) * e}px`;
  const orto = document.getElementById('orto-recorte-pdf');
  orto.style.left = el.style.left;
  orto.style.top = el.style.top;
  orto.style.width = el.style.width;
  orto.style.height = el.style.height;
  document.getElementById('ultimo-recorte-pdf').hidden = !(recorteDoProjeto() || recorteSalvo());
  atualizarInfoMapaPdf();
}

function atualizarInfoRecorte() {
  const r = mapaPdf.recorte;
  const d = mapaPdf.def;
  const info = document.getElementById('info-recorte');
  if (!r || !d) { info.textContent = ''; return; }
  const doRecorte = (r.x1 - r.x0) / (r.y1 - r.y0);
  const daArea = (d.neE - d.swE) / (d.neN - d.swN);
  const diferenca = Math.abs(doRecorte / daArea - 1) * 100;
  const origem = {
    projeto: ' Encaixe guardado com este projeto na última geração.',
    salvo: ' Sem foto no PDF: usei o encaixe da última geração deste mapa (mesmo tamanho de folha).',
    linhas: ' Sem foto no PDF: o retângulo foi encaixado nas linhas do desenho, que podem não chegar à borda do mapa. Confira com a ortofoto por trás ou deixe no desenho um retângulo nos limites do mapa.',
  }[mapaPdf.origemDoRecorte] || '';
  info.classList.toggle('aviso', diferenca > 2 || mapaPdf.origemDoRecorte === 'linhas');
  info.textContent = (diferenca > 2
    ? `Atenção: a proporção do retângulo difere ${formatarNumero(diferenca, 1)}% da área configurada. O desenho vai ficar esticado. Ajuste os cantos para cobrir exatamente a área do mapa.`
    : `Proporção do retângulo confere com a área configurada (diferença de ${formatarNumero(diferenca, 1)}%).`) + origem;
}

function iniciarArrasteDoRecorte(evento) {
  if (!mapaPdf.recorte || mapaPdf.gerando) return;
  const alca = evento.target.dataset.alca || 'mover';
  const inicio = { x: evento.clientX, y: evento.clientY, ...mapaPdf.recorte };
  const e = mapaPdf.escala;
  const minimo = 10;
  evento.preventDefault();
  evento.target.setPointerCapture?.(evento.pointerId);
  const mover = (m) => {
    const dx = (m.clientX - inicio.x) / e;
    const dy = (m.clientY - inicio.y) / e;
    const r = { x0: inicio.x0, y0: inicio.y0, x1: inicio.x1, y1: inicio.y1 };
    if (alca === 'mover') {
      const w = r.x1 - r.x0, h = r.y1 - r.y0;
      r.x0 = Math.min(Math.max(0, inicio.x0 + dx), mapaPdf.largura - w);
      r.y0 = Math.min(Math.max(0, inicio.y0 + dy), mapaPdf.altura - h);
      r.x1 = r.x0 + w;
      r.y1 = r.y0 + h;
    } else {
      if (alca.includes('w')) r.x0 = Math.min(Math.max(0, inicio.x0 + dx), r.x1 - minimo);
      if (alca.includes('e')) r.x1 = Math.max(Math.min(mapaPdf.largura, inicio.x1 + dx), r.x0 + minimo);
      if (alca.includes('n')) r.y0 = Math.min(Math.max(0, inicio.y0 + dy), r.y1 - minimo);
      if (alca.includes('s')) r.y1 = Math.max(Math.min(mapaPdf.altura, inicio.y1 + dy), r.y0 + minimo);
    }
    mapaPdf.recorte = r;
    mapaPdf.origemDoRecorte = 'manual';
    desenharRecorte();
  };
  const soltar = () => {
    window.removeEventListener('pointermove', mover);
    window.removeEventListener('pointerup', soltar);
  };
  window.addEventListener('pointermove', mover);
  window.addEventListener('pointerup', soltar);
}

function blobDoCanvas(canvas, tipo, qualidade) {
  return new Promise((resolver, rejeitar) => {
    canvas.toBlob(b => (b ? resolver(b) : rejeitar(new Error('não foi possível gerar a imagem'))), tipo, qualidade);
  });
}

function tornarBrancoTransparente(ctx, largura, altura) {
  const imagem = ctx.getImageData(0, 0, largura, altura);
  const px = imagem.data;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i] > 240 && px[i + 1] > 240 && px[i + 2] > 240) px[i + 3] = 0;
  }
  ctx.putImageData(imagem, 0, 0);
}

function canvasAguenta(largura, altura) {
  try {
    const c = document.createElement('canvas');
    c.width = largura;
    c.height = altura;
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    ctx.fillStyle = '#123456';
    ctx.fillRect(largura - 1, altura - 1, 1, 1);
    const ok = ctx.getImageData(largura - 1, altura - 1, 1, 1).data[2] === 0x56;
    c.width = 1;
    c.height = 1;
    return ok;
  } catch {
    return false;
  }
}

function nomeDoTile(linha, coluna) {
  return `${String(linha).padStart(2, '0')}_${coluna}.webp`;
}

async function gerarTilesDoPdf() {
  const d = mapaPdf.def;
  const r = mapaPdf.recorte;
  const pagina = mapaPdf.pagina;
  if (!d || !r || !pagina) return;
  const g = descreverGrade();
  if (!g) return;
  const transparente = document.getElementById('transparente-mapa-pdf').checked;
  const porLinha = (r.y1 - r.y0) / d.linhas;
  const porColuna = (r.x1 - r.x0) / d.colunas;
  const sx = g.tileW / porColuna;
  const sy = g.tileH / porLinha;
  const colunasPorBloco = Math.max(1, Math.min(d.colunas, Math.floor(LADO_MAXIMO_DO_BLOCO / g.tileW)));
  const larguraDoBloco = colunasPorBloco * g.tileW;
  let linhasPorBloco = Math.max(1, Math.min(d.linhas,
    Math.floor(LADO_MAXIMO_DO_BLOCO / g.tileH),
    Math.floor((mapaPdf.dpiDaFoto ? AREA_MAXIMA_DO_BLOCO : AREA_MAXIMA_DO_BLOCO_SEM_FOTO) / (larguraDoBloco * g.tileH))));
  while (linhasPorBloco > 1 && !canvasAguenta(larguraDoBloco, linhasPorBloco * g.tileH)) {
    linhasPorBloco = Math.max(1, Math.floor(linhasPorBloco / 2));
  }
  const blocos = [];
  for (let l0 = 0; l0 < d.linhas; l0 += linhasPorBloco) {
    for (let c0 = 0; c0 < d.colunas; c0 += colunasPorBloco) {
      blocos.push({ l0, c0, nl: Math.min(linhasPorBloco, d.linhas - l0), nc: Math.min(colunasPorBloco, d.colunas - c0) });
    }
  }

  const visao = document.createElement('canvas');
  const escalaVisao = Math.min(1, LARGURA_DA_VISAO / (g.tileW * d.colunas));
  visao.width = Math.max(1, Math.round(g.tileW * d.colunas * escalaVisao));
  visao.height = Math.max(1, Math.round(g.tileH * d.linhas * escalaVisao));
  const ctxVisao = visao.getContext('2d');
  const bloco = document.createElement('canvas');
  const ctxBloco = bloco.getContext('2d', { willReadFrequently: true });
  const tile = document.createElement('canvas');
  tile.width = g.tileW;
  tile.height = g.tileH;
  const ctxTile = tile.getContext('2d');
  const arquivos = {};
  const viewport = pagina.getViewport({ scale: 1 });
  const total = d.linhas * d.colunas;
  const ortofotos = mapaPdf.ortofotos.slice();
  const dE = (d.neE - d.swE) / d.colunas;
  const dN = (d.neN - d.swN) / d.linhas;
  const bordaDaVisao = (i, lado) => Math.round(i * lado * escalaVisao);
  let feitos = 0;

  mapaPdf.gerando = true;
  mapaPdf.cancelado = false;
  etapaMapaPdf('gerando');
  erroMapaPdf('');
  validacaoMapaPdf([]);
  const inicioEm = performance.now();
  try {
    const quanto = () => {
      const passado = (performance.now() - inicioEm) / 1000;
      const restante = feitos ? Math.round(passado / feitos * (total - feitos)) : 0;
      return restante > 5 ? ` · cerca de ${restante >= 90 ? `${Math.round(restante / 60)} min` : `${restante} s`} restantes` : '';
    };
    for (const [indice, b] of blocos.entries()) {
      if (mapaPdf.cancelado) throw new Error('geração interrompida');
      progressoMapaPdf(`Desenhando o PDF: parte ${indice + 1} de ${blocos.length}${quanto()}`, feitos / total);
      bloco.width = b.nc * g.tileW;
      bloco.height = b.nl * g.tileH;
      ctxBloco.clearRect(0, 0, bloco.width, bloco.height);
      const x0 = r.x0 + b.c0 * porColuna;
      const y0 = r.y0 + b.l0 * porLinha;
      await pagina.render({
        canvasContext: ctxBloco,
        viewport,
        transform: [sx, 0, 0, sy, -x0 * sx, -y0 * sy],
        background: 'rgba(0,0,0,0)',
        intent: 'print',
      }).promise;
      if (transparente) tornarBrancoTransparente(ctxBloco, bloco.width, bloco.height);
      for (let l = 0; l < b.nl; l++) {
        for (let c = 0; c < b.nc; c++) {
          if (mapaPdf.cancelado) throw new Error('geração interrompida');
          const linha = b.l0 + l, coluna = b.c0 + c;
          ctxTile.clearRect(0, 0, g.tileW, g.tileH);
          if (ortofotos.length) {
            await desenharOrtofotos(ctxTile, ortofotos, g.tileW, g.tileH,
              d.swE + coluna * dE, d.neN - linha * dN, d.swE + (coluna + 1) * dE, d.neN - (linha + 1) * dN);
          }
          ctxTile.drawImage(bloco, c * g.tileW, l * g.tileH, g.tileW, g.tileH, 0, 0, g.tileW, g.tileH);
          const vx = bordaDaVisao(coluna, g.tileW), vy = bordaDaVisao(linha, g.tileH);
          ctxVisao.drawImage(tile, vx, vy, bordaDaVisao(coluna + 1, g.tileW) - vx, bordaDaVisao(linha + 1, g.tileH) - vy);
          const blob = await blobDoCanvas(tile, 'image/webp', 0.92);
          if (blob.type !== 'image/webp') throw new Error('este navegador não gera .webp; use o Chrome ou o Edge');
          arquivos[nomeDoTile(linha, coluna)] = new Uint8Array(await blob.arrayBuffer());
          feitos++;
          if (feitos % 20 === 0) {
            progressoMapaPdf(`${ortofotos.length ? 'Juntando com a ortofoto' : 'Recortando'}: ${formatarNumero(feitos)} de ${formatarNumero(total)} tiles${quanto()}`, feitos / total);
          }
        }
      }
    }
    bloco.width = 1;
    bloco.height = 1;
    const megas = Object.values(arquivos).reduce((s, a) => s + a.length, 0) / 1048576;
    Object.assign(mapaPdf, { tiles: arquivos, visao, montandoZip: null });
    validacaoMapaPdf([
      { tipo: 'ok', texto: `${formatarNumero(total)} tiles de ${g.tileW} x ${g.tileH} px gerados em ${duracaoMapaPdf((performance.now() - inicioEm) / 1000)}.` },
      { tipo: 'ok', texto: `Tamanho: ${formatarNumero(megas, 1)} MB. O .zip só é montado na hora de publicar ou baixar.` },
    ]);
    mapaPdf.recorteGerado = { ...r, pagina: mapaPdf.numeroDaPagina, largura: mapaPdf.largura, altura: mapaPdf.altura };
    salvarRecorte();
    progressoMapaPdf(null);
    etapaMapaPdf('gerado');
    mostrarPreviaNoSatelite();
    guardarRecorteNoProjeto();
  } catch (e) {
    progressoMapaPdf(null);
    erroMapaPdf(mapaPdf.cancelado ? 'Geração interrompida. Ajuste e gere de novo quando quiser.' : `Não foi possível gerar: ${e.message || e}`);
    descartarTilesDoPdf();
    etapaMapaPdf('inicio');
  } finally {
    mapaPdf.gerando = false;
    for (const o of ortofotos) limparCacheDaOrtofoto(o, true);
  }
}

function duracaoMapaPdf(segundos) {
  const s = Math.max(1, Math.round(segundos));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

function descartarTilesDoPdf() {
  mapaPdf.camada?.remove();
  mapaPdf.camada = null;
  Object.assign(mapaPdf, { tiles: null, visao: null, montandoZip: null });
}

function cantosDaGrade(d) {
  const dE = (d.neE - d.swE) / d.colunas;
  const dN = (d.neN - d.swN) / d.linhas;
  const cantos = [];
  for (let l = 0; l <= d.linhas; l++) {
    for (let c = 0; c <= d.colunas; c++) {
      const p = utmParaLatLng(d.swE + c * dE, d.neN - l * dN, d.fuso, d.sul);
      cantos.push(L.latLng(p.lat, p.lng));
    }
  }
  return cantos;
}

function desenharNoQuadrilatero(ctx, img, sx, sy, sw, sh, t, dir, baixo, escala) {
  const ux = dir.x - t.x;
  const uy = dir.y - t.y;
  const vx = baixo.x - t.x;
  const vy = baixo.y - t.y;
  const sobraX = 1.5 / Math.max(1, Math.hypot(ux, uy) * escala);
  const sobraY = 1.5 / Math.max(1, Math.hypot(vx, vy) * escala);
  ctx.setTransform(escala * ux, escala * uy, escala * vx, escala * vy, escala * t.x, escala * t.y);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 1 + sobraX, 1 + sobraY);
}

const LINHAS_POR_FAIXA_DA_VISAO = 4;
const TILES_NA_TELA_NO_MAXIMO = 80;
const TILES_DECODIFICADOS_NO_MAXIMO = 100;

const CamadaDaPrevia = L.Layer.extend({
  initialize(def, tiles, visao) {
    this._def = def;
    this._tiles = tiles;
    this._visao = visao;
    this._cantos = cantosDaGrade(def);
    this._prontos = new Map();
    this._pedidos = new Set();
    this._agendado = null;
  },
  limites() {
    return L.latLngBounds(this._cantos);
  },
  onAdd(mapa) {
    this._canvas = L.DomUtil.create('canvas', 'leaflet-zoom-hide camada-previa-pdf');
    this._canvas.style.opacity = '0.85';
    this._canvas.style.pointerEvents = 'none';
    mapa.getPanes().overlayPane.appendChild(this._canvas);
    mapa.on('moveend zoomend resize viewreset', this._desenhar, this);
    mapa.on('move', this._agendar, this);
    this._desenhar();
  },
  onRemove(mapa) {
    mapa.off('moveend zoomend resize viewreset', this._desenhar, this);
    mapa.off('move', this._agendar, this);
    clearTimeout(this._agendado);
    this._canvas.remove();
    this._canvas = null;
    for (const bitmap of this._prontos.values()) bitmap.close?.();
    this._prontos.clear();
    this._pedidos.clear();
  },
  _agendar() {
    if (this._agendado) return;
    this._agendado = setTimeout(() => {
      this._agendado = null;
      this._desenhar();
    }, 60);
  },
  _canto(pontos, l, c) {
    return pontos[l * (this._def.colunas + 1) + c];
  },
  _decodificar(nome) {
    if (this._pedidos.has(nome) || !this._tiles[nome]) return;
    this._pedidos.add(nome);
    createImageBitmap(new Blob([this._tiles[nome]], { type: 'image/webp' })).then((bitmap) => {
      if (!this._canvas || !this._pedidos.has(nome)) {
        bitmap.close?.();
        return;
      }
      this._pedidos.delete(nome);
      this._prontos.set(nome, bitmap);
      this._agendar();
    }).catch(() => this._pedidos.delete(nome));
  },
  _liberarSobras(naTela) {
    for (const [nome, bitmap] of this._prontos) {
      if (this._prontos.size <= TILES_DECODIFICADOS_NO_MAXIMO) break;
      if (naTela.has(nome)) continue;
      bitmap.close?.();
      this._prontos.delete(nome);
    }
  },
  _desenhar() {
    const mapa = this._map;
    if (!mapa || !this._canvas) return;
    const d = this._def;
    const tamanho = mapa.getSize();
    const escala = window.devicePixelRatio || 1;
    const canvas = this._canvas;
    L.DomUtil.setPosition(canvas, mapa.containerPointToLayerPoint([0, 0]));
    canvas.style.width = `${tamanho.x}px`;
    canvas.style.height = `${tamanho.y}px`;
    canvas.width = Math.max(1, Math.round(tamanho.x * escala));
    canvas.height = Math.max(1, Math.round(tamanho.y * escala));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const pontos = this._cantos.map(p => mapa.latLngToContainerPoint(p));

    const visao = this._visao;
    const alturaDaLinha = visao.height / d.linhas;
    for (let l = 0; l < d.linhas; l += LINHAS_POR_FAIXA_DA_VISAO) {
      const l1 = Math.min(d.linhas, l + LINHAS_POR_FAIXA_DA_VISAO);
      desenharNoQuadrilatero(ctx, visao, 0, l * alturaDaLinha, visao.width, (l1 - l) * alturaDaLinha,
        this._canto(pontos, l, 0), this._canto(pontos, l, d.colunas), this._canto(pontos, l1, 0), escala);
    }

    const t = this._canto(pontos, 0, 0);
    const larguraDoTileNaTela = Math.hypot(this._canto(pontos, 0, 1).x - t.x, this._canto(pontos, 0, 1).y - t.y) * escala;
    const naTela = new Set();
    if (larguraDoTileNaTela > 2 * visao.width / d.colunas) {
      const visiveis = [];
      for (let l = 0; l < d.linhas && visiveis.length <= TILES_NA_TELA_NO_MAXIMO; l++) {
        for (let c = 0; c < d.colunas; c++) {
          const q = [this._canto(pontos, l, c), this._canto(pontos, l, c + 1), this._canto(pontos, l + 1, c), this._canto(pontos, l + 1, c + 1)];
          if (Math.max(...q.map(p => p.x)) < 0 || Math.min(...q.map(p => p.x)) > tamanho.x
            || Math.max(...q.map(p => p.y)) < 0 || Math.min(...q.map(p => p.y)) > tamanho.y) continue;
          visiveis.push({ l, c, nome: nomeDoTile(l, c) });
        }
      }
      if (visiveis.length <= TILES_NA_TELA_NO_MAXIMO) {
        for (const v of visiveis) {
          naTela.add(v.nome);
          const bitmap = this._prontos.get(v.nome);
          if (!bitmap) {
            this._decodificar(v.nome);
            continue;
          }
          this._prontos.delete(v.nome);
          this._prontos.set(v.nome, bitmap);
          desenharNoQuadrilatero(ctx, bitmap, 0, 0, bitmap.width, bitmap.height,
            this._canto(pontos, v.l, v.c), this._canto(pontos, v.l, v.c + 1), this._canto(pontos, v.l + 1, v.c), escala);
        }
      }
    }
    for (const nome of this._pedidos) {
      if (!naTela.has(nome)) this._pedidos.delete(nome);
    }
    this._liberarSobras(naTela);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  },
});

function mostrarPreviaNoSatelite() {
  if (!mapaPdf.mapa) {
    mapaPdf.mapa = L.map('mapa-previa-pdf', { maxZoom: 22 });
    L.tileLayer(SATELITE_PREVIA, { maxZoom: 22, maxNativeZoom: 18, attribution: 'Imagem de satélite: Esri World Imagery' }).addTo(mapaPdf.mapa);
  }
  mapaPdf.camada?.remove();
  mapaPdf.camada = new CamadaDaPrevia(mapaPdf.def, mapaPdf.tiles, mapaPdf.visao).addTo(mapaPdf.mapa);
  const limites = mapaPdf.camada.limites();
  setTimeout(() => {
    mapaPdf.mapa.invalidateSize();
    mapaPdf.mapa.fitBounds(limites, { padding: [20, 20] });
  }, 50);
}

async function montarZipDoPdf() {
  progressoMapaPdf('Montando o .zip…', 1);
  await new Promise(res => setTimeout(res, 30));
  const bytes = window.fflate.zipSync(mapaPdf.tiles, { level: 0 });
  const zip = new File([bytes], `${semAcento(mapaPdf.def.nome).replace(/[^A-Za-z0-9_.-]+/g, '_')}.zip`, { type: 'application/zip' });
  const conferido = await validarZip(zip, mapaPdf.item);
  progressoMapaPdf(null);
  validacaoMapaPdf(conferido.avisos);
  if (!conferido.ok) throw new Error('o .zip montado não passou na conferência');
  return zip;
}

function zipDoPdf() {
  if (!mapaPdf.tiles) return Promise.reject(new Error('gere os tiles de novo'));
  if (!mapaPdf.montandoZip) {
    mapaPdf.montandoZip = montarZipDoPdf().catch((e) => {
      mapaPdf.montandoZip = null;
      throw e;
    });
  }
  return mapaPdf.montandoZip;
}

function travarBotoesMapaPdf(travar) {
  for (const id of ['publicar-mapa-pdf', 'baixar-mapa-pdf', 'refazer-mapa-pdf', 'cancelar-mapa-pdf']) {
    document.getElementById(id).disabled = travar;
  }
}

async function baixarZipDoPdf() {
  if (!mapaPdf.tiles || enviandoDados) return;
  travarBotoesMapaPdf(true);
  erroMapaPdf('');
  try {
    const zip = await zipDoPdf();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(zip);
    a.download = zip.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch (e) {
    progressoMapaPdf(null);
    erroMapaPdf(`Não foi possível montar o .zip: ${e.message || e}`);
  } finally {
    travarBotoesMapaPdf(false);
  }
}

async function publicarZipDoPdf() {
  if (!mapaPdf.tiles || enviandoDados) return;
  const item = mapaPdf.item;
  travarBotoesMapaPdf(true);
  enviandoDados = true;
  erroMapaPdf('');
  try {
    const zip = await zipDoPdf();
    const versao = await enviarArquivoDaObra(item, zip, (f) => {
      progressoMapaPdf(f < 1 ? `Enviando o .zip… ${Math.round(f * 100)}%` : 'Subindo a versão…', f);
    });
    progressoMapaPdf(null);
    document.getElementById('dialogo-mapa-pdf').close();
    avisarDados(`${item.rotulo} da obra ${item.filial_id} gerado e publicado na versão ${versao}.`);
    await carregarDados();
  } catch (e) {
    progressoMapaPdf(null);
    erroMapaPdf(textoDoErroDados(e));
  } finally {
    enviandoDados = false;
    travarBotoesMapaPdf(false);
  }
}

function fecharMapaPdf() {
  if (mapaPdf.gerando) {
    mapaPdf.cancelado = true;
    return;
  }
  if (enviandoDados) return;
  document.getElementById('dialogo-mapa-pdf').close();
}

document.getElementById('arquivo-mapa-pdf').addEventListener('change', aoEscolherPdf);
document.getElementById('pagina-mapa-pdf').addEventListener('change', async (e) => {
  try {
    await mostrarPaginaDoPdf(Number(e.target.value));
  } catch (err) {
    erroMapaPdf(`Não foi possível mostrar a página: ${err.message || err}`);
  }
});
document.getElementById('qualidade-mapa-pdf').addEventListener('change', atualizarInfoMapaPdf);
document.getElementById('retangulo-recorte').addEventListener('pointerdown', iniciarArrasteDoRecorte);
document.getElementById('encaixar-recorte-pdf').addEventListener('click', encaixarNoDesenho);
document.getElementById('folha-recorte-pdf').addEventListener('click', () => {
  if (!mapaPdf.pagina) return;
  mapaPdf.recorte = { x0: 0, y0: 0, x1: mapaPdf.largura, y1: mapaPdf.altura };
  mapaPdf.origemDoRecorte = 'manual';
  desenharRecorte();
});
document.getElementById('ultimo-recorte-pdf').addEventListener('click', () => {
  const doProjeto = recorteDoProjeto();
  const salvo = doProjeto || recorteSalvo();
  if (!salvo || !mapaPdf.pagina) return;
  mapaPdf.recorte = salvo;
  mapaPdf.origemDoRecorte = doProjeto ? 'projeto' : 'salvo';
  desenharRecorte();
});
document.getElementById('projeto-mapa-pdf').addEventListener('change', aoEscolherProjeto);
document.getElementById('salvar-projeto-pdf').addEventListener('click', guardarProjeto);
document.getElementById('apagar-projeto-pdf').addEventListener('click', apagarProjeto);
document.getElementById('titulo-projeto-pdf').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    guardarProjeto();
  }
});
document.getElementById('ortofoto-mapa-pdf').addEventListener('change', aoEscolherOrtofotos);
document.getElementById('lista-ortofotos-pdf').addEventListener('click', aoClicarNaListaDeOrtofotos);
document.getElementById('transparente-mapa-pdf').addEventListener('change', async () => {
  try {
    await desenharFolhaDoPdf();
  } catch (err) {
    erroMapaPdf(`Não foi possível mostrar a página: ${err.message || err}`);
  }
});
document.getElementById('gerar-mapa-pdf').addEventListener('click', gerarTilesDoPdf);
document.getElementById('publicar-mapa-pdf').addEventListener('click', publicarZipDoPdf);
document.getElementById('baixar-mapa-pdf').addEventListener('click', baixarZipDoPdf);
document.getElementById('refazer-mapa-pdf').addEventListener('click', () => {
  descartarTilesDoPdf();
  validacaoMapaPdf([]);
  etapaMapaPdf('inicio');
});
document.getElementById('cancelar-mapa-pdf').addEventListener('click', fecharMapaPdf);
document.getElementById('dialogo-mapa-pdf').addEventListener('close', () => {
  descartarTilesDoPdf();
  descartarOrtofotos();
  mapaPdf.pdf?.destroy?.();
  Object.assign(mapaPdf, { pdf: null, pagina: null, arquivoLocal: null, projeto: null });
});
document.getElementById('dialogo-mapa-pdf').addEventListener('cancel', (e) => {
  if (mapaPdf.gerando || enviandoDados) e.preventDefault();
});
