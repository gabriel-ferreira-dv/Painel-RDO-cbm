const USUARIOS_POR_PAGINA = 20;
const PERMISSOES_PADRAO_DA_OBRA = { usuarios: true, registros: true, dados: false };
const NOMES_DAS_PERMISSOES = { usuarios: 'usuários', registros: 'registros e fotos', dados: 'serviços, estacas, KM e mapas' };
const FUSO_PADRAO = 24;

const FILTROS_DE_ACESSO = [
  { id: '', nome: 'Todas', passa: () => true },
  { id: 'app', nome: 'Usam o app', passa: u => u.usa_app },
  { id: 'supervisor', nome: 'Supervisores', passa: u => u.usa_app && u.supervisor },
  { id: 'painel', nome: 'Acessam o painel', passa: u => u.gestor },
  { id: 'admin', nome: 'Administradores', passa: u => u.admin, soAdmApp: true },
  { id: 'trocar', nome: 'Troca de senha pendente', passa: u => u.trocar_senha, classe: 'aviso' },
  { id: 'bloqueado', nome: 'Bloqueados', passa: u => u.bloqueado, classe: 'alerta' },
  { id: 'sem', nome: 'Sem acesso', passa: u => !u.usa_app && !u.gestor, classe: 'alerta' },
];

let usuariosGestao = [];
let filiaisGestao = [];
let meuIdGestao = null;
let papelGestao = null;
let filtroDeAcesso = '';
let usuariosMostrados = USUARIOS_POR_PAGINA;
let usuarioEmEdicao = null;
let usuarioAoAbrir = '';
let salvandoUsuario = false;
let acaoConfirmada = null;
let esperaAvisoGestao = null;

let obraAberta = null;
let rascunhoObra = null;
let obraAoAbrir = '';
let erroDasVias = '';
let erroDoJson = '';
let listaComTrechoNovo = null;
let salvandoObra = false;
const trechosDasObras = new Map();

const h = (v) => escaparHtml(v ?? '');
const campo = (id) => document.getElementById(id);

function modoObra() {
  return papelGestao?.papel === 'obra';
}

function filialDaObra() {
  return modoObra() ? papelGestao.filial : null;
}

function contaProtegida(u) {
  return modoObra() && (u.admin || (u.gestor && !u.filial_painel));
}

function descreverPermissoes(p) {
  const liberadas = Object.keys(NOMES_DAS_PERMISSOES).filter(k => p && p[k] === true).map(k => NOMES_DAS_PERMISSOES[k]);
  return liberadas.length ? liberadas.join(', ') : 'nada liberado';
}

function mostrarTela(id) {
  for (const t of ['tela-negado', 'pagina-admin']) campo(t).hidden = t !== id;
  document.documentElement.classList.remove('verificando');
}

function avisar(texto) {
  const el = campo('aviso-flutuante');
  el.textContent = texto;
  el.hidden = false;
  clearTimeout(esperaAvisoGestao);
  esperaAvisoGestao = setTimeout(() => { el.hidden = true; }, 5000);
}

function mostrarErro(id, texto) {
  const el = campo(id);
  el.textContent = texto || '';
  el.hidden = !texto;
}

function textoDoErro(error) {
  const msg = String(error?.message || error || 'erro desconhecido');
  if (/could not find the function/i.test(msg)) {
    return 'As funções de gestão ainda não estão no banco. Rode o arquivo painel_adm_obra.sql no SQL Editor do Supabase.';
  }
  if (/acesso negado/i.test(msg)) return 'Acesso negado: sua conta não é administradora.';
  return msg;
}

function urlDoPainel() {
  return location.origin + location.pathname.replace(/[^/]*$/, '');
}

function podeDescartar(mudou) {
  return !mudou || confirm('Descartar as alterações que não foram salvas?');
}

function situacaoDoUsuario(u) {
  if (u.bloqueado) return { texto: 'Bloqueado', classe: 'alerta' };
  if (!u.usa_app && !u.gestor) return { texto: 'Sem acesso', classe: 'alerta' };
  if (u.trocar_senha) return { texto: 'Troca de senha pendente', classe: 'aviso' };
  if (!u.ultimo_login) return { texto: 'Nunca entrou', classe: 'aviso' };
  return { texto: 'Ativo', classe: 'ok' };
}

function etiquetasDeAcesso(u) {
  const etiquetas = [];
  if (u.usa_app) etiquetas.push(`<span class="cfg-etiqueta azul">App · ${u.supervisor ? 'Supervisor' : 'Encarregado'}</span>`);
  if (u.gestor) etiquetas.push(`<span class="cfg-etiqueta laranja">Painel · ${u.filial_painel ? h(u.filial_painel) : 'todas'}</span>`);
  if (u.admin) etiquetas.push(`<span class="cfg-etiqueta verde">${u.filial_painel ? `ADM obra · ${h(u.filial_painel)}` : 'ADMapp'}</span>`);
  return etiquetas.join('') || '<span class="cfg-sub">nenhum</span>';
}

function preencherSelectsDeFilial() {
  const opcoes = filiaisGestao.map(f => `<option value="${h(f.id)}">${h(f.id)} · ${h(f.nome)}</option>`).join('');
  const filtro = campo('filtro-filial-usuario');
  const escolhido = filtro.value;
  filtro.innerHTML = '<option value="">Todas</option>' + opcoes;
  filtro.value = filiaisGestao.some(f => f.id === escolhido) ? escolhido : '';
  const app = campo('us-filial');
  const painel = campo('us-filial-painel');
  const escolhas = [app.value, painel.value];
  app.innerHTML = opcoes;
  painel.innerHTML = filiaisGestao.map(f => `<option value="${h(f.id)}">Só a obra ${h(f.id)} · ${h(f.nome)}</option>`).join('')
    + (modoObra() ? '' : '<option value="">Todas as obras</option>');
  if (usuarioAoAbrir) [app.value, painel.value] = escolhas;
  const copiar = campo('ob-copiar');
  const copiada = copiar.value;
  copiar.innerHTML = '<option value="">Nenhuma (configuração vazia)</option>' + opcoes;
  copiar.value = filiaisGestao.some(f => f.id === copiada) ? copiada : '';
}

async function carregarFiliais() {
  const { data, error } = await sb.rpc('gestao_listar_filiais');
  if (error) {
    campo('lista-filiais').innerHTML = `<li class="cfg-vazio">Falha ao carregar: ${h(textoDoErro(error))}</li>`;
    campo('contagem-filiais').textContent = '';
    return;
  }
  filiaisGestao = data || [];
  preencherSelectsDeFilial();
  renderizarListaDeObras();
  atualizarPessoasDaObra();
}

