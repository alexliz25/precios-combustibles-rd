/* La Bomba RD: carga los precios y arma la página */
(function () {
  'use strict';

  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const RUTA_CHART = 'assets/js/vendor/chart.umd.js';
  const SITIO = 'https://precios-combustibles-rd.netlify.app/';
  const movimientoReducido = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)').matches : false;
  const CONFIG = window.CONFIG || {};

  const dinero = new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const numero = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2 });
  const $ = (sel) => document.querySelector(sel);

  const estado = {
    datos: null,
    semanas: [],
    combustibles: [],
    principales: [],
    activos: new Set(),
    rango: 52,
    visibles: [],
    grafico: null,
    modo: 'galones',
    capacidad: 12
  };

  /* ---------- Utilidades ---------- */
  function fecha(iso) {
    const [a, m, d] = iso.split('-').map(Number);
    return new Date(a, m - 1, d);
  }

  function textoSemana(desde, hasta, conAnio = true) {
    const a = fecha(desde), b = fecha(hasta);
    const anio = conAnio ? ` de ${b.getFullYear()}` : '';
    if (a.getFullYear() !== b.getFullYear()) {
      return `${a.getDate()} de ${MESES[a.getMonth()]} de ${a.getFullYear()} al ${b.getDate()} de ${MESES[b.getMonth()]}${anio}`;
    }
    if (a.getMonth() !== b.getMonth()) {
      return `${a.getDate()} de ${MESES[a.getMonth()]} al ${b.getDate()} de ${MESES[b.getMonth()]}${anio}`;
    }
    return `${a.getDate()} al ${b.getDate()} de ${MESES[b.getMonth()]}${anio}`;
  }

  function fechaCorta(iso) {
    const f = fecha(iso);
    return `${f.getDate()} ${MESES_CORTOS[f.getMonth()]} ${f.getFullYear()}`;
  }

  function precio(semana, id) {
    const v = semana && semana.precios ? semana.precios[id] : null;
    return typeof v === 'number' ? v : null;
  }

  function cssVar(nombre) {
    return getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
  }

  function colorDe(id) {
    return cssVar(`--c-${id}`) || cssVar('--teal') || '#1f5f5b';
  }

  function icono(id, clase) {
    return `<svg class="${clase || ''}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  }

  function leerGuardado(clave) {
    try { return localStorage.getItem(clave); } catch (e) { return null; }
  }

  function guardar(clave, valor) {
    try { localStorage.setItem(clave, valor); } catch (e) { /* modo privado o sin espacio */ }
  }

  function actual() {
    return estado.semanas[estado.semanas.length - 1];
  }

  function semanaAnteriorCon(id) {
    for (let i = estado.semanas.length - 2; i >= 0; i--) {
      const v = precio(estado.semanas[i], id);
      if (v !== null) return v;
    }
    return null;
  }

  // Semana de hace un año (tolera una semana de diferencia)
  function haceUnAnio(id) {
    const ref = fecha(actual().desde);
    ref.setFullYear(ref.getFullYear() - 1);
    let mejor = null, distancia = Infinity;
    estado.semanas.forEach((s) => {
      const d = Math.abs(fecha(s.desde) - ref) / 864e5;
      if (d <= 7 && d < distancia && precio(s, id) !== null) { mejor = s; distancia = d; }
    });
    return mejor ? precio(mejor, id) : null;
  }

  function diferencia(id) {
    const hoy = precio(actual(), id), antes = semanaAnteriorCon(id);
    return antes === null ? null : Math.round((hoy - antes) * 100) / 100;
  }

  /* ---------- Carga ---------- */
  async function cargar() {
    document.body.classList.remove('sin-datos');
    $('#error-datos').hidden = true;
    try {
      const resp = await fetch('data/precios.json', { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const datos = await resp.json();
      if (!datos.semanas || !datos.semanas.length) throw new Error('Sin semanas');
      estado.datos = datos;
      estado.semanas = datos.semanas.slice().sort((x, y) => x.desde.localeCompare(y.desde));
      estado.combustibles = datos.combustibles.filter((c) => precio(actual(), c.id) !== null);
      const lista = CONFIG.principales || [];
      estado.principales = estado.combustibles.filter((c) => lista.includes(c.id));
      if (!estado.principales.length) estado.principales = estado.combustibles.slice();
      estado.activos.clear();
      (CONFIG.graficoInicial || []).forEach((id) => estado.combustibles.some((c) => c.id === id) && estado.activos.add(id));
      if (!estado.activos.size && estado.combustibles[0]) estado.activos.add(estado.combustibles[0].id);
      pintarTodo();
    } catch (err) {
      console.error('Error al cargar los precios', err);
      document.body.classList.add('sin-datos');
      $('#tablero').innerHTML = '';
      $('#tablero').setAttribute('aria-busy', 'false');
      $('#error-datos').hidden = false;
      $('#semana-actual').textContent = 'Precios no disponibles';
    }
  }

  function pintarTodo() {
    const semana = actual();
    $('#semana-actual').textContent = `Semana del ${textoSemana(semana.desde, semana.hasta)}`;
    $('#actualizado').textContent = fechaCorta(estado.datos.actualizado || semana.desde);
    $('#desde-anio').textContent = fecha(estado.semanas[0].desde).getFullYear();
    revisarAtraso(semana);
    // Cada parte va por separado: si una falla, el resto de la página sigue funcionando
    const partes = [
      pintarRespuesta, pintarResumen, pintarTablero, pintarFichas, prepararRangos, prepararGrafico,
      pintarTabla, prepararCalculadora, pintarBurbuja, prepararEnlaces, prepararCompartir, prepararCSV
    ];
    partes.forEach((parte) => {
      try { parte(); } catch (err) { console.error('Error al pintar una sección', err); }
    });
  }

  // Si ya pasó el viernes y no hay semana nueva, se avisa con calma
  function revisarAtraso(semana) {
    const fin = fecha(semana.hasta);
    fin.setDate(fin.getDate() + 1);
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    if (hoy > fin) {
      $('#semana-actual').textContent += ' · esperando el aviso nuevo';
      $('#semana-actual').parentElement.classList.add('atrasada');
    }
  }

  /* ---------- Portada ---------- */
  function pintarRespuesta() {
    const semana = actual();
    const regular = precio(semana, 'gasolina_regular');
    const premium = precio(semana, 'gasolina_premium');
    if (regular === null && premium === null) return;
    const partes = [];
    if (regular !== null) partes.push(`12 galones de regular cuestan <strong>RD$ ${dinero.format(regular * 12)}</strong>`);
    if (premium !== null) partes.push(`de premium, <strong>RD$ ${dinero.format(premium * 12)}</strong>`);
    $('#respuesta').innerHTML = `${partes.join('; ')}.`;
  }

  function pintarResumen() {
    let bajan = 0, suben = 0, iguales = 0, sumaPct = 0, n = 0;
    estado.principales.forEach((c) => {
      const hoy = precio(actual(), c.id), antes = semanaAnteriorCon(c.id);
      if (antes === null) return;
      const dif = Math.round((hoy - antes) * 100) / 100;
      if (dif < 0) bajan++; else if (dif > 0) suben++; else iguales++;
      sumaPct += ((hoy - antes) / antes) * 100; n++;
    });
    const plural = (k, s, p) => `${k} ${k === 1 ? s : p}`;
    const pildoras = [];
    if (bajan) pildoras.push(`<li class="baja">${icono('abajo')} ${plural(bajan, 'baja', 'bajan')}</li>`);
    if (iguales) pildoras.push(`<li class="igual">${icono('igual')} ${plural(iguales, 'se mantiene', 'se mantienen')}</li>`);
    if (suben) pildoras.push(`<li class="sube">${icono('arriba')} ${plural(suben, 'sube', 'suben')}</li>`);
    $('#resumen').innerHTML = pildoras.join('');

    // Marcas del medidor
    const marcas = $('#marcas-medidor');
    if (marcas && !marcas.childElementCount) {
      let lineas = '';
      for (let i = 0; i <= 8; i++) {
        const a = Math.PI - (i / 8) * Math.PI;
        const largo = i % 4 === 0 ? 14 : 8;
        const r1 = 72, r2 = r1 - largo;
        const x1 = 120 + r1 * Math.cos(a), y1 = 125 - r1 * Math.sin(a);
        const x2 = 120 + r2 * Math.cos(a), y2 = 125 - r2 * Math.sin(a);
        lineas += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke-width="${i % 4 === 0 ? 3 : 2}"/>`;
      }
      marcas.innerHTML = lineas;
    }

    const promedio = n ? sumaPct / n : 0;
    const angulo = Math.max(-80, Math.min(80, (promedio / 4) * 80));
    let titulo = 'Semana estable';
    if (!n) titulo = 'Primera semana guardada';
    else if (promedio <= -0.05) titulo = `Baja ${numero.format(Math.abs(promedio))}% en promedio`;
    else if (promedio >= 0.05) titulo = `Sube ${numero.format(promedio)}% en promedio`;
    $('#medidor-texto').innerHTML = `<strong>${titulo}</strong> Gasolina, gasoil y GLP frente a la semana pasada`;
    const aguja = $('#aguja');
    requestAnimationFrame(() => setTimeout(() => {
      aguja.classList.add('lista');
      aguja.style.transform = `rotate(${angulo}deg)`;
    }, movimientoReducido ? 0 : 450));
  }

  /* ---------- Tablero ---------- */
  function contadorHTML(valor) {
    const texto = valor.toFixed(2);
    let html = '<span class="contador__moneda">RD$</span>';
    for (const ch of texto) {
      if (ch === '.') { html += '<span class="contador__punto"></span>'; continue; }
      let tira = '';
      for (let r = 0; r < 2; r++) for (let d = 0; d <= 9; d++) tira += `<span>${d}</span>`;
      html += `<span class="digito"><span class="digito__tira" data-digito="${ch}">${tira}</span></span>`;
    }
    return html;
  }

  function chispa(id) {
    const valores = estado.semanas.slice(-12).map((s) => precio(s, id)).filter((v) => v !== null);
    if (valores.length < 2) return '';
    const min = Math.min(...valores), max = Math.max(...valores);
    const ancho = 92, alto = 32, margen = 3;
    const paso = (ancho - margen * 2) / (valores.length - 1);
    const y = (v) => max === min ? alto / 2 : alto - margen - ((v - min) / (max - min)) * (alto - margen * 2);
    const puntos = valores.map((v, i) => `${(margen + i * paso).toFixed(1)},${y(v).toFixed(1)}`);
    const linea = `M${puntos.join(' L')}`;
    const area = `${linea} L${(ancho - margen).toFixed(1)},${alto} L${margen},${alto} Z`;
    return `<svg class="chispa" viewBox="0 0 ${ancho} ${alto}" aria-hidden="true"><path class="chispa__area" d="${area}"/><path d="${linea}"/></svg>`;
  }

  function pintarTablero() {
    const semana = actual();
    const esPrincipal = (id) => estado.principales.some((c) => c.id === id);
    const html = estado.combustibles.map((c, i) => {
      const hoy = precio(semana, c.id);
      const antes = semanaAnteriorCon(c.id);
      const dif = diferencia(c.id) || 0;
      let variacion = `<span class="variacion variacion--igual">${icono('igual')} Igual</span>`;
      let lectura = 'se mantiene igual';
      if (antes === null) {
        variacion = '';
        lectura = 'sin semana anterior para comparar';
      } else if (dif < 0) {
        variacion = `<span class="variacion variacion--baja">${icono('abajo')} Baja ${dinero.format(Math.abs(dif))}</span>`;
        lectura = `baja ${dinero.format(Math.abs(dif))} pesos`;
      } else if (dif > 0) {
        variacion = `<span class="variacion variacion--sube">${icono('arriba')} Sube ${dinero.format(dif)}</span>`;
        lectura = `sube ${dinero.format(dif)} pesos`;
      }
      const anio = haceUnAnio(c.id);
      const anterior = [
        antes === null ? '' : `<span>Antes: RD$ ${dinero.format(antes)}</span>`,
        anio === null ? '' : `<span>Hace un año: RD$ ${dinero.format(anio)}</span>`
      ].join('');
      const clase = esPrincipal(c.id) ? 'tarjeta' : 'tarjeta tarjeta--otro';
      return `
        <article class="${clase}" style="--acento:var(--c-${c.id}, var(--teal)); animation-delay:${i * 70}ms">
          <div class="tarjeta__cabeza">
            <span class="tarjeta__icono">${icono(c.icono || 'gota')}</span>
            <div><h3>${c.nombre}</h3><span class="tarjeta__unidad">por ${c.unidad}</span></div>
          </div>
          <p class="contador" aria-hidden="true">${contadorHTML(hoy)}</p>
          <p class="solo-lectores">${dinero.format(hoy)} pesos por ${c.unidad}, ${lectura}.</p>
          ${variacion}
          <div class="tarjeta__pie"><span class="tarjeta__anterior">${anterior}</span>${chispa(c.id)}</div>
        </article>`;
    }).join('');
    const tablero = $('#tablero');
    tablero.innerHTML = html;
    tablero.setAttribute('aria-busy', 'false');

    const otros = estado.combustibles.filter((c) => !esPrincipal(c.id));
    const verOtros = $('#ver-otros');
    if (otros.length) {
      verOtros.hidden = false;
      verOtros.textContent = `Ver ${listaNatural(otros.map((c) => c.nombre.toLowerCase()))}`;
      verOtros.setAttribute('aria-expanded', 'false');
      verOtros.onclick = () => {
        tablero.classList.add('mostrar-otros');
        verOtros.hidden = true;
        const primero = tablero.querySelector('.tarjeta--otro h3');
        if (primero) { primero.setAttribute('tabindex', '-1'); primero.focus(); }
      };
    }

    const girar = (tarjeta) => {
      tarjeta.classList.add('entra');
      tarjeta.querySelectorAll('.digito__tira').forEach((tira, j) => {
        const d = Number(tira.dataset.digito) + 10;
        tira.style.transitionDelay = movimientoReducido ? '0ms' : `${200 + j * 90}ms`;
        tira.style.transform = `translateY(calc(var(--alto-digito) * -${d}))`;
      });
    };
    observarUnaVez(tablero.querySelectorAll('.tarjeta'), girar, 0.3);
  }

  function listaNatural(items) {
    if (items.length <= 1) return items.join('');
    return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
  }

  /* ---------- Gráfico ---------- */
  function pintarFichas() {
    $('#fichas').innerHTML = estado.combustibles.map((c) => `
      <button type="button" class="ficha" data-id="${c.id}" style="--acento:var(--c-${c.id}, var(--teal))" aria-pressed="${estado.activos.has(c.id)}">${c.nombre}</button>`).join('');
    $('#fichas').onclick = (e) => {
      const boton = e.target.closest('.ficha');
      if (!boton) return;
      const id = boton.dataset.id;
      if (estado.activos.has(id)) {
        if (estado.activos.size === 1) {
          anunciar('#anuncio-grafico', 'Debe quedar al menos un combustible en el gráfico.');
          return;
        }
        estado.activos.delete(id);
      } else {
        estado.activos.add(id);
      }
      boton.setAttribute('aria-pressed', estado.activos.has(id));
      pintarGrafico();
    };
  }

  function prepararRangos() {
    const total = estado.semanas.length;
    const botones = [...$('#rangos').querySelectorAll('button')];
    // Si el historial es corto, los periodos largos muestran lo mismo que "Todo"
    botones.forEach((b) => {
      const n = Number(b.dataset.semanas);
      b.disabled = n > 0 && n >= total;
    });
    const elegido = botones.find((b) => Number(b.dataset.semanas) === estado.rango);
    if (!elegido || elegido.disabled) estado.rango = 0;
    marcarRango();
    $('#rangos').onclick = (e) => {
      const boton = e.target.closest('button');
      if (!boton || boton.disabled) return;
      estado.rango = Number(boton.dataset.semanas);
      marcarRango();
      pintarGrafico();
    };
  }

  function marcarRango() {
    $('#rangos').querySelectorAll('button').forEach((b) => {
      const activo = Number(b.dataset.semanas) === estado.rango;
      b.classList.toggle('activo', activo);
      b.setAttribute('aria-pressed', activo);
    });
  }

  // Chart.js se carga solo cuando el historial está por verse
  let promesaChart = null;
  function cargarChart() {
    if (typeof window.Chart !== 'undefined') return Promise.resolve();
    if (!promesaChart) {
      promesaChart = new Promise((resolver, rechazar) => {
        const s = document.createElement('script');
        s.src = RUTA_CHART;
        s.onload = resolver;
        s.onerror = () => { promesaChart = null; rechazar(new Error('No cargó Chart.js')); };
        document.head.appendChild(s);
      });
    }
    return promesaChart;
  }

  function prepararGrafico() {
    pintarCifras(semanasEnRango());
    const iniciar = () => cargarChart().then(pintarGrafico).catch(() => {
      const caja = $('#grafico-caja');
      caja.classList.remove('cargando');
      caja.innerHTML = '<p class="grafico__falla">No se pudo cargar el gráfico. Los precios están en la tabla de abajo.</p>';
    });
    if (!('IntersectionObserver' in window)) { iniciar(); return; }
    const obs = new IntersectionObserver((entradas) => {
      if (entradas.some((e) => e.isIntersecting)) { obs.disconnect(); iniciar(); }
    }, { rootMargin: '400px 0px' });
    obs.observe($('#historial'));
  }

  function semanasEnRango() {
    return estado.rango ? estado.semanas.slice(-estado.rango) : estado.semanas;
  }

  function etiquetaEje(iso, total) {
    const f = fecha(iso);
    if (total <= 26) return `${f.getDate()} ${MESES_CORTOS[f.getMonth()]}`;
    if (total <= 260) return `${MESES_CORTOS[f.getMonth()]} ${String(f.getFullYear()).slice(2)}`;
    return String(f.getFullYear());
  }

  function esGasoil(id) {
    return id.indexOf('gasoil') === 0;
  }

  function pintarGrafico() {
    const caja = $('#grafico-caja');
    const lienzo = $('#grafico');
    const semanas = semanasEnRango();
    estado.visibles = semanas;
    pintarCifras(semanas);
    if (typeof window.Chart === 'undefined' || !lienzo) return;

    const texto = cssVar('--suave');
    const rejilla = cssVar('--rejilla-grafico');
    const activos = estado.combustibles.filter((c) => estado.activos.has(c.id));
    const unaSola = activos.length === 1;
    const conjuntos = activos.map((c) => {
      const color = colorDe(c.id);
      return {
        label: c.nombre,
        data: semanas.map((s) => precio(s, c.id)),
        borderColor: color,
        borderWidth: 2.5,
        borderDash: esGasoil(c.id) && !unaSola ? [6, 4] : [],
        pointRadius: semanas.length <= 16 ? 4 : 0,
        pointHoverRadius: 5,
        pointBackgroundColor: color,
        tension: 0.2,
        spanGaps: true,
        fill: unaSola ? 'origin' : false,
        backgroundColor: unaSola ? (ctx) => degradado(ctx, color) : color
      };
    });
    const etiquetas = semanas.map((s) => s.desde);
    const nombres = listaNatural(activos.map((c) => c.nombre));
    const desde = semanas[0], hasta = semanas[semanas.length - 1];
    lienzo.setAttribute('aria-label',
      `Gráfico de ${nombres} desde ${fechaCorta(desde.desde)} hasta ${fechaCorta(hasta.desde)}. Los valores están en la tabla debajo.`);

    caja.classList.remove('cargando');

    if (estado.grafico && estado.grafico.ctx) {
      estado.grafico.data.labels = etiquetas;
      estado.grafico.data.datasets = conjuntos;
      const op = estado.grafico.options;
      op.scales.x.ticks.color = texto; op.scales.y.ticks.color = texto;
      op.scales.y.grid.color = rejilla;
      estado.grafico.update();
      return;
    }

    Chart.defaults.font.family = 'Rubik, system-ui, sans-serif';
    estado.grafico = new Chart(lienzo, {
      type: 'line',
      data: { labels: etiquetas, datasets: conjuntos },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: movimientoReducido ? false : { duration: 900, easing: 'easeOutQuart' },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#172624',
            titleColor: '#fff3df',
            bodyColor: '#fff3df',
            padding: 12,
            cornerRadius: 10,
            boxPadding: 4,
            callbacks: {
              title: (items) => {
                const s = estado.visibles[items[0].dataIndex];
                return s ? `Semana del ${textoSemana(s.desde, s.hasta)}` : '';
              },
              label: (item) => item.raw === null ? null : ` ${item.dataset.label}: RD$ ${dinero.format(item.raw)}`
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: texto,
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: 7,
              callback: function (valor) {
                return etiquetaEje(this.getLabelForValue(valor), estado.visibles.length);
              }
            }
          },
          y: {
            grid: { color: rejilla },
            border: { display: false },
            ticks: { color: texto, callback: (v) => `RD$ ${numero.format(v)}` }
          }
        }
      }
    });
  }

  function degradado(ctx, color) {
    const area = ctx.chart.chartArea;
    if (!area) return color;
    const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
    g.addColorStop(0, color + '55');
    g.addColorStop(1, color + '00');
    return g;
  }

  function pintarCifras(semanas) {
    const caja = $('#cifras');
    if (estado.semanas.length < 4) {
      caja.innerHTML = `<p class="cifras__nota">Por ahora hay ${estado.semanas.length} ${estado.semanas.length === 1 ? 'semana guardada' : 'semanas guardadas'}. El resumen del periodo aparece cuando haya al menos cuatro.</p>`;
      return;
    }
    const principal = estado.combustibles.find((c) => estado.activos.has(c.id));
    if (!principal) return;
    const serie = semanas.map((s) => ({ s, v: precio(s, principal.id) })).filter((p) => p.v !== null);
    if (!serie.length) { caja.innerHTML = ''; return; }
    const max = serie.reduce((a, b) => (b.v > a.v ? b : a));
    const min = serie.reduce((a, b) => (b.v < a.v ? b : a));
    const primero = serie[0], ultimo = serie[serie.length - 1];
    const cambio = ultimo.v - primero.v;
    const pct = primero.v ? (cambio / primero.v) * 100 : 0;
    const signo = cambio > 0 ? '+' : cambio < 0 ? '−' : '';
    const acento = `style="--acento:var(--c-${principal.id})"`;
    caja.innerHTML = `
      <div class="cifra" ${acento}><p class="cifra__rotulo">${principal.nombre} hoy</p><p class="cifra__valor">RD$ ${dinero.format(ultimo.v)}</p><p class="cifra__fecha">Semana del ${textoSemana(ultimo.s.desde, ultimo.s.hasta, false)}</p></div>
      <div class="cifra" ${acento}><p class="cifra__rotulo">Más alto del periodo</p><p class="cifra__valor">RD$ ${dinero.format(max.v)}</p><p class="cifra__fecha">${fechaCorta(max.s.desde)}</p></div>
      <div class="cifra" ${acento}><p class="cifra__rotulo">Más bajo del periodo</p><p class="cifra__valor">RD$ ${dinero.format(min.v)}</p><p class="cifra__fecha">${fechaCorta(min.s.desde)}</p></div>
      <div class="cifra" ${acento}><p class="cifra__rotulo">Cambio en el periodo</p><p class="cifra__valor">${signo}RD$ ${dinero.format(Math.abs(cambio))}</p><p class="cifra__fecha">${signo}${numero.format(Math.abs(pct))}% desde ${fechaCorta(primero.s.desde)}</p></div>`;
  }

  function pintarTabla() {
    const ultimas = estado.semanas.slice(-12).reverse();
    const cabeza = `<thead><tr><th scope="col">Semana</th>${estado.combustibles.map((c) => `<th scope="col">${c.nombre}</th>`).join('')}</tr></thead>`;
    const filas = ultimas.map((s) => `<tr><th scope="row">${fechaCorta(s.desde)}</th>${estado.combustibles.map((c) => {
      const v = precio(s, c.id);
      return `<td>${v === null ? '—' : dinero.format(v)}</td>`;
    }).join('')}</tr>`).join('');
    const tabla = $('#tabla-historial');
    tabla.querySelectorAll('thead, tbody').forEach((n) => n.remove());
    tabla.insertAdjacentHTML('beforeend', `${cabeza}<tbody>${filas}</tbody>`);
  }

  /* ---------- Calculadora ---------- */
  function prepararCalculadora() {
    const select = $('#calc-combustible');
    select.innerHTML = estado.principales.map((c) => `<option value="${c.id}">${c.nombre}</option>`).join('');
    const guardado = leerGuardado('combustible');
    if (guardado && estado.principales.some((c) => c.id === guardado)) select.value = guardado;
    else if (estado.principales.some((c) => c.id === 'gasolina_regular')) select.value = 'gasolina_regular';
    const valor = $('#calc-valor'), rango = $('#calc-rango');

    const cambiarModo = (modo) => {
      estado.modo = modo;
      const galones = modo === 'galones';
      $('#modo-galones').classList.toggle('activo', galones);
      $('#modo-dinero').classList.toggle('activo', !galones);
      $('#modo-galones').setAttribute('aria-pressed', galones);
      $('#modo-dinero').setAttribute('aria-pressed', !galones);
      $('#calc-etiqueta').textContent = galones ? 'Galones' : 'Monto a echar';
      $('#calc-prefijo').hidden = galones;
      $('#atajos-galones').hidden = !galones;
      $('#atajos-dinero').hidden = galones;
      valor.parentElement.classList.toggle('con-prefijo', !galones);
      rango.max = galones ? 40 : 15000;
      rango.step = galones ? 0.5 : 100;
      valor.step = galones ? 0.5 : 50;
      const inicial = galones ? estado.capacidad : 2000;
      ponerValor(inicial);
    };

    const ponerValor = (v) => {
      valor.value = v; rango.value = v;
      marcarAtajos();
      calcular();
    };

    $('#modo-galones').onclick = () => cambiarModo('galones');
    $('#modo-dinero').onclick = () => cambiarModo('dinero');
    select.onchange = () => { guardar('combustible', select.value); calcular(); };
    valor.oninput = () => { rango.value = valor.value; marcarAtajos(); calcular(); };
    rango.oninput = () => { valor.value = rango.value; marcarAtajos(); calcular(); };
    document.querySelectorAll('#atajos-galones button').forEach((b) => {
      b.onclick = () => { estado.capacidad = Number(b.dataset.galones); ponerValor(b.dataset.galones); };
    });
    document.querySelectorAll('#atajos-dinero button').forEach((b) => {
      b.onclick = () => ponerValor(b.dataset.monto);
    });
    marcarAtajos();
    calcular();
  }

  function marcarAtajos() {
    const v = Number($('#calc-valor').value);
    document.querySelectorAll('#atajos-galones button').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.galones) === v));
    document.querySelectorAll('#atajos-dinero button').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.monto) === v));
  }

  let temporizadorAnuncio = null;
  function calcular() {
    const id = $('#calc-combustible').value;
    const c = estado.principales.find((x) => x.id === id);
    if (!c) return;
    const hoy = precio(actual(), id);
    const antes = semanaAnteriorCon(id);
    const anio = haceUnAnio(id);
    const rango = $('#calc-rango');
    const cantidad = Math.max(0, parseFloat($('#calc-valor').value) || 0);
    let galones, total, comp = '', compAnio = '';

    if (estado.modo === 'galones') {
      galones = cantidad; total = galones * hoy;
      $('#resultado-rotulo').textContent = 'Pagarías';
      $('#resultado-cifra').textContent = `RD$ ${dinero.format(total)}`;
      $('#resultado-detalle').textContent = `${numero.format(galones)} galones de ${c.nombre} a RD$ ${dinero.format(hoy)}`;
      if (antes !== null && galones > 0) {
        const dif = galones * (hoy - antes);
        if (Math.abs(dif) < 0.005) comp = 'Lo mismo que la semana pasada';
        else comp = `${dif < 0 ? 'Ahorras' : 'Pagas'} RD$ ${dinero.format(Math.abs(dif))} ${dif < 0 ? 'frente a' : 'más que'} la semana pasada`;
      }
      if (anio !== null && galones > 0) compAnio = `Hace un año pagabas RD$ ${dinero.format(galones * anio)}`;
    } else {
      total = cantidad; galones = hoy ? total / hoy : 0;
      $('#resultado-rotulo').textContent = 'Te alcanza para';
      $('#resultado-cifra').textContent = `${numero.format(galones)} gal`;
      $('#resultado-detalle').textContent = `RD$ ${dinero.format(total)} de ${c.nombre} a RD$ ${dinero.format(hoy)} el galón`;
      if (antes !== null && total > 0 && antes !== hoy) comp = `La semana pasada te daba ${numero.format(total / antes)} gal`;
      if (anio !== null && total > 0) compAnio = `Hace un año te daba ${numero.format(total / anio)} gal`;
    }
    $('#resultado-comparacion').textContent = comp;
    $('#resultado-anio').textContent = compAnio;

    const nivel = Math.min(100, (galones / estado.capacidad) * 100);
    const tanque = $('#tanque-nivel');
    tanque.style.height = `${nivel}%`;
    tanque.classList.toggle('vacio', nivel <= 0);
    tanque.classList.toggle('lleno', nivel >= 100);
    rango.style.setProperty('--lleno', `${(Number(rango.value) / Number(rango.max)) * 100}%`);

    clearTimeout(temporizadorAnuncio);
    temporizadorAnuncio = setTimeout(() => {
      $('#calc-anuncio').textContent = `${$('#resultado-rotulo').textContent} ${$('#resultado-cifra').textContent}. ${comp}`;
    }, 700);
  }

  /* ---------- Telegram ---------- */
  function pintarBurbuja() {
    const semana = actual();
    const lineas = estado.combustibles.map((c) => {
      const hoy = precio(semana, c.id);
      const dif = diferencia(c.id) || 0;
      const marca = dif < 0 ? '🔻' : dif > 0 ? '🔺' : '➖';
      const extra = dif ? ` (${dif > 0 ? '+' : '−'}${dinero.format(Math.abs(dif))})` : '';
      return `${marca} ${c.nombre}: RD$ ${dinero.format(hoy)}${extra}`;
    });
    $('#burbuja-ejemplo').innerHTML =
      `<strong>⛽ Precios del ${textoSemana(semana.desde, semana.hasta, false)}</strong>\n\n${lineas.join('\n')}\n\nFuente: MICM<span class="burbuja__hora">viernes · 4:12 p. m.</span>`;
  }

  function prepararEnlaces() {
    const tg = $('#enlace-telegram');
    if (CONFIG.canalTelegram) {
      tg.href = CONFIG.canalTelegram;
    } else {
      tg.removeAttribute('href');
      tg.removeAttribute('target');
      tg.removeAttribute('rel');
      tg.classList.add('boton--apagado');
      $('#texto-telegram').innerHTML = 'Canal en preparación <span class="insignia">Pronto</span>';
    }
    const gh = $('#enlace-github');
    if (CONFIG.repositorio) gh.href = CONFIG.repositorio; else gh.remove();
  }

  /* ---------- Compartir ---------- */
  function textoParaCompartir() {
    const semana = actual();
    const lineas = estado.principales.map((c) => `• ${c.nombre}: RD$ ${dinero.format(precio(semana, c.id))}`);
    return `⛽ Combustibles RD, semana del ${textoSemana(semana.desde, semana.hasta, false)}:\n${lineas.join('\n')}`;
  }

  function prepararCompartir() {
    $('#compartir').onclick = async () => {
      const texto = textoParaCompartir();
      if (navigator.share) {
        try { await navigator.share({ title: 'Precios de combustibles RD', text: texto, url: SITIO }); return; }
        catch (e) { if (e && e.name === 'AbortError') return; }
      }
      window.open(`https://wa.me/?text=${encodeURIComponent(`${texto}\n${SITIO}`)}`, '_blank', 'noopener');
    };
  }

  /* ---------- Descarga CSV ---------- */
  function prepararCSV() {
    $('#descargar-csv').onclick = () => {
      const cols = estado.datos.combustibles.map((c) => c.id);
      const filas = [['desde', 'hasta', ...cols].join(',')];
      estado.semanas.forEach((s) => {
        filas.push([s.desde, s.hasta, ...cols.map((id) => { const v = precio(s, id); return v === null ? '' : v.toFixed(2); })].join(','));
      });
      const blob = new Blob(['\ufeff' + filas.join('\n')], { type: 'text/csv;charset=utf-8' });
      const enlace = document.createElement('a');
      enlace.href = URL.createObjectURL(blob);
      enlace.download = 'precios-combustibles-rd.csv';
      document.body.appendChild(enlace);
      enlace.click();
      setTimeout(() => { URL.revokeObjectURL(enlace.href); enlace.remove(); }, 0);
    };
  }

  /* ---------- Avisos para lectores de pantalla ---------- */
  function anunciar(sel, texto) {
    const nodo = $(sel);
    nodo.textContent = '';
    setTimeout(() => { nodo.textContent = texto; }, 50);
  }

  /* ---------- Tema ---------- */
  function prepararTema() {
    const boton = $('#boton-tema');
    const meta = document.querySelector('meta[name="theme-color"]');
    const actualizar = () => {
      const oscuro = document.documentElement.dataset.tema === 'oscuro';
      boton.setAttribute('aria-label', oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
      if (meta) meta.content = oscuro ? '#0e1f1d' : '#1f5f5b';
    };
    actualizar();
    boton.addEventListener('click', () => {
      const nuevo = document.documentElement.dataset.tema === 'oscuro' ? 'claro' : 'oscuro';
      document.documentElement.dataset.tema = nuevo;
      guardar('tema', nuevo);
      actualizar();
      if (estado.grafico) pintarGrafico();
    });
  }

  /* ---------- Menú: marca la sección visible ---------- */
  function prepararMenu() {
    const enlaces = [...document.querySelectorAll('.menu a')];
    if (!('IntersectionObserver' in window)) return;
    const obs = new IntersectionObserver((entradas) => {
      entradas.forEach((e) => {
        if (!e.isIntersecting) return;
        enlaces.forEach((a) => {
          if (a.getAttribute('href') === `#${e.target.id}`) {
            a.setAttribute('aria-current', 'true');
            if (a.scrollIntoView && a.parentElement.scrollWidth > a.parentElement.clientWidth) {
              a.parentElement.scrollTo({ left: a.offsetLeft - 16, behavior: movimientoReducido ? 'auto' : 'smooth' });
            }
          } else {
            a.removeAttribute('aria-current');
          }
        });
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    enlaces.forEach((a) => {
      const seccion = document.querySelector(a.getAttribute('href'));
      if (seccion) obs.observe(seccion);
    });
  }

  /* ---------- Apariciones ---------- */
  function observarUnaVez(elementos, alVer, umbral) {
    if (!('IntersectionObserver' in window) || movimientoReducido) {
      elementos.forEach(alVer);
      return;
    }
    const obs = new IntersectionObserver((entradas) => {
      entradas.forEach((e) => {
        if (e.isIntersecting) { alVer(e.target); obs.unobserve(e.target); }
      });
    }, { threshold: umbral || 0.15 });
    elementos.forEach((el) => obs.observe(el));
  }

  let iniciado = false;
  document.addEventListener('DOMContentLoaded', () => {
    if (iniciado) return;
    iniciado = true;
    prepararTema();
    prepararMenu();
    observarUnaVez(document.querySelectorAll('.revelar, .telefono'), (el) => el.classList.add('visible'));
    $('#reintentar').onclick = cargar;
    cargar();
  });
})();
