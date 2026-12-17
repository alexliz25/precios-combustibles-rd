# La Bomba RD · Precios de combustibles

Rastreador de los precios semanales de los combustibles en República Dominicana.
Cada semana guarda los precios oficiales del MICM, muestra el historial en un gráfico,
y calcula cuánto cuesta llenar el tanque.

**Sitio:** https://precios-combustibles-rd.netlify.app

![Vista previa](assets/img/compartir.png)

## Qué hace

- Tablero con los precios de la semana y si subieron, bajaron o se mantuvieron.
- Calculadora por galones o por dinero, con comparación contra hace un año.
- Historial con rangos de 3 meses a todo el registro, tabla y descarga en CSV.
- Actualización automática cada viernes, sin tocar nada.
- Modo claro y oscuro, diseño adaptable a celular y accesible con teclado y lector de pantalla.

## Cómo funciona

```
Aviso semanal del MICM (PDF)
        │  GitHub Actions (viernes y sábado)
        ▼
scripts/actualizar_precios.py ──► data/precios.json + data/historial.csv ──► commit
                                                                                │
                                                                                ▼
                                                                Netlify publica el sitio de nuevo
```

No hay servidor ni base de datos: los datos viven en el repositorio y el sitio es estático.
Mantenerlo cuesta RD$ 0.

## Estructura

| Carpeta / archivo | Para qué sirve |
|---|---|
| `index.html` | La página |
| `assets/css/estilos.css` | Estilos, colores y modo oscuro |
| `assets/js/app.js` | Lógica del tablero, gráfico y calculadora |
| `assets/js/config.js` | Ajustes que se cambian a mano (combustibles principales, enlace al repositorio) |
| `data/precios.json` | Todas las semanas guardadas |
| `data/historial.csv` | Lo mismo en CSV para descargar |
| `scripts/actualizar_precios.py` | Lee el aviso semanal y guarda los precios |
| `scripts/importar_historico.py` | Importa el historial desde el Excel de datos abiertos |
| `.github/workflows/` | Tareas automáticas de GitHub Actions |

## Correr en tu computadora

```bash
pip install -r requirements.txt

# Ver qué precios lee del último aviso, sin guardar nada
python scripts/actualizar_precios.py --probar

# Usar un PDF descargado
python scripts/actualizar_precios.py --archivo aviso.pdf

# Ver la página
python -m http.server 8000
```

## Tecnologías

HTML, CSS y JavaScript sin frameworks · Chart.js · Python (pdfplumber, openpyxl, requests) ·
GitHub Actions · Netlify.

## Fuente de los datos

Ministerio de Industria, Comercio y Mipymes (MICM), avisos semanales de precios y datos abiertos.
Este sitio no es oficial; ante cualquier duda, el aviso del MICM es el que vale.

---

Realizado por Andrés A. Núñez Liz
