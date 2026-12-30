#!/usr/bin/env node
// sow.json + simulator HTML -> draft narration for the voice copy of the simulator (optional).
// The voice itself lives in the jelou-demo-whatsapp kit (kit/voz: voz-guiada.js and agregar_voz.js, guide in kit/voz/VOZ.md);
// this script only writes the draft text, from what the SOW says, so the voice copy starts from every parameter the SOW has.
//
// Usage: node sow_a_narracion.js sow.json <base>-simulador.html <base>-narracion.json [--forzar]
//   - Business narration (`pasos`): the business sentences of each panel note (stage, decision, rule title and description,
//     example values), never the technical ones.
//   - Technical narration (`tecnico`): the Jelou component, each integration of the SOW (system, host, connection, type of
//     authentication, network, documentation and test environment status) and technical rules. First mention complete, later
//     ones only by name.
//   - `alertas_internas` never enter: the simulator is shown to the client.
//   - It never overwrites an existing narration (it is usually reviewed by hand) unless --forzar.
// The result is a DRAFT (`_borrador: true`): it is rewritten with the method in kit/voz/VOZ.md before delivery.
"use strict";
const fs = require("fs");
const path = require("path");

const PEND = /POR (DEFINIR|COMPLETAR)/i;
const TEC = /\b(workflow|webhook|api|endpoint|token|tool|function|json|ip|servidor|base de datos|datum|middleware|http|rest|sftp|lambda|cron)\b/i;
const CONEXION = { directa: "directo desde Jelou", api_cliente: "por la API del cliente", middleware_jelou: "por un middleware de Jelou", middleware_cliente: "por un middleware del cliente" };

const arr = (x) => (Array.isArray(x) ? x : []);
const limpio = (s) => String(s == null ? "" : s).replace(/\bFlujo_(\d+)/g, "Flujo $1").replace(/\s+/g, " ").trim();
const punto = (s) => { s = limpio(s); return s && !/[.!?…]$/.test(s) ? s + "." : s; };
// Paréntesis fuera (también anidados): la voz no los lee bien y suelen traer códigos
const sinParentesis = (s) => { let a = String(s || ""), b; do { b = a; a = a.replace(/\s*\([^()]*\)/g, ""); } while (a !== b); return limpio(a); };
// Frases de una nota del simulador: punto + espacio + mayúscula o un código (RN-03, INT-1). No corta «1.500» ni «34.215.151.56».
const frases = (nota) => limpio(nota).split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡«"]|RN-|INT-)/).map(limpio).filter(Boolean);
const seguro = (s) => !/[A-Za-z0-9_\-+/=]{24,}/.test(s);   // nunca un valor que parezca clave o token

function leerGuion(html) {
  const m = html.match(/const GUION = (\{.*\});[ \t]*\r?\n/);
  if (!m) throw new Error("No se encontró el guion (const GUION) en el simulador: ¿se armó con el kit jelou-demo-whatsapp?");
  return JSON.parse(m[1]);
}

