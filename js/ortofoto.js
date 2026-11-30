const TAMANHO_DO_TIPO_TIFF = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };
const COMPRESSOES_DA_ORTOFOTO = { 1: 'sem compressão', 5: 'LZW', 7: 'JPEG', 8: 'Deflate', 32946: 'Deflate', 32773: 'PackBits', 50001: 'WebP' };
const LIMITE_DO_CACHE_DA_ORTOFOTO = 160 * 1048576;
const LINHAS_MINIMAS_DO_BLOCO_EM_FAIXAS = 256;
const AREA_MAXIMA_DA_MONTAGEM = 16 * 1048576;

async function lerFatiaDoArquivo(arquivo, inicio, tamanho) {
  return new Uint8Array(await arquivo.slice(inicio, inicio + tamanho).arrayBuffer());
}

function lerValoresTiff(dv, pos, tipo, quantidade, le) {
  const passo = TAMANHO_DO_TIPO_TIFF[tipo] || 1;
  const saida = new Array(quantidade);
  for (let i = 0; i < quantidade; i++) {
    const p = pos + i * passo;
    switch (tipo) {
      case 3: saida[i] = dv.getUint16(p, le); break;
      case 8: saida[i] = dv.getInt16(p, le); break;
      case 4: case 13: saida[i] = dv.getUint32(p, le); break;
      case 9: saida[i] = dv.getInt32(p, le); break;
      case 5: saida[i] = dv.getUint32(p, le) / (dv.getUint32(p + 4, le) || 1); break;
      case 10: saida[i] = dv.getInt32(p, le) / (dv.getInt32(p + 4, le) || 1); break;
      case 11: saida[i] = dv.getFloat32(p, le); break;
      case 12: saida[i] = dv.getFloat64(p, le); break;
      case 16: case 18: saida[i] = Number(dv.getBigUint64(p, le)); break;
      case 17: saida[i] = Number(dv.getBigInt64(p, le)); break;
      case 6: saida[i] = dv.getInt8(p); break;
      default: saida[i] = dv.getUint8(p);
    }
  }
  return saida;
}

async function lerIfdsDoTiff(arquivo) {
  const cabecalho = await lerFatiaDoArquivo(arquivo, 0, 16);
  const ordem = String.fromCharCode(cabecalho[0], cabecalho[1]);
  if (ordem !== 'II' && ordem !== 'MM') throw new Error('não é um arquivo TIFF');
  const le = ordem === 'II';
  const dvc = new DataView(cabecalho.buffer);
  const versao = dvc.getUint16(2, le);
  const big = versao === 43;
  if (!big && versao !== 42) throw new Error('não é um arquivo TIFF');
  const tamContagem = big ? 8 : 2, tamEntrada = big ? 20 : 12, tamDesloc = big ? 8 : 4;
  let proximo = big ? Number(dvc.getBigUint64(8, le)) : dvc.getUint32(4, le);
  const ifds = [];
  const vistos = new Set();
  while (proximo && !vistos.has(proximo) && ifds.length < 64 && proximo < arquivo.size) {
    vistos.add(proximo);
    const c = await lerFatiaDoArquivo(arquivo, proximo, tamContagem);
    const dc = new DataView(c.buffer);
    const n = big ? Number(dc.getBigUint64(0, le)) : dc.getUint16(0, le);
    const bloco = await lerFatiaDoArquivo(arquivo, proximo + tamContagem, n * tamEntrada + tamDesloc);
    const dv = new DataView(bloco.buffer);
    const tags = new Map();
    for (let i = 0; i < n; i++) {
      const p = i * tamEntrada;
      const tag = dv.getUint16(p, le);
      const tipo = dv.getUint16(p + 2, le);
      const quantidade = big ? Number(dv.getBigUint64(p + 4, le)) : dv.getUint32(p + 4, le);
      const tamanho = (TAMANHO_DO_TIPO_TIFF[tipo] || 1) * quantidade;
      const pv = p + (big ? 12 : 8);
      let valores;
      if (tamanho <= tamDesloc) {
        valores = lerValoresTiff(dv, pv, tipo, quantidade, le);
      } else {
        const desloc = big ? Number(dv.getBigUint64(pv, le)) : dv.getUint32(pv, le);
        const dados = await lerFatiaDoArquivo(arquivo, desloc, tamanho);
        valores = lerValoresTiff(new DataView(dados.buffer), 0, tipo, quantidade, le);
      }
      tags.set(tag, tipo === 2 ? new TextDecoder('latin1').decode(Uint8Array.from(valores)).replace(/\0+$/, '') : valores);
    }
    ifds.push(tags);
    if (bloco.length < n * tamEntrada + tamDesloc) break;
    proximo = big ? Number(dv.getBigUint64(n * tamEntrada, le)) : dv.getUint32(n * tamEntrada, le);
  }
  if (!ifds.length) throw new Error('o TIFF não tem imagem');
  return ifds;
}

