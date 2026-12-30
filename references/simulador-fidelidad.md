# Fidelidad del simulador y resumen del alcance (reglas obligatorias)

Aplican al simulador del SOW y al resumen del alcance que acompaña al SOW, con cualquier cliente. El cliente toma el simulador como el documento de lo que va a recibir: **lo que se muestra = lo vendido en el SOW y se puede construir.** Nacen de la revisión del simulador de Big Burguer (SOW v1.5, 4-dic-2026).

Las reglas que sirven para cualquier demo (aunque no haya SOW) viven en la skill `jelou-demo-whatsapp`, sección «Fidelidad de la demo», y también se cumplen aquí. Abajo quedan en una línea, con su número de siempre, para que se apliquen aunque esa skill no esté instalada; las que solo tienen sentido con un SOW quedan completas.

## A. Simulador del SOW

1. **Matriz antes de entregar.** Cada punto del alcance (`alcance.incluido_usuario` y `incluido_admin`), cada criterio de las historias (`historias[].criterios`), cada regla (`reglas[]`) y cada escalamiento (`escalamiento[]`) tiene un recorrido o un paso en el simulador. Lo que no se puede simular (cocina, reportes) va en la matriz como «no se simula» con el motivo. Sin matriz completa no se entrega.
2. **Texto literal del SOW, tal cual.** Si el SOW dice «como hoy» o «el mismo mensaje de hoy», va el texto real del bot en producción, sacado del workflow (no una nota entre paréntesis).
3. **Si un texto literal del SOW choca con el alcance**, gana el alcance (por ejemplo, el enlace de pago que dice «billetera» cuando ese medio no está activo). Se corrige solo el simulador y se anota.
4. **Datos reales** (general: «Fidelidad de la demo» 2). Productos, precios, zonas, horarios y medios de pago del bot, consultados con el CLI; lo único ficticio, el nombre y el teléfono del cliente de ejemplo.
5. **Factibilidad** (general: «Fidelidad de la demo» 3). El Shop, la pasarela y cada tercero se muestran como funcionan de verdad; lo que el SOW no dice pero la plataforma exige se muestra y se avisa al operador como punto para el cliente.
6. **Resultados honestos** (general: «Fidelidad de la demo» 4). Rechazado, pendiente o fallido nunca muestran «aprobado» ni el ícono de éxito; en un webview, bloque `resultado` con ✕. Cada forma de pago tiene su propia confirmación.
7. **Pasos al asesor** (general: «Fidelidad de la demo» 6). Antes del traspaso queda el resumen de lo que lleva el cliente y el mensaje real de transferencia; si el SOW define fuera de horario, hay un caso con ese mensaje.
8. **Botones y listas** (general: «Fidelidad de la demo» 5). El recorrido completo va primero y es completo de verdad: trae todas las bifurcaciones, cada una marcada (dónde se divide y quién decide, dónde termina un camino y por dónde sigue el otro), para que no parezcan parte del mismo flujo. Cada opción tiene además su propio recorrido, y en esos casos las otras opciones avisan que tienen el suyo. Nombres completos, sin cortar.
9. **Coherencia de datos entre pasos** (general: «Fidelidad de la demo» 7): totales, cantidades, dirección, modalidad y lo modificado son los mismos en el resumen, el cobro, el QR y la confirmación.
10. **Etiquetas.** Lo no corroborado va «(no probado — hay que probar)» (general: «Fidelidad de la demo» 8). Propio del SOW: lo que el SOW no trae y hubo que redactar va en una tabla de «textos derivados» con la regla que lo pide.
11. **El SOW enviado no se cambia.** Se corrige solo el simulador con un script idempotente que parte de un respaldo, y se documenta qué cambió y por qué.
12. **Prueba antes de entregar** (general: «Fidelidad de la demo» 9): todos los recorridos y ramas llegan al final, sin errores de consola; sin la marca mal escrita ni textos genéricos del kit (talla, color, IVA, «Finalizar compra», montos `.00`).

## B. Resumen del alcance para el cliente (al enviar el SOW)

Al enviar un SOW (correo, ClickUp, chat), acompañarlo con este resumen, en lenguaje del cliente y sin jerga:

- Título: «Este es el alcance del SOW vX.Y (páginas N a M), ordenado por las etapas de la conversación».
- Una sección por flujo: **«Flujo N · <nombre del SOW>»**, con viñetas de lo que el cliente final ve y recibe, en el orden de la conversación.
- Una sección **«Para el equipo de <cliente>»** con lo interno: integraciones (qué llega a cada sistema, con sublistas), medición, cómo se construye y cómo se pasa a producción.
- Una sección **«Fuera de alcance»**, una viñeta por exclusión y el porqué cuando ayuda.
- Cada viñeta sale de un punto del alcance del SOW; no se agrega nada que no esté. Sin IDs internos (F-U, RN, HU), sin horas ni precios.
- Si una viñeta usa un término que el cliente puede no entender (por ejemplo «en un solo paso», «PMA», «Observaciones»), aclararlo en la misma viñeta con lo que verá la persona.
