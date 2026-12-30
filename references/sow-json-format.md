# `sow.json` format (v2)

`sow.json` is the single source of truth. The Word file, the diagrams and the HTML bot simulator are all generated from it, so they can never disagree. A complete example is in `assets/example-sow.json`.

The **keys are Spanish** (they mirror the sections of the Spanish SOW) and **all values are Spanish text**. A value that is not yet known is written exactly `"POR COMPLETAR"` (people, dates, names) or `"POR DEFINIR"` (decisions, figures). Both render in **red** in the Word file and count as pending in the linter.

## Top level

```jsonc
{
  "meta": {
    "proyecto": "Optimización y orquestación de agentes de WhatsApp",
    "cliente": "Nombre del cliente",
    "proveedor": "Jelou",
    "pais": "Ecuador",
    "tipo": "nuevo",              // nuevo | upgrade | mejora
    "codigo": "EC-01-000-01",     // optional: account code in ClickUp
    "version": "1.0",             // 1.0 initial; 1.1, 1.2 corrections; 2.0, 3.0 new baselines (max 3). Never 0.x
    "estado": "en_revision",      // en_revision | aprobado: approval is a status, not a number
    "fecha": "2026-10-05",
    "autor": "Nombre Jelou",      // "Preparado por"
    "prioridad": "Fase 1: … · Fase 2: …",   // optional
    "equipo_confirmado": false,   // true only after the user confirmed the team (names from Diio/ClickUp are proposals)
    "excepcion_plazo": "",         // only if the project must exceed 15 business days (see rules)
    "fase": "prekickoff",         // optional: "prekickoff" = partial sow.json for the pre-kickoff deck + faltantes (see references/prekickoff.md); absent = full SOW
    "tope_horas": 72,             // optional: cap of the TOTAL effort in hours, management included (default 72)
    "excepcion_horas": "",        // only if the effort must exceed the cap: reason and who approved
    "clausula_uat_revisada_legal": false   // true once Legal approves the UAT clause wording (the linter warns until then)
  },
  "brief": ["párrafo 1", "párrafo 2"],
  "principios_diseno": [ { "titulo": "Un toque, no teclear", "texto": "…" } ],   // optional
  "objetivos": {
    "general": "texto",
    "especificos": ["medible 1", "medible 2"],
    "por_agente": [ { "agente": "R1", "objetivos": ["…"] } ]                      // optional
  },
  "equipo": [ { "rol": "PM", "nombre": "…", "organizacion": "Jelou", "cargo": "Project Manager", "responsabilidad": "…", "correo": "…" } ],
  "seguimiento": "Reunión semanal los jueves 09h30 por Teams…",                   // optional
  "alcance": { … },        // see below
  "parametros": { … },     // operating parameters, key → value
  "agentes": [ { … } ],    // conversation graphs, see below
  "diagrama_general": { "titulo": "Orquestación E2E", "pasos": [ … ] },            // optional, same node shape
  "reglas": [ … ], "solucion": { … }, "escalamiento": [ … ], "datos": [ … ],
  "integraciones": [ … ], "mapeo_datos": [ … ], "validaciones": [ … ],
  "historias": [ … ], "pruebas": [ … ],
  "esfuerzo": { … },       // hours with AI, see below
  "dependencias_cliente": [ … ], "cronograma": { … },
  "responsabilidades": { "jelou": ["…"], "cliente": ["…"] },
  "revision_seguridad": [ { "aspecto": "…", "revisado": "Sí", "mitigacion": "…" } ],
  "riesgos": [ … ], "cambios": [ … ], "versiones": [ … ],
  "preguntas_abiertas": [ { "id": "Q-1", "pregunta": "…", "bloquea": true, "responsable": "UANATACA EC" } ],   // extra fields below
  "ampliaciones_solicitadas": [ … ],        // scope lock, see "Scope lock"
  "cambios_respecto_preventa": [ … ],       // later statements that contradict presales assumptions (questions, not decisions)
  "alertas_internas": [ "…" ],              // internal-only notes (they appear only in the internal faltantes document)
  "entrada_comercial": {                    // OPTIONAL: Comercial's offer + the Diio of Comercial's meeting (internal faltantes only; never prices)
    "oferta": { "documento": "Oferta_Cliente.pdf", "fecha": "2026-10-23", "partner": "…", "no_incluye": [ { "texto": "Agentes de IA", "terminos": ["agente de ia"] } ], "plazo_insumos_dias": 15 },
    "diio_comercial": { "titulo": "Handoff - Alineación", "fecha": "2026-11-18", "otras_cuentas": ["…"] },
    "oportunidades": [ { "descripcion": "Catálogo en Shop más adelante", "origen": "Diio de Comercial 18/11" } ]   // upselling ideas, never scope
  },
  "prekickoff": { … },                      // deck-specific content, see references/prekickoff.md
  "firmas": { "jelou": { "nombre": "…", "cargo": "…" }, "cliente": { "nombre": "POR COMPLETAR", "cargo": "POR COMPLETAR" } }
}
```

