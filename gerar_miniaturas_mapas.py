"""Gera as miniaturas dos mapas usadas em Configurações > Mapas.

Reduz cada img/mapas/<nome>.webp para img/mapas/mini/<nome>.webp. Só refaz as
que mudaram. O publicar.ps1 já chama este script.

Uso (na pasta painel):  python gerar_miniaturas_mapas.py
"""

from pathlib import Path

from PIL import Image

LARGURA_MAXIMA = 800
ALTURA_MAXIMA = 620

Image.MAX_IMAGE_PIXELS = None
ORIGEM = Path(__file__).resolve().parent / 'img' / 'mapas'
DESTINO = ORIGEM / 'mini'


def main():
    DESTINO.mkdir(exist_ok=True)
    originais = sorted(ORIGEM.glob('*.webp'))
    for antiga in DESTINO.glob('*.webp'):
        if not (ORIGEM / antiga.name).exists():
            antiga.unlink()
            print(f'{antiga.name}: apagada (o mapa não existe mais)')
    for original in originais:
        mini = DESTINO / original.name
        if mini.exists() and mini.stat().st_mtime >= original.stat().st_mtime:
            continue
        with Image.open(original) as imagem:
            imagem = imagem.convert('RGBA')
            area = imagem.getchannel('A').getbbox()
            if area:
                imagem = imagem.crop(area)
            imagem.thumbnail((LARGURA_MAXIMA, ALTURA_MAXIMA), Image.Resampling.LANCZOS)
            imagem.save(mini, 'WEBP', quality=82, method=6)
        print(f'{mini.name}: {imagem.width} x {imagem.height}, {mini.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()
