const VALIDADE_DOS_LINKS_S = 3600;
const FOLGA_DOS_LINKS_MS = 10 * 60 * 1000;

class LinksAssinados extends Map {
  set(caminho, url) {
    return super.set(caminho, { url, vence: Date.now() + VALIDADE_DOS_LINKS_S * 1000 - FOLGA_DOS_LINKS_MS });
  }

  get(caminho) {
    const link = super.get(caminho);
    if (!link) return undefined;
    if (link.vence > Date.now()) return link.url;
    this.delete(caminho);
    return undefined;
  }

  has(caminho) {
    return this.get(caminho) !== undefined;
  }
}

function menorEMaior(valores) {
  let menor = Infinity, maior = -Infinity;
  for (const v of valores) {
    if (v < menor) menor = v;
    if (v > maior) maior = v;
  }
  return [menor, maior];
}

function quemCorrigiu(valor) {
  const t = String(valor || '').trim();
  if (!t) return '';
  return /^admin\b/i.test(t) ? 'um administrador' : `matrícula ${t}`;
}

function utmParaLatLng(leste, norte, fuso = 24, sul = true) {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const x = leste - 500000;
  const y = norte - (sul ? 10000000 : 0);
  const m = y / k0;
  const mu = m / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256));
  const phi1 = mu
    + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu)
    + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu)
    + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const sen = Math.sin(phi1);
  const cos = Math.cos(phi1);
  const tan = Math.tan(phi1);
  const n1 = a / Math.sqrt(1 - e2 * sen * sen);
  const t1 = tan * tan;
  const c1 = ep2 * cos * cos;
  const r1 = a * (1 - e2) / (1 - e2 * sen * sen) ** 1.5;
  const d = x / (n1 * k0);
  const lat = phi1 - (n1 * tan / r1) * (
    d ** 2 / 2
    - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * ep2) * d ** 4 / 24
    + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * ep2 - 3 * c1 ** 2) * d ** 6 / 720);
  const lon = ((fuso * 6 - 183) * Math.PI / 180) + (
    d
    - (1 + 2 * t1 + c1) * d ** 3 / 6
    + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * ep2 + 24 * t1 ** 2) * d ** 5 / 120) / cos;
  return { lat: lat * 180 / Math.PI, lng: lon * 180 / Math.PI };
}

function chaveDia(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function inicioDoDia(date) { const d = new Date(date); d.setHours(0,0,0,0); return d; }

function fimDoDia(date) { const d = new Date(date); d.setHours(23,59,59,999); return d; }

function formatarDataHora(iso) {
  const d = new Date(iso);
  return d.toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
}

function formatarQuantidade(v) {
  let t = v.toFixed(2).replace(/0+$/,'').replace(/\.$/,'');
  return t.replace('.', ',');
}

function escaparHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function descreverServico(r) {
  const passo = (r.servico_notavel_detalhe || '').trim();
  let texto = r.servico_notavel || '';
  if (passo) texto += ` (${passo})`;
  return texto;
}

function descreverMedicao(r) {
  if (r.quantidade == null || !r.unidade) return '';
  return `${formatarQuantidade(r.quantidade)} ${r.unidade}`;
}

const PARTICULAS_NOME = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);

function semAcento(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function limparEspacos(s) {
  return String(s || '').replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();
}

function chaveNome(nome) {
  return semAcento(limparEspacos(nome)).toLowerCase();
}

function capitalizarNome(nome) {
  return limparEspacos(nome).toLowerCase()
    .split(' ')
    .map((p, i) => (i > 0 && PARTICULAS_NOME.has(p)) ? p : p.replace(/\p{L}/u, c => c.toUpperCase()))
    .join(' ');
}

function padronizarEncarregados(linhas) {
  const chavePorMatricula = new Map();
  const grafias = new Map();

  for (const r of linhas) {
    const matricula = String(r.usuario_matricula || '').trim();
    let chave = matricula && chavePorMatricula.get(matricula);
    if (!chave) {
      chave = chaveNome(r.usuario_nome) || `matricula:${matricula}`;
      if (matricula) chavePorMatricula.set(matricula, chave);
    }
    r.encarregado_chave = chave;

    const formatado = capitalizarNome(r.usuario_nome);
    if (!formatado) continue;
    if (!grafias.has(chave)) grafias.set(chave, new Map());
    const cont = grafias.get(chave);
    cont.set(formatado, (cont.get(formatado) || 0) + 1);
  }

  const acentos = s => s.normalize('NFD').length - s.length;
  const nomePorChave = new Map();
  for (const [chave, cont] of grafias) {
    const [melhor] = [...cont].sort((a, b) => b[1] - a[1] || acentos(b[0]) - acentos(a[0]));
    nomePorChave.set(chave, melhor[0]);
  }
  for (const r of linhas) {
    r.encarregado = nomePorChave.get(r.encarregado_chave) || '(sem nome)';
  }
}

function estacaEmNumero(txt) {
  const m = String(txt || '').trim().match(/^(\d+)(?:\s*\+\s*(\d+(?:[.,]\d+)?))?$/);
  if (!m) return NaN;
  return Number(m[1]) + (m[2] ? Number(m[2].replace(',', '.')) / 20 : 0);
}

function descreverKm(r) {
  const km = String(r.km || '').trim();
  const kmFinal = String(r.km_final || '').trim();
  if (!km) return kmFinal;
  return kmFinal && kmFinal !== km ? `${km} a ${kmFinal}` : km;
}

function textoDoKm(r) {
  const km = descreverKm(r);
  return km ? `KM ${km}` : '';
}

function descreverLocal(r, rotuloEstaca = '') {
  const estaca = String(descreverEstaca(r) || '').trim();
  return [textoDoKm(r), estaca ? `${rotuloEstaca ? rotuloEstaca + ' ' : ''}${estaca}` : '']
    .filter(Boolean).join(' · ');
}

function temKmNosRegistros(registros) {
  return registros.some(r => String(r.km || '').trim() || String(r.km_final || '').trim());
}

function descreverEstaca(r) {
  return !r.estaca_final || r.estaca_inicial === r.estaca_final
    ? r.estaca_inicial
    : `${r.estaca_inicial} a ${r.estaca_final}`;
}

function registroCobreKm(r, km) {
  const a = Number(r.km);
  const b = Number(String(r.km_final || '').trim() || r.km);
  const k = Number(km);
  if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(k)) return r.km === km;
  return k >= Math.min(a, b) && k <= Math.max(a, b);
}

