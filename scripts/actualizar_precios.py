"""Busca el aviso semanal de precios del MICM, guarda la semana nueva y avisa por Telegram.

Uso:
    python scripts/actualizar_precios.py                 # busca el aviso más reciente
    python scripts/actualizar_precios.py --url URL_PDF   # usa un aviso concreto
    python scripts/actualizar_precios.py --archivo a.pdf # lee un PDF local
    python scripts/actualizar_precios.py --probar        # muestra lo leído sin guardar ni avisar
"""

from __future__ import annotations

import argparse
import html
import io
import os
import re
import sys
from datetime import date, timedelta

import pdfplumber
import requests

from comun import (
    CAMBIO_MAXIMO, PATRONES, guardar_datos, hoy_rd, leer_datos, normalizar,
    precio_de_linea, resumen_github, semana_de_texto, ultimo_precio,
)

API_MEDIOS = "https://micm.gob.do/wp-json/wp/v2/media"
SITIO = "https://precios-combustibles-rd.netlify.app/"
CABECERAS = {"User-Agent": "Mozilla/5.0 (compatible; rastreador-precios-combustibles/1.0)"}
OBLIGATORIOS = ["gasolina_premium", "gasolina_regular", "gasoil_optimo", "gasoil_regular", "glp"]


class AvisoInvalido(Exception):
    """El aviso no se pudo leer con seguridad; mejor revisarlo a mano."""


# ---------- Encontrar el aviso ----------

def buscar_avisos() -> list[dict]:
    """Pide a la web del MICM los PDF recientes cuyo nombre parece un aviso de precios."""
    encontrados = []
    for termino in ("aviso", "precios combustibles"):
        resp = requests.get(
            API_MEDIOS,
            params={"search": termino, "per_page": 30, "orderby": "date", "order": "desc", "mime_type": "application/pdf"},
            headers=CABECERAS, timeout=40,
        )
        resp.raise_for_status()
        for medio in resp.json():
            titulo = medio.get("title", {}).get("rendered", "")
            url = medio.get("source_url", "")
            nombre = normalizar(f"{titulo} {url.rsplit('/', 1)[-1]}")
            if "aviso" not in nombre or not url.lower().endswith(".pdf"):
                continue
            semana = semana_de_texto(nombre, anio_por_defecto=int(medio.get("date", "2000")[:4]))
            encontrados.append({"url": url, "titulo": titulo, "fecha": medio.get("date", ""), "semana": semana})
    # Sin duplicados, los más nuevos primero
    unicos = {a["url"]: a for a in encontrados}
    return sorted(unicos.values(), key=lambda a: (a["semana"][0] if a["semana"] else date.min, a["fecha"]), reverse=True)


def descargar(url: str) -> bytes:
    resp = requests.get(url, headers=CABECERAS, timeout=60)
    resp.raise_for_status()
    if not resp.content.startswith(b"%PDF"):
        raise AvisoInvalido(f"La dirección no devolvió un PDF: {url}")
    return resp.content


# ---------- Leer el PDF ----------

def lineas_del_pdf(contenido: bytes) -> list[str]:
    lineas = []
    with pdfplumber.open(io.BytesIO(contenido)) as pdf:
        for pagina in pdf.pages:
            texto = pagina.extract_text() or ""
            lineas += [l for l in texto.splitlines() if l.strip()]
            for tabla in pagina.extract_tables() or []:
                for fila in tabla:
                    celdas = [c.replace("\n", " ") for c in fila if c]
                    if celdas:
                        lineas.append(" ".join(celdas))
    return lineas


def leer_precios(lineas: list[str], datos: dict) -> dict[str, float]:
    precios: dict[str, float] = {}
    for linea in lineas:
        normal = normalizar(linea)
        for id_combustible, patron in PATRONES.items():
            if id_combustible in precios or not re.search(patron, normal):
                continue
            valor = precio_de_linea(linea, ultimo_precio(datos, id_combustible))
            if valor is not None:
                precios[id_combustible] = round(valor, 2)
            break  # una línea describe un solo combustible
    return precios


def leer_semana(lineas: list[str], nombre_archivo: str) -> tuple[date, date]:
    candidatos = [" ".join(lineas[:40]), nombre_archivo]
    for texto in candidatos:
        semana = semana_de_texto(texto)
        if semana:
            return semana
    raise AvisoInvalido("No encontré las fechas de la semana en el aviso.")


# ---------- Revisar antes de guardar ----------

def validar(semana: tuple[date, date], precios: dict[str, float], datos: dict) -> list[str]:
    desde, hasta = semana
    if (hasta - desde).days != 6:
        raise AvisoInvalido(f"La semana leída no dura 7 días: {desde} a {hasta}.")
    faltan = [c for c in OBLIGATORIOS if c not in precios]
    if faltan:
        raise AvisoInvalido(f"No encontré estos precios en el aviso: {', '.join(faltan)}.")
    notas = []
    if desde.weekday() != 5:
        notas.append(f"Ojo: la semana empieza un {['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'][desde.weekday()]}, no un sábado.")
    if desde > hoy_rd() + timedelta(days=8):
        raise AvisoInvalido(f"La semana leída ({desde}) está demasiado lejos en el futuro.")
    for id_combustible, valor in precios.items():
        antes = ultimo_precio(datos, id_combustible)
        if antes and abs(valor - antes) / antes > CAMBIO_MAXIMO:
            raise AvisoInvalido(f"{id_combustible}: pasa de {antes} a {valor}, un cambio demasiado grande para ser cierto.")
    return notas


# ---------- Telegram ----------

