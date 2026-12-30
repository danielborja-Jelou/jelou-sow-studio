// Convertidor sow.json -> guion.json del kit jelou-demo-whatsapp, y armado real si el plugin está instalado.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { buildGuion } = require("../sow_a_demo");
const K = require("../lib/demo-kit");

let n = 0, failed = 0;
const t = (name, fn) => { try { fn(); n++; console.log("ok  " + name); } catch (e) { failed++; console.log("FAIL " + name + ": " + e.message); } };
const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, f), "utf8"));

for (const f of ["prekickoff-fixture.json", "full-scope-lock-fixture.json"]) {
  const sow = load(f);
  const { guion } = buildGuion(sow);
  t(`${f}: one journey per flow, every journey ends in "fin"`, () => {
    assert(guion.journeys.length >= sow.agentes.length);
    guion.journeys.forEach((j) => { assert(j.pasos.length); assert.strictEqual(j.pasos[j.pasos.length - 1].tipo, "fin", j.id); });
  });
  t(`${f}: respects WhatsApp limits and leaves no pending placeholder`, () => {
    guion.journeys.forEach((j) => j.pasos.forEach((p) => {
      if (p.tipo === "botones") { assert(p.botones.length <= 3); p.botones.forEach((b) => assert(b.titulo.length <= 20)); }
      if (p.tipo === "lista") assert(p.secciones.reduce((a, s) => a + s.filas.length, 0) <= 10);
    }));
    assert(!/POR (DEFINIR|COMPLETAR)/.test(JSON.stringify(guion)), "pending values are mocked");
  });
  t(`${f}: every flow/webview referenced by a step exists`, () => {
    guion.journeys.forEach((j) => j.pasos.forEach((p) => { if (p.flow) assert(guion.flows[p.flow], p.flow); if (p.webview) assert(guion.webviews[p.webview], p.webview); }));
  });
}
t("pre-kickoff panel says it is preliminary and that data is probable", () => {
  const { guion } = buildGuion(load("prekickoff-fixture.json"));
  assert(/pre-kickoff/i.test(guion.panel.subtitulo) && /valores de ejemplo/.test(guion.panel.pie));
});
t("outbound flow starts with a notification and a template", () => {
  const { guion } = buildGuion(load("prekickoff-fixture.json"));
  const j = guion.journeys.find((x) => x.tech === "hsm");
  assert(j && j.pasos.some((p) => p.tipo === "notificacion") && j.pasos.some((p) => p.tipo === "plantilla"));
});
// ---- fidelidad visual 1:1 (fixture anonimizado de un pago in-chat de parqueo) ----
{
  const { guion, stats } = buildGuion(load("demo-pago-fixture.json"));
  const main = guion.journeys[0]; const tipos = main.pasos.map((p) => p.tipo);
  t("visual: the photo with a QR is an image, not text", () => {
    const foto = main.pasos.find((p) => p.tipo === "usuario" && p.imagen);
    assert(foto && /^data:image\/png;base64,/.test(foto.imagen.src));
  });
  t("visual: the payment gateway is a screen (webview with summary and pay button), with provider-specific notes", () => {
    const cta = main.pasos.find((p) => p.tipo === "cta_url" && /Pantalla de pago de Datafast/.test(p.nota));
    assert(cta && guion.webviews[cta.webview]);
    const w = guion.webviews[cta.webview]; assert(w.pantallas[0].bloques.some((b) => b.tipo === "resumen") && w.pantallas[0].bloques.some((b) => b.tipo === "pago") && /^Pagar/.test(w.pantallas[0].boton));
    assert(/no coinciden/.test(cta.nota), "the Datafast marketplace vs docs discrepancy is flagged");
  });
  t("visual: the receipt and the invoice are PDF documents", () => {
    assert(main.pasos.filter((p) => p.tipo === "documento").length >= 2);
  });
  t("chat: API calls and decisions are NOT chat steps (they go in the notes)", () => {
    assert(!tipos.includes("sistema") && !tipos.includes("pausa"));
    assert(main.pasos.some((p) => /Detrás de escena: Jelou/.test(p.nota || "")));
  });
  t("branches chosen by the person are inside the chat (buttons with ir) and retries loop back", () => {
    const b = main.pasos.find((p) => p.tipo === "botones" && p.botones.length === 2 && /Pagar ahora/.test(p.botones[0].titulo));
    assert(b && b.botones.every((x) => x.ir) && b.botones[0].ir !== b.botones[1].ir);
    const ids = new Set(main.pasos.map((p) => p.id).filter(Boolean));
    main.pasos.forEach((p) => { if (p.ir) assert(ids.has(p.ir), p.ir); (p.botones || []).forEach((x) => x.ir && assert(ids.has(x.ir), x.ir)); });
  });
  t("system-decided branches are alternative journeys with readable names", () => {
    assert(guion.journeys.length >= 3 && guion.journeys.some((j) => /pago no completado/.test(j.nombre)) && guion.journeys.some((j) => /código QR/.test(j.nombre)));
  });
  t("mock data is probable, never the word «pendiente» inside the chat", () => {
    const txt = JSON.stringify(guion);
    assert(!/dato por confirmar/.test(txt) && /Parqueo · 2 h 15 min/.test(txt) && /PDF por este chat/.test(txt));
  });
  t("coverage stats report images, documents and payment screens", () => { assert(stats.imagenes >= 1 && stats.documentos >= 2 && stats.pagos >= 1 && stats.flows >= 1); });
  t("demo.pasos overrides persist (adjunto/ocultar) and the native payment experience builds a card Flow", () => {
    const sow = load("demo-pago-fixture.json"); sow.demo.pago = { experiencia: "nativa" };
    const g = buildGuion(sow).guion; const f = g.journeys[0].pasos.find((p) => p.tipo === "flow" && JSON.stringify(g.flows[p.flow]).includes("Número de tarjeta"));
    assert(f, "native card Flow");
  });
}
// ---- motor de recursos: cualquier tipo de cliente, ampliable con datos ----
{
  const { guion, avisos, stats } = buildGuion(load("demo-recursos-fixture.json"));
  const main = guion.journeys[0]; const blocks = Object.values(guion.webviews).flatMap((w) => w.pantallas.flatMap((p) => p.bloques.map((b) => b.tipo)));
  t("resources: ecommerce, photo of ID, biometrics, e-signature, another gateway, location and a generic fallback are all matched", () => {
    for (const r of ["ecommerce", "foto-usuario", "biometria", "firma-electronica", "pago", "ubicacion", "generico-externo"]) assert(stats.recursos[r], `recurso ${r}`);
    assert(main.pasos.some((p) => p.tipo === "solicitar_ubicacion"));
    // ecommerce = webview de Jelou Shop (catálogo, detalle, carrito) con mensaje de pedido confirmado que vuelve al catálogo
    const shop = Object.values(guion.webviews).find((w) => w.dominio === "shop.jelou.ai");
    assert(shop && shop.pantallas.length === 3);
    const tipos = shop.pantallas.flatMap((p) => p.bloques.map((b) => b.tipo));
    for (const b of ["cabecera", "buscador", "producto_fila", "chips", "boton_oscuro", "titulo_precio", "resumen"]) assert(tipos.includes(b), b);
    const abre = main.pasos.find((p) => p.tipo === "cta_url" && p.webview && guion.webviews[p.webview] === shop);
    assert(abre && abre.header && abre.header.tipo === "imagen" && abre.boton === "Ver Detalles");
    const conf = main.pasos.find((p) => p.tipo === "botones" && /Pedido confirmado/.test(p.cuerpo));
    assert(conf && conf.botones.find((b) => /Agregar más/.test(b.titulo)).ir === abre.id && conf.botones.every((b) => !("accion" in b)));
  });
  t("resources: webviews use camera, progress, signature, code and checklist blocks (kit extension)", () => {
    for (const b of ["camara", "progreso", "firma", "codigo", "checklist", "documento"]) assert(blocks.includes(b), b);
  });
  t("resources: the gateway is resolved by provider (PayPhone) and the document to sign is named «Contrato»", () => {
    assert(Object.values(guion.webviews).some((w) => w.titulo === "PayPhone"));
    assert(/Contrato/.test(JSON.stringify(guion.webviews)));
  });
  t("resources: an unknown system uses the generic fallback and says how to teach it", () => {
    assert(avisos.some((m) => /pantalla genérica de respaldo/.test(m) && /aprender_recurso/.test(m)));
  });
  t("resources: sow.demo.recursos adds a client-specific resource without touching code", () => {
    const sow = load("demo-recursos-fixture.json");
    sow.demo = { recursos: [{ id: "garantias", nombre: "Garantías", aplica_a: ["tercero"], senales: { texto: "garant" }, receta: { abre: "webview", nota: "Garantías de {{marca}}", mensaje: { cuerpo: "Registra tu garantía", boton: "Registrar" }, webview: { titulo: "Garantías", dominio: "g.demo", pantallas: [{ bloques: [{ tipo: "marca" }, { tipo: "lista", items: [{ titulo: "Producto", valor: "2 años" }] }], boton: "Listo" }], exito: { titulo: "Registrada" } } } }] };
    const r = buildGuion(sow); assert(r.stats.recursos.garantias === 1 && !r.stats.recursos["generico-externo"]);
  });
  t("resources: explicit `recurso` on a step wins over the signals", () => {
    const sow = load("demo-recursos-fixture.json"); sow.agentes[0].pasos.find((p) => p.id === "A13").recurso = "firma-electronica";
    assert(buildGuion(sow).stats.recursos["firma-electronica"] === 2);
  });
  t("provider by country and own message: Mercado Pago Colombia uses its own screenshots and message", () => {
    const sow = load("demo-pago-fixture.json"); sow.meta.pais = "Colombia"; sow.demo.pago = { proveedor: "mercadopago" };
    const g = buildGuion(sow).guion; const cta = g.journeys[0].pasos.find((p) => p.tipo === "cta_url");
    assert(/Mercado Pago/.test(cta.cuerpo) && cta.boton === "Proceder al pago");
  });
  t("extension: injected only when the kit still exposes wvBlock", () => {
    const { inyectarExtension } = require("../sow_a_demo");
    const ok = inyectarExtension("<html><body><script>function wvBlock(b){}</script></body></html>");
    assert(ok.ok && /kit-extension|x-cam/.test(ok.html));
    assert(!inyectarExtension("<html><body></body></html>").ok);
  });
}
// ---- campos probables, variables simuladas y canales distintos de WhatsApp ----
{
  const CAN = require("../lib/demo-canales");
  const clon = (f) => JSON.parse(JSON.stringify(load(f)));
  t("fields: a form without fields gets probable ones from its context (billing), a consent form stays as is", () => {
    const s = clon("demo-pago-fixture.json"); s.agentes[0].pasos.find((p) => p.id === "P17").formulario = { titulo: "Datos de facturación", boton: "Continuar" };
    const r = buildGuion(s); const fl = Object.values(r.guion.flows)[0];
    const labels = fl.json.screens[0].layout.children.find((c) => c.type === "Form").children.map((c) => c.label).filter(Boolean);
    assert(labels.length >= 4 && labels.some((x) => /RUC|C[eé]dula/.test(x)), labels.join("|"));
    assert(r.avisos.some((a) => /campos probables/.test(a) && /Datos de facturaci/.test(a)));
    assert(fl.notas.FORMULARIO.includes("Campos probables"));
    const exp = clon("prekickoff-fixture.json"); const r2 = buildGuion(exp);
    assert(!r2.avisos.some((a) => /campos probables/.test(a)), "consent and 3-field forms are untouched");
  });
  t("fields: a form that already has two fields is left as the SOW defines it; demo.campos_probables can add a context", () => {
    const s = clon("demo-pago-fixture.json"); const antes = JSON.stringify(buildGuion(s).guion.flows);
    assert(!buildGuion(s).avisos.some((a) => /campos probables/.test(a)));
    s.agentes[0].pasos.find((p) => p.id === "P17").formulario = { titulo: "Registro de mascota" };
    s.demo.campos_probables = { entradas: [{ id: "mascota", senales: "mascota", campos: [{ etiqueta: "Nombre de la mascota", tipo: "texto", ejemplo: "Luna" }, { etiqueta: "Especie", tipo: "selector", opciones: ["Perro", "Gato"], ejemplo: "Perro" }] }] };
    assert(JSON.stringify(buildGuion(s).guion.flows).includes("Nombre de la mascota"));
    assert(antes.length > 0);
  });
  t("variables: {{x}} placeholders are simulated, kit variables are kept, demo.variables overrides", () => {
    const s = clon("demo-pago-fixture.json"); s.agentes[0].pasos.find((p) => p.id === "P2").mensaje = "Hola {{nombre_cliente}}, saldo {{monto_total}} vence {{fecha_vencimiento}} en {{ciudad}} {{usuario.nombre}} {{form.cedula}} {{algo_raro}}";
    s.demo.variables = { algo_raro: "Valor X" };
    const g = JSON.stringify(buildGuion(s).guion);
    assert(!/\{\{(?!form|etq|usuario|eleccion|marca|sel)[^}]*\}\}/.test(g), "no template variable left");
    assert(g.includes("Ana Torres") && g.includes("Valor X") && g.includes("{{usuario.nombre}}") && g.includes("{{form.cedula}}"));
  });
  t("channels: detection from explicit fields and free text, without false positives from email or web mentions", () => {
    assert.deepStrictEqual(CAN.detectarCanales("WhatsApp e Instagram"), ["whatsapp", "instagram"]);
    assert.deepStrictEqual(CAN.detectarCanales("Web"), ["widget"]);
    assert.deepStrictEqual(CAN.detectarCanales("Facebook Messenger"), ["messenger"]);
    const wa = { brief: ["El bot atiende por WhatsApp, envía la factura por correo electrónico y hay un portal web."], agentes: [{ id: "F1" }] };
    assert.deepStrictEqual(CAN.canalesDeAgente(wa, wa.agentes[0]), ["whatsapp"]);
    const ig = { brief: ["Asistente de ventas en Instagram."], agentes: [{ id: "F1" }] };
    assert.deepStrictEqual(CAN.canalesDeAgente(ig, ig.agentes[0]), ["instagram"]);
    const fases = { alcance: { fases: [{ requerimiento: "R1 · Agente X", canal: "Messenger" }] }, agentes: [{ id: "R1", nombre: "Agente X" }, { id: "R2", nombre: "Otro" }] };
    assert.deepStrictEqual(CAN.canalesDeAgente(fases, fases.agentes[0]), ["messenger"]);
    assert.deepStrictEqual(CAN.canalesDeAgente(fases, fases.agentes[1]), ["whatsapp"]);
  });
  t("channels: a non-WhatsApp bot is built with its own skin and only content that channel supports", () => {
    const s = clon("demo-recursos-fixture.json"); s.agentes[0].canal = "Instagram";
    const r = buildGuion(s); const todos = r.guion.journeys.flatMap((j) => j.pasos);
    assert(r.guion.journeys.every((j) => j.canal === "instagram" && /Instagram/.test(j.nombre)));
    for (const x of ["notificacion", "plantilla", "flow", "lista", "solicitar_ubicacion", "solicitar_contacto", "carrusel", "multiproducto"]) assert(!todos.some((p) => p.tipo === x), x);
    todos.filter((p) => p.tipo === "botones").forEach((p) => { assert(p.botones.length <= 3); p.botones.forEach((b) => assert(b.titulo.length <= 20)); });
    assert(/Instagram/.test(r.guion.panel.subtitulo) && /aproximada/.test(r.guion.panel.pie));
    assert(r.avisos.some((a) => /Canal Instagram/.test(a)));
    const wa = buildGuion(clon("demo-recursos-fixture.json")); assert(wa.guion.journeys.every((j) => j.canal === "whatsapp"));
  });
  t("channels: outbound template and WhatsApp Flow become a plain bot message and a web form in other channels", () => {
    const s = clon("prekickoff-fixture.json"); s.agentes.forEach((a) => { a.canal = "Messenger"; });
    const r = buildGuion(s); const todos = r.guion.journeys.flatMap((j) => j.pasos);
    assert(!todos.some((p) => p.tipo === "plantilla" || p.tipo === "notificacion" || p.tipo === "flow"));
    assert(todos.some((p) => p.tipo === "cta_url" && /Flows/.test(p.nota || "")), "the form opens as a web page");
    assert(Object.keys(r.guion.flows).length === 0, "unused Flows are removed");
    const out = r.guion.journeys.find((j) => /Prospecci/.test(j.nombre)); assert(out && out.tech !== "hsm");
  });
  t("channels: several channels in one agent give one set of journeys per channel (WhatsApp first)", () => {
    const s = clon("demo-pago-fixture.json"); s.agentes[0].canal = "WhatsApp, Instagram y chat web";
    const g = buildGuion(s).guion; const canales = [...new Set(g.journeys.map((j) => j.canal))];
    assert.deepStrictEqual(canales, ["whatsapp", "instagram", "widget"]);
    assert(new Set(g.journeys.map((j) => j.id)).size === g.journeys.length, "unique journey ids");
  });
  t("loops: a «no válido → volver» exit listed first does not trap the main journey; the retry is an alternative journey", () => {
    const sow = { meta: { proyecto: "Prueba", cliente: "Cliente X", pais: "Colombia", fase: "prekickoff" }, agentes: [{ id: "F1", nombre: "Flujo_1: Registro", entrada: "inbound", pasos: [
      { id: "P1", tipo: "usuario", mensaje: "Hola", siguiente: [{ a: "P2" }] },
      { id: "P2", tipo: "mensaje", etapa: "Documento", mensaje: "Escribe tu número de documento.", siguiente: [{ a: "P3" }] },
      { id: "P3", tipo: "usuario", etapa: "Documento", mensaje: "POR DEFINIR", siguiente: [{ a: "P4" }] },
      { id: "P4", tipo: "decision", diagrama: "¿Documento válido?", siguiente: [{ a: "P2", si: "no válido" }, { a: "P5", si: "válido" }] },
      { id: "P5", tipo: "mensaje", etapa: "Listo", mensaje: "Gracias. Registro completo.", siguiente: [{ a: "PF" }] },
      { id: "PF", tipo: "fin", diagrama: "Fin", siguiente: [] }] }] };
    const g = buildGuion(sow).guion; const main = g.journeys[0];
    assert(main.pasos.some((p) => /Registro completo/.test(p.texto || "")), "the main journey reaches the end");
    assert(!main.pasos.some((p) => p.id === "p3" && p.ir === "p2"), "the answer does not send the person back to the question");
    const reintento = g.journeys.find((j) => /no válido/.test(j.nombre)); assert(reintento && /Vuelve al paso/.test(reintento.pasos[reintento.pasos.length - 1].texto));
    assert(main.pasos.find((p) => p.tipo === "usuario" && p.id === "p3").texto === "0912345678", "a document step types a document number, not «dato de ejemplo»");
  });
  t("datos: form fields get values inferred from their label, never «dato de ejemplo»", () => {
    const sow = { meta: { proyecto: "P", cliente: "Cliente X", pais: "Ecuador", fase: "prekickoff" }, agentes: [{ id: "F1", nombre: "Flujo_1", entrada: "inbound", pasos: [
      { id: "P1", tipo: "usuario", mensaje: "Hola", siguiente: [{ a: "P2" }] },
      { id: "P2", tipo: "formulario", etapa: "Material", mensaje: "Completa el material.", formulario: { titulo: "Material", campos: [{ etiqueta: "Material", tipo: "texto" }, { etiqueta: "Cantidad", tipo: "numero", ejemplo: "POR DEFINIR" }, { etiqueta: "Zorbalux", tipo: "texto" }] }, siguiente: [{ a: "PF" }] },
      { id: "PF", tipo: "fin", diagrama: "Fin", siguiente: [] }] }] };
    const r = buildGuion(sow); const s = JSON.stringify(r.guion);
    assert(!/dato de ejemplo/i.test(s), "no «dato de ejemplo»");
    const demo = Object.values(r.guion.flows)[0].demo; assert(demo.material === "Resina PP-20" && demo.cantidad === "25" && /^Zorbalux 01$/.test(demo.zorbalux), JSON.stringify(demo));
  });
  const sowModos = (extra = {}, ag = {}, sinForm = false) => ({ meta: { proyecto: "P", cliente: "Cliente X", pais: "Ecuador", fase: "prekickoff" }, ...extra, agentes: [{ id: "F1", nombre: "Flujo_1: Registro", entrada: "inbound", ...ag, pasos: [
    { id: "P1", tipo: "usuario", mensaje: "Hola", siguiente: [{ a: "P2" }] },
    sinForm ? { id: "P2", tipo: "mensaje", etapa: "Datos", mensaje: "Gracias por escribir.", siguiente: [{ a: "PF" }] }
      : { id: "P2", tipo: "formulario", etapa: "Datos", mensaje: "Completa tus datos.", formulario: { titulo: "Datos", campos: [{ etiqueta: "Material", tipo: "texto" }, { etiqueta: "Cantidad", tipo: "numero" }, { etiqueta: "Tipo", tipo: "selector", opciones: ["A", "B"] }, { etiqueta: "Correo", tipo: "correo" }] }, siguiente: [{ a: "PF" }] },
    { id: "PF", tipo: "fin", diagrama: "Fin", siguiente: [] }] }] });
  t("modos: sin definir se generan los tres con selector; el conversacional no usa Flow ni webview", () => {
    const r = buildGuion(sowModos()); const g = r.guion;
    assert(g.modos && g.modos.lista.map((m) => m.id).join() === "conversacional,mixto,webview" && g.modos.inicial === "mixto", JSON.stringify(g.modos));
    assert(g.journeys.length === 3 && g.journeys.every((j) => j.modo && j.par), "un recorrido por modo, con modo y par");
    const conv = g.journeys.find((j) => j.modo === "conversacional"); const web = g.journeys.find((j) => j.modo === "webview");
    assert(/Conversacional$/.test(conv.nombre) && /Flows y webview$/.test(web.nombre), "nombres claros");
    assert(!conv.pasos.some((p) => p.tipo === "flow" || p.tipo === "cta_url"), "conversacional: sin Flow ni webview");
    assert(conv.pasos.some((p) => p.tipo === "usuario" && p.texto === "Resina PP-20") && conv.pasos.some((p) => /Confirmo tus datos/.test(p.cuerpo || "")), "preguntas con respuestas inferidas y confirmación final");
    assert(web.pasos.some((p) => p.tipo === "flow"), "webview/Flows: formulario como Flow");
    assert(r.avisos.some((x) => /se generaron los modos/.test(x) && /por defecto/.test(x)), "el aviso dice el origen");
  });
  t("modos: si el SOW o la reunión lo definen, sale un solo modo y sin selector", () => {
    const casos = [
      [sowModos({ demo: { observaciones_cliente: ["Quiere que sea 100 % conversacional"] } }), "conversacional", "reunión"],
      [sowModos({ demo: { observaciones_cliente: "No quiero Webview, quiero WhatsApp Flow" } }), "webview", "reunión"],
      [sowModos({}, { modo_experiencia: "mixto" }), "mixto", "sow"],
      [sowModos({ demo: { modo: "conversacional", observaciones_cliente: "quiero flows" } }), "webview", "reunión"],   // en fase 2 manda la reunión
    ];
    for (const [sow, modo, origen] of casos) {
      const r = buildGuion(sow); const g = r.guion;
      assert(!g.modos && g.journeys.length === 1 && !g.journeys[0].modo, "un solo recorrido, sin selector: " + modo);
      assert(r.avisos.some((x) => x.includes("«") && new RegExp("origen: " + origen).test(x)), "origen " + origen + ": " + r.avisos.join(" / "));
      const tieneForm = g.journeys[0].pasos.some((p) => p.tipo === "flow");
      assert(tieneForm === (modo !== "conversacional"), "el formulario de 4 campos va en Flow salvo en el modo conversacional: " + modo);
    }
    assert(!buildGuion(sowModos({}, { modo_experiencia: "conversacional" })).guion.journeys[0].pasos.some((p) => p.tipo === "flow"));
    const forms = sowModos(); forms.agentes[0].pasos[1].herramienta = "flows";
    assert(!buildGuion(forms).guion.modos, "todos los formularios con herramienta definida: modo webview, sin selector");
  });
  t("modos: mixto deja en el chat los formularios cortos y en Flow los largos; sin formularios no hay selector", () => {
    const corto = sowModos({}, { modo_experiencia: "mixto" }); corto.agentes[0].pasos[1].formulario.campos = corto.agentes[0].pasos[1].formulario.campos.slice(0, 2);
    assert(!buildGuion(corto).guion.journeys[0].pasos.some((p) => p.tipo === "flow"), "2 campos: en el chat");
    assert(buildGuion(sowModos({}, { modo_experiencia: "mixto" })).guion.journeys[0].pasos.some((p) => p.tipo === "flow"), "4 campos: en Flow");
    const sin = buildGuion(sowModos({}, {}, true));
    assert(!sin.guion.modos && sin.guion.journeys.length === 1 && !sin.guion.journeys[0].modo, "sin formularios los tres modos serían iguales");
  });
  t("modos: en un canal que no es WhatsApp el modo webview es webview (sin Flows) y el selector sigue", () => {
    const g = buildGuion(sowModos({}, { canal: "Widget web" })).guion;
    assert(g.modos && g.modos.lista.find((m) => m.id === "webview").nombre === "Webview", JSON.stringify(g.modos));
    assert(!JSON.stringify(g).includes('"tipo":"flow"') && Object.keys(g.flows).length === 0, "sin Flows en widget");
    assert(g.journeys.find((j) => j.modo === "webview").pasos.some((p) => p.tipo === "cta_url"), "el formulario es un enlace a webview");
    assert(!g.journeys.find((j) => j.modo === "conversacional").pasos.some((p) => p.tipo === "cta_url"), "el conversacional sigue en el chat");
  });
  t("modos: la extensión trae el selector del panel y el HTML del kit lo incluye", () => {
    const ext = fs.readFileSync(path.join(__dirname, "..", "..", "assets", "visuales", "kit-extension.js"), "utf8");
    assert(/id = 'modos'/.test(ext) && /G.modos/.test(ext) && /window.startJourney/.test(ext), "kit-extension.js define el selector de modo");
  });
  t("extension: skins are injected together with the webview blocks", () => {
    const { inyectarExtension } = require("../sow_a_demo");
    const r = inyectarExtension("<html><body><script>function wvBlock(b){} function startJourney(i){}</script></body></html>");
    assert(r.ok && /data-skins/.test(r.html) && /x-cam/.test(r.html));
  });
}
// ---- recorridos: completo, decisiones de la persona, formularios con datos, nombres completos, flujo/HU/UAT y recorridos-uat.json ----
// SOW ficticio: dos flujos encadenados (F1 continúa en F2), una decisión con botón («No acepto»), un formulario en webview que puede fallar,
// un selector que el sistema usa para decidir y tres historias (una con vínculo explícito, otra que no se prueba en el chat).
const sowRecorridos = () => ({
  meta: { proyecto: "Prueba de recorridos", cliente: "Cliente X", pais: "Ecuador", version: "1.2", estado: "en_revision" },
  agentes: [
    { id: "F1", nombre: "Bienvenida y términos", entrada: "inbound", modo_experiencia: "webview", continua_en: "F2", pasos: [
      { id: "P1", tipo: "usuario", mensaje: "Hola", siguiente: [{ a: "P2" }] },
      { id: "P2", tipo: "mensaje", etapa: "Términos", mensaje: "¿Aceptas los términos y condiciones del servicio?", botones: ["Acepto", "No acepto"], siguiente: [{ a: "P3", si: "Acepto" }, { a: "P9", si: "No acepto" }] },
      { id: "P3", tipo: "mensaje", etapa: "Datos", mensaje: "Completa tus datos para continuar.", botones: ["Abrir formulario"], siguiente: [{ a: "P4" }] },
      { id: "P4", tipo: "formulario", herramienta: "webview", etapa: "Datos", formulario: { titulo: "Tus datos", boton: "Enviar datos", campos: [
        { etiqueta: "Número de documento", tipo: "numero", ejemplo: "0912345678" }, { etiqueta: "Ciudad", tipo: "texto", ejemplo: "Quito" },
        { etiqueta: "Plan", tipo: "selector", opciones: ["Plan Básico", "Plan Premium"], ejemplo: "Plan Básico" }, { etiqueta: "Fecha de nacimiento", tipo: "fecha" },
        { etiqueta: "Dirección", tipo: "texto" }, { etiqueta: "Ocupación", tipo: "texto", ejemplo: "Independiente" }, { etiqueta: "Acepto el uso de mis datos", tipo: "casilla" }] },
        siguiente: [{ a: "P5" }] },
      { id: "P5", tipo: "decision", diagrama: "¿Los datos del documento coinciden con el registro del titular en el sistema de la entidad?", siguiente: [{ a: "P6", si: "sí" }, { a: "P8", si: "no coincide" }] },
      { id: "P6", tipo: "decision", diagrama: "¿Qué plan eligió?", siguiente: [{ a: "P7", si: "plan básico" }, { a: "P7P", si: "plan premium" }] },
      { id: "P7", tipo: "fin", diagrama: "Continúa en el flujo F2", siguiente: [] },
      { id: "P7P", tipo: "mensaje", etapa: "Plan premium", mensaje: "Elegiste el plan premium; un asesor te contactará.", siguiente: [{ a: "PF2" }] },
      { id: "PF2", tipo: "fin", diagrama: "Fin: plan premium", siguiente: [] },
      { id: "P8", tipo: "mensaje", etapa: "Error de datos", mensaje: "Los datos no coinciden. Revisa e inténtalo de nuevo.", siguiente: [{ a: "P3" }] },
      { id: "P9", tipo: "mensaje", etapa: "Rechazo", mensaje: "Entendido. Sin aceptar los términos no podemos continuar.", siguiente: [{ a: "PF" }] },
      { id: "PF", tipo: "fin", diagrama: "Fin: no acepta", siguiente: [] }] },
    { id: "F2", nombre: "Pedido", entrada: "inbound", pasos: [
      { id: "P1", tipo: "mensaje", etapa: "Pedido", mensaje: "¿Confirmas tu pedido?", botones: ["Confirmar", "Hablar con un asesor"], siguiente: [{ a: "P2", si: "Confirmar" }, { a: "P3", si: "Hablar con un asesor" }] },
      { id: "P2", tipo: "mensaje", etapa: "Confirmación", mensaje: "Tu pedido quedó confirmado.", siguiente: [{ a: "PF" }] },
      { id: "P3", tipo: "asesor", diagrama: "Pasa a un asesor", siguiente: [] },
      { id: "PF", tipo: "fin", diagrama: "Fin: pedido confirmado", siguiente: [] }] },
  ],
  historias: [
    { id: "HU-01", agente: "F1", titulo: "Aceptar los términos", criterios: [
      { dado: "que la persona recibe los términos", cuando: "toca «Acepto»", entonces: "pasa al formulario de datos" },
      { dado: "que la persona recibe los términos", cuando: "toca «No acepto»", entonces: "el bot cierra la conversación" },
      { dado: "que la persona envió el formulario", cuando: "el documento no coincide", entonces: "el bot pide revisar los datos", recorrido: "P5:no coincide" }] },
    { id: "HU-02", agente: "F2", titulo: "Confirmar el pedido", criterios: [
      { dado: "que el pedido está listo", cuando: "la persona toca «Hablar con un asesor»", entonces: "pasa a un asesor" },
      { dado: "que el pedido está listo", cuando: "la persona escribe que quiere cambiarlo", entonces: "el bot responde" }] },
    { id: "HU-03", agente: "F2", titulo: "Reportes del pedido", sin_recorrido: "Se prueba fuera del chat (reportes)" },
  ],
});
{
  const r = buildGuion(sowRecorridos()); const g = r.guion; const J = (re) => g.journeys.find((j) => re.test(j.nombre));
  const idsOk = (j) => { const ids = new Set(j.pasos.map((p) => p.id).filter(Boolean)); return j.pasos.every((p) => (!p.ir || ids.has(p.ir)) && arr2(p).every((b) => !b.ir || ids.has(b.ir))); };
  const arr2 = (p) => [...(p.botones || []), ...(p.secciones || []).flatMap((s) => s.filas || [])];
  const marcas = (j) => j.pasos.filter((p) => p.tipo === "sistema" && ["bifurcacion", "camino", "fin-camino"].includes(p.estilo)).map((p) => ({ e: p.estilo, t: p.texto }));
  t("recorridos: the complete journey goes first, joins the chained flows and carries every branch, each one marked", () => {
    const c = g.journeys[0];
    assert.strictEqual(c.id, "completo"); assert.strictEqual(c.nombre, "F1 a F2 · Recorrido completo: Bienvenida y términos → Pedido");
    assert(c.pasos.some((p) => /¿Aceptas los términos/.test(p.cuerpo || "")) && c.pasos.some((p) => /¿Confirmas tu pedido/.test(p.cuerpo || "")), "both flows in one conversation");
    assert(idsOk(c), "every ir exists");
    const m = marcas(c);
    // una por elección o decisión, en el orden de la conversación (el documento se revisa antes que el plan), con quién decide y el camino que se ve primero
    assert.deepStrictEqual(m.filter((x) => x.e === "bifurcacion").map((x) => x.t), [
      "Bifurcación 1 · decide la persona. Camino «No acepto»",
      "Bifurcación 2 · decide el sistema: ¿Los datos del documento coinciden con el registro del titular en el sistema de la entidad? Camino «no coincide»",
      "Bifurcación 3 · decide la persona: ¿Qué plan eligió? Camino «plan premium»",
      "Bifurcación 4 · decide la persona. Camino «Hablar con un asesor»"]);
    // cada bifurcación: marca, camino hasta su fin, marca de fin, y la marca del camino que sigue
    assert.deepStrictEqual(m.map((x) => x.e), [].concat(...[1, 2, 3, 4].map(() => ["bifurcacion", "fin-camino", "camino"])));
    const terminos = c.pasos.find((p) => p.tipo === "botones" && /¿Aceptas/.test(p.cuerpo)); const ix = (id) => c.pasos.findIndex((p) => p.id === id);
    const bNo = terminos.botones.find((b) => b.titulo === "No acepto"), bSi = terminos.botones.find((b) => b.titulo === "Acepto");
    assert.strictEqual(terminos.botones[terminos.principal].titulo, "No acepto", "the path that ends is seen first");
    assert(/^Bifurcación 1/.test(c.pasos[ix(bNo.ir)].texto) && ix(bSi.ir) > ix(bNo.ir) && c.pasos[ix(bSi.ir) - 1].texto === "Acepto", "each button goes to the start of its own path");
    assert.strictEqual(c.pasos.filter((p) => p.tipo === "fin").length, 1); assert.strictEqual(c.pasos[c.pasos.length - 1].texto, "Fin: pedido confirmado");
    // el resultado se ve dentro del formulario: cada camino lo vuelve a mostrar con el suyo
    const forms = c.pasos.filter((p) => p.webview); assert.strictEqual(new Set(forms.map((p) => p.webview)).size, 3);
    assert(forms.some((p) => !g.webviews[p.webview].exito) && /Plan Premium/.test(JSON.stringify(g.webviews[forms[1].webview])));
    assert(!r.avisos.some((x) => /recorrido completo no muestra/.test(x)), "nothing left out");
    assert(c.puntos.some((x) => /^Bifurcación 1 · decide la persona en «Términos»\. Caminos: «No acepto» · «Acepto»$/.test(x)));
    assert.deepStrictEqual(r.recorridosUat.recorridos[0].uat, ["UAT-01.1", "UAT-01.2", "UAT-02.1"], "the complete journey shows both options of each button");
    const sinCadena = buildGuion(load("demo-pago-fixture.json")).guion; assert(!sinCadena.journeys.some((j) => j.id === "completo"), "no chain (continua_en): no complete journey");
  });
  t("recorridos: a path that ends in another flow continues there; what was seen is named, not repeated; what is missing is warned", () => {
    const s = sowRecorridos(); const f1 = s.agentes[0].pasos; f1.find((p) => p.id === "PF2").diagrama = "Ver Flujo F3";
    s.agentes.push({ id: "F3", nombre: "Flujo_3: Premium", entrada: "inbound", pasos: [
      { id: "A0", tipo: "usuario", mensaje: "Quiero el plan premium", siguiente: [{ a: "A1" }] },
      { id: "A1", tipo: "mensaje", etapa: "Llamada", mensaje: "¿A qué hora te llamamos?", siguiente: [{ a: "A2" }] },
      { id: "A2", tipo: "usuario", mensaje: "10:00", siguiente: [{ a: "A3" }] },
      { id: "A3", tipo: "decision", diagrama: "¿Es una hora de atención?", siguiente: [{ a: "A4", si: "sí" }, { a: "A5", si: "no" }] },
      { id: "A4", tipo: "mensaje", etapa: "Cita", mensaje: "Te llamamos a esa hora.", siguiente: [{ a: "AF" }] },
      { id: "A5", tipo: "mensaje", etapa: "Fuera de hora", mensaje: "A esa hora no atendemos.", botones: ["Otra hora", "Asesor"], siguiente: [{ a: "A1", si: "Otra hora" }, { a: "A6", si: "Asesor" }] },
      { id: "A6", tipo: "asesor", diagrama: "Pasa a un asesor", siguiente: [] }, { id: "AF", tipo: "fin", diagrama: "Fin", siguiente: [] }] },
    { id: "F4", nombre: "Flujo_4: Recordatorio", entrada: "outbound", pasos: [
      { id: "R1", tipo: "mensaje", etapa: "Recordatorio", mensaje: "Hoy te llamamos.", botones: ["Entendido"], siguiente: [{ a: "RF" }] }, { id: "RF", tipo: "fin", diagrama: "Fin", siguiente: [] }] });
    const sin = buildGuion(JSON.parse(JSON.stringify(s))); const aviso = sin.avisos.find((x) => /recorrido completo no muestra/.test(x)) || "";
    assert(/F4\.R1 \(Recordatorio\)/.test(aviso) && !/F3\./.test(aviso.replace(/F3\.A0 \([^)]*\)/, "")), aviso);
    s.demo = { completo: { persona: "el cliente", despues: { F3: "F4" } }, pasos: { P5: { decide: "el registro de la entidad" }, A2: { alternos: { no: "23:00" } } } };
    const x = buildGuion(s); const c = x.guion.journeys[0]; const m = marcas(c); assert(idsOk(c));
    assert.strictEqual(c.nombre, "F1 a F4 · Recorrido completo: Bienvenida y términos → Pedido");
    assert(m.some((y) => /^Bifurcación 2 · decide el registro de la entidad: /.test(y.t)) && m.some((y) => y.t === "Bifurcación 1 · decide el cliente. Camino «No acepto»"));
    assert(m.some((y) => /^Bifurcación 3\.1 · decide el sistema: ¿Es una hora de atención\? Camino «no»$/.test(y.t)), "a branch inside a branch is numbered 3.1");
    const h = c.pasos.filter((p) => p.tipo === "usuario").map((p) => p.texto); assert(h.indexOf("23:00") >= 0 && h.indexOf("23:00") < h.indexOf("10:00"), "each path writes its own text");
    assert(m.some((y) => /^Después, Flujo 4: Recordatorio\.$/.test(y.t)) && c.pasos.some((p) => p.tipo === "plantilla" && /Hoy te llamamos/.test(p.cuerpo)), "the flow that starts afterwards");
    assert(m.some((y) => /«Otra hora» vuelve a «Llamada»/.test(y.t)), "an option that goes back says where");
    assert.strictEqual(c.pasos.filter((p) => /¿A qué hora te llamamos/.test(p.texto || "")).length, 1, "nothing is repeated");
  });
  t("recorridos: every system alternate is listed; a cap set in the SOW warns with the names it leaves out", () => {
    const s = sowRecorridos(); const p = s.agentes[0].pasos; const d = p.find((x) => x.id === "P5");
    for (let i = 1; i <= 10; i++) { d.siguiente.push({ a: `E${i}`, si: `motivo ${i}` }); p.push({ id: `E${i}`, tipo: "mensaje", etapa: "Error", mensaje: `Aviso del motivo ${i}.`, siguiente: [{ a: "PF" }] }); }
    const libre = buildGuion(JSON.parse(JSON.stringify(s))); const alt = (x) => x.guion.journeys.filter((j) => /^f1_alt\d+$/.test(j.id)).length;
    assert(alt(libre) >= 11, `alternates: ${alt(libre)}`); for (let i = 1; i <= 10; i++) assert(libre.guion.journeys.some((j) => j.nombre.endsWith(`: motivo ${i}`)), `motivo ${i}`);
    assert(!libre.avisos.some((x) => /por el tope/.test(x)));
    s.demo = { max_alternos: 5 }; const corto = buildGuion(s); assert.strictEqual(alt(corto), 5);
    assert(corto.avisos.some((x) => /no salen en la lista por el tope .*: motivo 10»/.test(x)), "says which ones were left out");
  });
  t("recorridos: a decision the person takes with a button is its own journey, with that button as the auto-played option", () => {
    const j = J(/^F1 · Bienvenida y términos · No acepto$/); assert(j, g.journeys.map((x) => x.nombre).join(" | "));
    const b = j.pasos.find((p) => p.tipo === "botones" && /¿Aceptas/.test(p.cuerpo)); assert.strictEqual(b.botones[b.principal || 0].titulo, "No acepto");
    assert(j.pasos.some((p) => /Sin aceptar los términos/.test(p.texto || "")) && j.pasos[j.pasos.length - 1].texto === "Fin: no acepta");
    assert(J(/^F2 · Pedido · Hablar con un asesor$/), "button decision in the second flow");
    assert(g.journeys.every(idsOk), "every ir of every journey exists");
    assert(new Set(g.journeys.map((x) => x.id)).size === g.journeys.length, "unique ids");
  });
  t("recorridos: forms in webview show the SOW fields with example data over several screens; a failed form ends with a red ✕, never ✓", () => {
    const main = g.journeys.find((j) => j.id === "f1"); const cta = main.pasos.find((p) => p.tipo === "cta_url"); const w = g.webviews[cta.webview];
    assert(w.pantallas.length === 2 && /Paso 1 de 2/.test(JSON.stringify(w.pantallas[0])), "7 fields: two screens");
    const bloques = w.pantallas.flatMap((p) => p.bloques); const campos = bloques.filter((b) => b.tipo === "campo");
    assert(campos.length >= 5 && campos.every((b) => String(b.valor).trim()), "no empty values");
    assert(campos.some((b) => b.valor === "0912345678") && campos.some((b) => /☑/.test(b.valor)) && bloques.some((b) => b.tipo === "opciones" && b.titulo === "Plan"));
    assert(w.exito && /Tus datos/.test(w.exito.texto) && w.exito.titulo !== "Listo", "the confirmation names the form");
    const alt = J(/no coincide$/); const wv = alt.pasos.find((p) => p.webview).webview; const we = g.webviews[wv];
    assert(/_error_no_coincide$/.test(wv) && !we.exito, "failing path: no success screen");
    const ultima = we.pantallas[we.pantallas.length - 1].bloques.find((b) => b.tipo === "resultado"); assert(ultima && ultima.estado === "error" && /No coincide/.test(ultima.texto));
    assert(!g.webviews[main.pasos.find((p) => p.tipo === "cta_url").webview].pantallas.some((p) => p.bloques.some((b) => b.tipo === "resultado")), "the success path keeps its ✓");
    const prem = J(/plan premium$/); const wp = g.webviews[prem.pasos.find((p) => p.webview).webview];
    assert(wp.pantallas.flatMap((p) => p.bloques).some((b) => b.tipo === "campo" && b.etiqueta === "Plan" && /^Plan Premium/.test(b.valor)), "the form shows the plan this path depends on");
    const ext = fs.readFileSync(path.join(__dirname, "..", "..", "assets", "visuales", "kit-extension.js"), "utf8");
    assert(/case 'resultado'/.test(ext) && /x-res\.err/.test(ext), "kit-extension draws the result block");
  });
  t("resultado block: the kit engine draws it when it has it; the extension only for an older kit", () => {
    const ext = fs.readFileSync(path.join(__dirname, "..", "..", "assets", "visuales", "kit-extension.js"), "utf8");
    const correr = (motor) => { const vm = require("vm"); const ctx = { console, esc: (x) => String(x), tx: (x) => String(x), wvBlock: motor, document: { head: { appendChild() {} }, createElement: () => ({}) } }; ctx.window = ctx; vm.createContext(ctx); try { vm.runInContext(ext, ctx); } catch (e) { /* la parte del selector de modo necesita el DOM real */ } return ctx.wvBlock; };
    const b = { tipo: "resultado", estado: "error", titulo: "No se pudo completar", texto: "Motivo" };
    const conKit = correr((x) => (x.tipo === "resultado" ? "<div class=\"wv-res err\">MOTOR</div>" : ""));
    assert(/MOTOR/.test(conKit(b, 1, {}, "#000")), "uses the block of the kit engine");
    const kitViejo = correr(() => "");
    const html = kitViejo(b, 1, {}, "#000"); assert(/x-res err/.test(html) && /✕/.test(html) && !/✓/.test(html), "older kit: the extension draws the red ✕");
  });
  t("recorridos: journey names are complete, never cut", () => {
    assert(g.journeys.every((j) => !/…|\.\.\.$/.test(j.nombre)));
    assert(J(/^F1 · Bienvenida y términos · Los datos del documento coinciden con el registro del titular en el sistema de la entidad: no coincide$/), "full decision text and label");
  });
  t("recorridos: under each title, its flow, its stories and its UAT cases (only explicit links)", () => {
    const main = g.journeys.find((j) => j.id === "f1");
    assert(/Flujo del SOW: F1 · Bienvenida y términos · Historias: HU-01 · Casos UAT: UAT-01\.1\./.test(main.resumen), main.resumen);
    assert(main.puntos.some((p) => /^HU-01 · Aceptar los términos/.test(p)) && main.puntos.some((p) => /^UAT-01\.1: toca «Acepto»/.test(p)));
    assert(/Casos UAT: UAT-01\.2/.test(J(/No acepto$/).resumen) && /Casos UAT: UAT-01\.3/.test(J(/no coincide$/).resumen) && /Casos UAT: UAT-02\.1/.test(J(/Hablar con un asesor$/).resumen));
    assert(/Casos UAT: ninguno vinculado en el SOW/.test(g.journeys.find((j) => j.id === "f2").resumen), "no quote, no explicit link: no case");
    assert(/Flujo del SOW: F1 a F2/.test(g.journeys[0].resumen) && /UAT-01\.1/.test(g.journeys[0].resumen), "the complete journey shows the main-path cases");
    const pk = buildGuion(load("prekickoff-fixture.json")).guion; assert(pk.journeys.every((j) => /Flujo del SOW/.test(j.resumen) && !/Casos UAT/.test(j.resumen)), "without stories: only the flow");
  });
  t("recorridos: recorridos-uat.json has the version, the visible numbering, full names and only explicit links", () => {
    const rec = r.recorridosUat;
    assert.strictEqual(rec.sow_version, "1.2");
    assert.deepStrictEqual(rec.recorridos.map((x) => x.n), g.journeys.map((_, i) => String(i + 1).padStart(2, "0")));
    assert(rec.recorridos[0].id === "completo" && rec.recorridos.every((x, i) => x.nombre === g.journeys[i].nombre && Array.isArray(x.uat)));
    const por = Object.fromEntries(rec.recorridos.map((x) => [x.id, x.uat]));
    assert.deepStrictEqual(por.f1, ["UAT-01.1"]); assert.deepStrictEqual(por.f2, []); assert.deepStrictEqual(por.completo, ["UAT-01.1", "UAT-01.2", "UAT-02.1"], "both options of each button are in the complete journey");
    assert(!JSON.stringify(rec).includes("UAT-02.2"), "a case with no explicit relation is not linked");
    assert.deepStrictEqual(rec.sin_recorrido, { "UAT-03.": "Se prueba fuera del chat (reportes)" });
    assert.deepStrictEqual(buildGuion(load("demo-pago-fixture.json")).recorridosUat.sin_recorrido, {}, "sin_recorrido only with data from the SOW");
    const sm = sowRecorridos(); delete sm.agentes[0].modo_experiencia; delete sm.agentes[0].pasos[3].herramienta;   // sin modo definido: un recorrido por modo y selector
    const m = buildGuion(sm); assert(m.guion.modos, "three modes"); const visibles = m.guion.journeys.filter((j) => !j.modo || j.modo === m.guion.modos.inicial);
    assert.deepStrictEqual(m.recorridosUat.recorridos.map((x) => x.id), visibles.map((j) => j.id), "with modes: the journeys of the initial mode");
  });
}
t("kit lookup: finds the kit from the plugin or the skill library cache and never throws", () => {
  const f = K.findKit(); assert(f === null || fs.existsSync(path.join(f, "build.py")));
  const c = K.kitFromSkillCache(); assert(c === null || fs.existsSync(path.join(c, "build.py")));
  const old = process.env.SKILLBOX_MJS; process.env.SKILLBOX_MJS = path.join(os.tmpdir(), "no-existe.mjs");
  assert.doesNotThrow(() => K.kitFromLibrary()); if (old === undefined) delete process.env.SKILLBOX_MJS; else process.env.SKILLBOX_MJS = old;
});
// ---- Narración para la copia con voz (sow_a_narracion.js): borrador desde el SOW, negocio sin lo técnico
{
  const NR = require("../sow_a_narracion");
  const sow = load("demo-pago-fixture.json");
  const { guion } = buildGuion(sow);
  const { N } = NR.borrador(sow, guion);
  const textos = (capa) => Object.values(N.journeys).flatMap((j) => Object.values(j[capa] || {}));
  t("voice draft: marked as draft, guided tour = first journey, every journey present", () => {
    assert.strictEqual(N._borrador, true);
    assert.strictEqual(N.guiado.journey, guion.journeys[0].id);
    assert.deepStrictEqual(Object.keys(N.journeys), guion.journeys.map((j) => j.id));
    guion.journeys.forEach((j) => assert.strictEqual(N.journeys[j.id].pasos_total, j.pasos.length));
  });
  t("voice draft: the business narration never carries the technical part of the panel notes", () => {
    const neg = textos("pasos").join(" ");
    assert(!/Componente Jelou|Detrás de escena|INT-\d|WS#|\(/.test(neg), neg.slice(0, 300));
    assert(/Aquí se decide: ¿Se pudo leer el código QR\? En este recorrido: sí\./.test(neg));
  });
  t("voice draft: every step with a panel note has its business key (the voice never falls back to the mixed note)", () => {
    guion.journeys.forEach((j) => j.pasos.forEach((p, i) => { if (p.nota) assert(N.journeys[j.id].pasos["s" + i] != null, `${j.id} s${i}`); }));
  });
  t("voice draft: technical narration names the integration once in full, says what is not tested, then only by name", () => {
    const todo = Object.values(N.journeys[guion.journeys[0].id].tecnico).join(" ");
    assert(/Se conecta con API consulta y validación de ticket/.test(todo) && /no está probada/.test(todo) && /respuesta es simulada/.test(todo));
    assert.strictEqual((todo.match(/Se conecta con Pasarela de pagos Datafast/g) || []).length, 1);
    const { separar } = NR.narrador(sow), vistas = new Set(), nota = "Etapa: Pago. Integración INT-4: Pasarela de pagos Datafast.";
    assert(/Se conecta con/.test(separar(nota, vistas).tecnico) && separar(nota, vistas).tecnico === "Otra vez Pasarela de pagos Datafast.");
  });
  t("voice draft: an authentication value that looks like a key is never narrated; internal alerts never enter", () => {
    const s2 = JSON.parse(JSON.stringify(sow));
    // armado en partes: el valor de prueba no debe parecer una clave real en el repo (push protection)
    s2.integraciones[0].autenticacion = "Bearer " + ["sk", "live", "abcdefghijklmnopqrstuvwxyz0123"].join("_");
    s2.alertas_internas = ["ALERTA INTERNA: no mostrar"];
    const out = JSON.stringify(NR.borrador(s2, buildGuion(s2).guion).N);
    assert(!/sk_live_|ALERTA INTERNA/.test(out));
  });
}
if (K.findKit()) {
  t("teaching a resource with screenshots: aprender_recurso -> the webview shows those screenshots", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aprender-")); const caps = path.join(dir, "caps"); fs.mkdirSync(caps);
    const A = require("../lib/demo-assets");
    ["pantalla", "factura"].forEach((k, i) => fs.writeFileSync(path.join(caps, `p${i + 1}.png`), Buffer.from(A.imagenSintetica(k, {}).split(",")[1], "base64")));
    const env = { ...process.env, JELOU_SOW_VISUALES: path.join(dir, "user") };
    const a = spawnSync("node", [path.join(__dirname, "..", "aprender_recurso.js"), "--id", "garantias", "--nombre", "Garantías", "--aplica-a", "tercero,webview", "--senales", "garant", "--proveedor", "garantias-ejemplo", "--proveedor-nombre", "Garantías Ejemplo", "--capturas", caps, "--botones", "Siguiente,Registrar"], { encoding: "utf8", env });
    assert.strictEqual(a.status, 0, a.stdout + a.stderr);
    const out = path.join(dir, "sim.html");
    const r = spawnSync("node", [path.join(__dirname, "..", "sow_a_demo.js"), path.join(__dirname, "demo-recursos-fixture.json"), out], { encoding: "utf8", env });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const g = JSON.parse(fs.readFileSync(out.replace(/\.html$/, ".guion.json"), "utf8"));
    const w = Object.values(g.webviews).find((x) => x.titulo === "Garantías Ejemplo");
    assert(w && w.pantallas.length === 2 && w.pantallas.every((p) => p.bloques[0].tipo === "captura" && /^data:image\/png/.test(p.bloques[0].src)) && w.pantallas[1].boton === "Registrar");
    assert(!/pantalla genérica de respaldo/.test(r.stdout));
  });

  t("real build with the installed kit (Meta validator included)", () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "demo-test-")), "sim.html");
    const r = spawnSync("node", [path.join(__dirname, "..", "sow_a_demo.js"), path.join(__dirname, "demo-pago-fixture.json"), out], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert(fs.statSync(out).size > 100000);
  });
  t("real build of the journeys fixture: validated, with the result block and <base>-recorridos-uat.json next to the HTML", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-rec-")); const sowF = path.join(dir, "sow.json"); fs.writeFileSync(sowF, JSON.stringify(sowRecorridos()));
    const out = path.join(dir, "SOW-cliente-x-v1.2-simulador.html");
    const r = spawnSync("node", [path.join(__dirname, "..", "sow_a_demo.js"), sowF, out], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const recF = path.join(dir, "SOW-cliente-x-v1.2-recorridos-uat.json"); assert(fs.existsSync(recF), "recorridos-uat.json next to the HTML");
    const rec = JSON.parse(fs.readFileSync(recF, "utf8")); const html = fs.readFileSync(out, "utf8");
    assert(rec.recorridos[0].id === "completo" && rec.recorridos.every((x) => html.includes(JSON.stringify(x.nombre).slice(1, -1)) || html.includes(x.nombre)), "the names are the ones in the HTML");
    assert(/case 'resultado'/.test(html) && /con casos UAT vinculados/.test(r.stdout));
  });
  const kitVoz = path.join(K.findKit(), "voz", "agregar_voz.js");
  if (fs.existsSync(kitVoz)) t("voice copy: simulator -> draft narration -> <base>-simulador-voz.html; the simulator is not touched and the narration is not overwritten", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-voz-")); const out = path.join(dir, "SOW-x-v1.0-simulador.html");
    const r = spawnSync("node", [path.join(__dirname, "..", "sow_a_demo.js"), path.join(__dirname, "demo-pago-fixture.json"), out], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const antes = fs.readFileSync(out, "utf8"); const narr = path.join(dir, "SOW-x-v1.0-narracion.json"); const voz = path.join(dir, "SOW-x-v1.0-simulador-voz.html");
    const d = spawnSync("node", [path.join(__dirname, "..", "sow_a_narracion.js"), path.join(__dirname, "demo-pago-fixture.json"), out, narr], { encoding: "utf8" });
    assert.strictEqual(d.status, 0, d.stdout + d.stderr);
    const v = spawnSync("node", [kitVoz, out, narr, voz], { encoding: "utf8" });
    assert.strictEqual(v.status, 0, v.stdout + v.stderr); assert(/0 errores/.test(v.stdout));
    assert(fs.readFileSync(voz, "utf8").includes("window.NARRACION") && fs.readFileSync(out, "utf8") === antes);
    const otra = spawnSync("node", [path.join(__dirname, "..", "sow_a_narracion.js"), path.join(__dirname, "demo-pago-fixture.json"), out, narr], { encoding: "utf8" });
    assert.notStrictEqual(otra.status, 0, "an existing narration is never overwritten without --forzar");
  });
  else console.log("skip voice copy: the jelou-demo-whatsapp kit in use has no voz/agregar_voz.js");
} else console.log("skip real build: plugin jelou-demos-whatsapp not installed");
console.log(`\n${n} demo tests passed` + (failed ? `, ${failed} FAILED` : ""));
process.exit(failed ? 1 : 0);