async function carregarUsuarios() {
  const { data, error } = await sb.rpc('gestao_listar_usuarios');
  if (error) {
    campo('corpo-usuarios').innerHTML = `<tr><td colspan="5" class="vazio">Falha ao carregar: ${h(textoDoErro(error))}</td></tr>`;
    campo('contagem-usuarios').textContent = '';
    return;
  }
  usuariosGestao = data || [];
  if (usuarioEmEdicao) {
    usuarioEmEdicao = usuarioPorId(usuarioEmEdicao.user_id) || usuarioEmEdicao;
    atualizarTopoDaEdicao();
  }
  renderizarUsuarios();
  atualizarPessoasDaObra();
}

function usuarioPorId(id) {
  return usuariosGestao.find(u => u.user_id === id);
}

function usuarioEhDaObra(u, filial) {
  return !filial || u.filial_app === filial || u.filial_painel === filial;
}

function montarFiltrosDeAcesso() {
  campo('filtros-acesso').innerHTML = FILTROS_DE_ACESSO
    .filter(f => !(f.soAdmApp && modoObra()))
    .map(f => `<button type="button" class="cfg-filtro" data-acesso="${f.id}" aria-pressed="${f.id === filtroDeAcesso}">${f.nome} <span></span></button>`)
    .join('');
}

function atualizarFiltrosDeAcesso(daObra) {
  for (const b of document.querySelectorAll('#filtros-acesso button')) {
    const filtro = FILTROS_DE_ACESSO.find(f => f.id === b.dataset.acesso);
    const total = daObra.filter(filtro.passa).length;
    b.querySelector('span').textContent = total;
    b.setAttribute('aria-pressed', String(filtro.id === filtroDeAcesso));
    if (filtro.classe) b.classList.toggle(filtro.classe, total > 0);
  }
}

function linhaDoUsuario(u) {
  const s = situacaoDoUsuario(u);
  const eu = u.user_id === meuIdGestao;
  const travada = contaProtegida(u);
  const ativa = usuarioEmEdicao?.user_id === u.user_id;
  const nome = `${h(u.nome)}${eu ? ' <small>(você)</small>' : ''}`;
  const acoes = eu ? '' : `<button type="button" class="cfg-botao so-icone" data-menu="${h(u.user_id)}" aria-haspopup="menu" aria-label="Ações de ${h(u.nome)}" ${travada ? 'disabled title="Só o ADMapp altera esta conta"' : ''}>${icone('pontos', 15)}</button>`;
  return `
    <tr${ativa ? ' class="ativa"' : ''}>
      <td class="celula-pessoa">
        <span class="cfg-pessoa">
          <span class="cfg-avatar" aria-hidden="true">${h(iniciaisDoNome(u.nome))}</span>
          <span>
            ${travada ? `<span class="cfg-nome">${nome}</span>` : `<button type="button" class="cfg-nome" data-editar="${h(u.user_id)}" aria-expanded="${ativa}" aria-controls="painel-usuario">${nome}</button>`}
            <span class="cfg-sub">${h([u.email, u.matricula].filter(Boolean).join(' · '))}</span>
          </span>
        </span>
      </td>
      <td class="celula-acessos"><span class="cfg-etiquetas">${etiquetasDeAcesso(u)}</span></td>
      <td class="celula-login sem-quebra">${u.ultimo_login ? formatarQuando(u.ultimo_login) : '<span class="cfg-sub">—</span>'}</td>
      <td class="celula-situacao"><span class="cfg-selo ${s.classe}">${h(s.texto)}</span></td>
      <td class="celula-acoes">${acoes}</td>
    </tr>`;
}

function renderizarUsuarios() {
  fecharMenuDoUsuario();
  const termos = semAcento(campo('busca-usuario').value).toLowerCase().split(/\s+/).filter(Boolean);
  const filial = campo('filtro-filial-usuario').value;
  const daObra = usuariosGestao.filter(u => usuarioEhDaObra(u, filial));
  const filtro = FILTROS_DE_ACESSO.find(f => f.id === filtroDeAcesso);
  const lista = daObra.filter(u => {
    if (!filtro.passa(u)) return false;
    const texto = semAcento(`${u.nome} ${u.email} ${u.matricula || ''}`).toLowerCase();
    return termos.every(t => texto.includes(t));
  });
  const visiveis = lista.slice(0, usuariosMostrados);
  atualizarFiltrosDeAcesso(daObra);
  campo('corpo-usuarios').innerHTML = visiveis.map(linhaDoUsuario).join('')
    || '<tr><td colspan="5" class="vazio">Nenhuma conta com esses filtros.</td></tr>';
  campo('contagem-usuarios').textContent = `Mostrando ${visiveis.length} de ${lista.length} ${lista.length === 1 ? 'conta' : 'contas'}`;
  campo('mais-usuarios').hidden = visiveis.length >= lista.length;
}

function filtrarUsuariosDeNovo() {
  usuariosMostrados = USUARIOS_POR_PAGINA;
  renderizarUsuarios();
}

let donoDoMenu = null;

function fecharMenuDoUsuario(devolverFoco = false) {
  const menu = campo('menu-usuario');
  if (menu.hidden) return;
  menu.hidden = true;
  donoDoMenu?.removeAttribute('aria-expanded');
  if (devolverFoco) donoDoMenu?.focus();
  donoDoMenu = null;
}

function abrirMenuDoUsuario(botao) {
  const repetido = donoDoMenu === botao;
  fecharMenuDoUsuario();
  const u = usuarioPorId(botao.dataset.menu);
  if (repetido || !u) return;
  const menu = campo('menu-usuario');
  menu.dataset.id = u.user_id;
  menu.innerHTML = `
    <button type="button" role="menuitem" data-acao="editar">Editar</button>
    <button type="button" role="menuitem" data-acao="senha">Gerar senha provisória</button>
    <button type="button" role="menuitem" data-acao="bloquear"${u.bloqueado ? '' : ' class="perigo"'}>${u.bloqueado ? 'Desbloquear conta' : 'Bloquear conta'}</button>`;
  menu.hidden = false;
  donoDoMenu = botao;
  botao.setAttribute('aria-expanded', 'true');
  const b = botao.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  const cabeEmbaixo = b.bottom + 6 + m.height <= window.innerHeight - 8;
  menu.style.top = `${Math.max(8, cabeEmbaixo ? b.bottom + 6 : b.top - 6 - m.height)}px`;
  menu.style.left = `${Math.max(8, b.right - m.width)}px`;
  menu.querySelector('button').focus();
}