function nivelDoTiff(t) {
  const um = (chave, padrao) => (t.has(chave) ? t.get(chave)[0] : padrao);
  const largura = um(256, 0), altura = um(257, 0);
  const ladrilhado = t.has(322);
  const linhasPorFaixa = Math.max(1, Math.min(um(278, altura), altura));
  const faixasPorBloco = ladrilhado ? 1 : Math.max(1, Math.ceil(LINHAS_MINIMAS_DO_BLOCO_EM_FAIXAS / linhasPorFaixa));
  const blocoW = ladrilhado ? um(322, largura) : largura;
  const blocoH = ladrilhado ? um(323, altura) : linhasPorFaixa * faixasPorBloco;
  const nodata = parseFloat(t.get(42113));
  return {
    largura, altura, ladrilhado, blocoW, blocoH, linhasPorFaixa, faixasPorBloco,
    porLinha: Math.ceil(largura / blocoW),
    offsets: t.get(ladrilhado ? 324 : 273) || [],
    contagens: t.get(ladrilhado ? 325 : 279) || [],
    amostras: um(277, 1),
    bits: t.get(258) || [1],
    compressao: um(259, 1),
    preditor: um(317, 1),
    fotometrica: um(262, 2),
    planar: um(284, 1),
    extras: t.get(338) || [],
    formato: um(339, 1),
    tabelasJpeg: t.has(347) ? Uint8Array.from(t.get(347)) : null,
    nodata: Number.isFinite(nodata) ? nodata : null,
  };
}

function conferirNivelDoTiff(n) {
  if (!n.largura || !n.altura || !n.offsets.length) throw new Error('o TIFF não tem imagem');
  if (n.bits.some(b => b !== 8) || n.formato !== 1) throw new Error(`a ortofoto tem ${n.bits[0]} bits por banda; exporte em 8 bits (RGB ou RGBA)`);
  if (n.planar !== 1 && n.amostras > 1) throw new Error('a ortofoto está com as bandas separadas; exporte com as bandas intercaladas (INTERLEAVE=PIXEL)');
  if (!COMPRESSOES_DA_ORTOFOTO[n.compressao]) throw new Error(`a compressão do TIFF (código ${n.compressao}) não é suportada; exporte com LZW, Deflate ou JPEG`);
  if (![0, 1, 2, 6].includes(n.fotometrica)) throw new Error('a ortofoto não está em RGB nem em tons de cinza');
  if (![1, 2].includes(n.preditor)) throw new Error('o preditor do TIFF não é suportado; exporte sem preditor ou com preditor horizontal');
}

function chavesGeoDoTiff(t) {
  const dir = t.get(34735);
  const chaves = new Map();
  if (!dir || dir.length < 4) return chaves;
  const duplos = t.get(34736) || [];
  const texto = typeof t.get(34737) === 'string' ? t.get(34737) : '';
  for (let i = 0; i < dir[3]; i++) {
    const [chave, local, quantidade, valor] = dir.slice(4 + i * 4, 8 + i * 4);
    if (local === 0) chaves.set(chave, valor);
    else if (local === 34736) chaves.set(chave, quantidade === 1 ? duplos[valor] : duplos.slice(valor, valor + quantidade));
    else if (local === 34737) chaves.set(chave, texto.substr(valor, quantidade).replace(/\|$/, ''));
  }
  return chaves;
}

function datumPeloSemieixo(a) {
  if (!Number.isFinite(a)) return null;
  if (Math.abs(a - 6378137) < 1) return 'ok';
  if (Math.abs(a - 6378160) < 1) return 'SAD69';
  if (Math.abs(a - 6378388) < 1) return 'Córrego Alegre';
  return 'outro';
}