### Visual hints per step (optional, for the simulator)
`recurso`: id of a visual resource of the catalog (`"pago"`, `"firma-electronica"`, `"biometria"`, `"captura-documento"`, `"ecommerce"`, `"foto-usuario"`, `"documento-pdf"`, `"ubicacion"`…) or `{ recurso, proveedor, params }`; also valid on an `integraciones[]` entry (`recurso` or `visual`). `adjunto`: `{ tipo: "imagen"|"documento"|"audio"|"ubicacion"|"video", qr: true, generar, titulo, nombre, caption, duracion, direccion }` (what the person sends, or what the bot sends in a message without buttons). All are inferred when absent from the step and integration text (see `references/simulador-visual.md` §1); declare them when the inference would miss.

### Simulator options (`demo`, optional)
**Experience mode:** `agentes[].modo_experiencia` or `demo.modo` = `"conversacional"` | `"mixto"` | `"webview"` | `"auto"` (default `auto`: three modes with a selector). `demo.observaciones_cliente` (text or list; also `meta.observaciones_cliente`) carries what the client said in the meeting («100 % conversacional», «sin webview», «quiero Flows»): it decides the mode in phase 2 and takes precedence over `demo.modo`. See `references/simulador-visual.md` §1e.
Only for the WhatsApp simulator (`sow_a_demo.js`); everything else is derived from `agentes[].pasos`, `integraciones`, `reglas` and `meta`. `demo.marca` ({ nombre, color, iniciales, logo }), `demo.usuario` ({ nombre, telefono }: fictitious person), `demo.canal` (override of the channel; otherwise `agentes[].canal`, then `alcance.fases[].canal`, then the text: "Instagram", "Messenger", "Widget web", "X", "Teams", "Slack"; several allowed: "WhatsApp, Instagram"), `demo.variables` (`{ "clave": "valor" }` for `{{clave}}` placeholders), `demo.campos_probables` (probable fields for forms the SOW does not detail), `demo.pasos` (`{ "<idPaso>": { recurso, adjunto, ocultar, mensaje, decide, alternos } }`: per-step enrichment that survives rebuilds; `decide` and `alternos` are for the complete journey), `demo.completo` ({ persona, despues }: the complete journey, see `references/simulador-visual.md` §1f), `demo.pago` ({ proveedor, experiencia: "webview"|"nativa", monto, concepto, medios }), `demo.monto`, `demo.concepto`, `demo.productos` (catalog items), `demo.documento`, `demo.recursos[]` (visual resources only for this client: same schema as `assets/visuales/recursos.json`, merged by `id`), `demo.imagenes_dir`, `demo.datos` ({ "regex de la pista": "valor" }: probable values for `POR DEFINIR (pista)`), `demo.reemplazos` (generic fallback). Missing data becomes a probable value (amount, concept, delivery medium…), never the word «pendiente»; use fictitious data only.

