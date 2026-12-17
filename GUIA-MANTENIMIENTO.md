# Guía de mantenimiento

Pasos para los cambios más comunes. Todo se hace desde GitHub (en la web) o en tu computadora con `git`.

## 1. Activar los avisos por Telegram (una sola vez)

1. En Telegram, habla con **@BotFather**, escribe `/newbot` y copia el token que te da.
2. Crea un canal público y agrega el bot como **administrador** con permiso para publicar.
3. En GitHub: **Settings → Secrets and variables → Actions → New repository secret**:
   - `TELEGRAM_TOKEN`: el token del bot.
   - `TELEGRAM_CHAT_ID`: el usuario del canal con arroba, por ejemplo `@precios_combustibles_rd`.
4. En `assets/js/config.js`, pon el enlace del canal en `canalTelegram`, por ejemplo `"https://t.me/precios_combustibles_rd"`.

El token nunca va en el código ni en ningún archivo, solo en los secretos de GitHub.

## 2. Actualizar los precios a mano

Si el viernes no se actualizó solo (el MICM publicó tarde o cambió el formato):

1. **Actions → Actualizar precios → Run workflow**.
2. Si el automático no encuentra el aviso, pega el enlace directo del PDF en el campo `url`.

Para probar en tu computadora sin guardar: `python scripts/actualizar_precios.py --archivo aviso.pdf --probar`.

## 3. Corregir un precio

Abre `data/precios.json`, busca la semana por su fecha `desde` y cambia el número.
Cambia también la misma fila en `data/historial.csv`.
Si vuelves a correr la actualización con el PDF correcto, la semana se corrige sola y sin enviar aviso.

## 4. Importar el historial desde 2010

**Actions → Importar historial → Run workflow**. Solo agrega semanas que faltan; no toca las que ya están.
Si el MICM publica un Excel nuevo, pega su enlace en el campo `url`.

## 5. Cambiar qué combustibles salen en la portada

En `assets/js/config.js`:
- `principales`: los que salen en el medidor, el resumen y la calculadora.
- `graficoInicial`: los que vienen marcados en el gráfico.

Los nombres válidos son: `gasolina_premium`, `gasolina_regular`, `gasoil_optimo`, `gasoil_regular`, `glp`, `kerosene`, `avtur`, `fuel_oil`.

## 6. Cambiar colores o textos

- Colores: al inicio de `assets/css/estilos.css`, en `:root` (claro) y `[data-tema="oscuro"]` (oscuro).
- Textos de la página: directamente en `index.html`.
- Imagen para LinkedIn y WhatsApp: reemplaza `assets/img/compartir.png` (1200 × 630 px).

## 7. Si algo deja de funcionar

| Síntoma | Qué hacer |
|---|---|
| Las Actions dejaron de correr | GitHub pausa las tareas programadas tras 60 días sin actividad en el repo. Entra a **Actions**, abre el flujo y pulsa **Enable workflow**. |
| La Action falla con «no encontré el aviso» | Córrela a mano con el enlace del PDF (punto 2). |
| Falla con «cambio mayor al 30 %» | Es una protección contra lecturas malas. Revisa el PDF; si el precio es real, edita `CAMBIO_MAXIMO` en `scripts/comun.py`. |
| No llega el aviso a Telegram | Revisa que el bot siga siendo administrador del canal y que los dos secretos estén bien escritos. |
| El sitio no muestra los precios nuevos | En Netlify, **Deploys → Trigger deploy**. |