function sistemaPeloCodigoEpsg(codigo) {
  if (codigo >= 31978 && codigo <= 31985) return { fuso: codigo - 31960, sul: true, datum: 'ok' };
  if (codigo >= 31972 && codigo <= 31976) return { fuso: codigo - 31954, sul: false, datum: 'ok' };
  if (codigo >= 32701 && codigo <= 32760) return { fuso: codigo - 32700, sul: true, datum: 'ok' };
  if (codigo >= 32601 && codigo <= 32660) return { fuso: codigo - 32600, sul: false, datum: 'ok' };
  if (codigo >= 29177 && codigo <= 29185) return { fuso: codigo - 29160, sul: true, datum: 'SAD69' };
  if (codigo >= 29187 && codigo <= 29195) return { fuso: codigo - 29170, sul: true, datum: 'SAD69' };
  if (codigo >= 22521 && codigo <= 22525) return { fuso: codigo - 22500, sul: true, datum: 'Córrego Alegre' };
  return null;
}

function sistemaDasChavesGeo(chaves) {
  if (chaves.get(1024) === 2) return { geografico: true };
  const porEpsg = sistemaPeloCodigoEpsg(chaves.get(3072));
  if (porEpsg) return porEpsg;
  const semieixo = chaves.get(2057);
  const elipsoide = { 7019: 6378137, 7030: 6378137, 7050: 6378160, 7022: 6378388 }[chaves.get(2056)];
  const geografico = { 4674: 6378137, 4326: 6378137, 4618: 6378160, 4291: 6378160, 4225: 6378388 }[chaves.get(2048)];
  const datum = datumPeloSemieixo(Number.isFinite(semieixo) ? semieixo : (elipsoide || geografico));
  const projecao = chaves.get(3074);
  if (projecao >= 16001 && projecao <= 16060) return { fuso: projecao - 16000, sul: false, datum };
  if (projecao >= 16101 && projecao <= 16160) return { fuso: projecao - 16100, sul: true, datum };
  const meridiano = chaves.get(3088);
  if (chaves.get(3075) === 1 && Number.isFinite(meridiano)) {
    return { fuso: Math.round((meridiano + 183) / 6), sul: (chaves.get(3083) || 0) >= 5000000, datum };
  }
  return null;
}

function sistemaDoPrj(texto) {
  const t = String(texto || '').trim();
  if (!t) return null;
  if (/^GEOGCS/i.test(t)) return { geografico: true };
  const zona = /UTM[ _]zone[ _](\d{1,2})\s*([NS])/i.exec(t);
  const esferoide = /SPHEROID\s*\[\s*"[^"]*"\s*,\s*([\d.]+)/i.exec(t);
  const datum = esferoide ? datumPeloSemieixo(Number(esferoide[1])) : null;
  if (zona) return { fuso: Number(zona[1]), sul: zona[2].toUpperCase() === 'S', datum };
  const meridiano = /central_meridian"?\s*,\s*(-?[\d.]+)/i.exec(t);
  const falsoNorte = /false_northing"?\s*,\s*(-?[\d.]+)/i.exec(t);
  if (/Transverse_Mercator/i.test(t) && meridiano) {
    return { fuso: Math.round((Number(meridiano[1]) + 183) / 6), sul: Number(falsoNorte?.[1] || 0) >= 5000000, datum };
  }
  return null;
}

function georreferenciaDoMundo(texto) {
  const v = String(texto || '').trim().split(/\s+/).map(Number);
  if (v.length < 6 || !v.every(Number.isFinite)) throw new Error('o arquivo de coordenadas (.tfw) está incompleto');
  const [a, d, b, e, c, f] = v;
  if (Math.abs(b) > 1e-9 || Math.abs(d) > 1e-9) throw new Error('a ortofoto está rotacionada; exporte alinhada ao norte');
  return { x0: c - a / 2, y0: f - e / 2, sx: a, sy: -e };
}

function georreferenciaDoTiff(t, chaves) {
  const escala = t.get(33550);
  const ponto = t.get(33922);
  const matriz = t.get(34264);
  let g = null;
  if (escala && ponto && ponto.length >= 6) {
    g = { sx: escala[0], sy: escala[1], x0: ponto[3] - ponto[0] * escala[0], y0: ponto[4] + ponto[1] * escala[1] };
  } else if (matriz && matriz.length >= 16) {
    if (Math.abs(matriz[1]) > 1e-9 || Math.abs(matriz[4]) > 1e-9) throw new Error('a ortofoto está rotacionada; exporte alinhada ao norte');
    g = { sx: matriz[0], sy: -matriz[5], x0: matriz[3], y0: matriz[7] };
  }
  if (g && chaves.get(1025) === 2) {
    g.x0 -= g.sx / 2;
    g.y0 += g.sy / 2;
  }
  return g;
}

