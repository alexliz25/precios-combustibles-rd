"""Importa el historial de precios desde el Excel de datos abiertos del MICM.

Se corre una sola vez (o cuando el MICM publique un Excel nuevo). Las semanas que
ya están guardadas no se tocan; solo se agregan las que faltan.

Uso:
    python scripts/importar_historico.py                  # descarga el Excel oficial
    python scripts/importar_historico.py --url URL_XLSX
    python scripts/importar_historico.py --archivo precios.xlsx
    python scripts/importar_historico.py --ver            # muestra las primeras filas de cada hoja y sale
"""

from __future__ import annotations

import argparse
import io
import re
import sys
from datetime import date, datetime, timedelta

import openpyxl
import requests

from comun import MESES, PATRONES, guardar_datos, leer_datos, normalizar, numero_mes, resumen_github, semana_de_texto

URL_EXCEL = ("https://micm.gob.do/transparencias/datos-abiertos/precios-de-combustibles/"
             "precios-de-combustibles-2010-2026.xlsx")
CABECERAS = {"User-Agent": "Mozilla/5.0 (compatible; rastreador-precios-combustibles/1.0)"}
# Páginas donde se publica el enlace al Excel (el nombre cambia cada año)
PAGINAS_DATOS = [
    "https://datos.gob.do/dataset/precios-de-los-combustibles",
    "https://micm.gob.do/direcciones/combustibles/estadisticas-institucionales/historico-aviso-oficial-precios-de-combustibles/",
]


def buscar_excel() -> list[str]:
    """Busca en las páginas de datos abiertos los Excel de precios de combustibles, el más nuevo primero."""
    encontrados = []
    for pagina in PAGINAS_DATOS:
        try:
            resp = requests.get(pagina, headers=CABECERAS, timeout=40)
            if resp.ok:
                encontrados += re.findall(r'href="([^"]+\.xlsx)"', resp.text, flags=re.I)
        except requests.RequestException:
            pass
    utiles = [u for u in dict.fromkeys(encontrados) if "combustible" in normalizar(u)]
    return sorted(utiles, reverse=True)


def abrir_libro(args) -> openpyxl.Workbook:
    if args.archivo:
        return openpyxl.load_workbook(args.archivo, read_only=True, data_only=True)
    candidatos = [args.url] if args.url else [URL_EXCEL] + buscar_excel()
    for url in candidatos:
        resp = requests.get(url, headers=CABECERAS, timeout=120)
        if resp.ok and resp.content[:2] == b"PK":
            print(f"Excel: {url}")
            return openpyxl.load_workbook(io.BytesIO(resp.content), read_only=True, data_only=True)
        print(f"No sirvió ({resp.status_code}): {url}")
    raise SystemExit("No encontré el Excel del MICM. Córrelo con el enlace directo en el campo url.")


def buscar_cabecera(filas: list[tuple]) -> int | None:
    """La fila de títulos es la primera que menciona la gasolina premium."""
    for i, fila in enumerate(filas[:40]):
        if any(c is not None and re.search(PATRONES["gasolina_premium"], normalizar(c)) for c in fila):
            return i
    return None


def mapear_columnas(cabecera: tuple) -> tuple[dict[str, int], dict[str, int]]:
    combustibles, fechas = {}, {}
    for j, celda in enumerate(cabecera):
        if celda is None:
            continue
        titulo = normalizar(celda)
        for id_combustible, patron in PATRONES.items():
            if id_combustible not in combustibles and re.search(patron, titulo):
                combustibles[id_combustible] = j
                break
        else:
            for clave in ("desde", "hasta", "periodo", "semana", "fecha", "ano", "anio", "mes"):
                if clave not in fechas and re.search(rf"\b{clave}\b", titulo):
                    fechas[clave] = j
    # El Excel trae "Gasoil premium" (nombre viejo) y "Gasoil óptimo": se usa el óptimo y el premium solo de respaldo
    optimo = [j for j, c in enumerate(cabecera) if c is not None and re.search(r"gasoil\s*optimo", normalizar(c))]
    if optimo and combustibles.get("gasoil_optimo") != optimo[0]:
        combustibles["gasoil_premium_viejo"] = combustibles["gasoil_optimo"]
        combustibles["gasoil_optimo"] = optimo[0]
    return combustibles, fechas