function narrador(sow) {
  const integ = Object.fromEntries(arr(sow.integraciones).map((i) => [i.id, i]));
  const reglas = Object.fromEntries(arr(sow.reglas).map((r) => [r.id, r]));

  function integracion(id, vistas) {
    const i = integ[id]; if (!i) return "";
    const nombre = sinParentesis(i.nombre || id);
    if (vistas.has(id)) return `Otra vez ${nombre}.`;
    vistas.add(id);
    const p = [];
    const sis = limpio(i.sistema);
    const repite = sis && (nombre.toLowerCase().includes(sinParentesis(sis).toLowerCase()) || sinParentesis(sis).toLowerCase().includes(nombre.toLowerCase()));
    p.push(`Se conecta con ${nombre}${sis && !PEND.test(sis) && !repite ? `, ${sinParentesis(sis)}` : ""}.`);
    if (i.quien_hospeda) p.push(PEND.test(i.quien_hospeda) ? "Quién la hospeda está por definir." : `La hospeda ${sinParentesis(i.quien_hospeda)}.`);
    if (CONEXION[i.conexion]) p.push(`La conexión va ${CONEXION[i.conexion]}.`);
    if (i.autenticacion) p.push(PEND.test(i.autenticacion) ? "La autenticación está por definir." : seguro(i.autenticacion) ? `Autenticación: ${sinParentesis(i.autenticacion)}.` : "");
    if (i.restricciones_red && !PEND.test(i.restricciones_red)) p.push(punto(`Red: ${sinParentesis(i.restricciones_red)}`));
    if (i.estado_actual && !PEND.test(i.estado_actual)) p.push(punto(`Hoy: ${sinParentesis(i.estado_actual)}`));
    if (i.documentacion && i.documentacion !== "si") p.push("Su documentación todavía no está completa, así que esta parte no está probada.");
    if (i.ambiente_pruebas && i.ambiente_pruebas !== "si") p.push("Todavía no hay ambiente de pruebas.");
    return p.filter(Boolean).join(" ");
  }

  // Una nota del simulador → { negocio, tecnico }. Lo que no se reconoce se queda en negocio.
  function separar(nota, vistas) {
    const neg = [], tec = [];
    for (const f of frases(nota)) {
      let m;
      if ((m = /^Etapa:\s*(.+)$/.exec(f))) neg.push(punto(`Etapa: ${sinParentesis(m[1])}`));
      else if ((m = /^(RN-[\w-]+)\s*·\s*(.+)$/.exec(f))) {
        const r = reglas[m[1]] || { titulo: m[2] };
        const titulo = sinParentesis(String(r.titulo || m[2]).replace(/\.$/, ""));
        if (vistas.has(m[1])) { (TEC.test(r.descripcion || "") ? tec : neg).push(`Regla: ${titulo}.`); continue; }
        vistas.add(m[1]);
        const texto = [`Regla: ${titulo}.`, r.descripcion && !PEND.test(r.descripcion) ? punto(sinParentesis(r.descripcion)) : "", r.si_no_cumple && !PEND.test(r.si_no_cumple) ? punto(sinParentesis(r.si_no_cumple)) : ""].filter(Boolean).join(" ");
        (TEC.test(`${r.titulo} ${r.descripcion || ""}`) ? tec : neg).push(texto);
      }
      else if ((m = /^Componente Jelou:\s*(.+)$/.exec(f))) tec.push(punto(`En Jelou lo resuelve: ${sinParentesis(m[1])}`));
      else if ((m = /^Integración\s+([\w#-]+):/.exec(f))) tec.push(integracion(m[1], vistas) || punto(sinParentesis(f)));
      else if ((m = /^Detrás de escena:\s*(.+)$/.exec(f))) {
        const id = (/\((INT-[\w-]+|[A-Z]{2,}-\d+):/.exec(m[1]) || [])[1];
        const accion = sinParentesis(m[1]).replace(/^Jelou\s+(\S)/, (_, c) => "Jelou " + c.toLowerCase());
        tec.push([punto(`Por detrás, ${/^Jelou\b/.test(accion) ? accion : accion.charAt(0).toLowerCase() + accion.slice(1)}`), id ? integracion(id, vistas) : "", /respuesta simulada/.test(m[1]) ? "En la demo la respuesta es simulada." : ""].filter(Boolean).join(" "));
      }
      else if ((m = /^Decisión:\s*(.+?)\s*→\s*(.+?)\.?$/.exec(f))) neg.push(`Aquí se decide: ${sinParentesis(m[1]).replace(/\.$/, "")}${/[?]$/.test(m[1]) ? "" : "."} En este recorrido: ${sinParentesis(m[2])}.`);
      else if ((m = /^Decisión:\s*(.+)$/.exec(f))) neg.push(punto(`Aquí se decide: ${sinParentesis(m[1])}`));
      else if (/^El agente identifica la intención/.test(f)) tec.push("Un agente de IA identifica lo que pide la persona y la lleva al flujo que corresponde.");
      else if (/^Valor de ejemplo:/.test(f)) neg.push("Los valores son de ejemplo y se confirman con el cliente.");
      else if (/^Pantalla \d+ de \d+\.?$/.test(f)) continue;
      else neg.push(punto(sinParentesis(f)));
    }
    const uniq = (a) => a.filter((x, k) => x && a.indexOf(x) === k);
    return { negocio: uniq(neg).join(" "), tecnico: uniq(tec).join(" ") };
  }
  return { separar };
}

function borrador(sow, G) {
  const { separar } = narrador(sow);
  const meta = sow.meta || {};
  const N = {
    _que_es: `Borrador de la narración del simulador del SOW de ${limpio(meta.cliente) || "el cliente"} (v${meta.version || "1.0"}), escrito con lo que dice el SOW. Reescríbelo con el método de kit/voz/VOZ.md de jelou-demo-whatsapp, revisa cada dato contra las fuentes y quita _borrador antes de entregar. Lo no probado se dice en voz alta.`,
    _borrador: true,
    _fuentes: {
      negocio: ["sow.json: etapas y decisiones de agentes[].pasos, reglas (título, descripción y qué pasa si no se cumple), como las escribe el simulador en las notas del panel", "Guion del simulador: pasos, pantallas y notas"],
      tecnico: ["sow.json: integraciones (sistema, quién hospeda, conexión, tipo de autenticación, red, estado actual, documentación y ambiente de pruebas)", "sow.json: componente Jelou y pasos tipo api de agentes[].pasos", "sow.json: reglas técnicas"]
    },
    voz: { velocidad: 1.1, modo: "negocio" },
    guiado: { journey: G.journeys[0].id },
    journeys: {}
  };
  let neg = 0, tec = 0;
  for (const j of G.journeys) {
    const vistas = new Set();   // cada integración y regla se explica completa la primera vez en el recorrido
    const pasos = arr(j.pasos), n = { pasos_total: pasos.length, intro: punto(sinParentesis(String(j.resumen || j.nombre || "").replace(/\s*Flujo del SOW:.*$/s, ""))), pasos: {}, tecnico: {} };
    const poner = (clave, nota, delPaso) => {
      if (!nota) return;
      // La primera pantalla de un formulario suele repetir la nota del paso: se deja en silencio para no decir lo mismo dos veces
      if (delPaso && limpio(nota) === limpio(delPaso)) { n.pasos[clave] = ""; return; }
      const r = separar(nota, vistas);
      // Siempre se escribe la clave de negocio, aunque quede vacía: si no, la voz leería la nota del panel, que trae lo técnico.
      n.pasos[clave] = r.negocio; if (r.negocio) neg++;
      if (r.tecnico) { n.tecnico[clave] = r.tecnico; tec++; }
    };
    pasos.forEach((p, i) => {
      // Las marcas de bifurcación del recorrido completo se leen con su texto: la nota del panel es igual en todas
      if (p.tipo === "sistema" && /^(bifurcacion|camino|fin-camino)$/.test(p.estilo || "")) { n.pasos["s" + i] = punto(limpio(p.texto).replace(" · ", ": ")); neg++; } else poner("s" + i, p.nota);
      const wid = p.webview || (arr(p.botones).find((b) => b.webview) || {}).webview;
      const fid = p.flow || (arr(p.botones).find((b) => b.flow) || {}).flow;
      const w = wid && (G.webviews || {})[wid], fl = fid && (G.flows || {})[fid];
      if (w && !w.producto) {
        arr(w.pantallas).forEach((sc, k) => poner(`s${i}.${k + 1}`, sc.nota, p.nota));
        if (w.exito && w.exito.nota) poner(`s${i}.${arr(w.pantallas).length + 1}`, w.exito.nota);
      }
      if (fl) arr((fl.json || {}).screens).forEach((sc, k) => poner(`s${i}.${k + 1}`, (fl.notas || {})[sc.id], p.nota));
    });
    if (j === G.journeys[0]) n.tecnico.intro = "Esta es la versión técnica: además de la lógica de negocio, cuento qué pasa por detrás en cada paso. Qué sistema se consulta, por dónde se conecta, y qué está documentado o todavía no está probado.";
    if (!Object.keys(n.tecnico).length) delete n.tecnico;
    N.journeys[j.id] = n;
  }
  return { N, neg, tec };
}

module.exports = { borrador, narrador, leerGuion, frases, sinParentesis };

if (require.main === module) {
  const a = process.argv.slice(2), forzar = a.includes("--forzar");
  const [sowF, htmlF, outF] = a.filter((x) => !x.startsWith("--"));
  if (!sowF || !htmlF || !outF) { console.error("Usage: node sow_a_narracion.js sow.json <base>-simulador.html <base>-narracion.json [--forzar]"); process.exit(2); }
  if (fs.existsSync(outF) && !forzar) { console.error(`${outF} ya existe y puede estar revisado a mano: no se pisa (usa --forzar).`); process.exit(1); }
  const sow = JSON.parse(fs.readFileSync(sowF, "utf8"));
  const G = leerGuion(fs.readFileSync(htmlF, "utf8"));
  const { N, neg, tec } = borrador(sow, G);
  fs.mkdirSync(path.dirname(path.resolve(outF)), { recursive: true });
  fs.writeFileSync(outF, JSON.stringify(N, null, 2) + "\n", "utf8");
  console.log(`Narración (borrador): ${outF} · ${G.journeys.length} recorridos · ${neg} textos de negocio · ${tec} técnicos. Revísala con kit/voz/VOZ.md antes de entregar.`);
}