async function abrirOrtofoto(arquivo, auxiliares, def) {
  const ifds = await lerIfdsDoTiff(arquivo);
  const principal = ifds.find(t => ((t.get(254) || [0])[0] & 5) === 0) || ifds[0];
  const niveis = ifds
    .filter(t => t === principal || ((t.get(254) || [0])[0] & 5) === 1)
    .map(nivelDoTiff)
    .filter(n => n.largura > 0 && n.altura > 0)
    .sort((a, b) => b.largura - a.largura);
  conferirNivelDoTiff(niveis[0]);
  for (const n of niveis) {
    if (n.nodata === null) n.nodata = niveis[0].nodata;
  }
  const usaveis = niveis.filter((n, i) => {
    if (i === 0) return true;
    try { conferirNivelDoTiff(n); return true; } catch { return false; }
  });
  const chaves = chavesGeoDoTiff(principal);
  let geo = georreferenciaDoTiff(principal, chaves);
  if (!geo && auxiliares.mundo) geo = georreferenciaDoMundo(await auxiliares.mundo.text());
  if (!geo) throw new Error('não tem coordenadas; escolha junto o arquivo .tfw (ou .wld) com o mesmo nome');
  if (!(geo.sx > 0 && geo.sy > 0)) throw new Error('as coordenadas da ortofoto estão inválidas');
  const sistema = sistemaDasChavesGeo(chaves) || sistemaDoPrj(auxiliares.prj ? await auxiliares.prj.text() : '');
  if (sistema?.geografico) throw new Error('está em latitude/longitude; exporte em UTM (SIRGAS 2000)');
  if (sistema && sistema.datum && sistema.datum !== 'ok' && sistema.datum !== 'outro') {
    throw new Error(`está em ${sistema.datum}; exporte em SIRGAS 2000 (a diferença chega a dezenas de metros)`);
  }
  if (sistema && (sistema.fuso !== def.fuso || sistema.sul !== def.sul)) {
    throw new Error(`está no fuso ${sistema.fuso}${sistema.sul ? 'S' : 'N'} e a obra no fuso ${def.fuso}${def.sul ? 'S' : 'N'}`);
  }
  const base = niveis[0];
  const larguraEmMetros = base.largura * geo.sx;
  const alturaEmMetros = base.altura * geo.sy;
  const oeste = Math.max(geo.x0, def.swE), leste = Math.min(geo.x0 + larguraEmMetros, def.neE);
  const sul = Math.max(geo.y0 - alturaEmMetros, def.swN), norte = Math.min(geo.y0, def.neN);
  const areaNaGrade = Math.max(0, leste - oeste) * Math.max(0, norte - sul);
  if (!areaNaGrade) throw new Error('fica fora da área deste mapa; confira se é do trecho certo');
  return {
    arquivo,
    nome: arquivo.name,
    niveis: usaveis,
    x0: geo.x0,
    y0: geo.y0,
    res: geo.sx,
    larguraEmMetros,
    alturaEmMetros,
    areaNaGrade,
    cobertura: areaNaGrade / ((def.neE - def.swE) * (def.neN - def.swN)),
    semSistema: !sistema,
    cache: new Map(),
    bytesNoCache: 0,
  };
}