function registroCobreEstacas(r, de, ate) {
  const ini = estacaEmNumero(r.estaca_inicial);
  const fim = estacaEmNumero(r.estaca_final || r.estaca_inicial);
  if (Number.isNaN(ini)) return false;
  const lo = Math.min(ini, Number.isNaN(fim) ? ini : fim);
  const hi = Math.max(ini, Number.isNaN(fim) ? ini : fim);
  return (Number.isNaN(de) || hi >= de) && (Number.isNaN(ate) || lo <= ate);
}

function formatarDiaExtenso(iso) {
  const d = new Date(iso);
  const txt = d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

function formatarHora(iso) {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function temSessaoGuardada() {
  try {
    return Object.keys(localStorage).some(k => /^sb-.+-auth-token$/.test(k));
  } catch {
    return false;
  }
}

const CHAVE_PAPEL_GUARDADO = 'papel-admin';

function idDaSessaoGuardada() {
  try {
    const chave = Object.keys(localStorage).find(k => /^sb-.+-auth-token$/.test(k));
    return chave ? JSON.parse(localStorage.getItem(chave))?.user?.id || null : null;
  } catch {
    return null;
  }
}

function guardarPapel(papel) {
  try {
    sessionStorage.setItem(CHAVE_PAPEL_GUARDADO, JSON.stringify({ usuario: idDaSessaoGuardada(), papel: papel || null }));
  } catch {}
}

function esquecerPapel() {
  try { sessionStorage.removeItem(CHAVE_PAPEL_GUARDADO); } catch {}
}

function papelGuardado() {
  try {
    const texto = sessionStorage.getItem(CHAVE_PAPEL_GUARDADO);
    if (texto === null) return undefined;
    const guardado = JSON.parse(texto);
    const usuario = idDaSessaoGuardada();
    return guardado && usuario && guardado.usuario === usuario ? guardado.papel : undefined;
  } catch {
    return undefined;
  }
}

const PERMISSOES_DO_ADMAPP = { usuarios: true, registros: true, dados: true };

function funcaoNaoExiste(error) {
  return error?.code === 'PGRST202' || /could not find the function/i.test(String(error?.message || ''));
}

async function lerPapelAdmin() {
  try {
    const { data, error } = await sb.rpc('meu_papel_admin');
    if (error && !funcaoNaoExiste(error)) {
      esquecerPapel();
      return null;
    }
    let papel;
    if (!error) {
      papel = data && data.papel ? data : null;
    } else {
      const antigo = await sb.rpc('sou_admin_painel');
      papel = !antigo.error && antigo.data === true ? { papel: 'geral', permissoes: PERMISSOES_DO_ADMAPP } : null;
    }
    guardarPapel(papel);
    return papel;
  } catch {
    esquecerPapel();
    return null;
  }
}

async function entrarNaPaginaRestrita({ mostrarTela, permissao, semPermissao }) {
  aplicarTema(temaInicial());
  if (temSessaoGuardada()) {
    adiantarLinksDoPapel();
    mostrarTela('pagina-admin');
  }
  const negar = (texto) => {
    if (texto) document.getElementById('texto-negado').textContent = texto;
    mostrarTela('tela-negado');
    return null;
  };
  try {
    const { data } = await sb.auth.getSession();
    if (!data.session) {
      esquecerPapel();
      location.replace('index.html');
      return null;
    }
    const papel = await lerPapelAdmin();
    if (!papel) return negar('Esta página é exclusiva dos administradores do painel.');
    if (permissao && papel.papel === 'obra' && papel.permissoes?.[permissao] !== true) return negar(semPermissao(papel));
    mostrarLinksDoPapel(papel);
    return { papel, usuario: data.session.user };
  } catch (e) {
    return negar('Não foi possível confirmar o acesso: ' + e.message);
  }
}

async function sairDaPaginaRestrita() {
  try { sessionStorage.removeItem('uso-acesso'); } catch {}
  esquecerPapel();
  await sb.auth.signOut();
  location.replace('index.html');
}

function mostrarLinksDoPapel(papel) {
  const permissoes = papel?.permissoes || {};
  for (const el of document.querySelectorAll('[data-permissao]')) {
    el.hidden = !papel || permissoes[el.dataset.permissao] !== true;
  }
  const config = document.getElementById('link-config');
  if (!config) return;
  config.hidden = !papel;
  if (permissoes.usuarios === true) config.href = 'gestao.html';
  else if (permissoes.dados === true) config.href = 'dados_obra.html';
  else config.href = 'movimentacoes.html';
}

function adiantarLinksDoPapel() {
  const papel = papelGuardado();
  if (papel !== undefined) mostrarLinksDoPapel(papel);
}