### Open questions (`preguntas_abiertas`)
`{ id, pregunta, bloquea, responsable, audiencia, ambito, tipo, etapa, tema, integracion, ampliacion }`. `audiencia`: `cliente` (default; goes to the client SOW table, the client faltantes and the deck validation slides), `interna` (Jelou only: capability checks, presales doubts) or `comercial` (additions for Comercial). `tipo`: `negocio` | `tecnica` | `equipo` | `capacidad` | `preventa` | `adicional` | `cambio_preventa` (`equipo` never counts toward the pre-kickoff threshold). `etapa` and `tema` place a client question on the validation slides (one slide per stage, one card per `tema`). `ampliacion` links the single question of an addition to its `AMP-n`.

**`ambito`: `negocio` | `tecnico`** (client questions). The first meeting with the client is often WITHOUT their technical expert, so the questions are split:
- `negocio`: how the flow behaves, rules, texts, contents, operation, who decides. They go to the deck (validation slides), `faltantes-cliente.docx` and the SOW table "Pendientes de negocio".
- `tecnico`: APIs, endpoints, credentials, environments (QA/staging), network (VPN, IPs), authentication, limits, formats, security. They NEVER appear as questions in the deck: the deck's «Lo que necesitamos de tu equipo técnico» slide lists only requests (dependencies tied to integrations, missing documentation / QA environment, who the technical contact is) and the count. The questions go to `faltantes-tecnico.docx` (for the client's TI team, sent after the meeting, grouped by `integracion` — id `INT-n`, or an `INT-n` / `WS#n` / integration name in the text) and to the SOW table "Pendientes técnicos (equipo de TI del cliente)".
- Without `ambito`, `tipo: "tecnica"` / `"negocio"` decides; without both, the skill deduces it by keywords and the linter warns (`AMBITO`) so you confirm it. **Write one question per ámbito**: «¿Se permite reagendar desde el chat? ¿Qué endpoints existen?» becomes two questions (the linter warns `AMBITO` when a business question carries a technical half). Ask the behaviour, not the mechanism, in the business one: «¿Se permite reagendar?» (negocio) vs «¿Qué endpoint reagenda?» (tecnico).

### Team (`equipo`)
Ask "¿Tienes la información del equipo de trabajo?" before filling it, even if the sources name people (offer them as proposals); `meta.equipo_confirmado: true` records that the user confirmed. One row per role the project needs: AM, PM, implementer/bot builder, client functional reference, client technical contact (for integrations) and any partner. **If the user does not have the data, keep the row with `"POR COMPLETAR"` in the unknown fields** (they render in red). Never invent names.

### Scope (`alcance`)
```jsonc
"alcance": {
  "fases": [ { "fase": "Fase 1 (prioridad)", "requerimiento": "R1 · Agente …", "publico": "…", "canal": "WhatsApp …" } ],
  "incluido_admin":   [ { "id": "F-A1", "texto": "…" } ],
  "incluido_usuario": [ { "id": "F-U1", "texto": "…", "agente": "R1" } ],     // agente is optional, groups the list
  "fuera_de_alcance": [ { "id": "OOS-1", "texto": "…", "terminos": ["palabra clave"] } ],
  "supuestos": ["…"]
}
```

### Agents and the conversation graph (`agentes`)
Each agent is a graph of `pasos` (nodes). **The same graph produces the table "etapa / texto propuesto", the diagram and the interactive simulator**, which guarantees they match.