function descomprimirLzw(entrada, tamanho) {
  const saida = new Uint8Array(tamanho);
  const prefixo = new Int16Array(4096);
  const sufixo = new Uint8Array(4096);
  const primeiro = new Uint8Array(4096);
  const comprimento = new Int32Array(4096);
  for (let i = 0; i < 256; i++) {
    prefixo[i] = -1;
    sufixo[i] = i;
    primeiro[i] = i;
    comprimento[i] = 1;
  }
  let livre = 258, largura = 9, anterior = -1, pos = 0;
  let buffer = 0, bits = 0, i = 0;
  const n = entrada.length;
  const escrever = (codigo) => {
    const len = comprimento[codigo];
    let p = pos + len - 1;
    for (let c = codigo; c !== -1; c = prefixo[c]) {
      if (p < tamanho) saida[p] = sufixo[c];
      p--;
    }
    pos += len;
  };
  while (pos < tamanho) {
    while (bits < largura) {
      if (i >= n) return saida;
      buffer = ((buffer << 8) | entrada[i++]) & 0xffffff;
      bits += 8;
    }
    const codigo = (buffer >>> (bits - largura)) & ((1 << largura) - 1);
    bits -= largura;
    if (codigo === 257) break;
    if (codigo === 256) {
      livre = 258;
      largura = 9;
      anterior = -1;
      continue;
    }
    if (anterior === -1) {
      if (codigo > 255) break;
      escrever(codigo);
      anterior = codigo;
      continue;
    }
    if (codigo < livre) {
      if (livre < 4096) {
        prefixo[livre] = anterior;
        sufixo[livre] = primeiro[codigo];
        primeiro[livre] = primeiro[anterior];
        comprimento[livre] = comprimento[anterior] + 1;
        livre++;
      }
      escrever(codigo);
    } else {
      if (livre >= 4096) break;
      prefixo[livre] = anterior;
      sufixo[livre] = primeiro[anterior];
      primeiro[livre] = primeiro[anterior];
      comprimento[livre] = comprimento[anterior] + 1;
      livre++;
      escrever(livre - 1);
    }
    anterior = codigo;
    if (livre + 1 >= (1 << largura) && largura < 12) largura++;
  }
  return saida;
}

function descomprimirPackBits(entrada, tamanho) {
  const saida = new Uint8Array(tamanho);
  let i = 0, o = 0;
  while (i < entrada.length && o < tamanho) {
    const n = (entrada[i++] << 24) >> 24;
    if (n >= 0) {
      const qtd = Math.min(n + 1, tamanho - o, entrada.length - i);
      saida.set(entrada.subarray(i, i + qtd), o);
      i += n + 1;
      o += n + 1;
    } else if (n !== -128) {
      saida.fill(entrada[i++], o, Math.min(tamanho, o - n + 1));
      o += -n + 1;
    }
  }
  return saida;
}

async function descomprimirBlocoDaOrtofoto(n, dados, tamanho) {
  let saida;
  if (n.compressao === 1) saida = dados;
  else if (n.compressao === 5) saida = descomprimirLzw(dados, tamanho);
  else if (n.compressao === 32773) saida = descomprimirPackBits(dados, tamanho);
  else {
    const fluxo = new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate'));
    saida = new Uint8Array(await new Response(fluxo).arrayBuffer());
  }
  if (saida.length < tamanho) {
    const completa = new Uint8Array(tamanho);
    completa.set(saida);
    saida = completa;
  }
  return saida;
}

function desfazerPreditor(px, largura, linhas, amostras) {
  const passo = largura * amostras;
  for (let y = 0; y < linhas; y++) {
    const fim = (y + 1) * passo;
    for (let i = y * passo + amostras; i < fim; i++) px[i] += px[i - amostras];
  }
}

function rgbaDaOrtofoto(px, largura, altura, n) {
  const total = largura * altura;
  const s = n.amostras;
  const cinza = n.fotometrica === 0 || n.fotometrica === 1;
  const cores = cinza ? 1 : 3;
  const alfa = s > cores && [1, 2].includes(n.extras[0]) ? cores : -1;
  if (!cinza && s === 4 && alfa === 3 && n.extras[0] === 2) {
    return new Uint8ClampedArray(px.buffer, px.byteOffset, total * 4);
  }
  const rgba = new Uint8ClampedArray(total * 4);
  const pre = alfa >= 0 && n.extras[0] === 1;
  const nd = alfa < 0 && n.nodata !== null ? n.nodata : null;
  for (let i = 0, j = 0, k = 0; i < total; i++, j += s, k += 4) {
    let r, g, b;
    if (cinza) {
      r = g = b = n.fotometrica === 0 ? 255 - px[j] : px[j];
    } else {
      r = px[j];
      g = px[j + 1];
      b = px[j + 2];
    }
    let a = alfa >= 0 ? px[j + alfa] : 255;
    if (nd !== null && px[j] === nd && (cinza || (px[j + 1] === nd && px[j + 2] === nd))) a = 0;
    if (pre && a > 0 && a < 255) {
      r = r * 255 / a;
      g = g * 255 / a;
      b = b * 255 / a;
    }
    rgba[k] = r;
    rgba[k + 1] = g;
    rgba[k + 2] = b;
    rgba[k + 3] = a;
  }
  return rgba;
}

