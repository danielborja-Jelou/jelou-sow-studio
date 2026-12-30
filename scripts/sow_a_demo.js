#!/usr/bin/env node
// Genera el simulador de WhatsApp desde sow.json usando el kit de la skill `jelou-demo-whatsapp` (plugin jelou-demos-whatsapp).
// sow.json -> guion.json (este script) -> validar.js (validador oficial de Meta para los Flows) -> build.py -> HTML autocontenido
// (+ extensión visual de la skill para los webviews: cámara, firma, código, productos, capturas…).
// Uso: node sow_a_demo.js <sow.json> <salida.html> [--sin-validar]
//
// Principios (ver references/simulador-visual.md):
//  - Fiel al SOW: un recorrido por flujo con las ramas que elige la persona DENTRO del chat (botones con `ir`, reintentos incluidos);
//    cada opción que la persona elige con un botón y lleva a otro lado tiene además su propio recorrido; las ramas que decide el sistema
//    salen como recorridos alternos. Si hay flujos encadenados (continua_en), el «Recorrido completo» va primero y los une de punta a punta,
//    con TODAS sus bifurcaciones marcadas: en cada una se ve un camino hasta su fin y después el otro (completoConRamas).
//  - Nombres completos (nunca cortados) y, debajo del título, el flujo, las historias y los casos UAT del recorrido. Junto al HTML se
//    escribe <base>-recorridos-uat.json para plan_uat.py --recorridos (skill jelou-implementaciones); solo vínculos explícitos del SOW.
//  - Formularios en webview con sus campos y datos de ejemplo coherentes; si el paso falla, la pantalla final es la ✕ roja, nunca el ✓.
//  - Lo que la persona VE se dibuja con el CATÁLOGO DE RECURSOS (assets/visuales/recursos.json + el de tu usuario + sow.demo.recursos):
//    pasarelas de pago, firma electrónica, biometría, captura de documento, ecommerce, fotos, PDF, ubicación… y un respaldo genérico.
//    No hay reglas por cliente en este archivo: lo nuevo se enseña como datos (scripts/aprender_recurso.js).
//  - Las llamadas a API y decisiones NO son pasos del chat: van en la nota del presentador del paso visible siguiente.
//  - Lo que falta se simula con datos PROBABLES y la nota lo dice; al regenerar con el SOW final se reemplaza.
//  - Lo que se enriquece a mano vive en `sow.demo` (pasos, pago, datos, marca, usuario, recursos), nunca en el guion derivado.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const assets = require("./lib/demo-assets");
const R = require("./lib/demo-recursos");
const CAN = require("./lib/demo-canales");

const arr = (x) => (Array.isArray(x) ? x : []);
const slug = (s) => String(s || "x").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "x";
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const toks = (s) => new Set(norm(s).split(" ").filter((w) => w.length > 2));
const similar = (a, b) => { const A = toks(a), B = toks(b); if (!A.size || !B.size) return false; let k = 0; for (const w of A) if (B.has(w)) k++; return k / Math.min(A.size, B.size) >= 0.6; };
const cut = (s, n) => { s = String(s || ""); return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…"; };
const PREFIJO = { colombia: "+57", ecuador: "+593", mexico: "+52", peru: "+51", chile: "+56", panama: "+507" };
const PEND_RE = /POR (?:DEFINIR|COMPLETAR)(?:\s*\(([^)]*)\))?/g;
// Salida de un formulario o pantalla externa que significa que el paso NO se completó: su webview termina con la ✕ roja, nunca con el ✓ (regla A6)
const FALLA = /\b(fall|error|rechaz|no supera|no aprob|no v[aá]lid|inv[aá]lid|incorrect|cancel|expir|vencid|deneg|negad|no coincid|no correspond|no pasa|agotad|bloque)/i;
// Verbo de elección seguido de la opción entre comillas latinas en un criterio («toca «No acepto»», «elige la opción «Otro motivo»»)
const VERBO_ELECCION = /\b(?:toca|tocan|elige|eligen|selecciona|seleccionan|responde|responden|presiona|presionan|pulsa|pulsan|escoge|escogen|marca|marcan|oprime|oprimen)\b[^«»]{0,30}?«([^»]+)»/gi;
const pad2 = (x) => String(x).padStart(2, "0");
const sinPrefijo = (id) => String(id || "").replace(/^.*__/, "");
// Paso al que salta el kit en modo automático: la opción `principal` de botones o lista; si no, el `ir` del paso; si no, el siguiente.
function siguienteKit(pasos, i) {
  const s = pasos[i]; let ir = null;
  if (["botones", "plantilla"].includes(s.tipo) && arr(s.botones).length) { const b = s.botones[Math.min(s.principal || 0, s.botones.length - 1)]; ir = b && b.ir; }
  else if (s.tipo === "lista") { const fs2 = arr(s.secciones).flatMap((x) => arr(x.filas)); const f = fs2[Math.min(s.principal || 0, fs2.length - 1)]; ir = f && f.ir; }
  ir = ir || s.ir;
  return ir ? pasos.findIndex((p) => p.id === ir) : i + 1;
}
// Opciones de un paso del kit con botones o lista (las filas de todas las secciones), o null
const opcionesKit = (s) => (["botones", "plantilla"].includes(s.tipo) ? arr(s.botones) : s.tipo === "lista" ? arr(s.secciones).flatMap((x) => arr(x.filas)) : null);