```jsonc
"agentes": [
  {
    "id": "R1", "nombre": "Agente Firma La Favorita", "fase": "Fase 1", "canal": "WhatsApp La Favorita",
    "persona": { "nombre": "Emi", "tono": "cálido y cercano", "apelativo": "socio" },
    "titulo_diagrama": "Agente Firma La Favorita (fase 1): flujo E2E",
    "pasos": [
      {
        "id": "P1",
        "tipo": "usuario",               // usuario | mensaje | router | formulario | api | decision | asesor | tercero | fin   (webview = alias of formulario)
        "etapa": "Entrada",              // short label for the stage table
        "diagrama": "El cliente escanea el QR o escribe al WhatsApp",   // text inside the diagram box (≤ 110 chars)
        "mensaje": "¡Hola! Soy …",       // exact proposed bot text (tipo mensaje) or what the user types (tipo usuario)
        "botones": ["Activar mi firma", "Estado", "Hablar con asesor"], // ≤ 3, each ≤ 20 chars
        "lista": ["Reenviar email", "Cancelar solicitud"],              // ≤ 10 rows, each ≤ 24 chars
        "herramienta": "por_definir",    // formulario only: flows | webview | por_definir (default). Legend: "Formulario (WhatsApp Flow / WebView)"
        "formulario": { "titulo": "Activa tu firma", "boton": "Enviar",
                     "campos": [ { "etiqueta": "Cédula", "tipo": "texto", "obligatorio": true, "ejemplo": "1234567890" },
                                 { "etiqueta": "Motivo", "tipo": "selector", "opciones": ["Nuevo", "Renovación"], "ejemplo": "Nuevo" } ] },   // tipo: texto | correo | selector | archivo | casilla | numero | fecha | telefono; opciones and ejemplo feed the simulator
        "grupo": "Verificación de identidad",   // optional: name of the business stage this step opens (alias: fase); used to split long diagrams
        "recibe": ["Datos capturados"],  // asesor only: what the advisor receives (shown under the handoff figure)
        "integracion": "INT-1",          // required when tipo is api
        "reglas": ["RN-01"],
        "siguiente": [ { "a": "P2" }, { "a": "P9", "si": "no válido" } ]    // edges; "si" is the label (button text, "sí"/"no", condition)
      }
    ]
  }
]
```
Node types and their meaning: `usuario` (what the user does or types), `mensaje` (bot message), `router` (intent orchestration), `formulario` (form inside WhatsApp: WhatsApp Flow or WebView, `herramienta` says which; `webview` is a backward-compatible alias), `api` (call to a system), `decision` (branch, ≥ 2 labeled edges), `asesor` (human handoff), `tercero` (process on the client side, drawn dashed), `fin`.

#### End-to-end diagram for the client (`resumen_cliente`)
Besides the per-stage figures, the engine always draws **FE "Diagrama end-to-end"**, first in the Word's conversation map: at most ~8 boxes, business milestones, no OTP/API/webhook words, entry points (inbound/outbound) and main exits. Write it in `agentes[].resumen_cliente`: a list of `{ "id": "E1", "texto": "El cliente escribe por WhatsApp", "tipo": "usuario|hito|asesor|fin", "salidas": [{ "a": "E4", "si": "aprobado" }] }` (a plain string is a milestone; without `salidas` each milestone follows the previous one; `salidas.a` may point to a milestone of another agent). `agentes[].entrada`: `inbound` | `outbound`; `agentes[].continua_en`: id of the agent it flows into. Without `resumen_cliente` it is built automatically from `grupo`/`etapa` names (the linter asks for `resumen_cliente`). The same figure is the end-to-end slide of the pre-kickoff deck.

#### Diagrams of long flows
Up to 18 steps an agent is one figure (`F<n>.1`). Above that the engine builds: `F<n>.1` overview (one box per stage), `F<n>.2…` one detail per stage (at most 12 nodes counting link and terminal nodes) and a last **handoff común** figure. Stages come from `pasos[].grupo` (or `fase`), else `pasos[].etapa`; steps without a label inherit from the previous step on the main path; fine-grained etapas are merged automatically (the linter suggests `grupo`). Exits to an advisor or to the shared end become a local terminal ("Derivar a asesor (ver diagrama de handoff)" / "Fin"); looping retries stay as short loops. `agente.dividir_diagrama: false` keeps one figure. A user-defined `diagrama_general` is figure `FG`. Generated files: `diagramas/F1.1.png|svg`… and `figuras.json`.

### Business rules, solution, escalation, data
As in v1: `reglas` (with `parametros`, `si_no_cumple`, `fuente`), `solucion.componentes` (each with `ejecucion`: determinista | conversacional | mixto), `escalamiento` (`modo`: automatico | ofrecido), `datos` (entity, fields, retention).

