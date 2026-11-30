const TAMANHO_PAGINA = 1000;
const CONSULTAS_SIMULTANEAS = 3;
const FOTOS_POR_CONSULTA = 200;
const COLUNAS_DO_INDICE_DE_FOTOS = 'id, dispositivo_id, registro_id_local, criado_em';

let matriculasEncarregadosPainel = null;

let cargaAtual = 0;

function ehEncarregadoDoPainel(r) {
  return !matriculasEncarregadosPainel
    || matriculasEncarregadosPainel.has(String(r.usuario_matricula || '').trim());
}

async function buscarPagina(montarConsulta, de) {
  const { data, error } = await montarConsulta().range(de, de + TAMANHO_PAGINA - 1);
  if (error) throw error;
  return data || [];
}

async function buscarTodasAsLinhas(montarConsulta, { continuar } = {}) {
  const linhas = [];
  const vistos = new Set();
  let de = 0;
  let simultaneas = 1;
  for (;;) {
    const inicio = de;
    const paginas = await Promise.all(Array.from({ length: simultaneas },
      (_, i) => buscarPagina(montarConsulta, inicio + i * TAMANHO_PAGINA)));
    for (const linha of paginas.flat()) {
      if (linha.id != null) {
        if (vistos.has(linha.id)) continue;
        vistos.add(linha.id);
      }
      linhas.push(linha);
    }
    if (paginas.at(-1).length < TAMANHO_PAGINA) return linhas;
    if (continuar && !continuar()) return linhas;
    de += simultaneas * TAMANHO_PAGINA;
    simultaneas = CONSULTAS_SIMULTANEAS;
  }
}

function fotoDisponivel(foto) {
  return !!foto.caminho_storage && foto.excluida !== true;
}

async function completarFotos(fotos, { aoAvancar, continuar } = {}) {
  const faltam = fotos.filter(f => !f.completa);
  const porVez = FOTOS_POR_CONSULTA * CONSULTAS_SIMULTANEAS;
  for (let i = 0; i < faltam.length; i += porVez) {
    if (continuar && !continuar()) return;
    const lotes = [];
    for (let j = i; j < Math.min(i + porVez, faltam.length); j += FOTOS_POR_CONSULTA) {
      lotes.push(faltam.slice(j, j + FOTOS_POR_CONSULTA));
    }
    await Promise.all(lotes.map(async (lote) => {
      const { data, error } = await sb.from('fotos_app').select('*').in('id', lote.map(f => f.id));
      if (error) throw error;
      const porId = new Map((data || []).map(linha => [linha.id, linha]));
      for (const foto of lote) Object.assign(foto, porId.get(foto.id), { completa: true });
    }));
    aoAvancar?.(Math.min(i + porVez, faltam.length), faltam.length);
  }
}

async function carregarTudo() {
  const carga = ++cargaAtual;
  const continuar = () => carga === cargaAtual;
  const status = document.getElementById('status-atualizacao');
  status.textContent = 'Atualizando…';
  document.getElementById('lista-faltantes').innerHTML = '<div class="carregando">Carregando…</div>';

  const inicioStr = document.getElementById('filtro-inicio').value;
  const fimStr = document.getElementById('filtro-fim').value;
  const inicio = inicioDoDia(inicioStr ? new Date(inicioStr + 'T00:00:00') : new Date());
  const fim = fimDoDia(fimStr ? new Date(fimStr + 'T00:00:00') : new Date());

  const trintaDiasAtras = new Date(); trintaDiasAtras.setDate(trintaDiasAtras.getDate() - 30);

  try {
    const [registros, fotos, ativos, encarregados] = await Promise.all([
      buscarTodasAsLinhas(() => sb
        .from('registros_app')
        .select('*')
        .gte('criado_em', inicio.toISOString())
        .lte('criado_em', fim.toISOString())
        .order('criado_em', { ascending: false })
        .order('id', { ascending: false }), { continuar }),
      buscarTodasAsLinhas(() => sb
        .from('fotos_app')
        .select(COLUNAS_DO_INDICE_DE_FOTOS)
        .eq('excluida', false)
        .gte('criado_em', inicio.toISOString())
        .lte('criado_em', fim.toISOString())
        .order('criado_em', { ascending: false })
        .order('id', { ascending: false }), { continuar }),
      buscarTodasAsLinhas(() => sb
        .from('registros_app')
        .select('usuario_nome, usuario_matricula, criado_em')
        .gte('criado_em', inicioDoDia(trintaDiasAtras).toISOString())
        .order('criado_em', { ascending: false })
        .order('id', { ascending: false }), { continuar }),
      matriculasDosEncarregados(),
    ]);
    if (!continuar()) return;

    padronizarEncarregados([...registros, ...ativos]);

    cacheRegistros = registros.filter(r => r.excluido !== true);
    cacheFotos = fotos;
    periodoCarregado = { inicio, fim };

    matriculasEncarregadosPainel = encarregados;
    popularSelectsDeFiltro();
    renderizarFaltantes(encarregados
      ? ativos.filter(r => encarregados.has(String(r.usuario_matricula || '').trim()))
      : ativos);
    aplicarFiltrosLocais();

    status.textContent = 'Atualizado às ' + new Date().toLocaleTimeString('pt-BR');
  } catch (err) {
    if (!continuar()) return;
    status.textContent = '';
    document.getElementById('lista-faltantes').innerHTML = '';
    alert('Falha ao carregar dados: ' + err.message);
    console.error(err);
  }
}

async function matriculasDosEncarregados() {
  try {
    const { data, error } = await sb.rpc('encarregados_do_painel');
    if (error) return null;
    return new Set((data || []).map(e => String(e.matricula || '').trim()).filter(Boolean));
  } catch {
    return null;
  }
}

function renderizarFaltantes(ativos) {
  const listaEl = document.getElementById('lista-faltantes');
  const inicioHoje = inicioDoDia(new Date()).toISOString();
  const porPessoa = new Map();
  for (const r of ativos) {
    const existente = porPessoa.get(r.encarregado_chave);
    const apontouHoje = r.criado_em >= inicioHoje;
    if (!existente) {
      porPessoa.set(r.encarregado_chave, { nome: r.encarregado, ultimoRegistro: r.criado_em, apontouHoje });
    } else if (apontouHoje) {
      existente.apontouHoje = true;
    }
  }

  const faltantes = [...porPessoa.values()]
    .filter(p => !p.apontouHoje)
    .sort((a, b) => b.ultimoRegistro.localeCompare(a.ultimoRegistro));

  document.getElementById('kpi-faltantes').textContent = faltantes.length;
  document.getElementById('contagem-faltantes').textContent = `${faltantes.length} de ${porPessoa.size}`;

  if (faltantes.length === 0) {
    listaEl.innerHTML = '<div class="vazio-ok">✓ Todos os encarregados ativos já registraram hoje.</div>';
    return;
  }
  listaEl.innerHTML = '<ul class="lista-faltantes">' + faltantes.map(p => `
    <li>
      <span>${escaparHtml(p.nome)}</span>
      <span class="ult-registro">último: ${formatarDataHora(p.ultimoRegistro)}</span>
    </li>`).join('') + '</ul>';
}