def mes_de_celda(valor) -> int | None:
    """Acepta el mes escrito completo, abreviado o con errores comunes (por ejemplo «Febreo»)."""
    if not isinstance(valor, str):
        return None
    palabra = normalizar(valor).strip(" .")
    return numero_mes(palabra) or (MESES.get(palabra[:3]) if len(palabra) >= 4 else None)


def a_fecha(valor) -> date | None:
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    if isinstance(valor, str):
        m = re.search(r"(\d{4})-(\d{2})-(\d{2})|(\d{1,2})/(\d{1,2})/(\d{4})", valor)
        if m and m.group(1):
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        if m:
            return date(int(m.group(6)), int(m.group(5)), int(m.group(4)))
    return None


def semana_de_fila(fila: tuple, fechas: dict[str, int]) -> tuple[date, date] | None:
    celda = lambda clave: fila[fechas[clave]] if clave in fechas and fechas[clave] < len(fila) else None
    anio = celda("ano") or celda("anio")
    anio = int(anio) if isinstance(anio, (int, float)) else None

    # Formato del Excel del MICM: día inicial, día final, mes (en letras) y año en columnas separadas
    dias = [c for c in fila[:6] if isinstance(c, (int, float)) and 1 <= c <= 31 and c == int(c)]
    meses = [m for m in (mes_de_celda(c) for c in fila[:8]) if m]
    anios = [int(c) for c in fila[:8] if isinstance(c, (int, float)) and 2000 <= c <= 2100]
    if len(dias) >= 2 and meses and (anios or anio):
        try:
            fin = date(anios[0] if anios else anio, meses[0], int(dias[1]))
            inicio = fin - timedelta(days=6) if dias[0] > dias[1] else fin.replace(day=int(dias[0]))
            return inicio, fin
        except ValueError:
            pass

    desde, hasta = a_fecha(celda("desde")), a_fecha(celda("hasta"))
    if desde and hasta:
        return desde, hasta
    if desde:
        return desde, desde + timedelta(days=6)

    for clave in ("periodo", "semana", "fecha"):
        valor = celda(clave)
        if valor is None:
            continue
        inicio = a_fecha(valor)
        if inicio:
            return inicio, inicio + timedelta(days=6)
        semana = semana_de_texto(str(valor), anio_por_defecto=anio)
        if semana:
            return semana
    # Último intento: buscar las fechas en cualquier celda de texto de la fila
    texto = " ".join(str(c) for c in fila if isinstance(c, str))
    return semana_de_texto(texto, anio_por_defecto=anio) if texto else None


def a_precio(valor) -> float | None:
    if isinstance(valor, (int, float)) and 10 < valor < 2000:
        return round(float(valor), 2)
    if isinstance(valor, str):
        limpio = valor.replace("RD$", "").replace(",", "").strip()
        try:
            numero = float(limpio)
        except ValueError:
            return None
        return round(numero, 2) if 10 < numero < 2000 else None
    return None


def corregir_decimales(semanas: list[dict]) -> None:
    """Corrige un precio suelto con el punto decimal corrido en el Excel (1258.1 en vez de 125.81, o 13.09 en vez de 130.9).
    Solo se toca si el de la semana anterior y el de la siguiente están parejos y el valor corregido cae entre ellos."""
    orden = sorted(semanas, key=lambda s: s["desde"])
    for clave in orden[0]["precios"] if orden else []:
        valores = [s["precios"].get(clave) for s in orden]
        for i in range(1, len(orden) - 1):
            antes, valor, despues = valores[i - 1], valores[i], valores[i + 1]
            if not (antes and valor and despues) or abs(antes - despues) > 0.3 * antes:
                continue
            for factor in (10, 0.1):
                candidato = round(valor / factor, 2)
                if not 0.2 < valor / antes < 5 and abs(candidato - antes) < 0.15 * antes:
                    print(f"Corregido {clave} del {orden[i]['desde']}: {valor} → {candidato}")
                    orden[i]["precios"][clave] = candidato
                    break