function aoTeclarNoMenu(e) {
  const itens = [...campo('menu-usuario').querySelectorAll('button')];
  const i = itens.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    itens[(i + (e.key === 'ArrowDown' ? 1 : -1) + itens.length) % itens.length].focus();
  } else if (e.key === 'Escape' || e.key === 'Tab') {
    if (e.key === 'Escape') e.preventDefault();
    fecharMenuDoUsuario(true);
  }
}

function fazerComUsuario(acao, u) {
  if (!u) return;
  if (acao === 'editar') abrirEdicaoUsuario(u);
  else if (acao === 'senha') pedirSenhaProvisoria(u);
  else if (acao === 'bloquear') pedirBloqueio(u);
}

function retratoDoUsuario() {
  return JSON.stringify([
    campo('us-nome').value, campo('us-email').value,
    chaveLigada('us-app'), campo('us-matricula').value, campo('us-filial').value, valorDosSegmentos('us-funcao'),
    chaveLigada('us-painel'), campo('us-filial-painel').value, valorDosSegmentos('us-admin'),
  ]);
}

function usuarioMudou() {
  return !campo('painel-usuario').hidden && retratoDoUsuario() !== usuarioAoAbrir;
}

function atualizarCamposDeAcesso() {
  const app = chaveLigada('us-app');
  const painel = chaveLigada('us-painel');
  campo('campos-app').hidden = !app;
  campo('campos-painel').hidden = !painel;
  if (!painel) definirSegmentos('us-admin', '');
  const nivel = valorDosSegmentos('us-admin');
  const filialPainel = campo('us-filial-painel');
  if (nivel === 'geral') filialPainel.value = '';
  else if (nivel === 'obra' && !filialPainel.value) {
    filialPainel.value = campo('us-filial').value || filiaisGestao[0]?.id || '';
  }
  if (modoObra()) {
    campo('us-filial').value = filialDaObra();
    filialPainel.value = filialDaObra();
  }
  campo('us-filial').disabled = modoObra();
  filialPainel.disabled = modoObra() || nivel === 'geral';
  campo('campo-admin').hidden = modoObra();
  const aviso = [];
  if (!usuarioEmEdicao) {
    aviso.push('Ao criar, o sistema gera uma senha provisória e mostra para você enviar à pessoa.');
    if (painel) aviso.push('No painel, ela precisa trocar a senha no primeiro acesso.');
  } else if (usuarioEmEdicao.usa_app && !app) {
    aviso.push('Sem o app, a pessoa deixa de ver e enviar registros pelo celular. Os registros dela continuam no banco.');
  }
  campo('aviso-usuario').textContent = aviso.join(' ');
  campo('aviso-usuario').hidden = !aviso.length;
}

function atualizarTopoDaEdicao() {
  const u = usuarioEmEdicao;
  if (!u) return;
  const s = situacaoDoUsuario(u);
  const login = u.ultimo_login ? formatarQuando(u.ultimo_login) : '';
  campo('avatar-edicao').textContent = iniciaisDoNome(u.nome);
  campo('titulo-edicao').textContent = u.nome;
  campo('info-edicao').textContent = [
    login ? `Último login ${login.charAt(0).toLowerCase()}${login.slice(1)}` : 'Nunca entrou',
    s.texto === 'Ativo' ? 'conta ativa' : s.texto === 'Nunca entrou' ? '' : s.texto.toLowerCase(),
  ].filter(Boolean).join(' · ');
  campo('acoes-conta').hidden = u.user_id === meuIdGestao;
  const bloquear = campo('bloquear-usuario');
  bloquear.classList.toggle('perigo', !u.bloqueado);
  bloquear.querySelector('span').textContent = u.bloqueado ? 'Desbloquear conta' : 'Bloquear conta';
}

function mostrarPainelDoUsuario(focar) {
  mostrarErro('erro-usuario', '');
  campo('painel-usuario').hidden = false;
  atualizarCamposDeAcesso();
  usuarioAoAbrir = retratoDoUsuario();
  renderizarUsuarios();
  const painel = campo('painel-usuario');
  painel.scrollTop = 0;
  trazerParaATela(painel);
  focar.focus({ preventScroll: true });
}

function abrirNovoUsuario() {
  if (salvandoUsuario || !podeDescartar(usuarioMudou())) return;
  usuarioEmEdicao = null;
  campo('avatar-edicao').textContent = '+';
  campo('titulo-edicao').textContent = 'Novo usuário';
  campo('info-edicao').textContent = 'Crie a conta e escolha o que a pessoa pode acessar.';
  campo('form-usuario').reset();
  campo('us-email').disabled = false;
  campo('us-email').removeAttribute('title');
  definirChave('us-app', true);
  definirChave('us-painel', false);
  definirSegmentos('us-funcao', 'encarregado');
  definirSegmentos('us-admin', '');
  const filtrada = campo('filtro-filial-usuario').value;
  campo('us-filial').value = filialDaObra() || filtrada || filiaisGestao[0]?.id || '';
  campo('us-filial-painel').value = filialDaObra() || filtrada || '';
  campo('acoes-conta').hidden = true;
  campo('salvar-usuario').textContent = 'Criar usuário';
  mostrarPainelDoUsuario(campo('us-nome'));
}

function abrirEdicaoUsuario(u) {
  if (salvandoUsuario) return;
  if (!campo('painel-usuario').hidden && usuarioEmEdicao?.user_id === u.user_id) {
    campo('painel-usuario').scrollIntoView({ block: 'nearest' });
    return;
  }
  if (!podeDescartar(usuarioMudou())) return;
  usuarioEmEdicao = u;
  campo('form-usuario').reset();
  campo('us-nome').value = u.nome || '';
  campo('us-email').value = u.email || '';
  campo('us-email').disabled = true;
  campo('us-email').title = 'O e-mail é o login da conta e não muda por aqui';
  definirChave('us-app', u.usa_app);
  campo('us-matricula').value = u.matricula || '';
  campo('us-filial').value = u.filial_app || u.filial_painel || filiaisGestao[0]?.id || '';
  definirSegmentos('us-funcao', u.supervisor ? 'supervisor' : 'encarregado');
  definirChave('us-painel', u.gestor);
  campo('us-filial-painel').value = u.filial_painel || '';
  definirSegmentos('us-admin', u.admin ? (u.filial_painel ? 'obra' : 'geral') : '');
  campo('salvar-usuario').textContent = 'Salvar';
  atualizarTopoDaEdicao();
  mostrarPainelDoUsuario(campo('titulo-edicao'));
}

function esconderPainelDoUsuario() {
  usuarioEmEdicao = null;
  usuarioAoAbrir = '';
  campo('painel-usuario').hidden = true;
  renderizarUsuarios();
}