### Integrations (`integraciones`)
```jsonc
{ "id": "INT-1", "nombre": "API UANATACA WhatsApp (api_wa_ua v1)", "sistema": "…", "proposito": "…",
  "endpoints": "https://… (POST, JSON, Bearer): validarCodigoDST · consultarEstadosCP · …",   // optional
  "uso": "Fase 1: consulta de estados. Fase 2: seis gestiones.",                                // optional
  "operaciones": [ { "tipo": "lectura|escritura", "descripcion": "…" } ],
  "conexion": "directa|api_cliente|middleware_jelou|middleware_cliente", "quien_hospeda": "…",
  "autenticacion": "…", "documentacion": "si|no|pendiente", "ambiente_pruebas": "si|no|pendiente",
  "estado_actual": "validarCodigoDST integrado; el resto por conectar",                         // optional
  "condicion": "La API no se modifica",                                                         // optional
  "responsable_cliente": "UANATACA EC · TI", "disponibilidad": "…", "restricciones_red": "…" }
```

### Data map and validations
```jsonc
"mapeo_datos": [ { "agente": "R1", "campos": [ { "campo": "cedula", "aplica": "Activar, Estado", "descripcion": "10 dígitos", "obligatorio": "Sí" } ] } ],
"validaciones": [ { "campo": "Cédula", "validacion": "10 dígitos, módulo 10", "mensaje": "Revisa la cédula: debe tener 10 dígitos válidos.", "aplica": "R1, R2" } ]
```

### Stories (`historias`) and tests (`pruebas`)
`historias[]`: `{ "id": "HU-LF-01", "agente": "R1", "titulo": "Bienvenida con botones", "perfil": "…", "quiero": "…", "para": "…", "reglas": ["RN-01"], "criterios": [ { "dado": "…", "cuando": "…", "entonces": "…" } ] }`. `pruebas[]` as in v1.