function imagemComprimidaDaOrtofoto(n, dados) {
  let bytes = dados;
  if (n.compressao === 7 && n.tabelasJpeg && n.tabelasJpeg.length > 4 && dados[0] === 0xff && dados[1] === 0xd8) {
    const t = n.tabelasJpeg;
    bytes = new Uint8Array(t.length - 2 + dados.length - 2);
    bytes.set(t.subarray(0, t.length - 2), 0);
    bytes.set(dados.subarray(2), t.length - 2);
  }
  return createImageBitmap(new Blob([bytes], { type: n.compressao === 7 ? 'image/jpeg' : 'image/webp' }));
}

async function lerPedacosDaOrtofoto(arquivo, n, indices) {
  const validos = indices.filter(i => n.contagens[i] > 0);
  const contiguo = validos.length > 1 && validos.every((idx, k) => k === 0 || n.offsets[idx] === n.offsets[validos[k - 1]] + n.contagens[validos[k - 1]]);
  if (contiguo) {
    const inicio = n.offsets[validos[0]];
    const tudo = await lerFatiaDoArquivo(arquivo, inicio, n.offsets[validos.at(-1)] + n.contagens[validos.at(-1)] - inicio);
    return indices.map(i => (n.contagens[i] > 0 ? tudo.subarray(n.offsets[i] - inicio, n.offsets[i] - inicio + n.contagens[i]) : null));
  }
  return Promise.all(indices.map(i => (n.contagens[i] > 0 ? lerFatiaDoArquivo(arquivo, n.offsets[i], n.contagens[i]) : null)));
}

async function decodificarBlocoDaOrtofoto(arquivo, n, bx, by) {
  const comprimida = n.compressao === 7 || n.compressao === 50001;
  if (n.ladrilhado) {
    const [dados] = await lerPedacosDaOrtofoto(arquivo, n, [by * n.porLinha + bx]);
    if (!dados) return createImageBitmap(new ImageData(n.blocoW, n.blocoH));
    if (comprimida) return imagemComprimidaDaOrtofoto(n, dados);
    const px = await descomprimirBlocoDaOrtofoto(n, dados, n.blocoW * n.blocoH * n.amostras);
    if (n.preditor === 2) desfazerPreditor(px, n.blocoW, n.blocoH, n.amostras);
    return createImageBitmap(new ImageData(rgbaDaOrtofoto(px, n.blocoW, n.blocoH, n), n.blocoW, n.blocoH));
  }
  const primeira = by * n.faixasPorBloco;
  const indices = [];
  for (let f = primeira; f < Math.min(n.offsets.length, primeira + n.faixasPorBloco); f++) indices.push(f);
  const linhasDoBloco = Math.max(1, Math.min(n.blocoH, n.altura - primeira * n.linhasPorFaixa));
  const pedacos = await lerPedacosDaOrtofoto(arquivo, n, indices);
  if (comprimida) {
    const tela = document.createElement('canvas');
    tela.width = n.largura;
    tela.height = linhasDoBloco;
    const ctx = tela.getContext('2d');
    for (const [k, dados] of pedacos.entries()) {
      if (!dados) continue;
      const bitmap = await imagemComprimidaDaOrtofoto(n, dados);
      ctx.drawImage(bitmap, 0, k * n.linhasPorFaixa);
      bitmap.close?.();
    }
    return createImageBitmap(tela);
  }
  const porLinha = n.largura * n.amostras;
  const px = new Uint8Array(porLinha * linhasDoBloco);
  for (const [k, dados] of pedacos.entries()) {
    const linhas = Math.min(n.linhasPorFaixa, linhasDoBloco - k * n.linhasPorFaixa);
    if (!dados || linhas <= 0) continue;
    const faixa = await descomprimirBlocoDaOrtofoto(n, dados, porLinha * linhas);
    if (n.preditor === 2) desfazerPreditor(faixa, n.largura, linhas, n.amostras);
    px.set(faixa.subarray(0, porLinha * linhas), k * n.linhasPorFaixa * porLinha);
  }
  return createImageBitmap(new ImageData(rgbaDaOrtofoto(px, n.largura, linhasDoBloco, n), n.largura, linhasDoBloco));
}