def leer_hoja(hoja) -> tuple[list[dict], list[str]]:
    filas = list(hoja.iter_rows(values_only=True))
    i = buscar_cabecera(filas)
    if i is None:
        return [], [f"Hoja «{hoja.title}»: no encontré la fila de títulos."]
    combustibles, fechas = mapear_columnas(filas[i])
    print(f"Hoja «{hoja.title}»: títulos {filas[i]}")
    print(f"  combustibles: {combustibles} · fechas: {fechas}")
    semanas, problemas = [], []
    for numero, fila in enumerate(filas[i + 1:], start=i + 2):
        if not any(c is not None for c in fila):
            continue
        precios = {k: a_precio(fila[j]) if j < len(fila) else None for k, j in combustibles.items()}
        respaldo = precios.pop("gasoil_premium_viejo", None)
        if precios.get("gasoil_optimo") is None:
            precios["gasoil_optimo"] = respaldo
        if not any(precios.values()):
            continue
        semana = semana_de_fila(fila, fechas)
        if not semana or not (3 <= (semana[1] - semana[0]).days <= 7):
            problemas.append(f"Hoja «{hoja.title}», fila {numero}: no entendí la fecha ({fila[:3]}).")
            continue
        semanas.append({"desde": semana[0].isoformat(), "hasta": semana[1].isoformat(), "precios": precios})
    return semanas, problemas


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", help="Dirección del Excel")
    parser.add_argument("--archivo", help="Excel guardado en la computadora")
    parser.add_argument("--ver", action="store_true", help="Solo mostrar las primeras filas de cada hoja")
    parser.add_argument("--probar", action="store_true", help="Leer todo pero no guardar")
    args = parser.parse_args()

    libro = abrir_libro(args)
    if args.ver:
        for hoja in libro.worksheets:
            print(f"== {hoja.title}")
            for fila in list(hoja.iter_rows(values_only=True))[:12]:
                print(fila)
        return 0

    leidas, problemas = [], []
    for hoja in libro.worksheets:
        s, p = leer_hoja(hoja)
        leidas += s
        problemas += p

    datos = leer_datos()
    ids = [c["id"] for c in datos["combustibles"]]
    guardadas = {s["desde"]: s["hasta"] for s in datos["semanas"]}
    nuevas, previa = {}, None
    # Algunas filas del Excel empiezan antes de que termine la anterior (cambios a mitad de semana):
    # se acorta la anterior para que cada día tenga un solo precio
    for s in sorted(leidas, key=lambda s: s["desde"]):
        pisa_guardada = any(d <= s["hasta"] and s["desde"] <= h for d, h in guardadas.items())
        if s["desde"] in nuevas or pisa_guardada:
            continue
        if previa and s["desde"] <= previa["hasta"]:
            previa["hasta"] = (date.fromisoformat(s["desde"]) - timedelta(days=1)).isoformat()
        previa = nuevas[s["desde"]] = {**s, "precios": {i: s["precios"].get(i) for i in ids}}

    corregir_decimales(list(nuevas.values()))
    for p in problemas[:20]:
        print(p)
    if len(problemas) > 20:
        print(f"... y {len(problemas) - 20} filas más que no se pudieron leer.")

    if not nuevas:
        resumen_github(f"No hay semanas nuevas para agregar ({len(leidas)} leídas del Excel).")
        return 1 if not leidas else 0

    orden = sorted(nuevas)
    resumen_github(f"Semanas nuevas: {len(nuevas)} (de {orden[0]} a {orden[-1]}). Filas sin leer: {len(problemas)}.")
    if args.probar:
        return 0
    datos["semanas"] += list(nuevas.values())
    guardar_datos(datos)
    return 0


if __name__ == "__main__":
    sys.exit(main())
