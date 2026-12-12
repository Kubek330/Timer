"""Składa całą aplikację w jeden plik HTML (podgląd do udostępnienia w Claude).

Uruchomienie: python3 tools/build_preview.py WYJŚCIE.html
Czcionki trafiają do CSS jako data URI, a skrypty są wklejane w kolejności z index.html.
"""
import base64
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')


def read(rel, mode='r'):
    with open(os.path.join(ROOT, rel), mode) as f:
        return f.read()


def main(out):
    html = read('index.html')
    css = read('css/style.css')
    # czcionki z ../fonts/ jako data URI
    for name in re.findall(r"url\('\.\./fonts/([^']+)'\)", css):
        data = base64.b64encode(read('fonts/' + name, 'rb')).decode()
        css = css.replace(f"url('../fonts/{name}')", f'url(data:font/woff2;base64,{data})')
    head = re.search(r'<head>(.*?)</head>', html, re.S).group(1)
    body = re.search(r'<body>(.*?)</body>', html, re.S).group(1)
    icon = re.search(r'<link rel="icon"[^>]*>', head).group(0)
    scripts = re.findall(r'<script src="([^"]+)"></script>', body)
    body = re.sub(r'\s*<script src="[^"]+"></script>', '', body)
    js = ''.join('<script>\n' + read(src) + '\n</script>\n' for src in scripts)
    page = f'''<title>CubeClock</title>
<meta name="theme-color" content="#0b0b0c">
{icon}
<style>
{css}
</style>
<script>document.documentElement.lang = 'pl'; document.documentElement.dataset.ccTheme = 'dark';</script>
{body}
{js}'''
    with open(out, 'w') as f:
        f.write(page)
    print('zbudowano', out, len(page), 'znaków,', len(scripts), 'skryptów')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'cubeclock-preview.html')