function buildGuion(sow, opts = {}) {
  const meta = sow.meta || {};
  const prek = meta.fase === "prekickoff";
  const demo = sow.demo || {};
  const catalogo = R.cargarCatalogo(sow);
  const probables = R.cargarCamposProbables(sow); const sinCampos = [];
  const dirsExtra = [opts.baseDir, opts.baseDir && path.join(opts.baseDir, "imagenes"), demo.imagenes_dir && path.resolve(opts.baseDir || ".", demo.imagenes_dir)].filter(Boolean);
  const integ = Object.fromEntries(arr(sow.integraciones).map((i) => [i.id, i]));
  const reglas = Object.fromEntries(arr(sow.reglas).map((r) => [r.id, r]));
  const agentes = arr(sow.agentes);
  const porId = Object.fromEntries(agentes.map((a) => [a.id, a]));
  const flows = {}; const webviews = {}; const avisos = []; const datosProbables = []; const usados = new Map();
  const marca = { nombre: meta.cliente || "Cliente", color: "#00b3c7", verificado: true, subtitulo: "Cuenta de empresa", ...(demo.marca || {}) };
  marca.iniciales = marca.iniciales || marca.nombre.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const prefijo = PREFIJO[norm(meta.pais)] || "+57";
  const usuario = { nombre: "Ana Torres", telefono: `${prefijo} 300 000 0000`, ...(demo.usuario || {}) };

  // ---------- datos probables ----------
  const allText = JSON.stringify(sow.agentes || []);
  const montoDetectado = (allText.match(/\$\s?\d+(?:[.,]\d{1,2})?/) || [])[0];
  const monto = (demo.pago && demo.pago.monto) || demo.monto || montoDetectado || "$3,50";
  const esParqueo = /parqueo|parqueadero|estacionamiento/i.test(`${meta.proyecto} ${meta.cliente}`);
  const concepto = (demo.pago && demo.pago.concepto) || demo.concepto || (esParqueo ? "Parqueo · 2 h 15 min" : "Servicio · detalle de ejemplo");
  const TABLA = [
    [/entrega|medio|canal|env[ií]o/i, () => "PDF por este chat"],
    [/concepto|tiempo|permanencia|detalle|descripci/i, () => `${concepto} · Total ${monto}`],
    [/monto|valor|total|tarifa|precio|importe/i, () => monto],
    [/vigencia|plazo|minutos|expira|vence/i, () => "15 minutos"],
    [/fecha/i, () => "22/10/2026"], [/hora|horario/i, () => "14:05"],
    [/correo|email|mail/i, () => "ana.torres@ejemplo.com"], [/nombre/i, () => usuario.nombre],
    [/tel[eé]fono|celular|whatsapp/i, () => usuario.telefono],
    [/documento|c[eé]dula|identificaci[oó]n|\bdni\b|\bruc\b|pasaporte/i, () => "0912345678"],
    [/n[uú]mero|c[oó]digo|\bid\b|referencia|ticket|autorizaci/i, () => "000123"],
    [/url|enlace|link/i, () => "https://ejemplo.com/enlace"], [/reintento|intentos|veces/i, () => "3"],
  ];
  // Valores típicos por tema (planta, logística, salud, seguros, retail…). Se prueban sobre la etiqueta y, si no hay coincidencia, sobre el texto del paso.
  const DOMINIO = [
    [/orden de trabajo|\bot\b|orden de produccion|\bop\b/, () => "OT-10234"], [/pedido|orden de compra|\boc\b/, () => "PED-48213"],
    [/placa|matricula|patente/, () => "ABC-1234"], [/guia|rastreo|tracking|envio/, () => "GU-7740123"], [/factura|comprobante|recibo/, () => "001-001-000045812"],
    [/poliza|siniestro|reclamo/, () => "POL-2026-0457"], [/contrato|cuenta|credito|prestamo/, () => "CT-2026-1187"], [/cita|turno|reserva/, () => "RES-3021"],
    [/material|insumo|materia prima/, () => "Resina PP-20"], [/cantidad|unidades|piezas|peso|kilos|litros/, () => "25"], [/proveedor|fabricante/, () => "Proveedor Aliado S.A."],
    [/modelo|referencia de producto|sku/, () => "MOD-200"], [/atributo|caracteristica|especificacion|tipo de/, () => "Estándar"], [/motivo|razon|causa|asunto/, () => "Consulta general"],
    [/observacion|comentario|nota|descripcion|detalle|novedad/, () => "Sin novedades"], [/ciudad/, () => CAPITAL[norm(meta.pais)] || "Quito"], [/direccion|domicilio|ubicacion/, () => "Av. Principal 123"],
    [/sucursal|sede|planta|bodega|almacen|oficina|agencia/, () => "Sucursal Centro"], [/area|departamento|turno de trabajo|linea/, () => "Línea 2"], [/producto|articulo|servicio|plan/, () => "Plan Plus"],
    [/edad|anos/, () => "34"], [/placa del equipo|equipo|maquina|activo/, () => "EQ-0457"], [/calificacion|satisfaccion|puntaje/, () => "5"], [/cargo|puesto|rol/, () => "Supervisor"],
  ];
  const sinInferir = [];
  // Último recurso: nunca «dato de ejemplo»; un código creíble con la palabra clave de lo que se pide («Atributo 01»). Se avisa para completarlo desde el presow/Diio.
  const deEtiqueta = (hint, ctx) => {
    const base = norm(hint || ctx || "").replace(/\b(de|del|la|el|los|las|y|o|que|con|para|por|un|una|ingresa|escribe|indica|numero|dato|datos|valor|informacion|faltante)\b/g, " ").trim().split(/\s+/).filter((w) => w.length > 2)[0] || "registro";
    const palabra = base.charAt(0).toUpperCase() + base.slice(1); sinInferir.push(String(hint || ctx || "").trim().slice(0, 60)); return `${palabra} 01`;
  };
  const probable = (hint, ctx) => {
    for (const [k, v] of Object.entries(demo.datos || {})) if (new RegExp(k, "i").test(`${hint} ${ctx}`)) return String(v);
    for (const [re, f] of TABLA) if (re.test(hint)) return f();
    for (const [re, f] of DOMINIO) if (re.test(norm(hint))) return f();
    for (const [re, f] of TABLA) if (re.test(ctx)) return f();
    for (const [re, f] of DOMINIO) if (re.test(norm(ctx))) return f();
    const r = demo.reemplazos && (demo.reemplazos["POR DEFINIR"] || demo.reemplazos["POR COMPLETAR"]); if (r) return r;
    return deEtiqueta(hint, ctx);
  };
  // Variables de plantilla del SOW («{{nombre}}», «{{monto}}»…): el simulador muestra valores simulados, nunca la variable. Se respetan
  // las variables que el motor del kit resuelve solo ({{form.x}}, {{etq.x}}, {{usuario.x}}, {{eleccion}}, {{marca.x}}).
  const CAPITAL = { ecuador: "Quito", colombia: "Bogotá", mexico: "Ciudad de México", peru: "Lima", chile: "Santiago", panama: "Ciudad de Panamá" };
  const VARIABLES = [
    [/apellido/, () => "Torres"], [/correo|email|mail/, () => "ana.torres@ejemplo.com"], [/tel[eé]fono|celular|phone|whatsapp|movil/, () => usuario.telefono],
    [/nombre|name|cliente|titular|persona|usuario|beneficiario|paciente|alumno/, (k) => (/primer|first|corto/.test(k) ? usuario.nombre.split(" ")[0] : usuario.nombre)],
    [/monto|total|valor|importe|saldo|precio|cuota|tarifa|costo|pago/, () => monto], [/porcentaje|tasa|interes/, () => "1,5 %"], [/plazo|meses/, () => "12 meses"],
    [/fecha|vence|vencimiento|dia/, () => "22/10/2026"], [/hora|horario/, () => "14:05"], [/ciudad/, () => CAPITAL[norm(meta.pais)] || "Quito"],
    [/direccion|domicilio/, () => "Av. Principal 123"], [/url|link|enlace|liga/, () => "https://ejemplo.com/enlace"], [/documento|cedula|ruc|dni|identificacion|nit/, () => "0912345678"],
    [/entidad|banco|aseguradora|financiera/, () => "Banco Aliado"], [/empresa|comercio|tienda|marca|negocio/, () => marca.nombre], [/sede|sucursal|oficina|agencia/, () => "Sucursal Centro"],
    [/producto|articulo|servicio|plan|item|tour/, () => "Plan Plus"], [/estado|resultado/, () => "Aprobado"], [/numero|codigo|ticket|referencia|orden|pedido|folio|\bid\b|caso/, () => "000123"],
  ];
  const VAR_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;
  const KIT_VARS = /^(form|etq|usuario|eleccion|marca|sel)(\.|$)/i;
  const valorVariable = (key) => {
    const n = norm(key.replace(/[._-]+/g, " ")); const ov = demo.variables || {};
    for (const [k, v] of Object.entries(ov)) if (norm(k) === n) return String(v);
    for (const [re, f] of VARIABLES) if (re.test(n)) return f(n);
    for (const [re, f] of DOMINIO) if (re.test(n)) return f(n);
    return deEtiqueta(key, "");
  };
  const simularVariables = (t) => String(t).replace(VAR_RE, (m, k) => (KIT_VARS.test(k.trim()) ? m : valorVariable(k.trim())));
  const limpiarVariables = (v) => {
    if (typeof v === "string") return simularVariables(v);
    if (Array.isArray(v)) return v.map(limpiarVariables);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, limpiarVariables(x)]));
    return v;
  };
  let mockedNow = false;
  const mock = (t, extra = "") => simularVariables(String(t == null ? "" : t)).replace(PEND_RE, (m, hint, off, whole) => { mockedNow = true; const v = probable(hint || "", `${whole.slice(Math.max(0, off - 40), off)} ${extra}`); datosProbables.push(v); return v; });

  // ---------- pasos: sobrescrituras de sow.demo.pasos ----------
  const ov = demo.pasos || {};
  const stepOf = (a, s) => ({ ...s, ...(ov[s.id] || {}), ...(ov[`${a.id}.${s.id}`] || {}) });

  // ---------- recursos visuales ----------
  const varsBase = (X) => ({ marca: marca.nombre, cliente: meta.cliente || marca.nombre, color: marca.color, monto, concepto, documento: "Comprobante", usuario_nombre: usuario.nombre, usuario_telefono: usuario.telefono, numero: "000123", etapa: mock(X.etapa || X.diagrama || ""), mensaje: mock(X.mensaje || ""), caption: "" });
  const rzMemo = new Map();
  const resolverNodo = (X) => {
    if (rzMemo.has(X)) return rzMemo.get(X);
    let r = null;
    const conCampos = X.tipo === "formulario" && arr((X.formulario || {}).campos).length && !X.recurso;
    if (!conCampos) {
      const pago = demo.pago || {};
      // las señales se evalúan sobre el texto ya con datos probables (p. ej. «Comprobante: PDF por este chat»)
      r = R.resolver(catalogo, { ...X, mensaje: mock(X.mensaje || ""), etapa: mock(X.etapa || ""), diagrama: mock(X.diagrama || "") }, integ[X.integracion], { proveedor: pago.proveedor, pais: meta.pais });
      if (r && pago.experiencia && r.recurso.id === "pago") r.proveedor = { ...r.proveedor, experiencia: pago.experiencia };
      if (r && pago.medios && r.recurso.id === "pago") r.proveedor = { ...r.proveedor, medios: pago.medios };
      if (r && r.recurso.id === "ecommerce" && demo.ecommerce && demo.ecommerce.checkout === "externo") r.proveedor = { ...r.proveedor, experiencia: "externo" };
    }
    rzMemo.set(X, r); return r;
  };
  const aplicar = (X) => {
    const rz = resolverNodo(X); if (!rz) return null;
    const ap = R.aplicar(rz, X, varsBase(X), { demo, dirs: dirsExtra });
    if (ap) { ap.avisos.forEach((m) => avisos.push(`${X.id}: ${m}`)); usados.set(`${X.id}`, { id: rz.recurso.id, respaldo: !!rz.respaldo, proveedor: rz.proveedor.nombre }); }
    return ap;
  };

  // ---------- formularios -> Flow de Meta / webview con campos ----------
  // Valor que la persona escribiría en un campo: el ejemplo del SOW si existe; si no, se infiere de la etiqueta, el tipo y el título del formulario.
  const POR_TIPO = { correo: "ana.torres@ejemplo.com", telefono: null, numero: "1", clave: "1234" };
  const esEjemplo = (v) => v != null && String(v).trim() !== "" && !/^\s*POR (DEFINIR|COMPLETAR)\s*$/i.test(v);
  // Primer ejemplo que el SOW da para cada etiqueta de campo, para repetir el mismo dato en los formularios que no lo traen
  const ejemploPorEtiqueta = {};
  for (const ag of agentes) for (const s of arr(ag.pasos)) for (const c of arr((s.formulario || {}).campos)) { const k = norm(c.etiqueta); if (k && esEjemplo(c.ejemplo) && !(k in ejemploPorEtiqueta)) ejemploPorEtiqueta[k] = c.ejemplo; }
  function valorCampo(c, def) {
    const et = mock(c.etiqueta || "");
    if (c.tipo === "selector") return "";   // lo resuelve quien lo llama (primera opción)
    if (c.tipo === "telefono") return usuario.telefono; if (c.tipo === "correo") return POR_TIPO.correo;
    for (const [k, v] of Object.entries(demo.datos || {})) if (new RegExp(k, "i").test(`${et} ${def.titulo || ""}`)) return String(v);
    for (const [re, f] of TABLA) if (re.test(et)) return f();
    for (const [re, f] of DOMINIO) if (re.test(norm(et))) return f();
    if (c.tipo === "numero") return "25"; if (c.tipo === "clave") return POR_TIPO.clave;
    return deEtiqueta(et, def.titulo || "");
  }
  function flowDesdeDef(def, id, notaTxt) {
    const names = new Set(); const demoV = {}; const campos = arr(def.campos);
    const name = (c) => { let n = slug(c.etiqueta).slice(0, 30); let k = 2; while (names.has(n)) n = slug(c.etiqueta).slice(0, 26) + "_" + k++; names.add(n); return n; };
    const children = [{ type: "TextHeading", text: cut(mock(def.titulo || "Formulario"), 80) }, ...arr(def.intro).map((t) => ({ type: "TextBody", text: cut(mock(t), 400) }))];
    const inForm = []; const payload = {};
    for (const c of campos) {
      const n = name(c); const label = mock(c.etiqueta); const req = c.obligatorio !== false; const ej = c.ejemplo != null && !/^s*POR (DEFINIR|COMPLETAR)s*$/i.test(c.ejemplo) ? mock(c.ejemplo, `${c.etiqueta} ${def.titulo || ""}`) : valorCampo(c, def);
      payload[n] = `\${form.${n}}`;
      switch (c.tipo) {
        case "casilla": inForm.push({ type: "TextBody", text: cut(label, 400) }, { type: "OptIn", name: n, label: "Acepto", required: req }); demoV[n] = true; break;
        case "selector": { const ops = arr(c.opciones).map((o) => ({ id: slug(o), title: cut(mock(o), 30) })); inForm.push({ type: "Dropdown", name: n, label: cut(label, 20), required: req, "data-source": ops.length ? ops : [{ id: "opcion", title: "Opción" }] }); demoV[n] = slug(ej) || (ops[0] || {}).id; break; }
        case "fecha": inForm.push({ type: "DatePicker", name: n, label: cut(label, 20), required: req }); demoV[n] = "2026-10-22"; break;
        case "archivo": inForm.push({ type: "PhotoPicker", name: n, label: cut(label, 20), description: cut(label, 80), photo_source: "camera_gallery", min_uploaded_photos: req ? 1 : 0, max_uploaded_photos: 1 }); break;
        default: { const it = { correo: "email", numero: "number", telefono: "phone", clave: "passcode" }[c.tipo] || "text"; inForm.push({ type: "TextInput", name: n, label: cut(label, 20), "input-type": it, required: req }); if (ej) demoV[n] = ej; }
      }
    }
    inForm.push({ type: "Footer", label: cut(mock(def.boton || "Enviar"), 35), "on-click-action": { name: "complete", payload } });
    children.push({ type: "Form", name: "form", children: inForm });
    formDefs[id] = def;
    flows[id] = { titulo: cut(mock(def.titulo || "Formulario"), 40), notas: { FORMULARIO: notaTxt || `Formulario: ${campos.map((c) => mock(c.etiqueta)).join(", ")}. Los valores se escriben solos en la demo.` }, demo: demoV,
      json: { version: "7.3", screens: [{ id: "FORMULARIO", title: cut(mock(def.titulo || "Formulario"), 30), terminal: true, success: true, layout: { type: "SingleColumnLayout", children } }] } };
  }
  // Formularios que el SOW todavía no detalla (0 o 1 campo): se agregan campos probables según el título, la etapa y el texto del paso
  function conCamposProbables(s) {
    const f = s.formulario || {}; const texto = `${f.titulo || ""} ${s.etapa || ""} ${s.diagrama || ""} ${s.mensaje || ""}`;
    const r = R.completarCampos(probables, mock(texto), f.campos, 5, mock(f.titulo || ""));
    if (!r) return { def: f, probables: [] };
    sinCampos.push(`${s.id}: el formulario «${mock(f.titulo || s.etapa || s.diagrama || "")}» no tiene campos en el SOW; se muestran campos probables (${r.agregados.map((c) => mock(c.etiqueta)).join(", ")}). Confírmalos con el cliente o defínelos en el SOW (formulario.campos).`);
    return { def: { ...f, titulo: f.titulo || s.etapa || s.diagrama, campos: r.campos }, probables: r.agregados };
  }
  const flowForm = (s, id) => {
    const { def, probables: ag } = conCamposProbables(s);
    flowDesdeDef(def, id, `Formulario del SOW (${mock(s.etapa || s.diagrama || "paso")}): ${arr(def.campos).map((c) => mock(c.etiqueta)).join(", ")}.${ag.length ? ` Campos probables (el SOW aún no los define): ${ag.map((c) => mock(c.etiqueta)).join(", ")}.` : ""} Los valores se escriben solos en la demo.`);
  };
  // Formulario en webview: los campos que el SOW define, con su dato de ejemplo, en una o varias pantallas (hasta 5 campos por pantalla).
  // El mismo campo muestra el mismo dato en todos los formularios (regla A9): si un formulario no trae el ejemplo, se usa el de otro formulario
  // con la misma etiqueta; si ninguno lo trae, el valor inferido de la etiqueta. Al final, la confirmación nombra el formulario.
  function webviewForm(s, id) {
    const f = conCamposProbables(s).def; const campos = arr(f.campos); const titulo = mock(f.titulo || s.etapa || "Formulario");
    const bloque = (c) => {
      const et = mock(c.etiqueta || "Dato"); const otro = ejemploPorEtiqueta[norm(c.etiqueta)];
      const v = valorChat(!esEjemplo(c.ejemplo) && otro != null ? { ...c, ejemplo: otro } : c, f);
      if (c.tipo === "selector") {
        const ops = arr(c.opciones).map(mock);
        // opciones a la vista solo si el dato de ejemplo es la primera (el kit marca la primera en modo automático); si no, el campo con el dato elegido
        if (ops.length > 1 && ops.length <= 6 && norm(ops[0]) === norm(v)) return { tipo: "opciones", nombre: slug(et), titulo: et, opciones: ops.map((o) => ({ id: slug(o), titulo: o })) };
        return { tipo: "campo", etiqueta: et, valor: `${v} ▾` };
      }
      if (c.tipo === "casilla") return { tipo: "campo", etiqueta: et, valor: "☑ Marcado" };
      if (c.tipo === "archivo") return { tipo: "campo", etiqueta: et, valor: `📎 ${slug(et).slice(0, 24)}.jpg` };
      return { tipo: "campo", etiqueta: et, valor: v };
    };
    const grupos = []; for (let i = 0; i < campos.length; i += 5) grupos.push(campos.slice(i, i + 5)); if (!grupos.length) grupos.push([]);
    const intro = arr(f.intro).map((t) => ({ tipo: "texto", texto: mock(t) }));
    const etapa = mock(s.etapa || s.diagrama || "paso");
    formDeWv[id] = campos.filter((c) => c.tipo === "selector").map((c) => ({ etiqueta: mock(c.etiqueta), opciones: arr(c.opciones).map(mock), valor: valorChat(c, f) }));
    webviews[id] = { titulo: cut(titulo, 40), dominio: slug(marca.nombre) + ".demo", color: marca.color,
      pantallas: grupos.map((g, i) => ({
        nota: i === 0 ? `Formulario en webview (${etapa}): ${campos.length} campo(s) del SOW con datos de ejemplo.${grupos.length > 1 ? ` Pantalla 1 de ${grupos.length}.` : ""}` : `Formulario en webview (${etapa}). Pantalla ${i + 1} de ${grupos.length}.`,
        bloques: [{ tipo: "marca" }, { tipo: "titulo", texto: titulo, ...(grupos.length > 1 ? { subtexto: `Paso ${i + 1} de ${grupos.length}` } : {}) }, ...(i === 0 ? intro : []), ...g.map(bloque)],
        boton: i === grupos.length - 1 ? mock(f.boton || "Enviar") : "Continuar", ...(i === grupos.length - 1 ? { cargando: "Enviando…" } : {}) })),
      exito: { titulo: "Completado", texto: `«${titulo}» quedó listo. Vuelve a WhatsApp para continuar.`, boton: "Volver a WhatsApp" } };
  }
  // Variante coherente de un webview para un recorrido (regla A9): si en ese camino la persona eligió otra opción de un selector (p. ej. el
  // sistema decide según el plan elegido y este camino es el de «Plan Premium»), ese formulario la muestra elegida y los webviews que vienen
  // después muestran el mismo dato donde antes mostraban el ejemplo (un resumen con «Plan: …»). cambios = [{ etiqueta, de, a }].
  const formDeWv = {};   // id del webview de un formulario -> sus selectores ({ etiqueta, opciones, valor de ejemplo })
  function webviewCoherente(id, cambios) {
    const w = webviews[id]; if (!w || w.producto || !cambios.length) return id;
    const toca = (b) => cambios.find((k) => {
      const et = b.tipo === "opciones" ? b.titulo : b.tipo === "campo" ? b.etiqueta : null; if (!et) return false;
      if (norm(et) === norm(k.etiqueta)) return true;
      return b.tipo === "campo" && similar(et, k.etiqueta) && norm(String(b.valor).replace(/ ▾$/, "")) === norm(k.de);
    });
    if (!arr(w.pantallas).some((p) => arr(p.bloques).some(toca))) return id;
    const vid = `${id}__${slug(cambios.map((k) => k.a).join(" ")).slice(0, 30)}`;
    if (!webviews[vid]) {
      const c = JSON.parse(JSON.stringify(w));
      for (const p of arr(c.pantallas)) p.bloques = arr(p.bloques).map((b) => { const k = toca(b); return k ? { tipo: "campo", etiqueta: b.tipo === "opciones" ? b.titulo : b.etiqueta, valor: b.tipo === "opciones" || / ▾$/.test(b.valor) ? `${k.a} ▾` : k.a } : b; });
      webviews[vid] = c;
    }
    return vid;
  }
  // Variante de una vista web con opciones a la vista (bloque «chips»): queda marcada la opción que da nombre al camino, y la confirmación la nombra
  function webviewConChip(id, etiqueta) {
    const w = webviews[id]; if (!w || !norm(etiqueta)) return id;
    const ix = (b) => (b.tipo === "chips" ? arr(b.opciones).findIndex((o) => norm(typeof o === "string" ? o : o.titulo) === norm(etiqueta)) : -1);
    const b0 = arr(w.pantallas).flatMap((p) => arr(p.bloques)).find((b) => ix(b) >= 0); if (!b0 || (b0.seleccion || 0) === ix(b0)) return id;
    const vid = `${id}__${slug(etiqueta).slice(0, 30)}`;
    if (!webviews[vid]) {
      const c = JSON.parse(JSON.stringify(w)); const antes = b0.opciones[b0.seleccion || 0];
      for (const p of c.pantallas) for (const b of arr(p.bloques)) if (ix(b) >= 0) b.seleccion = ix(b);
      if (c.exito && c.exito.texto) c.exito.texto = c.exito.texto.split(`«${typeof antes === "string" ? antes : antes.titulo}»`).join(`«${etiqueta}»`);
      webviews[vid] = c;
    }
    return vid;
  }
  // Variante del webview para un recorrido en que el paso FALLA: las mismas pantallas y, al final, la ✕ roja con el motivo; nunca la confirmación ✓
  // (regla A6). Los productos Jelou (biometría, firma…) usan su propio resultado «rechazado».
  function webviewConError(id, motivo) {
    const w = webviews[id]; if (!w) return id; const eid = `${id}_error_${slug(motivo).slice(0, 30)}`;
    if (!webviews[eid]) {
      const c = JSON.parse(JSON.stringify(w)); const m = mock(motivo || "no se pudo completar"); const texto = m.charAt(0).toUpperCase() + m.slice(1);
      if (c.producto) c.resultado = "rechazado";
      else {
        delete c.exito;
        c.pantallas = [...arr(c.pantallas), { nota: `Resultado: ${m}. El paso no se completa: la pantalla final muestra el error (✕), no la confirmación.`, bloques: [{ tipo: "marca" }, { tipo: "resultado", estado: "error", titulo: "No se pudo completar", texto }], boton: "Volver a WhatsApp" }];
      }
      webviews[eid] = c;
    }
    return eid;
  }

  // ---------- modos del simulador: conversacional | mixto | webview/Flows ----------
  // Qué modo(s) se generan lo decide, en este orden: agentes[].modo_experiencia, las observaciones del cliente de la reunión
  // (sow.demo.observaciones_cliente / meta.observaciones_cliente), sow.demo.modo, frases del propio SOW (brief, objetivos, modo_experiencia),
  // la herramienta de los formularios (herramienta: flows | webview, todos decididos). Si nada lo define, se generan los TRES con un selector.
  const MODOS = ["conversacional", "mixto", "webview"];
  const modoNombre = (m, canal) => ({ conversacional: "Conversacional", mixto: "Mixto", webview: !canal || canal === "whatsapp" ? "Flows y webview" : "Webview" })[m];
  const aTextos = (v) => (Array.isArray(v) ? v.flatMap(aTextos) : v && typeof v === "object" ? aTextos(v.texto || v.observacion || "") : v ? [String(v)] : []);
  const modoValido = (v) => {
    const n = norm(Array.isArray(v) ? v[0] : v).replace(/ /g, "_");
    if (/^(webview|flows?|webview_flows?|flows_webview|webview_y_flows|flows_y_webview)$/.test(n)) return "webview";
    return ["conversacional", "mixto"].includes(n) ? n : null;
  };
  const modoDeTexto = (t) => {
    const n = norm(t);
    if (/\b(mixto|hibrido|combinado)\b/.test(n)) return { modo: "mixto", frase: "mixto" };
    let m = /\b(quiero|queremos|prefiere|prefieren|usar|con|en) (whatsapp )?flows?\b/.exec(n); if (m) return { modo: "webview", frase: m[0] };
    m = /\b(100 ?(por ciento)?( ?)? ?conversacional|totalmente conversacional|solo conversacional|completamente conversacional|todo (por|en|dentro del) chat|sin (usar )?(webview|web view|flows?|formularios?)|no (quiere|queremos|quiero) (webview|web view|flows?)|mas conversacional)\b/.exec(n); if (m) return { modo: "conversacional", frase: m[0] };
    m = /\b(con|en|usar) (webview|web view)\b/.exec(n); if (m) return { modo: "webview", frase: m[0] };
    return null;
  };
  function decidirModos(a) {
    const un = (modo, origen, motivo) => ({ modos: [modo], origen, motivo });
    const ex = modoValido(a.modo_experiencia); if (ex) return un(ex, "sow", `agentes[].modo_experiencia = ${ex}`);
    const obs = aTextos([demo.observaciones_cliente, meta.observaciones_cliente]);
    for (const t of obs) { const r = modoDeTexto(t); if (r) return un(r.modo, "reunión", `observación del cliente «${cut(r.frase, 40)}»`); }
    const dm = modoValido(demo.modo || meta.modo_experiencia); if (dm) return un(dm, "sow", `demo.modo = ${dm}`);
    const libre = aTextos([a.modo_experiencia, meta.modo_experiencia, sow.brief, (sow.objetivos || {}).general, (sow.objetivos || {}).especificos, a.resumen_cliente, a.objetivo]);
    for (const t of libre) { const r = modoDeTexto(t); if (r) return un(r.modo, "sow", `el SOW dice «${cut(r.frase, 40)}»`); }
    const forms = arr(a.pasos).filter((s) => s.tipo === "formulario");
    if (forms.length && forms.every((s) => ["flows", "webview"].includes(s.herramienta))) return un("webview", "sow", "todos los formularios tienen herramienta definida (Flows / webview)");
    return { modos: MODOS, origen: "por defecto", motivo: "ni el SOW ni la reunión definen el modo" };
  }
  // ¿Este formulario se resuelve en el chat en este modo? Conversacional: siempre. Mixto: solo los cortos (hasta 3 campos y sin archivos); el resto es imprescindible en Flow/webview.
  const formEnChat = (X, modo) => {
    if (modo === "webview") return false;
    const cs = arr(conCamposProbables(X).def.campos); if (!cs.length) return false;
    return modo === "conversacional" || (cs.length <= 3 && !cs.some((c) => c.tipo === "archivo"));
  };
  // Valor que la persona escribe (o toca) para un campo: el ejemplo del SOW, el inferido del contexto o la primera opción
  const valorChat = (c, def) => {
    if (c.tipo === "casilla") return "Sí"; if (c.tipo === "fecha") return "22/10/2026";
    const dado = c.ejemplo != null && !/^\s*POR (DEFINIR|COMPLETAR)\s*$/i.test(c.ejemplo) ? mock(c.ejemplo, `${c.etiqueta} ${def.titulo || ""}`) : "";
    if (c.tipo === "selector") return dado || mock(arr(c.opciones)[0] || "Opción 1");
    return dado || valorCampo(c, def);
  };
  const VALIDACION = { correo: "Validación: formato de correo; si no es válido el bot repite la pregunta.", telefono: "Validación: solo dígitos y prefijo del país; si no cumple el bot repite la pregunta.", numero: "Validación: solo números; si no cumple el bot repite la pregunta.", fecha: "Validación: fecha con formato dd/mm/aaaa.", archivo: "Validación: imagen legible; si no se lee el bot pide otra." };
  // Formulario conversacional: una pregunta por mensaje con su respuesta, resumen y confirmación final (con «Corregir» que vuelve a la primera pregunta).
  function formularioEnChat(X, key, nota) {
    const def = conCamposProbables(X).def; const cs = arr(def.campos); const out = []; const resumen = []; const q = (i) => `${key}_q${i}`;
    const intro = mock(X.mensaje || "").trim();
    out.push({ id: `${key}_c0`, _chat: true, tipo: "texto", texto: cut(intro || "Necesito unos datos para continuar. Te los voy pidiendo uno a uno.", 4096), nota: nota("Modo conversacional: el formulario se resuelve pregunta a pregunta en el chat, sin WhatsApp Flow ni webview.") });
    cs.forEach((c, i) => {
      const label = mock(c.etiqueta || `Dato ${i + 1}`); const val = valorChat(c, def); const lc = label.charAt(0).toLowerCase() + label.slice(1);
      const regla = VALIDACION[c.tipo] || (c.obligatorio !== false ? "Campo obligatorio: si la persona no responde, el bot vuelve a preguntar." : "Campo opcional.");
      resumen.push(`• ${label}: ${c.tipo === "archivo" ? "foto enviada" : val}`);
      if (c.tipo === "selector") {
        const ops = (arr(c.opciones).length ? arr(c.opciones) : ["Opción 1", "Opción 2"]).map(mock); const pi = Math.max(0, ops.findIndex((o) => norm(o) === norm(val)));
        if (ops.length <= 3) out.push({ id: q(i), _chat: true, tipo: "botones", cuerpo: cut(`Elige ${lc}:`, 1024), botones: ops.map((t) => ({ titulo: cut(t, 20) })), principal: pi, nota: regla });
        else out.push({ id: q(i), _chat: true, tipo: "lista", cuerpo: cut(`Elige ${lc}:`, 1024), boton: "Ver opciones", secciones: [{ titulo: cut(label, 24), filas: ops.slice(0, 10).map((t, k) => ({ titulo: cut(t, 24), id: "o" + k })) }], nota: regla });
      } else if (c.tipo === "casilla") out.push({ id: q(i), _chat: true, tipo: "botones", cuerpo: cut(`¿Aceptas? ${label}`, 1024), botones: [{ titulo: "Sí, acepto" }, { titulo: "No" }], principal: 0, nota: regla });
      else if (c.tipo === "archivo") {
        out.push({ id: q(i), _chat: true, tipo: "texto", texto: cut(`Envíame una foto de: ${lc}.`, 4096), nota: regla });
        const gen = /c[eé]dula|dni|documento|identidad|pasaporte/i.test(label) ? "documento-identidad" : /selfie|rostro/i.test(label) ? "selfie" : /factura|comprobante|recibo/i.test(label) ? "factura" : "pantalla";
        out.push({ _chat: true, tipo: "usuario", texto: "", imagen: { generar: gen, alt: label } });
      } else {
        out.push({ id: q(i), _chat: true, tipo: "texto", texto: cut(`Indícame ${lc}.`, 4096), nota: regla });
        out.push({ _chat: true, tipo: "usuario", texto: cut(val, 1024) });
      }
    });
    out.push({ id: `${key}_cf`, _chat: true, tipo: "botones", cuerpo: cut(`Confirmo tus datos:\n${resumen.join("\n")}`, 1024), botones: [{ titulo: "Confirmar", ir: `${key}_ok` }, { titulo: "Corregir", ir: q(0) }], principal: 0, nota: "Resumen y confirmación final antes de continuar; «Corregir» vuelve a la primera pregunta." });
    out.push({ id: `${key}_ok`, _chat: true, tipo: "texto", texto: "Gracias, registré tus datos ✅", nota: "Fin del formulario conversacional." });
    return out;
  }

  // ---------- un agente -> un grafo de nodos visibles ----------
  // ---------- canal distinto de WhatsApp: el contenido se adapta a lo que ese canal admite ----------
  const formDefs = {};
  function adaptarCanal(steps, canal) {
    const C = CAN.CANALES[canal] || CAN.CANALES.widget; const lim = C.limite; const out = [];
    const con = (s, extra) => ({ ...s, nota: [s.nota, extra].filter(Boolean).join(" ") });
    const cuerpoDe = (s) => s.cuerpo || s.texto || s.titulo || s.encabezado || "";
    for (const s of steps) {
      switch (s.tipo) {
        case "notificacion": break;   // no existe fuera de WhatsApp
        case "plantilla": {
          const bts = arr(s.botones).filter((b) => !b.tipo || b.tipo === "respuesta").slice(0, 3).map((b) => ({ titulo: cut(b.titulo, 20) }));
          const extra = `En ${C.nombre} no hay plantillas HSM: ${C.ventana24h ? "el bot solo puede escribir primero dentro de la ventana de 24 h (o con etiquetas de Meta)" : "el mensaje sale como un mensaje normal del bot"}.`;
          out.push(con(bts.length ? { tipo: "botones", cuerpo: cut(cuerpoDe(s), lim), botones: bts, nota: s.nota } : { tipo: "texto", texto: cut(cuerpoDe(s), lim), nota: s.nota }, extra)); break; }
        case "flow": {
          const def = formDefs[s.flow];
          if (!def) { out.push(s); break; }
          const wv = s.flow.replace(/_flow$/, "") + "_wv"; webviewForm({ formulario: def, etapa: def.titulo }, wv);
          out.push(con({ tipo: "cta_url", cuerpo: cut(cuerpoDe(s), lim), boton: cut(s.boton || "Abrir formulario", 20), webview: wv, nota: s.nota }, `En ${C.nombre} no existen WhatsApp Flows: el formulario se abre como página web (webview).`)); break; }
        case "lista": {
          const filas = arr(s.secciones).flatMap((x) => arr(x.filas));
          out.push(con({ tipo: "botones", cuerpo: cut(`${cuerpoDe(s)}\n\n${filas.map((f, i) => `${i + 1}. ${f.titulo}`).join("\n")}`, lim), botones: filas.slice(0, 3).map((f) => ({ titulo: cut(f.titulo, 20) })), nota: s.nota }, `${C.nombre} no tiene listas desplegables: se muestran como lista numerada y botones (los 3 primeros).`)); break; }
        case "solicitar_ubicacion": case "solicitar_contacto":
          out.push(con({ tipo: "texto", texto: cut(cuerpoDe(s), lim), nota: s.nota }, `El botón nativo de WhatsApp no existe en ${C.nombre}: la persona escribe el dato.`)); break;
        case "ubicacion":
          out.push(con({ tipo: "texto", texto: cut(`📍 ${s.nombre || ""}${s.direccion ? "\n" + s.direccion : ""}`, lim), nota: s.nota }, `${C.nombre} no envía ubicaciones nativas.`)); break;
        case "contacto": case "sticker": case "reaccion": case "permiso_llamada": case "autenticacion": case "catalogo": case "multiproducto": case "producto": case "carrusel":
          out.push(con({ tipo: "texto", texto: cut(cuerpoDe(s) || s.nombre || s.emoji || "", lim), nota: s.nota }, `Este formato es exclusivo de WhatsApp: en ${C.nombre} se envía como texto.`)); break;
        case "botones": out.push({ ...s, cuerpo: cut(s.cuerpo, lim), botones: arr(s.botones).slice(0, 3).map((b) => ({ ...b, titulo: cut(b.titulo, 20) })) }); break;
        case "texto": out.push({ ...s, texto: cut(s.texto, lim) }); break;
        case "cta_url": out.push(canal !== "whatsapp" && canal !== "widget" && s.webview ? con({ ...s, cuerpo: cut(s.cuerpo, lim) }, `En ${C.nombre} el enlace se abre en el navegador del teléfono (el WebView embebido es de WhatsApp).`) : { ...s, cuerpo: cut(s.cuerpo, lim) }); break;
        default: out.push(s);
      }
    }
    return out;
  }

  // Pasos de un flujo con el prefijo «<flujo>__» y `_de` = su flujo, para unirlo a otros sin que choquen los ids
  const pasosSueltos = (d) => arr(d.pasos).map((s) => stepOf(d, s)).map((s) => ({ ...s, id: `${d.id}__${s.id}`, siguiente: arr(s.siguiente).map((e) => ({ ...e, a: `${d.id}__${e.a}` })), _de: d.id }));
  // Nodos de una cadena de flujos: el final de cada flujo (el que dice «continúa», o el último) pasa a la entrada del siguiente.
  // Los pasos de los flujos siguientes llevan el prefijo «<flujo>__» y `_de` = su flujo.
  function nodosCadena(cad) {
    let pasos = arr(cad[0].pasos).map((s) => stepOf(cad[0], s)); let prev = pasos;
    for (const d of cad.slice(1)) {
      const dpasos = pasosSueltos(d);
      const entrada = dpasos.find((s) => s.tipo !== "usuario") || dpasos[0];
      const fines = prev.filter((s) => s.tipo === "fin" || !arr(s.siguiente).length);
      // el fin que enlaza es el que dice que continúa EN el flujo siguiente («Continúa en Flujo_3»); si ninguno lo nombra, el primero que dice «continúa»
      const claves = [d.id, String(d.nombre || "").split(":")[0]].map((k) => norm(k)).filter(Boolean);
      const nombra = (s) => { const tx = ` ${norm(s.diagrama || "")} `; return claves.some((k) => tx.includes(` ${k} `)); };
      const sigue = (s) => /contin/i.test(`${s.diagrama || ""}`);
      const fin = fines.find((s) => sigue(s) && nombra(s)) || fines.find(sigue) || fines[fines.length - 1];
      marcarFinesDeRama(prev, fines.filter((s) => s !== fin && sigue(s) && /flujo[_ ]?\d|\bF\d+\b/i.test(`${s.diagrama || ""}`)));
      if (fin && entrada) { fin.tipo = "router"; fin.siguiente = [{ a: entrada.id }]; }
      pasos = [...pasos, ...dpasos]; prev = dpasos;
    }
    return pasos;
  }
  // Fin de una rama que salta flujos de la cadena (por ejemplo, un camino rápido que «continúa en» un flujo posterior). En la conversación
  // unida no corta el recorrido ni salta al flujo siguiente: se ve una tarjeta «Fin de este camino» y el recorrido sigue por la otra salida
  // de la decisión más cercana que llevó ahí («¿Y si hubiera sido …?»). Así quien revisa ve dónde muere una rama y dónde sigue la otra.
  function marcarFinesDeRama(pasos, finesRama) {
    const byId = Object.fromEntries(pasos.map((s) => [s.id, s])); const preds = {};
    for (const s of pasos) for (const e of arr(s.siguiente)) (preds[e.a] = preds[e.a] || []).push({ s, e });
    const etiqueta = (e) => e.si || e.label || e.etiqueta || "";
    for (const F of finesRama) {
      const visto = new Set([F.id]); const cola = [F.id]; let hallado = null;
      while (cola.length && !hallado) {
        const id = cola.shift();
        for (const { s, e } of preds[id] || []) {
          const outs = arr(s.siguiente);
          if (s.tipo === "decision" && outs.length > 1) { const otra = outs.find((o) => o !== e && byId[o.a] && !visto.has(o.a)); if (otra) { hallado = { D: s, tomada: e, otra }; break; } }
          if (!visto.has(s.id)) { visto.add(s.id); cola.push(s.id); }
        }
      }
      if (!hallado) continue;
      F.tipo = "fin_rama"; F._rama = { id: hallado.D.id, decision: hallado.D.diagrama || hallado.D.etapa || "", tomada: etiqueta(hallado.tomada), otra: etiqueta(hallado.otra) };
      F.siguiente = [{ a: hallado.otra.a }];
    }
  }
  // Un flujo y, si continúa en otro (continua_en), los pasos de ese otro
  const nodosDe = (a) => nodosCadena(a.continua_en && porId[a.continua_en] ? [a, porId[a.continua_en]] : [a]);

  // ---------- nombres, metadatos y elecciones de cada recorrido ----------
  // El nombre de un recorrido empieza con el id de su flujo («F2 · Términos…»), salvo que el nombre ya lo diga («Flujo_2: …»). Nunca se corta.
  const prefijoFlujo = (a) => (/^[A-Za-z]{1,3}\d+(\.\d+)?$/.test(a.id || "") && !norm(a.nombre).startsWith(norm(a.id)) && !/^(flujo|flow)\b/.test(norm(a.nombre)) ? `${a.id} · ` : "");
  const metaJ = new Map();           // id del recorrido -> { agentes: [ids de flujo], clave: "principal" | "completo" | "<paso>:<etiqueta>" }
  const opcionJ = {};                // flujo -> paso -> etiqueta normalizada -> { clave, base }: qué recorrido muestra cada opción elegida con un botón
  const completoMuestra = new Set(); // «flujo|paso|opción» que se ven en el recorrido completo
  // «forzar» = el recorrido que DEFINE esa opción (camino principal, o el recorrido de esa elección); si no, gana el primero que la muestra
  const registrarOpcion = (ag, paso, etiqueta, val, forzar) => { const p = (opcionJ[ag] = opcionJ[ag] || {}); const o = (p[sinPrefijo(paso)] = p[sinPrefijo(paso)] || {}); const k = norm(etiqueta); if (k && (!o[k] || (forzar && !o[k].forzado))) o[k] = { ...val, forzado: !!forzar }; };
  // Botones de un solo toque que la persona ve en un paso: el único botón de un mensaje, el que abre un formulario y el que lo envía
  const botonesSimples = (Y) => [arr(Y.botones).length === 1 && !arr(Y.lista).length ? Y.botones[0] : null, Y.boton_abrir, (Y.formulario || {}).boton].filter(Boolean).map((x) => mock(x));

  function construirAgente(a, canal = "whatsapp", etiquetar = false, modo = "webview", multiModo = false) {
    const skin = (CAN.CANALES[canal] || CAN.CANALES.widget).skin; const sfx = (canal === "whatsapp" ? "" : "_" + canal) + (multiModo ? "_" + modo : "");
    const comp = arr(a._completo).length > 0; const idBase = comp ? "completo" : slug(a.id);   // el recorrido completo se arma como un flujo más
    const etqModo = multiModo ? ` · ${modoNombre(modo, canal)}` : ""; const parBase = idBase + (canal === "whatsapp" ? "" : "_" + canal);
    const etq = etiquetar || canal !== "whatsapp" ? ` · ${(CAN.CANALES[canal] || CAN.CANALES.widget).nombre}` : "";
    const pasos = nodosDe(a); const nodes = Object.fromEntries(pasos.map((s) => [s.id, s])); const start = pasos[0]; if (!start) return [];
    const nid = (s) => slug(`${s.id}`);
    // usuarios que solo repiten el toque de un botón del mensaje anterior: no se dibujan
    const oculto = new Set();
    for (const m of pasos) { const bts = arr(m.botones); if (!bts.length) continue; for (const e of arr(m.siguiente)) { const t = nodes[e.a]; if (t && t.tipo === "usuario" && !resolverNodo(t) && bts.some((b) => norm(b) === norm(t.mensaje || t.diagrama) || similar(b, t.mensaje || t.diagrama))) oculto.add(t.id); } }
    const BASE_VISIBLES = ["usuario", "mensaje", "formulario", "webview", "tercero", "asesor", "fin", "fin_rama"];
    const visible = (t) => { if (t.ocultar || oculto.has(t.id)) return false; if (BASE_VISIBLES.includes(t.tipo)) return true; if (t.tipo === "api") { const rz = resolverNodo(t); return !!rz && rz.recurso.visible !== false && !rz.respaldo; } return false; };
    const succ = (X) => {
      const res = []; const seen = new Set();
      const walk = (t, label, via) => {
        if (!t) { res.push({ label, to: null, via }); return; }
        if (visible(t)) { res.push({ label, to: t, via }); return; }
        const k = t.id + "|" + label; if (seen.has(k)) return; seen.add(k);
        const es = arr(t.siguiente);
        if (!es.length) { res.push({ label, to: null, via: [...via, t] }); return; }
        es.forEach((e) => walk(nodes[e.a], e.si || label, [...via, t]));
      };
      arr(X.siguiente).forEach((e) => walk(nodes[e.a], e.si || "", []));
      const out = []; for (const r of res) if (!out.some((o) => o.to === r.to && o.label === r.label)) out.push(r);
      return out;
    };
    const titulosBotones = (X) => (arr(X.lista).length ? arr(X.lista) : arr(X.botones)).map(mock);
    const esEleccion = (X, outs) => { const ts = titulosBotones(X).map(norm); return ts.length > 0 && outs.length > 1 && outs.some((o) => ts.includes(norm(o.label))); };
    const destino = (outs, titulo) => (outs.find((o) => norm(o.label) === norm(titulo)) || outs[0] || {}).to || null;
    const viaNotas = (via, label) => via.map((v) => {
      if (v.tipo === "api") { const i = integ[v.integracion] || {}; return `Detrás de escena: Jelou ${mock(v.diagrama || "consulta un sistema")}${i.id ? ` (${i.id}: ${mock(i.nombre || "")}${i.documentacion && i.documentacion !== "si" ? "; documentación pendiente, respuesta simulada" : ""})` : ""}.`; }
      if (v.tipo === "decision") return `Decisión: ${mock(v.diagrama || "")}${label ? " → " + mock(label) : ""}.`;
      if (v.tipo === "router") return "El agente identifica la intención y enruta.";
      return "";
    }).filter(Boolean);

    const llegada = {}; const padre = {}; const emitido = new Set(); const pasosOut = []; const alternos = []; const elecciones = []; const consumidos = new Map();
    const plantillaId = a.entrada === "outbound" ? (pasos.find((s) => s.tipo === "mensaje" && !s._de) || {}).id : null;
    const plantillas = new Set([plantillaId, ...arr(a._sueltos).filter((d) => d.entrada === "outbound").map((d) => (pasos.find((s) => s.tipo === "mensaje" && s._de === d.id) || {}).id)].filter(Boolean));

    // Abre un recurso (webview, Flow o pasos del kit). `over` pone el texto/botón del mensaje que ya existe en el SOW.
    function abrir(X, key, over, nota) {
      const ap = aplicar(X); if (!ap) return null;
      const n = nota(ap.nota);
      if (ap.abre === "webview" && ap.webview) {
        arr(ap.webview.pantallas).forEach((p, i) => { p.nota = p.nota || (i === 0 ? n : `${ap.nota} Pantalla ${i + 1} de ${ap.webview.pantallas.length}.`); });   // el panel muestra la nota de cada pantalla
        webviews[key + "_wv"] = ap.webview;
        return { pasos: [{ tipo: "cta_url", ...(ap.mensaje.header ? { header: ap.mensaje.header } : {}), cuerpo: cut((over && over.cuerpo) || ap.mensaje.cuerpo || mock(X.etapa || ""), 1024), boton: cut((over && over.boton) || ap.mensaje.boton || "Continuar", 20), webview: key + "_wv", nota: n }], despues: ap.despues, ap };
      }
      if (ap.abre === "flow" && ap.flow) {
        flowDesdeDef(ap.flow, key + "_flow", ap.nota);
        return { pasos: [{ tipo: "flow", cuerpo: cut((over && over.cuerpo) || ap.mensaje.cuerpo || mock(X.etapa || ""), 1024), boton: cut((over && over.boton) || ap.mensaje.boton || "Continuar", 30), flow: key + "_flow", nota: n }], despues: ap.despues, ap };
      }
      if (ap.abre === "pasos") return { pasos: ap.pasos.map((p, i) => ({ ...p, nota: i === 0 ? n : p.nota })), despues: ap.despues, ap };
      return { pasos: [], despues: ap.despues, ap };
    }
    const despuesDeVia = (X) => { const out = []; for (const v of (llegada[X.id] || {}).via || []) { const rz = resolverNodo(v); if (rz && rz.recurso.id === "documento-pdf") { const ap = aplicar(v); if (ap) out.push(...ap.despues); } } return out; };

    function conv(X, o = {}) {
      mockedNow = false;
      const out = []; const key = `${canal === "whatsapp" ? "" : canal + "_"}${a.id}_${X.id}`.toLowerCase().replace(/[^a-z0-9_]/g, "_");
      const via = viaNotas((llegada[X.id] || {}).via || [], (llegada[X.id] || {}).label);
      const base = () => {
        const p = [];
        if (X.etapa) p.push(`Etapa: ${mock(X.etapa)}.`);
        if (X.componente) p.push(`Componente Jelou: ${mock(X.componente)}.`);
        for (const rid of arr(X.reglas)) if (reglas[rid]) p.push(`${rid} · ${mock(reglas[rid].titulo)}.`);
        const i = integ[X.integracion]; if (i) p.push(`Integración ${i.id}: ${mock(i.nombre)}.`);
        p.push(...via);
        return p.join(" ");
      };
      const nota = (extra) => { const t = base() + (extra ? " " + extra : ""); return (t + (mockedNow ? " Valor de ejemplo: se confirma con el cliente." : "")).trim(); };
      const rz = resolverNodo(X);
      switch (X.tipo) {
        case "usuario": {
          const adj = X.adjunto;
          if (adj && adj.tipo === "audio") { out.push({ tipo: "usuario", texto: "", audio: { duracion: adj.duracion || "0:08" }, nota: nota() }); break; }
          const ab = rz && (rz.recurso.id === "foto-usuario" || adj) ? abrir(X, key, null, nota) : null;
          if (ab && ab.pasos.length) out.push(...ab.pasos); else out.push({ tipo: "usuario", texto: mock(X.mensaje || X.diagrama || "", `${X.etapa || ""} ${X.diagrama || ""}`), nota: nota() });
          break; }
        case "mensaje": {
          const body = mock(X.mensaje || X.diagrama || ""); const bts = arr(X.botones).map(mock); const outs = o.outs || [];
          const sig = outs.length === 1 ? outs[0].to : null;
          const am = X.adjunto && !bts.length && !arr(X.lista).length && ["imagen", "ubicacion", "video"].includes(X.adjunto.tipo) ? X.adjunto : null;
          let despues = [];
          if (am && am.tipo === "imagen") out.push({ tipo: "imagen", src: assets.imagenSintetica(am.generar || (am.qr ? "ticket-qr" : "pantalla"), { seed: `${marca.nombre}${X.id}`, sitio: marca.nombre, color: marca.color, titulo: am.titulo }), caption: cut(body, 1024), nota: nota() });
          else if (am && am.tipo === "ubicacion") { out.push({ tipo: "ubicacion", nombre: mock(am.nombre || marca.nombre), direccion: mock(am.direccion || "Dirección de ejemplo"), nota: nota() }); out.push({ tipo: "texto", texto: cut(body, 4096) }); }
          else if (am && am.tipo === "video") out.push({ tipo: "video", placeholder: { emoji: "🎬", texto: mock(am.titulo || "Video") }, duracion: am.duracion || "0:30", caption: cut(body, 1024), nota: nota() });
          else if (rz && !bts.length && !arr(X.lista).length && ["ubicacion", "ecommerce"].includes(rz.recurso.id)) { const ab = abrir(X, key, null, nota); out.push(...ab.pasos, ...ab.despues); }
          else if (plantillas.has(X.id)) {
            out.push({ tipo: "notificacion", titulo: marca.nombre, texto: cut(body, 90), fecha: "ahora" });
            out.push({ tipo: "plantilla", cuerpo: cut(body, 1024), botones: bts.slice(0, 10).map((t) => ({ tipo: "respuesta", titulo: cut(t, 20) })), nota: nota("Plantilla enviada por la entidad; debe estar aprobada por Meta.") });
          } else if (bts.length === 1 && sig && (sig.tipo === "tercero" || (sig.tipo === "api" && resolverNodo(sig)) || (sig.tipo === "formulario" && resolverNodo(sig)))) {
            const ab = abrir(sig, key, { cuerpo: body, boton: bts[0] }, (n) => nota(n)); out.push(...ab.pasos); despues = ab.despues; o.consumido = sig;
          } else if (bts.length === 1 && sig && sig.tipo === "formulario" && !formEnChat(sig, modo)) {
            if ((sig.herramienta || "") === "webview") { webviewForm(sig, key + "_wv"); out.push({ tipo: "cta_url", cuerpo: cut(body, 1024), boton: cut(bts[0], 20), webview: key + "_wv", nota: nota() }); }
            else { flowForm(sig, key + "_flow"); out.push({ tipo: "flow", cuerpo: cut(body, 1024), boton: cut(bts[0], 30), flow: key + "_flow", nota: nota() }); }
            o.consumido = sig;
          } else if (arr(X.lista).length) out.push({ tipo: "lista", cuerpo: cut(body, 1024), boton: "Ver opciones", secciones: [{ titulo: "Opciones", filas: arr(X.lista).slice(0, 10).map((t, k) => ({ titulo: cut(mock(t), 24), id: "r" + k })) }], nota: nota() });
          else if (bts.length > 3) { avisos.push(`${X.id}: más de 3 botones; se muestran como lista.`); out.push({ tipo: "lista", cuerpo: cut(body, 1024), boton: "Ver opciones", secciones: [{ titulo: "Opciones", filas: bts.slice(0, 10).map((t, k) => ({ titulo: cut(t, 24), id: "r" + k })) }], nota: nota() }); }
          else if (bts.length) out.push({ tipo: "botones", cuerpo: cut(body, 1024), botones: bts.map((t) => ({ titulo: cut(t, 20) })), nota: nota() });
          else out.push({ tipo: "texto", texto: cut(body, 4096), nota: nota() });
          // documentos: el que genera un paso de sistema anterior o el que el propio mensaje anuncia («comprobante … PDF»)
          if (X.adjunto && X.adjunto.tipo === "documento") out.push({ tipo: "documento", nombre: X.adjunto.nombre || "Documento.pdf", paginas: 1, peso: "84 KB", caption: X.adjunto.caption || "Documento (ejemplo)", nota: nota() });
          else { const dv = despuesDeVia(X); const propio = rz && rz.recurso.id === "documento-pdf" ? (aplicar(X) || { despues: [] }).despues : []; out.push(...(dv.length ? dv : propio.length ? propio : despues)); }
          break; }
        case "api": case "tercero": case "webview": {
          const ab = abrir(X, key, null, nota);
          if (ab && ab.pasos.length) { out.push(...ab.pasos); out.push(...ab.despues); }
          else if (X.tipo !== "api") out.push({ tipo: "texto", texto: mock(X.diagrama || X.etapa || "Continúa tu proceso"), nota: nota() });
          break; }
        case "formulario": {
          const ab = rz && !arr((X.formulario || {}).campos).length ? abrir(X, key, null, nota) : null;
          if (ab && ab.pasos.length) out.push(...ab.pasos);
          else if (formEnChat(X, modo)) out.push(...formularioEnChat(X, key, nota));
          else if ((X.herramienta || "") === "webview") { webviewForm(X, key + "_wv"); out.push({ tipo: "cta_url", cuerpo: cut(mock(X.mensaje) || "Completa el formulario para continuar 👇", 1024), boton: cut(X.boton_abrir || "Abrir formulario", 20), webview: key + "_wv", nota: nota() }); }
          else { flowForm(X, key + "_flow"); out.push({ tipo: "flow", cuerpo: cut(mock(X.mensaje) || "Completa el formulario para continuar 👇", 1024), boton: cut(X.boton_abrir || "Abrir formulario", 20), flow: key + "_flow", nota: nota() }); }
          break; }
        case "asesor": out.push({ tipo: "sistema", estilo: "asesor", texto: mock(X.diagrama || "Conversación derivada a un asesor"), nota: nota() }); break;
        case "fin": out.push({ tipo: "fin", texto: cut(mock(X.diagrama || "Fin de la conversación"), 80) }); break;
        case "fin_rama": { const r = X._rama || {};
          out.push({ tipo: "sistema", estilo: "fin-camino", texto: cut(`Fin de este camino${r.tomada ? ` («${mock(r.tomada)}»)` : ""}: ${mock(X.diagrama || "la conversación termina aquí")}`, 200), nota: nota() });
          out.push({ tipo: "sistema", estilo: "camino", texto: cut(`¿Y si en «${mock(r.decision || "la decisión anterior")}» hubiera sido «${mock(r.otra || "la otra opción")}»? El recorrido sigue por ese camino.`, 240), nota: "Separador del recorrido unido: lo de arriba es una rama que termina; lo de abajo es la otra rama de la misma decisión." });
          break; }
        default: out.push({ tipo: "texto", texto: mock(X.diagrama || X.tipo), nota: nota() });
      }
      return canal === "whatsapp" ? out : adaptarCanal(out, canal);
    }

    // ---- recorrido principal: grafo con ramas del usuario y reintentos ----
    const registrarLlegada = (outs, desde) => { for (const o of outs) if (o.to && !llegada[o.to.id]) { llegada[o.to.id] = { via: o.via, label: o.label }; if (!padre[o.to.id]) padre[o.to.id] = { de: desde, label: o.label }; } };
    // Salidas de un paso en el orden en que se recorre el camino PRINCIPAL del simulador: primero las que avanzan y las de éxito; al final las que
    // vuelven a un paso que ya está en el camino (reintentos, ciclos) y las de error. Si no, una decisión «no válido → volver» listada primero
    // dejaría el recorrido en un bucle que nunca llega al final. Los reintentos salen como recorridos alternos.
    const NEG = /\b(no\b|inv[aá]lid|incorrect|error|fall|rechaz|negad|reintent|sin resultado|no encontr|expir|vencid|fuera de|cancel)/i;
    const pila = new Set();
    const ordenar = (outs, enCamino = pila) => outs.map((o, i) => ({ o, i, k: (o.to && enCamino.has(o.to.id) ? 2 : 0) + (NEG.test(o.label || "") ? 1 : 0) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.o);
    function visitar(X) {
      if (!X || emitido.has(X.id)) return; emitido.add(X.id); pila.add(X.id);
      try { visitarPaso(X); } finally { pila.delete(X.id); }
    }
    function visitarPaso(X) {
      let outs = ordenar(succ(X)); registrarLlegada(outs, X);
      const ctx = { outs }; const steps = conv(X, ctx);
      if (ctx.consumido) { emitido.add(ctx.consumido.id); consumidos.set(X.id, ctx.consumido); outs = ordenar(succ(ctx.consumido)); registrarLlegada(outs, X); }
      const principal = outs[0] || {};
      const eleccion = esEleccion(X, outs);
      if (!eleccion && outs.length > 1) alternos.push(...outs.slice(1).map((o, k) => ({ X, o, k: k + 1 })));
      const last = steps[steps.length - 1];
      if (steps.length) steps[0].id = nid(X);
      const irDe = (t) => (t ? nid(t) : null);
      if (X.tipo === "fin") { pasosOut.push(...steps); return; }
      const btnStep = steps.find((s) => !s._chat && ["botones", "lista", "plantilla"].includes(s.tipo));
      if (eleccion && !X._de && !comp) elecciones.push({ X, outs, principal });
      if (btnStep) {
        const tit = titulosBotones(X);
        if (btnStep.tipo === "botones" || btnStep.tipo === "plantilla") {
          const bl = btnStep.botones; bl.forEach((b, k) => { const t = eleccion ? destino(outs, tit[k] || b.titulo) : principal.to; if (t) b.ir = irDe(t); });
          const pi = Math.max(0, tit.findIndex((t) => principal.label && norm(t) === norm(principal.label))); if (btnStep.tipo === "botones" || bl.length > 1) btnStep.principal = pi;
        } else btnStep.secciones.forEach((sec) => sec.filas.forEach((f, k) => { const t = eleccion ? destino(outs, tit[k] || f.titulo) : principal.to; if (t) f.ir = irDe(t); }));
      } else if (principal.to && last) last.ir = irDe(principal.to);
      // botones de la receta con `accion: "repetir"` vuelven a este mismo recurso (p. ej. «Agregar más»)
      for (const s of steps) if (s.tipo === "botones") for (const b of s.botones) { if (b.accion === "repetir") b.ir = nid(X); }
      const sinSalida = !outs.length || (!eleccion && !principal.to);
      const targets = eleccion ? [...new Set((titulosBotones(X).map((t) => destino(outs, t))).filter(Boolean))] : [principal.to].filter(Boolean);
      pasosOut.push(...steps);
      if (sinSalida) pasosOut.push({ id: "fin_" + nid(X), tipo: "fin", texto: "Fin de la conversación" });
      targets.forEach(visitar);
    }
    visitar(start.tipo === "usuario" || visible(start) ? start : (succ(start)[0] || {}).to);
    if (!pasosOut.length) return [];
    if (pasosOut[pasosOut.length - 1].tipo !== "fin") pasosOut.push({ tipo: "fin", texto: "Fin de la conversación" });

    const tech = (ps) => (a.entrada === "outbound" && canal === "whatsapp" ? "hsm" : ps.some((x) => x.tipo === "flow") ? "flow" : ps.some((x) => x.tipo === "cta_url") ? "webview" : "chat");
    const grupos = [...new Set(pasos.map((s) => s.grupo || s.etapa).filter(Boolean))].slice(0, 6).map(mock);
    const resumenAg = mock(arr(a.resumen_cliente).map((x) => (typeof x === "string" ? x : x.texto)).filter(Boolean).slice(0, 4).join(" → ") || a.nombre);
    // Nombres completos, nunca cortados: el cliente busca cada recorrido por su nombre, en el simulador y en el plan UAT
    const base = comp ? mock(a.nombre) : `${prefijoFlujo(a)}${mock(a.nombre)}`;
    const corto = comp ? base : `${prefijoFlujo(a)}${mock(a.nombre).split(":")[0].trim()}`;
    const sufijo = `${etq}${etqModo}`; const agentesJ = comp ? a._completo.map((x) => x.id) : [a.id];
    const nombresUsados = new Set([base]);
    const unico = (nm, extra) => { let r = nm; if (nombresUsados.has(r) && extra) r = `${nm} (${extra})`; for (let i = 2; nombresUsados.has(r); i++) r = `${nm} (${i})`; nombresUsados.add(r); return r; };
    const nuevo = (id, nombre, par, resumen, puntos, ps, clave) => { metaJ.set(id, { agentes: agentesJ, clave }); return { id, nombre, ...(multiModo ? { modo, par } : {}), canal: skin, tech: tech(ps), resumen, puntos, pasos: ps }; };
    const principalJ = nuevo(idBase + sfx, base + sufijo, parBase, comp ? a._resumen : resumenAg, comp ? a._puntos : grupos, pasosOut, comp ? "completo" : "principal");

    // Lo que el recorrido principal muestra en modo automático (su camino principal): esas opciones y botones quedan registrados como suyos
    const salidaPor = (outs, L) => { const o = outs.find((x) => norm(x.label) === norm(L)); return o ? o.to : null; };
    // Solo la opción que el recorrido TOCA en cada elección (la principal en el recorrido principal; la que lleva al nodo siguiente en una ruta)
    function registrarRuta(nodos, val, forzar, elegida, tocada) {
      nodos.forEach((Y, k) => {
        if (!Y || Y._de) return;
        for (const L of botonesSimples(Y)) registrarOpcion(a.id, Y.id, L, val, forzar);
        if (elegida && elegida.k === k) { registrarOpcion(a.id, Y.id, elegida.etiqueta, val, true); return; }
        const outsY = succ(Y); if (!esEleccion(Y, outsY)) return;
        const lab = tocada && tocada.has(Y.id) ? tocada.get(Y.id) : nodos[k + 1] ? (outsY.find((x) => x.to === nodos[k + 1]) || {}).label : null;
        const L = lab != null && titulosBotones(Y).find((tt) => norm(tt) === norm(lab)); if (L) registrarOpcion(a.id, Y.id, L, val, forzar);
      });
    }
    if (!comp) {
      const nodoDe = new Map(pasos.map((s) => [nid(s), s])); const enCamino = []; const visto = new Set(); let i = 0;
      while (i >= 0 && i < pasosOut.length && !visto.has(i)) { visto.add(i); const Y = nodoDe.get(pasosOut[i].id); if (Y) { enCamino.push(Y); if (consumidos.has(Y.id)) enCamino.push(consumidos.get(Y.id)); } if (pasosOut[i].tipo === "fin") break; i = siguienteKit(pasosOut, i); }
      registrarRuta(enCamino, { clave: "principal", base }, true, null, new Map(elecciones.map((e) => [e.X.id, e.principal.label])));
    }

    // ---- recorridos lineales: ramas que decide el sistema (alternos) y decisiones que la persona toma con un botón (elecciones) ----
    const camino = (hasta) => { const c = []; let x = hasta; const guard = new Set(); while (x && !guard.has(x.id)) { guard.add(x.id); c.unshift(x); const p = padre[x.id]; x = p && p.de; } return c; };
    // Desde `t0` sigue el camino principal hasta el final o hasta volver a un paso que ya está en la ruta (`vuelve`)
    const seguirDesde = (pre, t0) => { const seguir = []; const g = new Set(pre.map((x) => x.id)); let t = t0; while (t && !g.has(t.id)) { g.add(t.id); seguir.push(t); const so = ordenar(succ(t), g); t = (so[0] || {}).to; } return { ruta: [...pre, ...seguir], vuelve: t || null, desde: pre.length }; };
    // Etiquetas de las decisiones entre Y y el siguiente nodo visible (pasando por los pasos invisibles: API, decisiones), en orden
    const etiquetasCamino = (Y, o) => { const cad = [Y, ...arr(o.via), o.to]; const r = []; for (let i = 0; i < cad.length - 1; i++) { const e = cad[i + 1] && arr(cad[i].siguiente).find((x) => x.a === cad[i + 1].id); if (e && e.si) r.push(e.si); } return r.length ? r : o.label ? [o.label] : []; };
    // Los webviews de un paso, como los ve la persona en el camino que sigue (etqs = etiquetas de las decisiones que vienen después)
    function ajustarWebviews(st, etqs, cambios) {
      const salida = etqs[0] || "";
      for (const s of st) {
        if (!s.webview || !webviews[s.webview]) continue;
        // el camino que sigue dice qué opción eligió la persona en un selector del formulario: el formulario la muestra (y lo que viene después)
        for (const sel of arr(formDeWv[s.webview])) {
          const op = sel.opciones.find((x) => norm(x).length > 3 && etqs.some((l) => norm(x) === norm(l) || norm(l).includes(norm(x))));
          if (op && norm(op) !== norm(sel.valor) && !cambios.some((c) => c.etiqueta === sel.etiqueta)) cambios.push({ etiqueta: sel.etiqueta, de: sel.valor, a: op });
        }
        s.webview = webviewCoherente(s.webview, cambios);
        for (const e of etqs) s.webview = webviewConChip(s.webview, e);
        if (salida && FALLA.test(salida)) s.webview = webviewConError(s.webview, salida);
      }
    }
    // Lo que la persona ESCRIBE en el camino que sigue, si el SOW lo da: demo.pasos.<id>.alternos = { "<salida de la decisión>": "<texto>" }
    const alternoDe = (Y, etq) => { const k = Y.tipo === "usuario" && Object.keys(Y.alternos || {}).find((x) => norm(x) === norm(etq)); return k ? String(Y.alternos[k]) : null; };
    function textoAlterno(Y, st, etqs) { const v = alternoDe(Y, etqs[0]); const u = v != null && st.find((s) => s.tipo === "usuario"); if (u) u.texto = mock(v); }
    // Pasos del kit de una ruta lineal. En cada elección queda como principal la opción que lleva al nodo siguiente de la ruta (o la `elegida`);
    // un formulario o pantalla externa cuya salida es una falla abre la variante de su webview con la ✕ (regla A6).
    function pasosDeRuta(ruta, vuelve, elegida) {
      const ps = []; let k = 0; const cambios = [];
      while (k < ruta.length) {
        const Y = ruta[k]; const outsY = succ(Y); const ctx = { outs: outsY }; const st = conv(Y, ctx);
        const salto = ctx.consumido && ruta[k + 1] === ctx.consumido ? 2 : 1; const nextN = ruta[k + salto];
        const b = st.find((s) => !s._chat && ["botones", "plantilla", "lista"].includes(s.tipo));
        const lab = elegida && elegida.k === k ? elegida.etiqueta : nextN ? (outsY.find((x) => x.to === nextN) || {}).label : null;
        if (b && opcionesKit(b).length > 1 && lab != null) { const ix = titulosBotones(Y).findIndex((tt) => norm(tt) === norm(lab)); if (ix >= 0) b.principal = ix; }
        // la falla es la de la PRIMERA decisión después del formulario (la que lo valida), no la de un paso posterior (p. ej. el desembolso)
        const desdeY = ctx.consumido || Y; const oS = nextN ? (ctx.consumido ? succ(ctx.consumido) : outsY).find((x) => x.to === nextN) : null;   // un mensaje que abre el formulario: la salida es la del formulario
        const etqs = oS ? etiquetasCamino(desdeY, oS) : [];
        ajustarWebviews(st, etqs, cambios); textoAlterno(Y, st, etqs);
        ps.push(...st); k += salto;
      }
      const ultimo = ruta[ruta.length - 1]; const sigo = succ(ultimo)[0]; const dv = vuelve || (sigo && sigo.to);
      ps.push({ tipo: "fin", texto: ultimo.tipo === "fin" ? cut(mock(ultimo.diagrama || "Fin"), 80) : dv ? `Vuelve al paso «${cut(mock(dv.etapa || dv.diagrama || dv.mensaje || ""), 40)}»` : "Fin de la conversación" });
      return ps.filter((s, i) => !(s.tipo === "fin" && i < ps.length - 1));
    }
    if (comp) {
      const r = completoConRamas(); principalJ.pasos = r.pasos; principalJ.tech = tech(r.pasos);
      // el nombre, los flujos y el resumen cuentan también los flujos que se unieron en una bifurcación
      const deJ = [...agentesJ, ...r.unidos]; metaJ.set(principalJ.id, { agentes: deJ, clave: "completo" });
      const num = (x) => Number((/\d+/.exec(x) || [0])[0]); const o = [...deJ].sort((x, y) => num(x) - num(y));
      if (r.unidos.length) { principalJ.nombre = principalJ.nombre.replace(`${agentesJ[0]} a ${agentesJ[agentesJ.length - 1]} ·`, () => `${o[0]} a ${o[o.length - 1]} ·`); principalJ.resumen = principalJ.resumen.replace(agentesJ.join(", "), () => o.join(", ")); }
      principalJ.puntos = [...o.map((x) => `${x} · ${mock(porId[x].nombre)}`), ...r.lista];
      return [principalJ];
    }
    // Elecciones de la persona dentro de una ruta (desde `desde`): cada opción que no se tomó y lleva a otro lado va a `cola` para su propio recorrido
    const eleccionesEnRuta = (ruta, desde, nombreBase, cola) => {
      for (let k = Math.max(desde, 0); k < ruta.length; k++) {
        const Y = ruta[k]; if (Y._de) continue; const outsY = succ(Y); if (!esEleccion(Y, outsY)) continue;
        const tomado = ruta[k + 1] || null;
        for (const L of titulosBotones(Y)) { const t = salidaPor(outsY, L); if (t && t !== tomado) cola.push({ pre: ruta.slice(0, k + 1), Y, L, t, contexto: nombreBase }); }
      }
    };
    // Salen todos los recorridos. El tope solo frena un SOW con tantas combinaciones que la lista no se pueda usar; si recorta, se avisa.
    const topeOp = 60, topeAlt = Number(demo.max_alternos) || 60; const recortados = [];
    let m = 0; const firmas = new Map();   // firma de la ruta -> { clave, base } del recorrido que ya la muestra
    function recorridoEleccion(p, out) {
      const { ruta, vuelve, desde } = seguirDesde(p.pre, p.t);
      const firma = `${ruta.map((x) => x.id).join(">")}|${vuelve ? vuelve.id : ""}`; const clave = `${sinPrefijo(p.Y.id)}:${norm(p.L)}`;
      if (firmas.has(firma)) { registrarOpcion(a.id, p.Y.id, p.L, firmas.get(firma)); return; }
      if (m >= topeOp) { recortados.push(p.contexto ? `${p.contexto} → ${mock(p.L)}` : mock(p.L)); return; }
      const etapa = mock(p.Y.etapa || p.Y.diagrama || "");
      const nombre = unico(p.contexto ? `${p.contexto} → ${mock(p.L)}` : `${corto} · ${mock(p.L)}`, etapa || sinPrefijo(p.Y.id));
      const ps = pasosDeRuta(ruta, vuelve, { k: p.pre.length - 1, etiqueta: p.L });
      out.push(nuevo(`${idBase}${sfx}_op${++m}`, nombre + sufijo, `${parBase}_op${m}`, `Decisión de la persona: elige «${mock(p.L)}»${etapa ? ` en «${etapa}»` : ""}${p.contexto ? `, dentro del camino «${p.contexto}»` : ""}.`, [], ps, clave));
      const val = { clave, base: nombre }; firmas.set(firma, val); registrarRuta(ruta, val, false, { k: p.pre.length - 1, etiqueta: p.L });
      if (p.contexto) { const cola = []; eleccionesEnRuta(ruta, desde, nombre, cola); for (const q of cola) recorridoEleccion(q, out); }
    }
    // Decisiones del recorrido principal: cada opción que no es la principal y lleva a otro paso es un recorrido propio
    const eleccionesJ = [];
    for (const e of elecciones) { const pre = camino(e.X); for (const L of titulosBotones(e.X)) { const t = salidaPor(e.outs, L); if (t && t !== e.principal.to) recorridoEleccion({ pre, Y: e.X, L, t, contexto: null }, eleccionesJ); } }
    // Ramas que decide el sistema (no la persona); detrás de cada una, las decisiones de la persona que aparecen en ese camino
    const alternosJ = []; const vistos = new Set(); let n = 0;
    for (const { X, o } of alternos) {
      if (!o.to || X._de) continue;   // las ramas del flujo al que se continúa ya salen en su propio recorrido
      const { ruta, vuelve, desde } = seguirDesde(camino(X), o.to);
      const sig = ruta.map((x) => x.id).join(">"); if (vistos.has(sig)) continue; vistos.add(sig);
      const dec = (o.via || []).filter((v) => v.tipo === "decision").pop() || {};
      if (n >= topeAlt) { recortados.push(`${mock(String(dec.diagrama || X.diagrama || a.nombre).replace(/[¿?]/g, "").trim())}: ${mock(o.label || "otro caso")}`); continue; }
      const nombreAlt = unico(`${corto} · ${mock(String(dec.diagrama || X.diagrama || a.nombre).replace(/[¿?]/g, "").trim())}: ${mock(o.label || "otro caso")}`);
      const clave = `${sinPrefijo(dec.id || X.id)}:${norm(o.label || "")}`;
      alternosJ.push(nuevo(`${idBase}${sfx}_alt${++n}`, nombreAlt + sufijo, `${parBase}_alt${n}`, `Camino alterno decidido por el sistema: ${mock(o.label || "otro caso")}.`, [], pasosDeRuta(ruta, vuelve), clave));
      registrarRuta(ruta, { clave, base: nombreAlt }, false);
      const cola = []; eleccionesEnRuta(ruta, desde, nombreAlt, cola); for (const q of cola) recorridoEleccion(q, alternosJ);
    }
    if (recortados.length) {
      const av = `${a.id}: ${recortados.length} recorrido(s) no salen en la lista por el tope (${topeAlt} caminos del sistema y ${topeOp} opciones de la persona por flujo): ${recortados.map((x) => `«${x}»`).join(", ")}.`;
      if (!avisos.includes(av)) avisos.push(av);
    }
    return [principalJ, ...eleccionesJ, ...alternosJ];

    // ---- recorrido completo: TODA la conversación, con cada bifurcación marcada ----
    // En cada bifurcación se ve un camino hasta su fin y después el otro. Tres marcas: «Bifurcación N» (quién decide y qué camino se ve),
    // «Fin del camino…» y «Camino…» (por dónde sigue). Las bifurcaciones que aparecen dentro de un camino se numeran 3.1, 3.2…
    // Lo que ya se vio no se repite: se dice en qué bifurcación está. Un camino que termina en «Ver Flujo 3» sigue con ese flujo ahí mismo.
    // demo.completo (opcional): persona («el titular»), despues ({ "F3": "F6" }: flujo que empieza después de otro); demo.pasos.<decisión>.decide.
    function completoConRamas() {
      const cfg = demo.completo || {}; const persona = cfg.persona || "la persona"; const despues = cfg.despues || {};
      const out = []; const cola = []; const lista = []; let pend = []; let ids = 0; const conteo = {};
      const vistas = new Map(); const emitidos = new Set(); const unidos = new Map();   // firma -> dónde se vio · pasos ya mostrados · flujo -> bifurcación donde se une
      const cadenaIds = a._completo.map((x) => x.id); const flujoDe = (X) => X._de || cadenaIds[0];
      const nombreF = (d) => mock(d.nombre || d.id).replace(/_/g, " ");
      const ancla = (s) => (s.id = s.id || `completo_p${++ids}`);
      const alSiguiente = (f) => pend.push(f);
      const poner = (...ss) => ss.forEach((s) => { if (pend.length) { const id = ancla(s); pend.forEach((f) => f(id)); pend = []; } out.push(s); });
      const chip = (estilo, texto, nota) => ({ tipo: "sistema", estilo, texto: cut(texto, 420), nota });
      const minus = (t) => (/^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
      const punto = (t) => String(t).replace(/[\s.]+$/, "") + ".";
      const etapaDe = (X) => cut(mock(X.etapa || X.diagrama || X.mensaje || ""), 60);
      const firmaDe = (X) => [X.tipo, norm(mock(X.mensaje || X.diagrama || "")), titulosBotones(X).map(norm).join("/")].join("|");
      const inicio = start.tipo === "usuario" || visible(start) ? { siguiente: [{ a: start.id }] } : start;
      const primero = (ordenar(succ(inicio))[0] || {}).to;
      const enPrincipal = new Set(seguirDesde([], primero).ruta.map((x) => x.id));
      // Flujo que nombra el final de un camino («Ver Flujo 3 · …»), o null
      const flujoNombrado = (X) => { if (X.tipo !== "fin") return null; const tx = ` ${norm(X.diagrama || "")} `; return agentes.find((d) => d.id !== flujoDe(X) && [d.id, String(d.nombre || "").split(":")[0]].map(norm).some((k) => k && tx.includes(` ${k} `))) || null; };
      const seUne = (X) => { const d = flujoNombrado(X); return d && !cadenaIds.includes(d.id) && !unidos.has(d.id) ? d : null; };
      // ¿Hay algo por mostrar desde aquí que todavía no se ha visto en este recorrido?
      const esNuevo = (X, camino, g = new Set()) => {
        if (!X || enPrincipal.has(X.id) || camino.has(X.id) || g.has(X.id)) return false; g.add(X.id);
        if (X.tipo === "fin") return !!seUne(X);
        return !vistas.has(firmaDe(X)) || succ(X).some((o) => esNuevo(o.to, camino, g));
      };
      // Qué pasa en un camino que no se sigue mostrando: termina, vuelve, se junta con el principal o ya se vio
      const adonde = (X, camino, fin) => {
        if (!X) return "la conversación termina aquí";
        if (X.tipo === "fin") {
          const d = flujoNombrado(X);
          if (d) return `sigue en «${nombreF(d)}»${unidos.has(d.id) ? `, que se ve en la bifurcación ${unidos.get(d.id)}` : cadenaIds.includes(d.id) ? ([...emitidos].some((x) => (nodes[x] || {})._de === d.id) ? ", que ya se vio" : ", que se ve más adelante") : ""}`;
          return /^fin\b/i.test(X.diagrama || "Fin") ? "la conversación termina aquí" : minus(mock(X.diagrama));
        }
        if (camino.has(X.id) || (enPrincipal.has(X.id) && emitidos.has(X.id))) return `vuelve a «${etapaDe(X)}»`;
        if (enPrincipal.has(X.id)) return `sigue en «${etapaDe(X)}»`;
        const v = vistas.get(firmaDe(X)); return v && fin ? `pasa a «${etapaDe(X)}», igual que en la bifurcación ${v}` : v ? `ya se vio en la bifurcación ${v}` : "ya se vio en este recorrido";
      };
      const quienDecide = (dec) => dec.decide || (/\b(eligi|elige|escog|selecci|prefier)/i.test(dec.diagrama || "") ? persona : "el sistema");
      const decisionDe = (o) => arr(o.via).filter((v) => v.tipo === "decision").pop() || null;
      const etiquetaEn = (dec, o) => { const c = [...arr(o.via), o.to]; const i = dec ? c.findIndex((v) => v && v.id === dec.id) : -1; const e = i >= 0 && c[i + 1] && arr(dec.siguiente).find((x) => x.a === c[i + 1].id); return mock((e && e.si) || o.label || "la otra opción"); };
      const numero = (ctx) => { const k = ctx.num || ""; conteo[k] = (conteo[k] || 0) + 1; return k ? `${k}.${conteo[k]}` : String(conteo[k]); };
      const N_BIF = "Aquí la conversación se divide: se ve un camino hasta su fin y después el otro."; const N_FIN = "Este camino termina aquí. Lo que sigue es el otro camino de la misma bifurcación, no la continuación de este."; const N_CAM = "Empieza el otro camino de la bifurcación.";
      const FIN = (num, etq, tx) => chip("fin-camino", `Fin del camino «${etq}» (bifurcación ${num}): ${punto(tx)}`, N_FIN);
      const CAM = (num, etq, tx) => chip("camino", `Camino «${etq}» (bifurcación ${num}): ${punto(tx)}`, N_CAM);
      const USUARIO = (t) => ({ tipo: "usuario", texto: t, nota: "Se toca la otra opción del mismo mensaje." });
      const ir = (o) => { if (o.to && !llegada[o.to.id]) llegada[o.to.id] = { via: arr(o.via), label: o.label }; return o.to; };
      // Un camino de una bifurcación, desde su primer paso hasta su fin, con su cierre
      function rama(o, num, etq, ctx, antes) {
        const c = { num, camino: new Set(ctx.camino), notas: [], alFin: [], etq }; if (antes) antes(c);
        const tx = recorrer(ir(o), c); const f = FIN(num, etq, [tx, ...c.notas].join("; ")); if (c.alFin.length) { const id = ancla(f); c.alFin.forEach((g) => g(id)); } poner(f);
      }
      // Bifurcaciones que no decide un botón (el sistema, un servicio o lo que la persona hizo en una pantalla). repetir(o) vuelve a mostrar el paso con ese resultado.
      function bifurcar(alternas, princ, ctx, repetir) {
        const grupos = new Map(); for (const o of alternas) { const d = decisionDe(o); const k = d ? d.id : ""; if (!grupos.has(k)) grupos.set(k, { d, os: [] }); grupos.get(k).os.push(o); }
        const orden = (g) => { const i = arr(princ.via).findIndex((v) => g.d && v.id === g.d.id); return i < 0 ? 99 : i; };   // la decisión que ocurre antes va primero
        for (const { d, os } of [...grupos.values()].sort((x, y) => orden(x) - orden(y))) {
          const num = numero(ctx); const preg = d ? punto(mock(d.diagrama || "")).replace(/([?!])\.$/, "$1") : ""; const quien = d ? quienDecide(d) : "el sistema"; const ultimo = etiquetaEn(d, princ);
          lista.push(`Bifurcación ${num} · decide ${quien}${preg ? `: ${preg}` : ""} Caminos: ${[...os.map((o) => etiquetaEn(d, o)), ultimo].map((x) => `«${x}»`).join(" · ")}`);
          os.forEach((o, i) => {
            const etq = etiquetaEn(d, o); const rep = repetir(o); const nuevo = rep || esNuevo(o.to, ctx.camino); const cab = `Bifurcación ${num} · decide ${quien}${preg ? `: ${preg}` : "."}`;
            if (!nuevo) { poner(i ? CAM(num, etq, adonde(o.to, ctx.camino)) : chip("bifurcacion", `${cab} Camino «${etq}»: ${punto(adonde(o.to, ctx.camino))}`, N_BIF)); return; }
            poner(i ? CAM(num, etq, "se ve ahora") : chip("bifurcacion", `${cab} Camino «${etq}»`, N_BIF));
            rama(o, num, etq, ctx, (c) => { if (rep) poner(...rep(c)); });
          });
          poner(CAM(num, ultimo, ctx.num ? "sigue por aquí" : "el recorrido sigue"));
        }
      }
      // Entra a otro flujo: por la salida que ya se eligió antes de llegar (la misma opción) o, si no, por su camino principal con sus bifurcaciones
      function entrar(d, ctx) {
        unidos.set(d.id, ctx.num); const e0 = nodes[`${d.id}__${(arr(d.pasos)[0] || {}).id}`]; const outs = ordenar(visible(e0) ? [{ to: e0, label: "", via: [] }] : succ({ siguiente: [{ a: e0.id }] }), ctx.camino);
        ctx.flujo = d.id; const misma = outs.find((o) => ctx.etq && norm(o.label) === norm(ctx.etq)); if (misma) return recorrer(ir(misma), ctx);
        if (outs.length > 1) bifurcar(outs.slice(1), outs[0], ctx, () => null);
        return recorrer(ir(outs[0] || {}), ctx);
      }
      // Recorre desde X hasta que el camino termina. Devuelve cómo termina (en el camino principal pone el fin del recorrido).
      function recorrer(X, ctx) {
        for (;;) {
          if (X && X.tipo === "fin" && !ctx.principal) {
            const d = seUne(X); if (d) return entrar(d, ctx);
            const e = ctx.flujo && ctx.flujo === flujoDe(X) && !flujoNombrado(X) ? agentes.find((x) => x.id === despues[ctx.flujo] && !unidos.has(x.id)) : null;
            if (e) { poner(chip("camino", `Después, ${punto(nombreF(e))}`, "Otro flujo que empieza después, con el resultado del anterior.")); ctx.etq = ""; return entrar(e, ctx); }
            return adonde(X, ctx.camino);
          }
          if (!X || X.tipo === "fin") { if (ctx.principal) poner({ tipo: "fin", texto: X ? cut(mock(X.diagrama || "Fin de la conversación"), 80) : "Fin de la conversación" }); return "la conversación termina aquí"; }
          if (!ctx.principal && !esNuevo(X, ctx.camino)) return adonde(X, ctx.camino, true);
          const Y = X; const outsY = succ(Y); const mostrar = (o, cambios) => { const c = { outs: outsY }; const st = conv(Y, c); const etqs = o ? etiquetasCamino(c.consumido || Y, o) : []; ajustarWebviews(st, etqs, cambios); textoAlterno(Y, st, etqs); for (const s of st) for (const b of arr(s.botones)) if (b.accion === "repetir") b.ir = ancla(st[0]); return { st, consumido: c.consumido }; };
          const prueba = mostrar(null, []); const E = prueba.consumido || Y;
          ctx.camino.add(Y.id); ctx.camino.add(E.id); emitidos.add(Y.id); emitidos.add(E.id); for (const Z of [Y, E]) if (!vistas.has(firmaDe(Z))) vistas.set(firmaDe(Z), ctx.num || "");
          const eleccion = !prueba.consumido && esEleccion(Y, outsY); const outs = ordenar(E === Y ? outsY : succ(E), ctx.camino); const princ = outs[0] || {}; ctx.cambios = ctx.cambios || [];
          if (!eleccion) {
            // las otras salidas, en el orden del SOW
            const alternas = (E === Y ? outsY : succ(E)).filter((o) => o.to !== princ.to || o.label !== princ.label).filter((o) => !enPrincipalPorFinDeRama(o)); const pantalla = prueba.st.some((s) => (s.webview || s.flow) && !s._chat);
            // El resultado se ve DENTRO de la pantalla (o es lo que la persona escribe): cada camino la vuelve a mostrar con el suyo. Si no, la marca va después del paso.
            const repetir = (o) => (pantalla || alternoDe(Y, etiquetasCamino(E, o)[0]) != null ? (c) => { c.cambios = [...ctx.cambios]; return mostrar(o, c.cambios).st; } : null);
            const conRep = alternas.filter((o) => repetir(o)); const sinRep = alternas.filter((o) => !repetir(o));
            if (conRep.length) bifurcar(conRep, princ, ctx, repetir);
            const { st } = mostrar(princ.to ? princ : null, ctx.cambios);
            poner(...st);
            if (sinRep.length) bifurcar(sinRep, princ, ctx, () => null);
            X = ir(princ); continue;
          }
          // Elección con botones o lista: las opciones que llevan a algo no visto se recorren; las demás se mencionan
          const { st } = mostrar(null, ctx.cambios); const b = st.find((s) => !s._chat && opcionesKit(s)); const kit = opcionesKit(b); const tit = titulosBotones(Y).slice(0, kit.length);
          const ops = tit.map((L, i) => ({ L, i, o: outs.find((o) => norm(o.label) === norm(L)) || princ })); const nuevas = [];
          for (const x of ops) { x.nueva = esNuevo(x.o.to, ctx.camino); if (x.nueva && !nuevas.some((y) => y.o.to === x.o.to)) nuevas.push(x); }
          const px = ops.find((x) => x.o === princ) || ops[0]; const sigue = ctx.principal || px.nueva || !nuevas.length ? px : nuevas[nuevas.length - 1]; const alts = nuevas.filter((x) => x.o.to !== sigue.o.to);
          for (const x of [...alts, sigue]) completoMuestra.add(`${flujoDe(Y)}|${sinPrefijo(Y.id)}|${norm(x.L)}`);
          b.principal = (alts[0] || sigue).i; poner(...st);
          const vistasOp = ops.filter((x) => x.o.to !== sigue.o.to && !alts.some((y) => y.o.to === x.o.to));
          const deSigue = ops.filter((x) => x.o.to === sigue.o.to); const mismas = (x) => ops.filter((y) => y.o.to === x.o.to);
          if (!ctx.principal) for (const x of vistasOp) { ctx.notas.push(`«${x.L}» ${adonde(x.o.to, ctx.camino)}`); ctx.alFin.push((id) => { kit[x.i].ir = id; }); }
          let num = "";
          if (alts.length) {
            num = numero(ctx); lista.push(`Bifurcación ${num} · decide ${persona}${Y.etapa ? ` en «${mock(Y.etapa)}»` : ""}. Caminos: ${[...alts, sigue].map((x) => `«${x.L}»`).join(" · ")}`);
            alts.forEach((x, i) => {
              const entrada = (id) => mismas(x).forEach((y) => { kit[y.i].ir = id; });
              if (!i) { alSiguiente(entrada); poner(chip("bifurcacion", `Bifurcación ${num} · decide ${persona}. Camino «${x.L}»`, N_BIF)); } else { poner(CAM(num, x.L, "se ve ahora"), USUARIO(x.L)); alSiguiente(entrada); }
              rama(x.o, num, x.L, ctx);
            });
            poner(CAM(num, sigue.L, ctx.num ? "sigue por aquí" : "el recorrido sigue"), USUARIO(sigue.L));
          }
          const irSigue = (id) => { deSigue.forEach((y) => { kit[y.i].ir = id; });
            if (ctx.principal) for (const x of vistasOp) { const r = ((opcionJ[flujoDe(Y)] || {})[sinPrefijo(Y.id)] || {})[norm(x.L)]; const n = chip("fin-camino", `«${x.L}»: ${adonde(x.o.to, ctx.camino)}.${r ? ` También tiene su propio recorrido en la lista: «${r.base}».` : ""} El recorrido sigue por «${sigue.L}».`, "Opción que ya se vio en este recorrido."); n.ir = id; kit[x.i].ir = ancla(n); cola.push(n); } };
          if (!ctx.principal && !sigue.nueva) { ctx.alFin.push((id) => deSigue.forEach((y) => { kit[y.i].ir = id; })); if (nuevas.length === 0) return `«${sigue.L}» ${adonde(sigue.o.to, ctx.camino)}`; }
          else alSiguiente(irSigue);
          X = ir(sigue.o);
        }
      }
      // Una rama con su tarjeta «Fin de este camino» (fin_rama) ya muestra el otro lado de su decisión: no se marca dos veces
      function enPrincipalPorFinDeRama(o) { const d = decisionDe(o); return !!d && o.to && enPrincipal.has(o.to.id) && pasos.some((s) => s.tipo === "fin_rama" && s._rama && s._rama.id === d.id && enPrincipal.has(s.id)); }
      const raiz = { num: "", camino: new Set(), notas: [], alFin: [], principal: true };
      const o0 = ordenar(succ(inicio)); if (o0.length > 1) bifurcar(o0.slice(1), o0[0], raiz, () => null);
      recorrer(ir(o0[0] || {}), raiz);
      // Lo que quedó fuera se avisa: el recorrido completo tiene que ser completo
      const fuera = pasos.filter((s) => s.tipo !== "fin" && visible(s) && !emitidos.has(s.id) && !vistas.has(firmaDe(s)));
      if (fuera.length && canal === CAN.canalesDeAgente(sow, a._completo[0])[0]) avisos.push(`El recorrido completo no muestra ${fuera.length} paso(s): ${fuera.map((s) => `${flujoDe(s)}.${sinPrefijo(s.id)} (${etapaDe(s)})`).join(", ")}. Si es un flujo que empieza después de otro, dilo en sow.demo.completo.despues.`);
      return { pasos: [...out, ...cola], lista, unidos: [...unidos.keys()] };
    }
  }

  const journeys = [];
  const canalesUsados = new Set(); const modosGenerados = new Set();
  // Recorridos de un flujo en cada canal y modo (un recorrido por modo si el SOW no lo define)
  function agregar(a, destino, canales, conAvisos = true) {
    const dm = decidirModos(a); const multi = dm.modos.length > 1; const av = (t) => { if (conAvisos) avisos.push(t); };
    for (const c of canales) {
      canalesUsados.add(c);
      if (multi) {
        // un recorrido por modo; si el agente no tiene nada que cambie entre modos (sin formularios), los tres serían iguales: se deja uno solo, sin selector
        const porModo = dm.modos.map((m) => ({ m, js: construirAgente(a, c, canales.length > 1, m, true) }));
        const firma = (js) => JSON.stringify(js.map((j) => j.pasos));
        if (porModo.every((x) => firma(x.js) === firma(porModo[0].js))) { destino.push(...construirAgente(a, c, canales.length > 1, "webview", false)); if (c === canales[0]) av(`${a.id}: no tiene formularios que cambien entre modos; se genera un solo recorrido (sin selector de modo).`); }
        else { for (const x of porModo) destino.push(...x.js); modosGenerados.add(dm); if (c === canales[0]) av(`${a.id}: se generaron los modos ${dm.modos.map((m) => modoNombre(m, c)).join(", ")} con un selector en el panel del presentador (origen: ${dm.origen}; ${dm.motivo}). Cuando el cliente decida, define agentes[].modo_experiencia o sow.demo.modo (o anótalo en sow.demo.observaciones_cliente) para dejar uno solo.`); }
      } else { destino.push(...construirAgente(a, c, canales.length > 1, dm.modos[0], false)); if (c === canales[0] && arr(a.pasos).some((s) => s.tipo === "formulario")) av(`${a.id}: modo del simulador «${modoNombre(dm.modos[0], c)}» (origen: ${dm.origen}; ${dm.motivo}); sin selector.`); }
      if ((CAN.CANALES[c] || {}).sinSkin) av(`${a.id}: el canal «${CAN.CANALES[c].nombre}» no tiene simulador visual propio; se muestra como chat genérico. ${CAN.CANALES[c].nota}`);
    }
    if (canales.length > 1) av(`${a.id}: el SOW menciona varios canales (${canales.map((c) => CAN.CANALES[c].nombre).join(", ")}); se genera un recorrido por canal. Indica el canal exacto en agentes[].canal si no es así.`);
  }
  for (const a of agentes) agregar(a, journeys, CAN.canalesDeAgente(sow, a));
  // ---------- recorrido completo (primero en la lista): une el camino principal de los flujos encadenados con continua_en ----------
  // Solo con una cadena de 2 o más flujos: unir flujos sueltos sería inventar el orden. Si hay varias cadenas, la más larga.
  const destinosCadena = new Set(agentes.map((a) => a.continua_en).filter((x) => x && porId[x]));
  const cadenaDe = (a) => { const c = []; const g = new Set(); let x = a; while (x && !g.has(x.id)) { g.add(x.id); c.push(x); x = porId[x.continua_en]; } return c; };
  const cadena = agentes.filter((a) => !destinosCadena.has(a.id)).map(cadenaDe).sort((p, q) => q.length - p.length)[0] || [];
  if (cadena.length >= 2) {
    const a0 = cadena[0]; const aN = cadena[cadena.length - 1]; const ids = cadena.map((x) => x.id);
    const sueltos = agentes.filter((x) => !cadena.includes(x));
    const sint = { ...a0, continua_en: null, pasos: [...nodosCadena(cadena), ...sueltos.flatMap(pasosSueltos)], _completo: cadena, _sueltos: sueltos,
      nombre: `${a0.id} a ${aN.id} · Recorrido completo: ${mock(a0.nombre)} → ${mock(aN.nombre)}`,
      _resumen: `La conversación completa de los flujos ${ids.join(", ")}, con cada bifurcación marcada: en cada una se ve primero un camino hasta su fin y después el otro, para que no parezcan parte del mismo flujo.`,
      _puntos: cadena.map((x) => `${x.id} · ${mock(x.nombre)}`) };
    const comp = []; agregar(sint, comp, CAN.canalesDeAgente(sow, a0), false);
    if (comp.length) journeys.unshift(...comp);
  }
  // Webviews y Flows repetidos (el mismo formulario visto desde varios flujos y desde el recorrido completo): uno solo, con el mismo id en todos los pasos
  const deduplicar = (col, campo) => {
    const por = new Map(); const remap = {};
    for (const [k, v] of Object.entries(col)) { const h = JSON.stringify(v); if (por.has(h)) { remap[k] = por.get(h); delete col[k]; } else por.set(h, k); }
    const fix = (o) => { if (o && remap[o[campo]]) o[campo] = remap[o[campo]]; };
    if (Object.keys(remap).length) for (const j of journeys) for (const s of j.pasos) { fix(s); arr(s.botones).forEach(fix); arr(s.tarjetas).forEach((c) => arr(c.botones).forEach(fix)); }
  };
  deduplicar(webviews, "webview"); deduplicar(flows, "flow");
  const otrosCanales = [...canalesUsados].filter((c) => c !== "whatsapp");
  for (const c of otrosCanales) if (CAN.CANALES[c] && CAN.CANALES[c].nota && !CAN.CANALES[c].sinSkin) avisos.push(`Canal ${CAN.CANALES[c].nombre}: ${CAN.CANALES[c].nota}`);

  // ---------- cobertura visual ----------
  const VIS_RE = /\bQR\b|foto|imagen|factura|comprobante|recibo|\bPDF\b|mapa|ubicaci[oó]n|video|audio|documento|firma|biometr|selfie|cat[aá]logo|carrito/i;
  const modoRef = journeys.some((j) => j.modo === "webview") ? "webview" : (journeys.find((j) => j.modo) || {}).modo;
  const vista = journeys.filter((j) => !j.modo || j.modo === modoRef);   // las estadísticas cuentan un solo modo, no los tres
  const todos = vista.flatMap((j) => j.pasos);
  const claveJ = (j) => (metaJ.get(j.id) || {}).clave;
  const principales = vista.filter((j) => claveJ(j) === "principal").flatMap((j) => j.pasos);   // sin alternos, elecciones ni el completo (repiten pasos)
  const hayVisual = todos.some((p) => ["imagen", "documento", "ubicacion", "video", "audio", "cta_url", "flow", "multiproducto", "catalogo", "carrusel", "producto", "solicitar_ubicacion"].includes(p.tipo) || p.imagen || p.audio);
  const yaAvisado = new Set();
  for (const [nodo0, u] of usados) { const nodo = nodo0.replace(/^.*__/, ""); if (!u.respaldo || yaAvisado.has(nodo)) continue; yaAvisado.add(nodo); avisos.push(`${nodo}: usa la pantalla genérica de respaldo (${u.proveedor}). Si sabes cómo se ve, enséñasela a la skill: node scripts/aprender_recurso.js (references/simulador-visual.md §5).`); }
  for (const a of agentes) for (const s of arr(a.pasos)) {
    if (!["mensaje", "usuario"].includes(s.tipo) || usados.has(s.id)) continue;
    const m = String(s.mensaje || "").match(VIS_RE);
    if (m && !stepOf(a, s).adjunto && !hayVisual) avisos.push(`${a.id}.${s.id} menciona un recurso visual («${m[0]}») y no se dibuja nada: agrega \`adjunto\`/\`recurso\` al paso o define \`demo.pasos.${s.id}\`.`);
  }
  avisos.push(...sinCampos);
  if (sinInferir.length) avisos.push(`No se pudo inferir un valor realista para: ${[...new Set(sinInferir)].join("; ")}. Se usó un código genérico; defínelo en el SOW (campo «ejemplo» / paso «mensaje») con lo que digan el presow y Diio, o en sow.demo.datos.`);
  const sistemaSteps = todos.filter((p) => p.tipo === "sistema" && !["asesor", "bifurcacion", "camino", "fin-camino"].includes(p.estilo)).length;
  if (sistemaSteps) avisos.push(`${sistemaSteps} paso(s) de sistema visibles en el chat: revisa que no sean llamadas a API.`);
  const porRecurso = {}; for (const [, u] of usados) porRecurso[u.id] = (porRecurso[u.id] || 0) + 1;
  const stats = {
    alternos: vista.filter((j) => /_alt\d+$/.test(j.id)).length, elecciones: vista.filter((j) => /_op\d+$/.test(j.id)).length, completo: vista.filter((j) => claveJ(j) === "completo").length,
    imagenes: principales.filter((p) => p.imagen || p.tipo === "imagen").length, documentos: principales.filter((p) => p.tipo === "documento").length,
    flows: Object.keys(flows).length, webviews: Object.keys(webviews).length, recursos: porRecurso, pagos: porRecurso.pago || 0,
  };

  for (const j of journeys) for (const s of j.pasos) { delete s._chat; if (s.tipo === "botones") for (const b of s.botones) delete b.accion; }
  const soloOtroCanal = journeys.length > 0 && journeys.every((j) => j.canal && j.canal !== "whatsapp");
  const nombresCanal = [...canalesUsados].map((c) => CAN.CANALES[c].nombre).join(" · ");
  const modosPresentes = MODOS.filter((m) => journeys.some((j) => j.modo === m));
  const unCanalWA = [...canalesUsados].every((c) => c === "whatsapp");
  const modos = modosPresentes.length > 1 ? { lista: modosPresentes.map((m) => ({ id: m, nombre: modoNombre(m, unCanalWA ? "whatsapp" : "widget") })), inicial: modosPresentes.includes("mixto") ? "mixto" : modosPresentes[0] } : null;
  // ---------- flujo, historias y casos UAT de cada recorrido ----------
  // Ids de los casos como los arma plan_uat.py (skill jelou-implementaciones): UAT-<posición de la historia en sow.historias, 2 dígitos>.<n.º de
  // criterio>; una historia sin criterios tiene un caso, UAT-<hh>.1. Un caso se vincula a un recorrido SOLO por una relación explícita en el SOW:
  // historias[].criterios[].recorrido, o un criterio que cita entre «» la opción que la persona elige con un botón («toca «No acepto»») cuando esa
  // opción existe en un solo paso del flujo de la historia. Lo demás queda sin caso: no se adivina.
  const historias = arr(sow.historias); const casosUat = []; const sinRecorrido = {};
  historias.forEach((h, i) => {
    const cr = arr(h.criterios); if (h.sin_recorrido) sinRecorrido[`UAT-${pad2(i + 1)}.`] = String(h.sin_recorrido);
    (cr.length ? cr : [{}]).forEach((c, j) => { const id = `UAT-${pad2(i + 1)}.${j + 1}`; casosUat.push({ id, h, c: c || {} }); if (c && c.sin_recorrido) sinRecorrido[id] = String(c.sin_recorrido); });
  });
  const porClave = {};
  for (const j of journeys) { const mt = metaJ.get(j.id); if (!mt) continue; for (const ag of [...mt.agentes, "*"]) (porClave[`${ag}|${mt.clave}`] = porClave[`${ag}|${mt.clave}`] || []).push(j.id); }
  // Botones que la persona toca en cada paso del flujo: opciones de botones o lista, y los de un solo toque (abrir o enviar un formulario)
  const opcionesFlujo = (ag) => { const r = {}; for (const s of arr((porId[ag] || {}).pasos)) for (const x of [...(arr(s.lista).length ? s.lista : arr(s.botones)), s.boton_abrir, (s.formulario || {}).boton].filter(Boolean)) { const k = norm(mock(x)); (r[k] = r[k] || new Set()).add(s.id); } return r; };
  const casosPorJ = new Map();
  for (const { id, h, c } of casosUat) {
    const ag0 = h.agente; const dest = new Set(); const sumar = (ag, clave) => arr(porClave[`${ag}|${clave}`]).forEach((x) => dest.add(x));
    for (const r of [].concat(c.recorrido || [])) {
      const s = String(r || "").trim(); if (!s) continue;
      if (/^completo$/i.test(s)) { sumar("*", "completo"); continue; }
      if (/^principal$/i.test(s)) { if (ag0) sumar(ag0, "principal"); continue; }
      const mm = /^(?:([A-Za-z0-9_-]+)\.)?([^:.]+):(.+)$/.exec(s); if (mm && (mm[1] || ag0)) sumar(mm[1] || ag0, `${mm[2].trim()}:${norm(mm[3])}`);
    }
    if (ag0) {
      const ops = opcionesFlujo(ag0);
      for (const q of `${c.dado || ""} ${c.cuando || ""}`.matchAll(VERBO_ELECCION)) {
        const L = norm(q[1]); const pasosL = ops[L]; if (!pasosL || pasosL.size !== 1) continue;
        const r = ((opcionJ[ag0] || {})[[...pasosL][0]] || {})[L]; if (!r) continue;
        sumar(ag0, r.clave); if (completoMuestra.has(`${ag0}|${[...pasosL][0]}|${L}`)) sumar("*", "completo");   // el completo muestra la opción en su camino o en una bifurcación
      }
    }
    for (const jid of dest) { if (!casosPorJ.has(jid)) casosPorJ.set(jid, []); casosPorJ.get(jid).push(id); }
  }
  // Debajo del título de cada recorrido: su flujo, sus historias y sus casos UAT; el detalle de cada caso va en «Qué cambia en este journey»
  const nombreFlujo = (ag) => (porId[ag] ? `${ag} · ${mock(porId[ag].nombre)}` : String(ag));
  const detalleCaso = (cid) => { const x = casosUat.find((y) => y.id === cid) || { c: {} }; const tx = [x.c.cuando, x.c.entonces].filter(Boolean).map((v) => mock(String(v))).join(" → "); return `${cid}${tx ? `: ${cut(tx, 180)}` : ""}`; };
  for (const j of journeys) {
    const mt = metaJ.get(j.id); if (!mt) continue;
    const hs = historias.filter((h) => mt.agentes.includes(h.agente)); const cs = casosPorJ.get(j.id) || [];
    const partes = [`Flujo del SOW: ${mt.agentes.length > 2 ? [...mt.agentes].sort((x, y) => x.localeCompare(y, "es", { numeric: true })).join(", ") : mt.agentes.length > 1 ? mt.agentes.join(" a ") : nombreFlujo(mt.agentes[0])}`];
    if (historias.length) partes.push(`Historias: ${hs.length ? hs.map((h) => h.id).join(", ") : "ninguna en este flujo"}`, `Casos UAT: ${cs.length ? cs.join(", ") : "ninguno vinculado en el SOW"}`);
    const r0 = String(j.resumen || "").replace(/[\s.]+$/, "");
    j.resumen = `${r0 ? r0 + ". " : ""}${partes.join(" · ")}.`;
    if (historias.length) j.puntos = [...arr(j.puntos), ...hs.map((h) => `${h.id} · ${mock(h.titulo || h.quiero || "")}`), ...cs.map(detalleCaso)];
  }
  const guion = {
    panel: {
      titulo: `${marca.nombre} · ${meta.proyecto || "Simulación"}`,
      subtitulo: (prek ? "Simulación preliminar (pre-kickoff)" : `Simulación del SOW v${meta.version || "1.0"}${meta.estado === "aprobado" ? " · aprobado" : " · en revisión"}`) + (soloOtroCanal ? ` · ${nombresCanal}` : ""),
      version: `SOW v${meta.version || "1.0"}${prek ? " · pre-kickoff" : ""}`,
      pie: (soloOtroCanal ? `Apariencia aproximada de ${nombresCanal}; no es una copia oficial del canal. ` : "") + "Prototipo con datos simulados." + (modos ? ` Modos: ${modos.lista.map((m) => m.nombre).join(", ")} (se cambia en el panel del presentador).` : "") + (prek || datosProbables.length ? " Lo que aún no está definido usa valores de ejemplo, por confirmar con el cliente." : ""),
      titulo_pagina: `Jelou · Simulación ${marca.nombre}`, resumen: false,
    },
    marca, usuario, journeys, flows, webviews, ...(modos ? { modos } : {}),
  };
  // Flows y webviews que ningún paso usa (p. ej. el Flow que en otro canal se convirtió en webview): fuera, para no dejar basura en el guion
  const usadosIds = { flow: new Set(), webview: new Set() };
  for (const j of journeys) for (const s of j.pasos) { if (s.flow) usadosIds.flow.add(s.flow); if (s.webview) usadosIds.webview.add(s.webview); for (const b of s.botones || []) { if (b.flow) usadosIds.flow.add(b.flow); if (b.webview) usadosIds.webview.add(b.webview); } }
  for (const k of Object.keys(flows)) if (!usadosIds.flow.has(k)) delete flows[k];
  for (const k of Object.keys(webviews)) if (!usadosIds.webview.has(k)) delete webviews[k];
  const limpio = limpiarVariables(guion);   // red de seguridad: ningún texto del simulador conserva «{{variable}}»
  // recorridos-uat.json (lo lee plan_uat.py --recorridos): los recorridos que el cliente ve al abrir el simulador (con selector de modo, los del modo
  // inicial), con su número y su nombre tal como salen en la lista, y los casos vinculados. sin_recorrido solo con motivos escritos en el SOW.
  const visibles = limpio.journeys.filter((j) => !modos || !j.modo || j.modo === modos.inicial);
  const recorridosUat = {
    _nota: "Generado por jelou-sow-studio junto al simulador; no se edita a mano: se regenera con el SOW. Un caso UAT se vincula a un recorrido solo por una relación explícita en el SOW (historias[].criterios[].recorrido, o un criterio que cita entre «» la opción que la persona elige con un botón y que existe en un solo paso del flujo de la historia). Un recorrido sin relación explícita queda con uat vacío.",
    sow_version: typeof meta.version === "number" && Number.isInteger(meta.version) ? `${meta.version}.0` : String(meta.version == null ? "" : meta.version).trim(),
    recorridos: visibles.map((j, i) => ({ n: pad2(i + 1), id: j.id, nombre: j.nombre, uat: casosPorJ.get(j.id) || [] })),
    sin_recorrido: sinRecorrido,
  };
  return { guion: limpio, avisos: [...new Set(avisos)], stats, mocked: datosProbables.length > 0, recorridosUat };
}

function run(cmd, args, cwd) { return spawnSync(cmd, args, { cwd, encoding: "utf8" }); }

// Inyecta la extensión visual (bloques de webview) y los skins de canal en el HTML del kit
function inyectarExtension(html) {
  const dir = path.join(__dirname, "..", "assets", "visuales");
  const f = path.join(dir, "kit-extension.js"); const fSkins = path.join(dir, "kit-skins.js");
  if (!fs.existsSync(f)) return { html, ok: false, motivo: "falta assets/visuales/kit-extension.js" };
  if (!/function wvBlock\(/.test(html)) return { html, ok: false, motivo: "el motor del kit cambió (no existe wvBlock)" };
  let scripts = fs.readFileSync(f, "utf8");
  if (fs.existsSync(fSkins) && /function startJourney\(/.test(html)) scripts += "\n" + fs.readFileSync(fSkins, "utf8");
  return { html: html.replace(/<\/body>\s*<\/html>\s*$/i, () => `<script>\n${scripts}\n</script>\n</body></html>`), ok: true };
}

function main() {
  const argv = process.argv.slice(2); const files = argv.filter((a) => !a.startsWith("--"));
  const [inFile, outFile] = files;
  if (!inFile || !outFile) { console.error("Uso: node sow_a_demo.js <sow.json> <salida.html> [--sin-validar]"); process.exit(2); }
  const K = require("./lib/demo-kit");
  const kit = K.findKit();
  if (!kit) { console.error("El plugin jelou-demos-whatsapp no está instalado. Ejecuta: node instalar_plugin_demos.js"); process.exit(3); }
  const sow = JSON.parse(fs.readFileSync(inFile, "utf8"));
  const { guion, avisos, stats, recorridosUat } = buildGuion(sow, { baseDir: path.dirname(path.resolve(inFile)) });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "sow-demo-"));
  const proj = path.join(work, "proyectos", "simulacion"); fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, "guion.json"), JSON.stringify(guion, null, 2), "utf8");
  if (!argv.includes("--sin-validar")) {
    const v = run("node", [path.join(kit, "validar.js"), "proyectos/simulacion"], work);
    const txt = (v.stdout || "") + (v.stderr || "");
    if (v.status !== 0) { console.error(txt); console.error(`Guion con errores: ${path.join(proj, "guion.json")}`); process.exit(1); }
    const warns = txt.split("\n").filter((l) => /⚠/.test(l));
    if (warns.length) console.log(`Validador del kit: ${warns.length} advertencia(s) (límites de Meta). Primera: ${warns[0].trim()}`);
  }
  let b = run("python", [path.join(kit, "build.py"), "proyectos/simulacion"], work);
  if (b.status !== 0) b = run("python3", [path.join(kit, "build.py"), "proyectos/simulacion"], work);
  if (b.status !== 0) { console.error((b.stdout || "") + (b.stderr || "")); process.exit(1); }
  let html = fs.readFileSync(path.join(work, "dist", "simulacion.html"), "utf8");
  const ext = inyectarExtension(html);
  if (ext.ok) html = ext.html; else avisos.push(`Extensión visual no inyectada (${ext.motivo}): los webviews usarán solo los bloques del kit.`);
  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, html, "utf8");
  fs.copyFileSync(path.join(proj, "guion.json"), outFile.replace(/\.html$/i, ".guion.json"));
  // <base>-recorridos-uat.json junto al HTML (SOW-x-v1.0-simulador.html -> SOW-x-v1.0-recorridos-uat.json): para plan_uat.py --recorridos
  const recFile = /\.html$/i.test(outFile) ? outFile.replace(/(-simulador)?\.html$/i, "-recorridos-uat.json") : `${outFile}-recorridos-uat.json`;
  fs.writeFileSync(recFile, JSON.stringify(recorridosUat, null, 2) + "\n", "utf8");
  const conUat = recorridosUat.recorridos.filter((r) => r.uat.length).length;
  const rec = Object.entries(stats.recursos).map(([k, v]) => `${k}×${v}`).join(", ") || "ninguno";
  console.log(`Cobertura visual: ${guion.journeys.length} recorrido(s) (${stats.completo ? "1 completo · " : ""}${stats.elecciones} por decisión de la persona · ${stats.alternos} alternos) · ${stats.imagenes} imagen(es) · ${stats.documentos} documento(s) · ${stats.flows} Flow(s) · ${stats.webviews} webview(s) · recursos: ${rec}`);
  avisos.forEach((a) => console.log("Aviso: " + a));
  console.log(`Simulador (kit jelou-demo-whatsapp): ${outFile}`);
  console.log(`Recorridos y casos UAT: ${recFile} (${recorridosUat.recorridos.length} recorrido(s), ${conUat} con casos UAT vinculados en el SOW)`);
}

module.exports = { buildGuion, inyectarExtension };
if (require.main === module) main();