function fecharEdicaoUsuario() {
  if (salvandoUsuario || !podeDescartar(usuarioMudou())) return;
  const id = usuarioEmEdicao?.user_id;
  esconderPainelDoUsuario();
  const origem = id
    ? [...document.querySelectorAll('#corpo-usuarios [data-editar]')].find(b => b.dataset.editar === id)
    : campo('botao-novo-usuario');
  origem?.focus({ preventScroll: true });
}

function lerFormularioUsuario() {
  const nivel = valorDosSegmentos('us-admin');
  const dados = {
    p_nome: limparEspacos(campo('us-nome').value),
    p_app: chaveLigada('us-app'),
    p_matricula: campo('us-matricula').value.trim(),
    p_supervisor: valorDosSegmentos('us-funcao') === 'supervisor',
    p_filial: campo('us-filial').value || null,
    p_painel: chaveLigada('us-painel'),
    p_filial_painel: nivel === 'geral' ? null : campo('us-filial-painel').value || null,
    p_admin: nivel !== '',
  };
  if (modoObra()) {
    dados.p_admin = false;
    dados.p_filial = dados.p_app ? filialDaObra() : null;
    dados.p_filial_painel = dados.p_painel ? filialDaObra() : null;
  }
  if (!dados.p_nome) throw new Error('Informe o nome.');
  if (!usuarioEmEdicao) {
    const email = campo('us-email').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('E-mail inválido.');
    dados.p_email = email;
  }
  if (!dados.p_app && !dados.p_painel) throw new Error('Ligue pelo menos um acesso: app ou painel.');
  if (dados.p_app && !dados.p_matricula) throw new Error('Informe a matrícula de quem usa o app.');
  if (dados.p_app && !dados.p_filial) throw new Error('Escolha a obra de quem usa o app.');
  if (nivel === 'obra' && !modoObra() && !dados.p_filial_painel) {
    throw new Error('Para ADM da obra, escolha em "Dados que vê no painel" a obra que ele vai administrar.');
  }
  return dados;
}

function descreverAcessos(d) {
  return [
    d.p_app ? `app (${d.p_supervisor ? 'supervisor' : 'encarregado'}, filial ${d.p_filial}, matrícula ${d.p_matricula})` : '',
    d.p_painel ? `painel (${d.p_filial_painel ? 'filial ' + d.p_filial_painel : 'todas as filiais'})` : '',
    d.p_admin ? (d.p_filial_painel ? `ADM da obra ${d.p_filial_painel}` : 'ADMapp') : '',
  ].filter(Boolean).join(' · ');
}

function travarEdicaoUsuario(travar) {
  salvandoUsuario = travar;
  for (const id of ['salvar-usuario', 'cancelar-usuario', 'fechar-usuario', 'senha-usuario', 'bloquear-usuario']) {
    campo(id).disabled = travar;
  }
}

async function salvarUsuario() {
  if (salvandoUsuario) return;
  const botao = campo('salvar-usuario');
  mostrarErro('erro-usuario', '');
  let dados;
  try {
    dados = lerFormularioUsuario();
  } catch (e) {
    mostrarErro('erro-usuario', e.message);
    return;
  }
  const textoOriginal = botao.textContent;
  const editado = usuarioEmEdicao;
  travarEdicaoUsuario(true);
  botao.textContent = 'Salvando…';
  try {
    if (editado) {
      const { error } = await sb.rpc('gestao_salvar_usuario', { p_user: editado.user_id, ...dados });
      if (error) throw error;
      registrarUso('usuario_alterado', { email: editado.email, acessos: descreverAcessos(dados) });
      esconderPainelDoUsuario();
      avisar(`Acessos de ${dados.p_nome} salvos.`);
    } else {
      const { data: senha, error } = await sb.rpc('gestao_criar_usuario', dados);
      if (error) throw error;
      registrarUso('usuario_criado', { email: dados.p_email, acessos: descreverAcessos(dados) });
      esconderPainelDoUsuario();
      mostrarSenha({ nome: dados.p_nome, email: dados.p_email, usa_app: dados.p_app, gestor: dados.p_painel }, senha, true);
    }
    await Promise.all([carregarUsuarios(), carregarFiliais()]);
  } catch (e) {
    mostrarErro('erro-usuario', textoDoErro(e));
  } finally {
    travarEdicaoUsuario(false);
    if (botao.textContent === 'Salvando…') botao.textContent = textoOriginal;
  }
}

function mensagemDaSenha(u, senha, nova) {
  const primeiro = limparEspacos(u.nome).split(' ')[0] || '';
  const linhas = [
    `Olá, ${capitalizarNome(primeiro)}!`,
    '',
    nova ? 'Seu acesso foi criado.' : 'Sua senha foi redefinida.',
  ];
  if (u.gestor) linhas.push(`Painel de Gestão RDO cbm: ${urlDoPainel()}`);
  if (u.usa_app) linhas.push('App RDO cbm: entre no aplicativo com o e-mail e a senha abaixo.');
  linhas.push(`E-mail: ${u.email}`, `Senha provisória: ${senha}`, '');
  if (u.gestor) linhas.push('No primeiro acesso ao painel, você vai criar uma senha nova.');
  linhas.push('Dúvidas: gabriel.ferreira@cbmsa.com.br');
  return linhas.join('\n');
}

function mostrarSenha(u, senha, nova) {
  campo('titulo-dialogo-senha').textContent = nova ? 'Usuário criado' : 'Senha provisória gerada';
  campo('info-dialogo-senha').textContent =
    `${nova ? 'Conta criada para' : 'Nova senha de'} ${u.nome} (${u.email}). Envie a senha para a pessoa.`;
  campo('senha-gerada').textContent = senha;
  campo('mensagem-senha').value = mensagemDaSenha(u, senha, nova);
  campo('dialogo-senha').showModal();
}

