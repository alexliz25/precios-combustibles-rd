"""Funciones compartidas por los scripts de precios."""

from __future__ import annotations

import csv
import json
import re
import unicodedata
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
RUTA_JSON = RAIZ / "data" / "precios.json"
RUTA_CSV = RAIZ / "data" / "historial.csv"

# Hora de República Dominicana (UTC-4 todo el año)
ZONA_RD = timezone(timedelta(hours=-4))

# Cómo reconocer cada combustible en el aviso del MICM o en el Excel histórico.
# El orden importa: los patrones más específicos van primero.
PATRONES = {
    "gasolina_premium": r"gasolina\s*premium",
    "gasolina_regular": r"gasolina\s*regular",
    "gasoil_optimo": r"gasoil\s*optimo|gasoil\s*premium",
    "gasoil_regular": r"gasoil\s*regular",
    "glp": r"gas\s*licuado|\bglp\b",
    "kerosene": r"kerosen[eo]|kerosina|keroseno",
    "avtur": r"avtur|jet\s*a",
    "fuel_oil": r"fuel\s*oil",
}

MESES = {
    "ene": 1, "feb": 2, "mar": 3, "abr": 4, "may": 5, "jun": 6,
    "jul": 7, "ago": 8, "sep": 9, "set": 9, "oct": 10, "nov": 11, "dic": 12,
}

NOMBRES_MES = {
    "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "agost",
    "septiembre", "setiembre", "sept", "octubre", "noviembre", "diciembre",
} | set(MESES)


def numero_mes(palabra: str) -> int | None:
    """'dic', 'diciembre' o 'agost' -> número de mes; cualquier otra palabra -> None."""
    return MESES.get(palabra[:3]) if palabra in NOMBRES_MES else None


# Un precio no puede moverse más que esto de una semana a otra sin que lo revisemos a mano
CAMBIO_MAXIMO = 0.30


def normalizar(texto: str) -> str:
    """Minúsculas y sin tildes, para comparar sin problemas."""
    texto = unicodedata.normalize("NFKD", str(texto))
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", texto.lower()).strip()


def hoy_rd() -> date:
    return datetime.now(ZONA_RD).date()


def leer_datos() -> dict:
    with RUTA_JSON.open(encoding="utf-8") as f:
        return json.load(f)


def guardar_datos(datos: dict) -> None:
    datos["semanas"].sort(key=lambda s: s["desde"])
    with RUTA_JSON.open("w", encoding="utf-8") as f:
        json.dump(datos, f, ensure_ascii=False, indent=2)
        f.write("\n")
    guardar_csv(datos)


def guardar_csv(datos: dict) -> None:
    """Copia del historial en CSV para quien quiera abrirlo en Excel."""
    ids = [c["id"] for c in datos["combustibles"]]
    nombres = [c["nombre"] for c in datos["combustibles"]]
    with RUTA_CSV.open("w", encoding="utf-8", newline="") as f:
        escritor = csv.writer(f)
        escritor.writerow(["desde", "hasta", *nombres])
        for semana in datos["semanas"]:
            fila = [semana["desde"], semana["hasta"]]
            fila += ["" if semana["precios"].get(i) is None else f"{semana['precios'][i]:.2f}" for i in ids]
            escritor.writerow(fila)


def ultimo_precio(datos: dict, id_combustible: str) -> float | None:
    for semana in sorted(datos["semanas"], key=lambda s: s["desde"], reverse=True):
        valor = semana["precios"].get(id_combustible)
        if valor is not None:
            return valor
    return None


def numeros_en(texto: str) -> list[float]:
    """Saca los montos con dos decimales de un texto: '1,362.10' -> 1362.1"""
    return [float(n.replace(",", "")) for n in re.findall(r"\d{1,3}(?:,\d{3})*\.\d{2}\b", texto)]


def precio_de_linea(texto: str, anterior: float | None) -> float | None:
    """Elige el precio nuevo entre los números de una línea del aviso.

    El aviso suele traer: precio anterior, precio nuevo y la variación.
    Si encontramos tres números donde uno es la diferencia de los otros dos,
    el nuevo es el segundo. Si no, usamos el último que tenga sentido.
    """
    numeros = numeros_en(texto)
    if not numeros:
        return None

    for i, a in enumerate(numeros):
        for j in range(i + 1, len(numeros)):
            b = numeros[j]
            resto = numeros[:i] + numeros[i + 1:j] + numeros[j + 1:]
            if any(abs(abs(b - a) - v) < 0.015 for v in resto) and b > 30:
                return b

    posibles = [n for n in numeros if n > 30]
    if anterior:
        posibles = [n for n in posibles if abs(n - anterior) / anterior <= CAMBIO_MAXIMO]
    return posibles[-1] if posibles else None


def semana_de_texto(texto: str, anio_por_defecto: int | None = None) -> tuple[date, date] | None:
    """Busca un rango de fechas como 'del 12 al 18 de diciembre de 2026' o '12-18-DIC-DE-2026'."""
    t = normalizar(texto)
    # Guiones, puntos y rayas bajas pasan a espacio, salvo el guion entre dos números (12-18)
    t = re.sub(r"(?<=\d)-(?=\d)", " al ", t)
    t = re.sub(r"[._\-/]", " ", t)
    t = re.sub(r"\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b", " ", t)
    t = re.sub(r"\s+", " ", t)

    # 28 de noviembre al 4 de diciembre de 2026
    for m in re.finditer(r"\b(\d{1,2}) (?:de )?([a-z]+)(?: de(?:l)? (\d{4}))? (?:(?:al|a) )?(\d{1,2}) (?:de )?([a-z]+)(?: de(?:l)?)?(?: (\d{4}))?", t):
        mes_ini, mes_fin = numero_mes(m.group(2)), numero_mes(m.group(5))
        if not mes_ini or not mes_fin:
            continue
        anio_fin = int(m.group(6) or m.group(3) or anio_por_defecto or hoy_rd().year)
        anio_ini = int(m.group(3)) if m.group(3) else (anio_fin - 1 if mes_ini > mes_fin else anio_fin)
        try:
            return date(anio_ini, mes_ini, int(m.group(1))), date(anio_fin, mes_fin, int(m.group(4)))
        except ValueError:
            continue

    # 12 al 18 de diciembre de 2026
    for m in re.finditer(r"\b(\d{1,2}) (?:(?:al|a) )?(\d{1,2}) (?:de )?([a-z]+)(?: de(?:l)?)?(?: (\d{4}))?", t):
        mes = numero_mes(m.group(3))
        if not mes:
            continue
        anio = int(m.group(4) or anio_por_defecto or hoy_rd().year)
        dia_ini, dia_fin = int(m.group(1)), int(m.group(2))
        try:
            fin = date(anio, mes, dia_fin)
        except ValueError:
            continue
        if dia_ini > dia_fin:  # la semana empieza en el mes anterior
            return fin - timedelta(days=6), fin
        return date(anio, mes, dia_ini), fin

    return None


def resumen_github(texto: str) -> None:
    """Escribe en el resumen de la ejecución de GitHub Actions, si existe."""
    import os

    ruta = os.environ.get("GITHUB_STEP_SUMMARY")
    if ruta:
        with open(ruta, "a", encoding="utf-8") as f:
            f.write(texto + "\n")
    print(texto)
