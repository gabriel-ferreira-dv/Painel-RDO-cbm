const TITULOS_DAS_ABAS = {
  usuarios: 'Usuários',
  obras: 'Obras',
  servicos: 'Serviços e estacas',
  mapas: 'Mapas',
  movimentacoes: 'Movimentações',
};

const CHAVE_OBRA_DAS_CONFIGURACOES = 'config-obra';

const DESENHOS_DOS_ICONES = {
  mais: '<path d="M12 5v14M5 12h14"/>',
  fechar: '<path d="M6 6l12 12M18 6 6 18"/>',
  enviar: '<path d="M12 15V4M7 9l5-5 5 5M5 20h14"/>',
  baixar: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  lista: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  estrada: '<path d="M4 20 10 4M14 4l6 16M12 7v2M12 12v2M12 17v2"/>',
  local: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  mapa: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14"/>',
  pontos: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></g>',
};

function icone(nome, tamanho = 16) {
  return `<svg class="cfg-icone" viewBox="0 0 24 24" width="${tamanho}" height="${tamanho}" aria-hidden="true">${DESENHOS_DOS_ICONES[nome]}</svg>`;
}

const ACOES_DAS_PERMISSOES = {
  usuarios: 'cadastrar e gerenciar os usuários da obra',
  registros: 'corrigir e apagar registros e fotos',
  dados: 'atualizar serviços, estacas, KM e mapas',
};

function juntarComE(itens) {
  return itens.length <= 1 ? itens.join('') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
}

function descreverPapel(papel) {
  if (papel.papel !== 'obra') {
    return 'Administrador geral: acesso a todas as obras, cria e configura obras e define o que cada ADM de obra pode fazer.';
  }
  const obra = `${papel.filial}${papel.filial_nome ? ` · ${papel.filial_nome}` : ''}`;
  const acoes = Object.keys(ACOES_DAS_PERMISSOES)
    .filter(k => papel.permissoes?.[k] === true)
    .map(k => ACOES_DAS_PERMISSOES[k]);
  return `Usuário administrador da obra ${obra}${acoes.length ? `, podendo ${juntarComE(acoes)}` : ''}.`;
}

function iniciaisDoNome(nome) {
  const partes = String(nome || '').split('@')[0].split(/[\s._-]+/)
    .filter(p => p && !/^(da|de|do|das|dos|e)$/i.test(p));
  if (!partes.length) return '?';
  const letras = partes.length === 1 ? partes[0].slice(0, 2) : partes[0][0] + partes[partes.length - 1][0];
  return letras.toUpperCase();
}

function formatarQuando(iso) {
  const data = new Date(iso);
  const hora = formatarHora(iso);
  const meiaNoite = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const hoje = new Date();
  const dias = Math.round((meiaNoite(hoje) - meiaNoite(data)) / 86400000);
  if (dias === 0) return `Hoje, ${hora}`;
  if (dias === 1) return `Ontem, ${hora}`;
  const opcoes = { day: '2-digit', month: '2-digit' };
  if (data.getFullYear() !== hoje.getFullYear()) opcoes.year = 'numeric';
  return `${data.toLocaleDateString('pt-BR', opcoes)}, ${hora}`;
}

function horaDeAgora() {
  return formatarHora(new Date().toISOString());
}

function tituloDoMapa(rotulo, nome) {
  const curto = String(rotulo || '').replace(/^mapa\s+(?:d[aeo]s?\s+)?/i, '').trim();
  if (!curto || curto.startsWith('(')) return String(rotulo || nome || '').trim();
  return curto.charAt(0).toUpperCase() + curto.slice(1);
}

function obraDasConfiguracoes() {
  try {
    return sessionStorage.getItem(CHAVE_OBRA_DAS_CONFIGURACOES) || '';
  } catch {
    return '';
  }
}

function guardarObraDasConfiguracoes(id) {
  try {
    sessionStorage.setItem(CHAVE_OBRA_DAS_CONFIGURACOES, id || '');
  } catch {}
}

function chaveLigada(id) {
  return document.getElementById(id).getAttribute('aria-checked') === 'true';
}

function definirChave(id, ligada) {
  document.getElementById(id).setAttribute('aria-checked', String(!!ligada));
}

function valorDosSegmentos(id) {
  return document.querySelector(`#${id} button[aria-pressed="true"]`)?.dataset.valor ?? '';
}

function definirSegmentos(id, valor) {
  for (const b of document.querySelectorAll(`#${id} button[data-valor]`)) {
    b.setAttribute('aria-pressed', String(b.dataset.valor === valor));
  }
}

document.addEventListener('click', (e) => {
  const chave = e.target.closest('button[role="switch"]');
  if (chave && !chave.disabled) {
    chave.setAttribute('aria-checked', String(chave.getAttribute('aria-checked') !== 'true'));
    chave.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const opcao = e.target.closest('.cfg-segmentos button[data-valor]');
  if (opcao && !opcao.disabled && opcao.getAttribute('aria-pressed') !== 'true') {
    const grupo = opcao.closest('.cfg-segmentos');
    definirSegmentos(grupo.id, opcao.dataset.valor);
    grupo.dispatchEvent(new Event('change', { bubbles: true }));
  }
});

function trazerParaATela(el) {
  const { top } = el.getBoundingClientRect();
  if (top < 0 || top > window.innerHeight / 2) el.scrollIntoView({ block: 'start' });
}

function centralizarAbaAtiva() {
  const barra = document.querySelector('.cfg-abas');
  const ativa = barra?.querySelector('a[aria-current="page"]');
  if (ativa) barra.scrollLeft = ativa.offsetLeft - (barra.clientWidth - ativa.offsetWidth) / 2;
}

function marcarAba(aba) {
  for (const link of document.querySelectorAll('.cfg-abas a[data-aba]')) {
    if (link.dataset.aba === aba) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  document.title = `Configurações · ${TITULOS_DAS_ABAS[aba]} · Painel RDO cbm`;
  centralizarAbaAtiva();
}

function iniciarAbas(abas, aoMudar) {
  const trocar = () => {
    const pedida = location.hash.slice(1);
    const aba = abas.includes(pedida) ? pedida : abas[0];
    for (const a of abas) document.getElementById(`aba-${a}`).hidden = a !== aba;
    marcarAba(aba);
    aoMudar?.(aba);
  };
  window.addEventListener('hashchange', () => {
    trocar();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  trocar();
}

function mostrarNomeNoTopo(nome) {
  const el = document.getElementById('usuario-topo');
  el.querySelector('.cfg-avatar').textContent = iniciaisDoNome(nome);
  el.querySelector('.cfg-usuario-nome').textContent = nome;
  el.hidden = false;
}

new ResizeObserver(centralizarAbaAtiva).observe(document.querySelector('.cfg-abas'));

async function prepararTopoDasConfiguracoes({ papel, usuario }) {
  centralizarAbaAtiva();
  const selo = document.getElementById('selo-papel');
  selo.textContent = papel.papel === 'obra' ? `ADM da obra · ${papel.filial}` : 'ADMapp · todas as obras';
  selo.title = descreverPapel(papel);
  selo.hidden = false;
  let nome = '';
  try {
    const { data } = await sb.from('gestores_painel').select('nome').eq('user_id', usuario.id).maybeSingle();
    nome = data?.nome || '';
  } catch {}
  mostrarNomeNoTopo(nome || usuario.email || '');
}