async function copiarTexto(texto, rotulo) {
  try {
    await navigator.clipboard.writeText(texto);
  } catch {
    const area = document.createElement('textarea');
    area.value = texto;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  avisar(`${rotulo} copiada.`);
}

function confirmar({ titulo, texto, botao, perigo, acao }) {
  acaoConfirmada = acao;
  campo('titulo-confirmar').textContent = titulo;
  campo('texto-confirmar').textContent = texto;
  const ok = campo('ok-confirmar');
  ok.textContent = botao;
  ok.classList.toggle('perigo', !!perigo);
  ok.disabled = false;
  mostrarErro('erro-confirmar', '');
  campo('dialogo-confirmar').showModal();
}

async function executarConfirmacao() {
  if (!acaoConfirmada) return;
  const ok = campo('ok-confirmar');
  const texto = ok.textContent;
  ok.disabled = true;
  ok.textContent = 'Aguarde…';
  try {
    await acaoConfirmada();
    campo('dialogo-confirmar').close();
  } catch (e) {
    mostrarErro('erro-confirmar', textoDoErro(e));
  } finally {
    ok.disabled = false;
    ok.textContent = texto;
  }
}

function pedirSenhaProvisoria(u) {
  const detalhes = [
    'A senha atual deixa de funcionar e a pessoa sai de todos os aparelhos.',
    u.gestor ? 'No painel, ela vai ter que criar uma senha nova no próximo acesso.' : '',
    u.usa_app ? 'No app, ela entra com a provisória (o app ainda não pede para trocar).' : '',
  ].filter(Boolean).join(' ');
  confirmar({
    titulo: `Gerar senha provisória para ${u.nome}?`,
    texto: detalhes,
    botao: 'Gerar senha',
    acao: async () => {
      const { data: senha, error } = await sb.rpc('gestao_senha_provisoria', { p_user: u.user_id });
      if (error) throw error;
      registrarUso('senha_provisoria', { email: u.email });
      campo('dialogo-confirmar').close();
      mostrarSenha(u, senha, false);
      carregarUsuarios();
    },
  });
}

function pedirBloqueio(u) {
  const bloquear = !u.bloqueado;
  confirmar({
    titulo: `${bloquear ? 'Bloquear' : 'Desbloquear'} ${u.nome}?`,
    texto: bloquear
      ? 'A pessoa não consegue mais entrar no app nem no painel, e sai dos aparelhos onde estava logada. Os registros e as fotos dela continuam.'
      : 'A pessoa volta a conseguir entrar com a senha que já tinha.',
    botao: bloquear ? 'Bloquear' : 'Desbloquear',
    perigo: bloquear,
    acao: async () => {
      const { error } = await sb.rpc('gestao_bloquear_usuario', { p_user: u.user_id, p_bloquear: bloquear });
      if (error) throw error;
      registrarUso(bloquear ? 'usuario_bloqueado' : 'usuario_desbloqueado', { email: u.email });
      avisar(`Conta de ${u.nome} ${bloquear ? 'bloqueada' : 'desbloqueada'}.`);
      await carregarUsuarios();
    },
  });
}

function objeto(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function copiar(v) {
  return JSON.parse(JSON.stringify(v ?? {}));
}

function plural(n, um, varios) {
  return `${n} ${n === 1 ? um : varios}`;
}

function mapasDaConfig(config) {
  return Array.isArray(config?.mapas) ? config.mapas.filter(m => m && typeof m === 'object') : [];
}

function trechosDaConfig(config, chave) {
  return Array.isArray(config?.[chave]) ? config[chave].map(String) : [];
}

function usaKm(config) {
  return config?.usa_km !== false;
}

function filialPorId(id) {
  return filiaisGestao.find(f => f.id === id);
}

function configOriginal() {
  return objeto(filialPorId(obraAberta)?.config);
}

function retratoDaObra() {
  return rascunhoObra ? JSON.stringify([
    rascunhoObra.nova ? campo('ob-codigo').value.trim() : '',
    campo('ob-nome').value, rascunhoObra.config, lerPermissoesDaFilial(), erroDasVias, erroDoJson,
  ]) : '';
}

function obraMudou() {
  return !!rascunhoObra && !modoObra() && retratoDaObra() !== obraAoAbrir;
}

function renderizarListaDeObras() {
  campo('contagem-filiais').textContent = `· ${filiaisGestao.length}`;
  campo('lista-filiais').innerHTML = filiaisGestao.map(f => {
    const resumo = [
      plural(f.pessoas_app, 'pessoa no app', 'pessoas no app'),
      plural(f.gestores, 'gestor', 'gestores'),
      modoObra() ? '' : plural(mapasDaConfig(f.config).length, 'mapa', 'mapas'),
    ].filter(Boolean).join(' · ');
    const aberta = !rascunhoObra?.nova && f.id === obraAberta;
    return `<li><button type="button" class="cfg-obra" data-obra="${h(f.id)}"${aberta ? ' aria-current="true"' : ''}>
      <span class="cfg-codigo">${h(f.id)}</span><b>${h(f.nome)}</b><span class="cfg-sub">${resumo}</span>
    </button></li>`;
  }).join('') || '<li class="cfg-vazio">Nenhuma obra cadastrada.</li>';
}

function lerPermissoesDaFilial() {
  return Object.fromEntries(Object.keys(NOMES_DAS_PERMISSOES).map(k => [k, chaveLigada(`ob-perm-${k}`)]));
}

function atualizarPessoasDaObra() {
  const f = filialPorId(obraAberta);
  if (!f || rascunhoObra?.nova) return;
  const adms = usuariosGestao.filter(u => u.admin && u.filial_painel === f.id).length;
  campo('ob-pessoas').textContent = f.pessoas_app;
  campo('ob-gestores').textContent = f.gestores;
  campo('ob-adms').textContent = adms;
  campo('rotulo-adms').textContent = adms === 1 ? 'ADM da obra' : 'ADMs da obra';
  campo('numero-adms').hidden = modoObra();
}

function preencherVias(config) {
  const vias = objeto(config.vias);
  campo('ob-via-1').value = vias.primeira_serie ?? '';
  campo('ob-via-2').value = vias.segunda_serie ?? '';
  campo('ob-via-inicio').value = vias.inicio_segunda_serie ?? '';
  campo('ob-via-deslocamento').value = vias.deslocamento ?? '';
  erroDasVias = '';
}

function preencherCamposDaConfig() {
  const { config } = rascunhoObra;
  definirChave('ob-usa-km', usaKm(config));
  preencherVias(config);
  const fuso = Number(config.fuso_utm) || FUSO_PADRAO;
  const fusos = [18, 19, 20, 21, 22, 23, 24, 25];
  if (!fusos.includes(fuso)) fusos.push(fuso);
  campo('ob-fuso').innerHTML = fusos.map(n => `<option value="${n}">${n}</option>`).join('');
  campo('ob-fuso').value = String(fuso);
  campo('ob-hemisferio').value = config.hemisferio_sul === false ? 'norte' : 'sul';
  listaComTrechoNovo = null;
  renderizarTrechos();
  const mapas = mapasDaConfig(config);
  const nomes = juntarComE(mapas.map(m => tituloDoMapa(m.rotulo, m.nome).replace(/^Trecho\s+/i, '')));
  campo('ob-mapas').innerHTML = mapas.length
    ? `<strong>${plural(mapas.length, 'mapa', 'mapas')}</strong> <span class="cfg-sub">· ${h(nomes)}</span>`
    : '<span class="cfg-sub">Nenhum mapa na configuração desta obra.</span>';
}

function escreverJsonDaObra() {
  campo('ob-config').value = JSON.stringify(rascunhoObra.config, null, 2);
  erroDoJson = '';
}

function atualizarRodapeDaObra() {
  if (!rascunhoObra) return;
  const mudou = obraMudou();
  const problema = erroDoJson || erroDasVias;
  mostrarErro('erro-filial', problema);
  campo('parte-local').inert = !!erroDoJson;
  campo('estado-obra').textContent = mudou
    ? 'Há alterações não salvas.'
    : 'O app recebe a configuração nova na próxima sincronização com internet.';
  campo('descartar-filial').disabled = salvandoObra || (!mudou && !rascunhoObra.nova);
  campo('salvar-filial').disabled = salvandoObra || !mudou || !!problema;
}

function mudarConfig(mudanca) {
  if (!rascunhoObra || erroDoJson) return;
  mudanca(rascunhoObra.config);
  escreverJsonDaObra();
  atualizarRodapeDaObra();
}

function mostrarObra(rascunho) {
  rascunhoObra = { ...rascunho, configAoAbrir: JSON.stringify(rascunho.config) };
  const { nova } = rascunho;
  const obra = modoObra();
  campo('detalhe-obra').hidden = false;
  campo('codigo-obra').hidden = nova;
  campo('codigo-obra').textContent = rascunho.id;
  campo('titulo-obra').textContent = nova ? 'Nova obra' : rascunho.nome;
  campo('ob-codigo').value = rascunho.id;
  campo('ob-codigo').disabled = !nova;
  campo('ob-nome').value = rascunho.nome;
  campo('ob-nome').disabled = obra;
  campo('campo-copiar-config').hidden = !nova;
  campo('parte-pessoas').hidden = nova;
  for (const k of Object.keys(NOMES_DAS_PERMISSOES)) {
    definirChave(`ob-perm-${k}`, rascunho.permissoes?.[k] === true);
    campo(`ob-perm-${k}`).disabled = obra;
  }
  for (const id of ['parte-local', 'parte-mapas', 'parte-json', 'rodape-obra']) campo(id).hidden = obra;
  campo('abrir-mapas-obra').hidden = nova;
  campo('parte-json').open = false;
  campo('salvar-filial').textContent = nova ? 'Criar obra' : 'Salvar obra';
  preencherCamposDaConfig();
  escreverJsonDaObra();
  mostrarErro('erro-filial', '');
  atualizarPessoasDaObra();
  obraAoAbrir = retratoDaObra();
  atualizarRodapeDaObra();
  renderizarListaDeObras();
  if (!obra) sugerirTrechos(nova ? campo('ob-copiar').value : rascunho.id);
}

function abrirObra(id) {
  const f = filialPorId(id);
  if (!f) {
    obraAberta = null;
    rascunhoObra = null;
    campo('detalhe-obra').hidden = true;
    renderizarListaDeObras();
    return;
  }
  obraAberta = f.id;
  mostrarObra({
    nova: false,
    id: f.id,
    nome: f.nome,
    config: copiar(objeto(f.config)),
    permissoes: f.permissoes_adm || PERMISSOES_PADRAO_DA_OBRA,
  });
}

function abrirNovaObra() {
  if (salvandoObra || !podeDescartar(obraMudou())) return;
  const copiada = obraAberta || filiaisGestao[0]?.id || '';
  campo('ob-copiar').value = copiada;
  mostrarObra({
    nova: true,
    id: '',
    nome: '',
    config: copiar(objeto(filialPorId(copiada)?.config)),
    permissoes: PERMISSOES_PADRAO_DA_OBRA,
  });
  trazerParaATela(campo('detalhe-obra'));
  campo('ob-codigo').focus({ preventScroll: true });
}

function escolherObra(id) {
  if (salvandoObra) return;
  if (!rascunhoObra?.nova && id === obraAberta) {
    trazerParaATela(campo('detalhe-obra'));
    return;
  }
  if (!podeDescartar(obraMudou())) return;
  guardarObraDasConfiguracoes(id);
  abrirObra(id);
  trazerParaATela(campo('detalhe-obra'));
}

function aoEscolherConfigCopiada() {
  const antes = campo('ob-copiar').dataset.anterior ?? '';
  const copiada = campo('ob-copiar').value;
  if (!podeDescartar(erroDoJson || JSON.stringify(rascunhoObra.config) !== JSON.stringify(objeto(filialPorId(antes)?.config)))) {
    campo('ob-copiar').value = antes;
    return;
  }
  rascunhoObra.config = copiar(objeto(filialPorId(copiada)?.config));
  preencherCamposDaConfig();
  escreverJsonDaObra();
  atualizarRodapeDaObra();
  sugerirTrechos(copiada);
}

function aoMudarVias() {
  const primeira = limparEspacos(campo('ob-via-1').value);
  const segunda = limparEspacos(campo('ob-via-2').value);
  const inicio = campo('ob-via-inicio').value.trim();
  const deslocamento = campo('ob-via-deslocamento').value.trim();
  const vazias = !primeira && !segunda && !inicio && !deslocamento;
  erroDasVias = '';
  if (!vazias && (!primeira || !segunda)) {
    erroDasVias = 'Vias: preencha o nome das duas séries ou deixe os quatro campos em branco.';
  } else if ([inicio, deslocamento].some(n => n && !/^\d+$/.test(n))) {
    erroDasVias = 'Vias: a estaca e o deslocamento precisam ser números inteiros.';
  }
  if (erroDasVias) {
    atualizarRodapeDaObra();
    return;
  }
  mudarConfig((config) => {
    if (!vazias) {
      config.vias = {
        ...objeto(config.vias),
        primeira_serie: primeira,
        segunda_serie: segunda,
        inicio_segunda_serie: inicio ? Number(inicio) : null,
        deslocamento: deslocamento ? Number(deslocamento) : 0,
      };
    } else if (rascunhoObra.nova || 'vias' in configOriginal()) {
      config.vias = null;
    } else {
      delete config.vias;
    }
  });
}

function aoMudarUsaKm() {
  const ligada = chaveLigada('ob-usa-km');
  mudarConfig((config) => {
    if (ligada && !rascunhoObra.nova && !('usa_km' in configOriginal())) delete config.usa_km;
    else config.usa_km = ligada;
  });
}

function aoEditarJson() {
  let config = null;
  try {
    config = JSON.parse(campo('ob-config').value.trim() || '{}');
    erroDoJson = config && typeof config === 'object' && !Array.isArray(config)
      ? '' : 'A configuração precisa ser um objeto JSON ({ ... }).';
  } catch (e) {
    erroDoJson = `A configuração não é um JSON válido: ${e.message}`;
  }
  if (!erroDoJson) {
    rascunhoObra.config = config;
    preencherCamposDaConfig();
  }
  atualizarRodapeDaObra();
}

function renderizarTrechos() {
  for (const ul of document.querySelectorAll('.cfg-trechos')) {
    const lista = ul.dataset.lista;
    const itens = trechosDaConfig(rascunhoObra.config, lista).map((t, i) => `
      <li class="cfg-trecho">${h(t)}<button type="button" data-tirar="${i}" aria-label="Tirar ${h(t)}">${icone('fechar', 13)}</button></li>`);
    itens.push(listaComTrechoNovo === lista
      ? '<li><input class="cfg-campo-trecho" list="trechos-da-obra" maxlength="80" placeholder="Nome do trecho e Enter" aria-label="Nome do trecho"></li>'
      : `<li><button type="button" class="cfg-novo-trecho" data-novo aria-label="Incluir trecho em ${lista === 'trechos_sem_via' ? 'Trechos sem via' : 'Trechos sem estaca'}">${icone('mais', 13)}Trecho</button></li>`);
    ul.innerHTML = itens.join('');
  }
}

function listaDeTrechos(lista) {
  return document.querySelector(`.cfg-trechos[data-lista="${lista}"]`);
}

function terminarTrechoNovo(lista, valor, devolverFoco) {
  if (listaComTrechoNovo !== lista) return;
  listaComTrechoNovo = null;
  const trecho = semAcento(limparEspacos(valor)).toUpperCase();
  const atuais = trechosDaConfig(rascunhoObra.config, lista);
  if (trecho && atuais.some(t => semAcento(limparEspacos(t)).toUpperCase() === trecho)) {
    avisar(`${trecho} já está nesta lista.`);
  } else if (trecho) {
    mudarConfig((config) => { config[lista] = [...atuais, trecho]; });
  }
  renderizarTrechos();
  if (devolverFoco) listaDeTrechos(lista).querySelector('[data-novo]').focus();
}

function aoClicarNosTrechos(e) {
  const lista = e.currentTarget.dataset.lista;
  const tirar = e.target.closest('button[data-tirar]');
  if (tirar) {
    const atuais = trechosDaConfig(rascunhoObra.config, lista);
    atuais.splice(Number(tirar.dataset.tirar), 1);
    mudarConfig((config) => { config[lista] = atuais; });
    renderizarTrechos();
    listaDeTrechos(lista).querySelector('[data-novo], input')?.focus();
  } else if (e.target.closest('button[data-novo]')) {
    listaComTrechoNovo = lista;
    renderizarTrechos();
    listaDeTrechos(lista).querySelector('input').focus();
  }
}

function aoTeclarNosTrechos(e) {
  if (!e.target.matches('.cfg-campo-trecho') || (e.key !== 'Enter' && e.key !== 'Escape')) return;
  e.preventDefault();
  terminarTrechoNovo(e.currentTarget.dataset.lista, e.key === 'Enter' ? e.target.value : '', true);
}

function aoSairDoTrechoNovo(e) {
  if (e.target.matches('.cfg-campo-trecho')) terminarTrechoNovo(e.currentTarget.dataset.lista, e.target.value, false);
}

async function lerTrechosDaObra(id) {
  const { data } = await sb.from('dados_da_obra').select('arquivo')
    .eq('filial_id', id).eq('nome', 'SevNotaveis.csv').maybeSingle();
  if (!data?.arquivo) return [];
  const caminho = data.arquivo.split('/').map(encodeURIComponent).join('/');
  const resposta = await fetch(`${SUPABASE_URL}/storage/v1/object/public/dados/${caminho}`);
  if (!resposta.ok) return [];
  const bytes = new Uint8Array(await resposta.arrayBuffer());
  let texto;
  try {
    texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    texto = new TextDecoder('windows-1252').decode(bytes);
  }
  const trechos = texto.split(/\r?\n/).slice(1).map(l => semAcento(limparEspacos(l.split(';')[3])).toUpperCase());
  return [...new Set(trechos.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

async function sugerirTrechos(id) {
  const lista = campo('trechos-da-obra');
  lista.innerHTML = '';
  lista.dataset.obra = id;
  if (!id) return;
  try {
    if (!trechosDasObras.has(id)) trechosDasObras.set(id, await lerTrechosDaObra(id));
  } catch (e) {
    console.warn('Trechos da obra não carregados:', e);
    return;
  }
  if (lista.dataset.obra === id) {
    lista.innerHTML = trechosDasObras.get(id).map(t => `<option value="${h(t)}"></option>`).join('');
  }
}

async function salvarFilial() {
  if (!rascunhoObra || salvandoObra || modoObra()) return;
  if (!rascunhoObra.nova && !obraMudou()) return;
  const { nova } = rascunhoObra;
  const id = nova ? campo('ob-codigo').value.trim() : rascunhoObra.id;
  const nome = limparEspacos(campo('ob-nome').value);
  const permissoes = lerPermissoesDaFilial();
  const problema = erroDoJson || erroDasVias
    || (!id || !nome ? 'Informe o código e o nome da obra.' : '')
    || (nova && filialPorId(id) ? `Já existe a obra ${id}. Escolha ela na lista para editar.` : '');
  if (problema) {
    mostrarErro('erro-filial', problema);
    return;
  }
  const config = nova || JSON.stringify(rascunhoObra.config) !== rascunhoObra.configAoAbrir
    ? rascunhoObra.config : null;
  salvandoObra = true;
  atualizarRodapeDaObra();
  campo('form-filial').inert = true;
  let falha = '';
  try {
    const { error } = await sb.rpc('gestao_salvar_filial', {
      p_id: id, p_nome: nome, p_config: config, p_copiar_de: null, p_permissoes: permissoes,
    });
    if (error) throw error;
    registrarUso('filial_salva', { filial: id, nova, config: !!config, permissoes: descreverPermissoes(permissoes) });
    const salva = { ...(filialPorId(id) || { id, pessoas_app: 0, gestores: 0 }), nome, permissoes_adm: permissoes };
    if (config) salva.config = copiar(config);
    filiaisGestao = [...filiaisGestao.filter(f => f.id !== id), salva].sort((a, b) => a.id.localeCompare(b.id));
    rascunhoObra = null;
    abrirObra(id);
    avisar(`Obra ${id} salva.`);
    await carregarFiliais();
    renderizarUsuarios();
  } catch (e) {
    falha = textoDoErro(e);
  } finally {
    salvandoObra = false;
    campo('form-filial').inert = false;
    atualizarRodapeDaObra();
    if (falha) mostrarErro('erro-filial', falha);
  }
}

function descartarObra() {
  if (salvandoObra || !podeDescartar(obraMudou())) return;
  abrirObra(obraAberta || filiaisGestao[0]?.id);
}

function prepararTelaDoPapel() {
  const obra = modoObra();
  campo('campo-filtro-filial').hidden = obra;
  campo('botao-nova-filial').hidden = obra;
  campo('nota-obras').hidden = obra;
  if (obra) campo('texto-permissoes').textContent = 'A configuração da obra e as permissões do ADM da obra são definidas pelo ADMapp.';
  montarFiltrosDeAcesso();
}

async function iniciarPaginaGestao() {
  iniciarAbas(['usuarios', 'obras'], fecharMenuDoUsuario.bind(null, false));
  const acesso = await entrarNaPaginaRestrita({
    mostrarTela,
    permissao: 'usuarios',
    semPermissao: (p) => `O ADMapp não liberou a gestão de usuários para a obra ${p.filial}. Fale com o gestor geral.`,
  });
  if (!acesso) return;
  meuIdGestao = acesso.usuario.id;
  papelGestao = acesso.papel;
  prepararTopoDasConfiguracoes(acesso);
  prepararTelaDoPapel();
  mostrarTela('pagina-admin');
  await carregarFiliais();
  const guardada = obraDasConfiguracoes();
  abrirObra(filialPorId(guardada) ? guardada : filiaisGestao[0]?.id);
  await carregarUsuarios();
}

campo('busca-usuario').addEventListener('input', filtrarUsuariosDeNovo);
campo('filtro-filial-usuario').addEventListener('change', filtrarUsuariosDeNovo);
campo('filtros-acesso').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-acesso]');
  if (!b) return;
  filtroDeAcesso = b.dataset.acesso;
  filtrarUsuariosDeNovo();
});
campo('mais-usuarios').addEventListener('click', () => {
  usuariosMostrados += USUARIOS_POR_PAGINA;
  renderizarUsuarios();
});
campo('botao-novo-usuario').addEventListener('click', abrirNovoUsuario);
campo('corpo-usuarios').addEventListener('click', (e) => {
  const menu = e.target.closest('button[data-menu]');
  if (menu) {
    abrirMenuDoUsuario(menu);
    return;
  }
  const nome = e.target.closest('button[data-editar]');
  if (nome) fazerComUsuario('editar', usuarioPorId(nome.dataset.editar));
});
campo('menu-usuario').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-acao]');
  if (!b) return;
  const u = usuarioPorId(campo('menu-usuario').dataset.id);
  fecharMenuDoUsuario(true);
  fazerComUsuario(b.dataset.acao, u);
});
campo('menu-usuario').addEventListener('keydown', aoTeclarNoMenu);
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#menu-usuario, button[data-menu]')) fecharMenuDoUsuario();
});
window.addEventListener('scroll', () => fecharMenuDoUsuario(), { passive: true, capture: true });
window.addEventListener('resize', () => fecharMenuDoUsuario());