Optional, only for the link between the simulator and the UAT plan (`<base>-recorridos-uat.json`, read by `plan_uat.py --recorridos`; see references/simulador-visual.md §1f). The UAT id of a criterion is `UAT-<position of the story, 2 digits>.<criterion index>`.
- `criterios[].recorrido`: the simulator journey where the criterion is seen, when the quote rule does not find it. `"principal"` (the main journey of the story's flow), `"completo"` (the «Recorrido completo») or `"[Flujo.]Paso:etiqueta"`: the step of the decision and the exit or button label as written in `siguiente[].si` or in the button (`"P5:no coincide"`, `"F2.P1:Hablar con un asesor"`). Without it, a criterion is linked only when its «dado» or «cuando» quotes a button the person taps («toca «No acepto»») that exists in exactly one step of the story's flow.
- `criterios[].sin_recorrido` / `historias[].sin_recorrido`: why that case (or every case of the story) has no journey in the simulator, e.g. «Se prueba fuera del chat (reportes)». Goes to `sin_recorrido` of the file; plan_uat stops warning about it.

### Scope lock (`alcance.base`, `ampliaciones_solicitadas`, `cambios_respecto_preventa`)
Normally the client does NOT ask for extras, and the scope must not change from the presales SOW unless Comercial approves the addition and it is charged.
```jsonc
"alcance": { "base": { "fuente": "SOW de preventa v1.0", "fecha": "2026-08-17", "congelado": true, "ids": ["F-U1", "F-U2", "F-A1"] }, … }
"ampliaciones_solicitadas": [ { "id": "AMP-1", "descripcion": "Firma electrónica del pagaré", "origen": "Reunión 2026-10-08", "estado": "por_decidir",
   "cobro_adicional": null, "terminos": ["firma electrónica"], "alcance_ids": [], "nota": "" } ]   // estado: por_decidir | aprobada_comercial | rechazada
"cambios_respecto_preventa": [ { "id": "CP-1", "tema": "Verificación de identidad", "preventa": "…", "diio": "…", "origen": "…", "pregunta": "Q-CP-1" } ]
```
- `alcance.base.ids` freezes the features of the presales SOW. A feature in `incluido_*` that is not in the base is a lint ERROR unless an `aprobada_comercial` addition lists it in `alcance_ids`.
- `por_decidir` / `rechazada`: NOT in scope. Their `terminos` are searched in flows, stories, rules, solution and effort (ERROR if found). The Word lists them under "Sujeto a evaluación comercial". Each `por_decidir` has exactly ONE open question (`ampliacion`, `responsable: "Comercial"`, `audiencia: "comercial"`, text "¿Se debe tomar en cuenta este adicional? (requiere aprobación de Comercial y cobro adicional)").
- `aprobada_comercial`: needs `cobro_adicional` and a `cambios` row (`ampliacion: "AMP-n"`) that states the approval; only then may it enter `incluido_*`, flows and effort.
- `cambios_respecto_preventa`: what a later meeting said that contradicts a presales assumption (for example who does the biometrics). It is a question to confirm (`pregunta`: a `Q-…` id), never a decision.

### Effort with AI (`esfuerzo`)
```jsonc
"esfuerzo": {
  "personas": 1, "horas_dia": 6,                 // productive hours per person per day
  "items": [ { "entregable": "Workflow del agente R1", "tipo": "workflow_medio", "cantidad": 1, "agente": "F1", "nota": "…" } ],   // agente (optional): id of the flow, lets the planner split the construction by flow
  "gestion_pct": 15,                             // management overhead (10–20 %, default 15), included in the cap
  "paralelismo": { "carriles": 3, "reduccion_pct": 20, "horas_antes_max": 30, "horas_despues_max": 24, "nota": "…" }   // written by scripts/planificar_cronograma.js --aplicar; optional override: {"carriles": 1} or {"activo": false}
}
```
**Parallel lanes.** The skill decides them (at most 3; the linter errors above 3) from `items` with `lib/planificar.js`: units by flow (`items[].agente`) and by type of work, packed with LPT. Parallel work reduces hours AND days: **-10 % of the construction hours per extra lane, at most -20 %** (estimate to calibrate; management, tests, UAT, training and activation are not reduced). `computeEffort` already returns the reduced hours (`rows[].min/max`; `minBase/maxBase` keep the sequential ones) and `paralelismo` with the lanes. The construction milestone carries one task per lane: `cronograma.hitos[].tareas[] = { tarea, responsable, dias, carril: "C1"|"C2"|"C3", id?, depende_de? }` and its `dias_habiles` is the critical path (longest lane); the next milestone waits for all lanes.
The **maximum total (management included) must be at most `meta.tope_horas` (default 72 h)** or the linter errors unless `meta.excepcion_horas` explains it. Include `pruebas_qa` (internal tests) and `uat_acompanamiento` (UAT support). `tipo` must be a key of the rate table (the Word prints the Spanish `etiqueta` of each type, defined in `scripts/lib/effort-rates.json`; `formulario` covers a form whose tool is not decided) in `references/effort-model.md` (hours are ranges for AI-assisted work with human review). The generator prints the table and totals **only when `meta.estado` is `aprobado`**; before approval the numbers stay in `sow.json` (they still feed the 72 h cap check) but the Word omits the effort table. The schedule must be consistent with them.

### Client dependencies (`dependencias_cliente`)
`{ "item": "…", "responsable": "…", "fecha_limite": "2026-10-16", "hito": "Construcción del agente", "integracion": "INT-1", "tipo": "uat" }`. The dependency with `tipo: "uat"` carries the UAT time rule: its `fecha_limite` is the end of the UAT milestone (the linter checks both dates match; the clause is a draft pending Legal review). `fecha_limite` is required (a dependency without a date is a blocking lint item). `integracion` (id or list) or an INT-n / WS#n mention in `item` (ranges such as "WS#4 a WS#7" count) links it to an integration; `hito` (id or name) says which milestone needs it. Without `fecha_limite` the linter prints a *proposed* date (last business day before that milestone starts, from `cronograma.inicio`): a suggestion for the user, never written into the SOW.

### Schedule (`cronograma`)
```jsonc
"cronograma": { "inicio": "2026-10-12", "festivos": ["2026-11-02"],
  "hitos": [ { "id": "H0", "fase": "0", "nombre": "Planificación y definiciones", "descripcion": "…", "dias_habiles": 2, "entregable": "SOW firmado" } ] }
```
**Internal tests and client tests (UAT) are explicit milestones** (`"tipo": "pruebas_internas"` and `"tipo": "uat"`, or the names "Pruebas internas" / "UAT del cliente"): the linter errors when either is missing. A hito may carry `responsable` (default: `Cliente` for the UAT, `Jelou` otherwise; used by the Gantt and the deck). **The whole project must not exceed 15 business days (critical path: parallel lanes count once, as the longest lane).** The linter raises an error above 15 unless `meta.excepcion_plazo` explains why (then it is a warning). Dates are computed by the generator, never typed. **Before approval leave `cronograma.inicio` and `festivos` out: the Word shows one table of milestones (phase, deliverable, description) without days or dates; on approval set `cronograma.inicio` and regenerate to get the dated schedule, the Gantt and the proposal.**

### Changes (`cambios`)
For SOWs that evolve: `{ "id": "CC-01", "fecha": "2026-05-12", "area": "Épica 2", "descripcion": "…", "evidencia": "Sesión 12/05", "impacto": "Incorporado v2.0" }`.

### Deviations from an existing bot (`desviaciones`, optional)
Only when the user asks to compare the SOW with a bot already built (read-only: `jelou context`, `jelou graph`; never push or publish). One row per difference: `{ "id": "DV-01", "area": "OTP", "sow": "3 intentos", "bot": "5 intentos", "decision": "Ajustar el bot | Corregir el SOW | POR DEFINIR" }`. The Word file adds a section "Comparación con el bot existente". Never copy credentials found in the bot.

### Versioning
The template convention: **1.0 is the initial version**; corrections during review are 1.1, 1.2; a new baseline is 2.0, 3.0 (at most 3 version controls). Approval is `meta.estado: "aprobado"`, set only when the client approves and no blocking question or pending value remains. A verbal "1.0.1" is 1.1. `versiones` gets one row per version (`fecha`, `version`, `descripcion`, `autor`) and its last row matches `meta.version`. The Word marks the document "en revisión" until `meta.estado` is `aprobado`.

### Pre-kickoff section (`prekickoff`) and related fields
See `references/prekickoff.md`. `alcance.supuestos` entries may be strings (an unconfirmed presales assumption) or `{ "texto", "pregunta", "confirmado_cliente": true|false }`; `integraciones[]` may carry `expone` and `consume` (who exposes and who consumes it) for the integrations slide. Deck format `kickoff` (default): `alcance.supuestos[].tema` groups the assumptions into rows; `riesgos[]` may carry `titulo` (short band title) and `nivel` (`alto | medio | bajo`; fallback `impacto`, then `probabilidad`); `prekickoff.formato` (`kickoff` | `completo`), `prekickoff.contexto.brief / objetivos / roles` (arrays for the context slide), `portada_cliente`, `portada_etiqueta`, `subtitulo_corto`, `cronograma_titulo`, `cronograma_nota`, `contenido`.

`prekickoff.como_trabajamos` (optional) overrides the **roadmap slide that always opens the deck as slide 2**: `{ "titulo": "Roadmap", "fases": [ { "titulo": "Onboarding", "items": ["…"] }, … exactly 4 phases … ] }`. Without it the default four phases are used (Onboarding, Desarrollo, Pruebas, Producción & Soporte, with their lists, in `assets/kickoff-brand.json`). Any other number of phases is a linter ERROR (`ROAD`); item text shrinks to fit its card and is truncated with a layout notice if it still does not.

### From a Pre-Sales design document
Each `Flujo_N` of the design is one `agentes[]` entry (`id: "F<N>"`, `nombre: "Flujo_N: <Nombre>"`); each step may carry `componente` (the design's `→` tag, e.g. `"API (WS#2) / Flows"`, printed in the stage table for steps that have an `etapa`; a step tagged API or WS#n must have `integracion`); each `WS#n` is `INT-n` with the label kept in `nombre`. See `references/design-document.md`.

## Why a single graph and these fields
- IDs (`RN-`, `HU-`, `INT-`, `ESC-`, `OOS-`, `PR-`, `C-`, `P`) allow cross-references checked by the linter.
- `terminos` on out-of-scope items detect contradictions anywhere in the document, including bot messages.
- `si_no_cumple` and `conexion` exist because, in real projects, the bot builder decided those silently when the SOW did not.
- Pending values in red make it impossible to send a document with holes unnoticed.
