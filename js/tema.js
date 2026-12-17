const CHAVE_TEMA = 'painel_rdo_tema';

const ICONES_DO_TEMA = {
  claro: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  escuro: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
};

function temaInicial() {
  try {
    const salvo = localStorage.getItem(CHAVE_TEMA);
    if (salvo === 'claro' || salvo === 'escuro') return salvo;
  } catch (e) {
  }
  return window.matchMedia
      && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'escuro'
    : 'claro';
}

function aplicarTema(tema) {
  document.documentElement.dataset.tema = tema;

  const botao = document.getElementById('botao-tema');
  if (botao && botao.hasAttribute('data-icone')) {
    const outro = tema === 'escuro' ? 'claro' : 'escuro';
    botao.innerHTML = ICONES_DO_TEMA[outro];
    botao.title = `Usar tema ${outro}`;
    botao.setAttribute('aria-label', botao.title);
  } else if (botao) {
    botao.textContent = tema === 'escuro' ? '☀ Claro' : '☾ Escuro';
  }

  try {
    localStorage.setItem(CHAVE_TEMA, tema);
  } catch (e) {
  }

  if (typeof redesenharGrafico === 'function') redesenharGrafico();
}

function alternarTema() {
  aplicarTema(document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro');
}

function marcarTopoRolado() {
  const topo = document.querySelector('header.topo');
  if (topo) topo.classList.toggle('rolado', window.scrollY > 4);
}

window.addEventListener('scroll', marcarTopoRolado, { passive: true });