for (const id of ['us-app', 'us-painel', 'us-admin']) campo(id).addEventListener('change', atualizarCamposDeAcesso);
campo('form-usuario').addEventListener('submit', (e) => { e.preventDefault(); salvarUsuario(); });
campo('cancelar-usuario').addEventListener('click', fecharEdicaoUsuario);
campo('fechar-usuario').addEventListener('click', fecharEdicaoUsuario);
campo('senha-usuario').addEventListener('click', () => fazerComUsuario('senha', usuarioEmEdicao));
campo('bloquear-usuario').addEventListener('click', () => fazerComUsuario('bloquear', usuarioEmEdicao));
campo('copiar-senha').addEventListener('click', () => copiarTexto(campo('senha-gerada').textContent, 'Senha'));
campo('copiar-mensagem').addEventListener('click', () => copiarTexto(campo('mensagem-senha').value, 'Mensagem'));
campo('fechar-senha').addEventListener('click', () => campo('dialogo-senha').close());
campo('ok-confirmar').addEventListener('click', executarConfirmacao);
campo('cancelar-confirmar').addEventListener('click', () => campo('dialogo-confirmar').close());

campo('botao-nova-filial').addEventListener('click', abrirNovaObra);
campo('lista-filiais').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-obra]');
  if (b) escolherObra(b.dataset.obra);
});
campo('form-filial').addEventListener('submit', (e) => { e.preventDefault(); salvarFilial(); });
campo('descartar-filial').addEventListener('click', descartarObra);
for (const id of ['ob-codigo', 'ob-nome']) campo(id).addEventListener('input', atualizarRodapeDaObra);
for (const k of Object.keys(NOMES_DAS_PERMISSOES)) campo(`ob-perm-${k}`).addEventListener('change', atualizarRodapeDaObra);
campo('ob-copiar').addEventListener('focus', (e) => { e.target.dataset.anterior = e.target.value; });
campo('ob-copiar').addEventListener('change', (e) => {
  aoEscolherConfigCopiada();
  e.target.dataset.anterior = e.target.value;
});
campo('ob-usa-km').addEventListener('change', aoMudarUsaKm);
campo('campos-vias').addEventListener('input', aoMudarVias);
campo('ob-fuso').addEventListener('change', (e) => mudarConfig((config) => { config.fuso_utm = Number(e.target.value); }));
campo('ob-hemisferio').addEventListener('change', (e) => mudarConfig((config) => { config.hemisferio_sul = e.target.value === 'sul'; }));
campo('ob-config').addEventListener('input', aoEditarJson);
for (const ul of document.querySelectorAll('.cfg-trechos')) {
  ul.addEventListener('click', aoClicarNosTrechos);
  ul.addEventListener('keydown', aoTeclarNosTrechos);
  ul.addEventListener('focusout', aoSairDoTrechoNovo);
}
campo('ver-usuarios-obra').addEventListener('click', () => {
  if (modoObra()) return;
  campo('filtro-filial-usuario').value = obraAberta || '';
  campo('busca-usuario').value = '';
  filtroDeAcesso = '';
  filtrarUsuariosDeNovo();
});
campo('abrir-mapas-obra').addEventListener('click', () => guardarObraDasConfiguracoes(obraAberta));

window.addEventListener('beforeunload', (e) => {
  if (usuarioMudou() || obraMudou()) e.preventDefault();
});
campo('botao-tema').addEventListener('click', alternarTema);
campo('botao-sair').addEventListener('click', sairDaPaginaRestrita);

iniciarPaginaGestao();