def mensaje_telegram(semana: dict, anterior: dict | None, datos: dict) -> str:
    desde, hasta = date.fromisoformat(semana["desde"]), date.fromisoformat(semana["hasta"])
    meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
             "septiembre", "octubre", "noviembre", "diciembre"]
    if desde.month == hasta.month:
        titulo = f"{desde.day} al {hasta.day} de {meses[hasta.month - 1]}"
    else:
        titulo = f"{desde.day} de {meses[desde.month - 1]} al {hasta.day} de {meses[hasta.month - 1]}"
    filas = []
    for c in datos["combustibles"]:
        valor = semana["precios"].get(c["id"])
        if valor is None:
            continue
        previo = anterior["precios"].get(c["id"]) if anterior else None
        dif = round(valor - previo, 2) if previo is not None else 0
        marca = "🔻" if dif < 0 else "🔺" if dif > 0 else "➖"
        extra = f" ({'+' if dif > 0 else '−'}{abs(dif):,.2f})" if dif else ""
        filas.append(f"{marca} {html.escape(c['nombre'])}: RD$ {valor:,.2f}{extra}")
    return (f"⛽ <b>Precios del {titulo}</b>\n\n" + "\n".join(filas) +
            f"\n\nFuente: MICM\n<a href=\"{SITIO}\">Ver historial y calculadora</a>")


def enviar_telegram(texto: str) -> None:
    token = os.environ.get("TELEGRAM_TOKEN", "").strip()
    chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat:
        print("Telegram no está configurado; no se envía aviso.")
        return
    resp = requests.post(
        f"https://api.telegram.org/bot{token}/sendMessage",
        json={"chat_id": chat, "text": texto, "parse_mode": "HTML", "disable_web_page_preview": True},
        timeout=30,
    )
    if not resp.ok:
        # No se imprime la URL porque lleva el token
        raise RuntimeError(f"Telegram respondió {resp.status_code}: {resp.text[:200]}")
    print("Aviso enviado a Telegram.")


def salida_github(clave: str, valor: str) -> None:
    ruta = os.environ.get("GITHUB_OUTPUT")
    if ruta:
        with open(ruta, "a", encoding="utf-8") as f:
            f.write(f"{clave}={valor}\n")


# ---------- Principal ----------

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", help="Dirección del PDF del aviso")
    parser.add_argument("--archivo", help="PDF del aviso guardado en la computadora")
    parser.add_argument("--probar", action="store_true", help="Solo mostrar lo leído")
    args = parser.parse_args()

    datos = leer_datos()
    ultima = max(datos["semanas"], key=lambda s: s["desde"]) if datos["semanas"] else None

    if args.archivo:
        with open(args.archivo, "rb") as f:
            contenido, nombre = f.read(), os.path.basename(args.archivo)
    else:
        url = (args.url or os.environ.get("URL_AVISO", "")).strip()
        if not url:
            avisos = buscar_avisos()
            if not avisos:
                resumen_github("No apareció ningún aviso en la web del MICM.")
                return 0
            aviso = avisos[0]
            if ultima and aviso["semana"] and aviso["semana"][0].isoformat() <= ultima["desde"]:
                resumen_github(f"Sin aviso nuevo todavía. El más reciente es {aviso['titulo'] or aviso['url']}.")
                salida_github("hay_cambios", "false")
                return 0
            url = aviso["url"]
        print(f"Aviso: {url}")
        contenido, nombre = descargar(url), url.rsplit("/", 1)[-1]

    try:
        lineas = lineas_del_pdf(contenido)
        semana = leer_semana(lineas, nombre)
        precios = leer_precios(lineas, datos)
        notas = validar(semana, precios, datos)
    except AvisoInvalido as error:
        resumen_github(f"❌ {error}\nRevisa el aviso a mano y córrelo con --url si hace falta.")
        return 1

    nueva = {"desde": semana[0].isoformat(), "hasta": semana[1].isoformat(),
             "precios": {c["id"]: precios.get(c["id"]) for c in datos["combustibles"]}}
    for nota in notas:
        resumen_github(nota)
    resumen_github(f"Semana {nueva['desde']} a {nueva['hasta']}: " +
                   ", ".join(f"{k} {v}" for k, v in nueva["precios"].items() if v is not None))

    if args.probar:
        return 0

    existente = next((s for s in datos["semanas"] if s["desde"] == nueva["desde"]), None)
    if existente and existente["precios"] == nueva["precios"]:
        resumen_github("Esa semana ya estaba guardada igual. No hay nada que hacer.")
        salida_github("hay_cambios", "false")
        return 0

    anteriores = [s for s in datos["semanas"] if s["desde"] < nueva["desde"]]
    anterior = max(anteriores, key=lambda s: s["desde"]) if anteriores else None
    if existente:
        datos["semanas"].remove(existente)
    datos["semanas"].append(nueva)
    datos["actualizado"] = hoy_rd().isoformat()
    guardar_datos(datos)
    salida_github("hay_cambios", "true")

    cambio = anterior is None or any(
        nueva["precios"].get(k) != anterior["precios"].get(k) for k in nueva["precios"])
    avisar_siempre = os.environ.get("AVISAR_SIEMPRE", "").lower() in ("1", "true", "si", "sí")
    if existente:
        resumen_github("Se corrigió una semana que ya estaba guardada; no se envía aviso.")
    elif cambio or avisar_siempre:
        enviar_telegram(mensaje_telegram(nueva, anterior, datos))
    else:
        resumen_github("Los precios no cambiaron; no se envía aviso.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
