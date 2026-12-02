#!/usr/bin/env python3
"""Atualiza o ?v=... dos arquivos de painel/ citados no index.html.

O código do painel fica em painel/*.js e painel/painel.css. O index.html os
carrega com ?v=<impressão do conteúdo>, para o navegador baixar de novo só o
arquivo que mudou. Depois de editar qualquer arquivo de painel/, rode:

    python3 painel/versionar.py

(na raiz do repositório) e faça o commit junto.
"""
import hashlib
import pathlib
import re

raiz = pathlib.Path(__file__).resolve().parent.parent
index = raiz / 'index.html'
html = index.read_text(encoding='utf-8')


def trocar(m):
    caminho = m.group(1)
    arq = raiz / caminho
    if not arq.exists():
        raise SystemExit(f'arquivo não encontrado: {caminho}')
    v = hashlib.sha1(arq.read_text(encoding='utf-8').encode('utf-8')).hexdigest()[:8]
    return f'"{caminho}?v={v}"'


novo = re.sub(r'"(painel/[\w.-]+\.(?:js|css))\?v=[0-9a-f]*"', trocar, html)
if novo != html:
    index.write_text(novo, encoding='utf-8')
    print('index.html atualizado')
else:
    print('nada mudou')
