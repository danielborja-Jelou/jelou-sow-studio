# Simulator with voice (optional)

A **copy** of the simulator that narrates the journeys aloud: `<base>-simulador-voz.html`. The simulator itself is never touched. The voice engine belongs to the `jelou-demo-whatsapp` kit (`kit/voz/`: `voz-guiada.js`, `agregar_voz.js`, guide `kit/voz/VOZ.md`). This skill only writes the **text** of the narration from the SOW.

## When to build it
- **Only on request.** Build it when the PM, Comercial or the client asks for it, or when the simulator will be shown without someone explaining it, for example sent by email or played in a meeting. It is never a default deliverable.
- **Two narrations over the same steps:**
  - **Negocio** (business): only the business logic. For the client's business people and Comercial.
  - **Técnica:** the business text plus what happens behind each step. For the client's IT, the integrator and the Jelou team.

## How
```bash
node scripts/build_all.js sow.json out --voz          # with the rest of the package
# or only the voice copy, from a simulator already built:
node scripts/sow_a_narracion.js sow.json out/<base>-simulador.html out/<base>-narracion.json
node <kit>/voz/agregar_voz.js out/<base>-simulador.html out/<base>-narracion.json out/<base>-simulador-voz.html
```
- **The draft.** `--voz` writes the draft `<base>-narracion.json` only when that file does not exist yet. A narration that already exists has usually been reviewed by hand, so it is never overwritten; `sow_a_narracion.js` overwrites only with `--forzar`.
- **Each new version** of the SOW goes in a new folder. Copy the reviewed narration into it. The builder then rejects every key the new simulator no longer has, and warns about every journey whose number of steps changed: review those journeys.
- **Older kit.** If the kit in use has no `voz/agregar_voz.js`, `build_all.js` says so and skips the voice copy. Nothing else changes.

## Where the text comes from
These sources are always read, in this order. What none of them says is not narrated.
1. **`sow.json`.** It exists from the pre-kickoff on.
   - **Business:** the stages and decisions of `agentes[].pasos`, and the `reglas` (title, description and what happens when the rule is not met).
   - **Technical:** each `integraciones` entry:
     - system and who hosts it;
     - connection;
     - type of authentication (never a value);
     - network restrictions and current state;
     - documentation and test-environment status.

     Also the Jelou component of each step, the `api` steps, and the rules whose text is technical.
2. **The simulator guion:** the real steps in the order they are seen, the screens of each form, and the panel notes.
3. **The client's API documentation:** operations, answers and what is still missing.
4. **The project decisions log:** why each rule and each mechanism was chosen.
5. **The real bot, when it exists** (optimizations, delivery), read with `jelou-graph`: which workflow, tool, Function or base each step uses. It wins over the SOW when they disagree.

`sow_a_narracion.js` covers source 1 automatically. It reads the panel notes the simulator writes from the SOW, splits each sentence into business or technical, and completes it from `sow.json`:
- **Each integration** is explained in full once per journey; after that it is only named.
- **Not documented** («documentación pendiente») is said aloud: «esta parte no está probada».
- **Every step with a panel note gets a business key**, even an empty one. Otherwise the voice would read the panel note, which mixes in the technical part.
- **`alertas_internas` never enter**, because the client sees the simulator. Neither does any authentication value that looks like a key or token.

Sources 2 to 5 are used by hand in the rewrite pass.

## Rewrite pass (mandatory before delivering)
The draft is a skeleton, marked `_borrador: true`. Rewrite it with the writing rules of `kit/voz/VOZ.md` («Reglas de redacción»):
- short sentences, written for the ear;
- the business narration without technical terms;
- what is not confirmed, said aloud;
- for each branch, say who decides;
- only what the sources say.

Record the sources used in `_fuentes` and remove `_borrador`.

## QA
- **Builder:** `agregar_voz.js` ends with `0 errores`.
- **Automatic check:** run the browser check in `kit/voz/VOZ.md` on the voice copy. Every journey must reach its end with no narration cut short.
- **Real voice in Chrome:** check the guided tour three ways:
  - it is heard;
  - «Pausar voz» freezes the screen;
  - «Siguiente» in the middle of a sentence moves cleanly to the next step.
- **Simulator rules:** the simulator QA (`references/simulador-visual.md` §6) and the fidelity rules (`references/simulador-fidelidad.md`) still apply to the simulator itself.

## Delivery
Two files: the simulator and its voice copy. The voice copy never replaces the simulator. Explain how to use it:
- «Recorrido guiado con voz» narrates the complete journey, with every branch announced;
- «Voz: sí» narrates any journey;
- «Negocio | Técnica» chooses the narration;
- «Pausar voz» (key P);
- voice and speed.

The demo always waits for the narration to finish before it moves on.