function limparCacheDaOrtofoto(o, tudo = false) {
  for (const [chave, item] of o.cache) {
    if (!tudo && o.bytesNoCache <= LIMITE_DO_CACHE_DA_ORTOFOTO) break;
    if (!item.bitmap) continue;
    item.bitmap.close?.();
    o.bytesNoCache -= item.bytes;
    o.cache.delete(chave);
  }
}

function blocoDaOrtofoto(o, nivel, bx, by) {
  const chave = `${nivel}/${bx}/${by}`;
  const existente = o.cache.get(chave);
  if (existente) {
    o.cache.delete(chave);
    o.cache.set(chave, existente);
    return existente.promessa;
  }
  const item = { promessa: null, bitmap: null, bytes: 0 };
  item.promessa = decodificarBlocoDaOrtofoto(o.arquivo, o.niveis[nivel], bx, by).then((bitmap) => {
    item.bitmap = bitmap;
    item.bytes = bitmap.width * bitmap.height * 4;
    o.bytesNoCache += item.bytes;
    limparCacheDaOrtofoto(o);
    return bitmap;
  }, (e) => {
    o.cache.delete(chave);
    throw e;
  });
  o.cache.set(chave, item);
  return item.promessa;
}

function nivelDaOrtofotoParaResolucao(o, res) {
  let escolhido = 0;
  o.niveis.forEach((n, i) => {
    if (o.larguraEmMetros / n.largura <= res * 1.01) escolhido = i;
  });
  return escolhido;
}

let telaDeMontagemDaOrtofoto = null;

async function desenharOrtofotos(ctx, ortofotos, largura, altura, oeste, norte, leste, sul) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (let k = ortofotos.length - 1; k >= 0; k--) {
    const o = ortofotos[k];
    const nivel = nivelDaOrtofotoParaResolucao(o, (leste - oeste) / largura);
    const n = o.niveis[nivel];
    const rx = o.larguraEmMetros / n.largura;
    const ry = o.alturaEmMetros / n.altura;
    const px0 = (oeste - o.x0) / rx, px1 = (leste - o.x0) / rx;
    const py0 = (o.y0 - norte) / ry, py1 = (o.y0 - sul) / ry;
    const cx0 = Math.max(0, Math.floor(px0)), cx1 = Math.min(n.largura, Math.ceil(px1));
    const cy0 = Math.max(0, Math.floor(py0)), cy1 = Math.min(n.altura, Math.ceil(py1));
    if (cx1 <= cx0 || cy1 <= cy0) continue;
    const escX = largura / (px1 - px0), escY = altura / (py1 - py0);
    const mw = cx1 - cx0, mh = cy1 - cy0;
    const direto = mw * mh > AREA_MAXIMA_DA_MONTAGEM;
    let ct = null;
    if (!direto) {
      telaDeMontagemDaOrtofoto ||= document.createElement('canvas');
      const tela = telaDeMontagemDaOrtofoto;
      if (tela.width < mw || tela.height < mh) {
        tela.width = Math.max(tela.width, mw);
        tela.height = Math.max(tela.height, mh);
      }
      ct = tela.getContext('2d');
      ct.clearRect(0, 0, mw, mh);
    }
    for (let by = Math.floor(cy0 / n.blocoH); by * n.blocoH < cy1; by++) {
      for (let bx = Math.floor(cx0 / n.blocoW); bx * n.blocoW < cx1; bx++) {
        const bitmap = await blocoDaOrtofoto(o, nivel, bx, by);
        if (!direto) {
          ct.drawImage(bitmap, bx * n.blocoW - cx0, by * n.blocoH - cy0);
          continue;
        }
        const sx0 = Math.max(cx0, bx * n.blocoW), sx1 = Math.min(cx1, bx * n.blocoW + bitmap.width);
        const sy0 = Math.max(cy0, by * n.blocoH), sy1 = Math.min(cy1, by * n.blocoH + bitmap.height);
        if (sx1 <= sx0 || sy1 <= sy0) continue;
        ctx.drawImage(bitmap, sx0 - bx * n.blocoW, sy0 - by * n.blocoH, sx1 - sx0, sy1 - sy0,
          (sx0 - px0) * escX, (sy0 - py0) * escY, (sx1 - sx0) * escX, (sy1 - sy0) * escY);
      }
    }
    if (!direto) ctx.drawImage(telaDeMontagemDaOrtofoto, 0, 0, mw, mh, (cx0 - px0) * escX, (cy0 - py0) * escY, mw * escX, mh * escY);
  }
}
