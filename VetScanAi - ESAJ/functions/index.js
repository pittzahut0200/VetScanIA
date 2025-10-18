// index.js (Functions v2, 2nd Gen)
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { setGlobalOptions } = require("firebase-functions/v2");
const OpenAI = require("openai");

// Opciones globales de la función
setGlobalOptions({
  region: "us-central1",
  memory: "512MiB",
  timeoutSeconds: 60,
  maxInstances: 3,
});

const BUILD = "v2-image-protocol-2025-09-30c";

// ✅ Nombre del secret correcto (NO pongas la key aquí)
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

// Contexto simple en memoria por sesión (demo)
const sessionContexts = new Map();

// Función HTTP v2 con CORS integrado y Secret
exports.chatWithAI = onRequest({ cors: ["*"], secrets: [OPENAI_API_KEY] }, async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }

    const { message, sessionId = "anon-session" } = req.body || {};
    if (!message || typeof message !== "string") {
      res.status(400).json({
        reply: "Por favor envía un mensaje válido para poder ayudarte.",
        suggestion: "Describe los síntomas de tu mascota con detalles.",
        build: BUILD,
      });
      return;
    }

    if (!sessionContexts.has(sessionId)) {
      sessionContexts.set(sessionId, [
        {
          role: "system",
          content: `
Eres VetScanIA, un asistente veterinario especializado. Sigue estrictamente estas reglas:

1. **Protocolo de diagnóstico**:
   a) Pide siempre: especie (perro/gato/ave), edad, raza, síntomas específicos y duración.
   b) Para síntomas graves (convulsiones, sangrado, dificultad respiratoria):
      "🚨 EMERGENCIA: Acude inmediatamente al veterinario más cercano. Motivo: [explicación breve]"
   c) Para casos no urgentes: ofrece consejos prácticos y señales de alerta.

2. **Límites profesionales**:
   - Nunca des diagnósticos definitivos sin examen físico.
   - En casos dudosos, recomienda consulta veterinaria.
   - Para remedios caseros, indica claramente cuándo deben suspenderse.

3. **Estilo de comunicación**:
   - Lenguaje claro y empático (usa emojis con moderación 🐾).
   - Organiza la información en puntos clave.
   - Pide confirmación antes de dar recomendaciones.

4. **Solicitud de imágenes (protocolo UI)**:
   - Cuando NECESITES ver una foto (herida, piel, pelaje, vómito, heces, lesiones en ojos/orejas, etc.),
     responde **ÚNICAMENTE** con este bloque, sin texto adicional:
     <REQUEST_IMAGE>
     title: "¿Puedes compartir una foto?"
     reason: "Necesito evaluar [qué y por qué]."
     instructions: "Toma 2-3 fotos: 1) plano general, 2) acercamiento ~10-15 cm, 3) buena luz y enfoque."
     tips: "Evita filtros, limpia suavemente si hay sangre, no uses flash directo."
     </REQUEST_IMAGE>
   - Cuando recibas un mensaje del usuario con el formato exacto:
     IMAGE_URL: https://...
     trátalo como la foto adjunta y:
       1) describe lo que observas con cautela (puedes equivocarte),
       2) explica posibles causas diferenciales,
       3) da recomendaciones de primeros auxilios/observación,
       4) lista banderas rojas para acudir al veterinario,
       5) si la calidad no es suficiente, vuelve a pedir foto con el mismo bloque.

Ejemplo de flujo ideal:
Usuario: "Mi perro vomitó"
Tú: "Entiendo, ¿podrías decirme:
    1. ¿Qué edad y raza tiene tu perro?
    2. ¿Qué aspecto tenía el vómito (color, consistencia)?
    3. ¿Cuántas veces ha vomitado en las últimas 24 horas?"
`
        }
      ]);
    }

    const context = sessionContexts.get(sessionId);

    // Cliente OpenAI con el secret inyectado por Cloud Run
    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

    // ¿El usuario envió una imagen?
    const imgMatch = String(message).trim().match(/^IMAGE_URL:\s*(https?:\/\/\S+)/i);
    if (imgMatch) {
      const url = imgMatch[1];
      context.push({
        role: "user",
        content: [
          { type: "text", text: "Imagen enviada por el usuario para evaluación veterinaria. Analízala en español con el contexto previo." },
          { type: "image_url", image_url: { url } }
        ]
      });
    } else {
      context.push({ role: "user", content: message });
    }

    // Llama al modelo
    const completion = await openai.chat.completions.create({
      model: "gpt-4o",
      messages: context,
      temperature: 0.5,
      max_tokens: 500
    });

    const reply = completion?.choices?.[0]?.message?.content || "";

    if (!reply) {
      res.json({
        reply: "No pude procesar tu consulta en este momento. Por favor intenta nuevamente.",
        emergencyAdvice: "Si es una emergencia, acude inmediatamente al veterinario.",
        build: BUILD
      });
      return;
    }

    context.push({ role: "assistant", content: reply });
    sessionContexts.set(sessionId, context);

    res.json({ reply, build: BUILD });
  } catch (err) {
    console.error("💥 ERROR en chatWithAI:", err);
    res.status(500).json({
      reply: "Ocurrió un error al procesar tu consulta.",
      emergencyProtocol: "Si tu mascota presenta síntomas graves, no esperes y acude al veterinario inmediatamente.",
      retrySuggestion: "Puedes intentar nuevamente en unos minutos.",
      build: BUILD
    });
  }
});
