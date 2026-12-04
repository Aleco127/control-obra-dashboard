# -*- coding: utf-8 -*-
"""Smoke de la Maqueta 3D del portal. Uso: python scripts/qa/maqueta-smoke.py [--url http://127.0.0.1:8765/portal.html] [--out carpeta]  (las capturas llevan datos del cliente: no van al repositorio)
Necesita MAQUETA_QA_TOKEN (enlace de obra de 48 hex) y MAQUETA_QA_PREVIA (24 hex) en el entorno; sin ellos se omite."""
import os, sys, argparse
from playwright.sync_api import sync_playwright
ap = argparse.ArgumentParser(); ap.add_argument('--url', default='http://127.0.0.1:8765/portal.html'); ap.add_argument('--out', default=os.path.join(os.environ.get('TEMP', '.'), 'maqueta-qa')); a = ap.parse_args()
tok, prev = os.environ.get('MAQUETA_QA_TOKEN'), os.environ.get('MAQUETA_QA_PREVIA', '')
if not tok: print('omitido: falta MAQUETA_QA_TOKEN'); sys.exit(0)
os.makedirs(a.out, exist_ok=True); errores = []
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    for nombre, w, h in [('escritorio', 1440, 900), ('movil', 390, 844)]:
        pg = b.new_page(viewport={'width': w, 'height': h}, ignore_https_errors=True)
        pg.on('console', lambda m: errores.append(nombre + ': ' + m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errores.append(nombre + ': ' + str(e)))
        pg.goto(a.url + '?t=' + tok + ('&previa=' + prev if prev else '') + '#maqueta')
        pg.wait_for_selector('#mqCanvas', timeout=20000)
        pg.wait_for_selector('#mqLista .mq-fila >> nth=20', state='attached', timeout=40000)   # sin wait_for_function: la CSP de producción no admite eval
        pg.wait_for_timeout(1200); pg.screenshot(path=f'{a.out}/{nombre}_1_real.png')
        pg.evaluate("mqModo('final')"); pg.wait_for_timeout(600); pg.screenshot(path=f'{a.out}/{nombre}_2_final.png')
        pg.evaluate("mqModo('plan'); document.getElementById('mqRango').value=95; mqDia(95)"); pg.wait_for_timeout(600); pg.screenshot(path=f'{a.out}/{nombre}_3_plan.png')
        pg.evaluate("mqModo('real'); mqTab('conceptos')")
        pg.click('#mqLista details:nth-of-type(3) summary'); pg.click('#mqLista details:nth-of-type(3) .mq-fila:nth-of-type(3)'); pg.wait_for_timeout(700)
        assert pg.is_visible('#mqInfo'), 'no apareció la ficha del concepto'
        pg.screenshot(path=f'{a.out}/{nombre}_4_concepto.png', full_page=(nombre == 'movil'))
        pg.evaluate("mqElegir(null); mqTab('programa')"); pg.wait_for_timeout(300)
        pg.click('#mqLista .mq-fila >> nth=4'); pg.wait_for_timeout(700); pg.screenshot(path=f'{a.out}/{nombre}_5_actividad.png')
        ancho = pg.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
        assert ancho <= 1, f'{nombre}: desborde horizontal de {ancho}px'
        pg.close()
    b.close()
print('errores de consola:', errores or 'ninguno'); sys.exit(1 if errores else 0)
