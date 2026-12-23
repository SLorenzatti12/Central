# Grupo 3 de paridad: panel de radio — diseño

Fecha: 2026-12-22. Estado: para aprobar.

## Intención
En AirTrack la operadora atiende la radio mientras carga pedidos: escucha quién llamó, ve el número del móvil en grande y le contesta con un toque. Hoy en Central los audios están mezclados en "Mensajes", hay que tocar "▶ Escuchar" para oírlos, y para contestar hay que elegir el móvil en una lista. El Grupo 3 da a la operadora un panel "Radio" que funcione como el de AirTrack.

## Decisiones del usuario
- "Hablar" manda **audios grabados**, no voz en vivo.
- Una "llamada" de un móvil es **sólo un audio** que el chofer manda a la central. No hay botón de "llamar sin voz".

## Objetivos
- **Ubicación:** el panel "Radio" va siempre a la vista en la columna derecha de la consola, arriba del formulario de pedidos, en la pestaña Operación.
- **Último móvil:** se muestra en grande el último móvil que llamó, con "hace N s/min".
- **Lista de llamadas:** debajo va la lista de las últimas llamadas (hora `hh:mm` y móvil), la más nueva primero, con un máximo de 10.
  - Tocar una llamada la reproduce y elige ese móvil como destinatario.
- **"Hablar":** se mantiene apretado para grabar y al soltarlo manda el audio al móvil elegido.
  - Por defecto contesta al último que llamó.
  - Se deshabilita si no hay ningún móvil elegido o si el elegido está desconectado.
- **Audio entrante:** suena solo apenas llega, en una cola. Si llegan dos seguidos, el segundo espera a que termine el primero.
- **Sonido bloqueado:** si el navegador bloquea la reproducción automática, aparece un botón "Activar sonido". Al tocarlo suenan los audios pendientes y el aviso desaparece.

## Fuera de alcance
- Voz en vivo (push-to-talk real).
- Botón "Llamar a la central" en la app del chofer.
- Cambios en el servidor, la base de datos o la app del chofer.
- La pestaña "Mensajes" de hoy (textos, "Todos", historial): sigue igual.

## Anti-objetivos
- Que un audio se reproduzca dos veces solo. Por ejemplo, al volver de un corte de conexión, el historial recuperado **no** suena: sólo suenan los audios recibidos en vivo.
- Que el panel tape el formulario de pedidos o lo empuje fuera de la pantalla: tiene que ser compacto.

## Restricciones
- **Sin cambios en el servidor.** Una llamada es un `MessageView` con `to === 'operators'` y `audioUrl`. El historial sale de `GET /messages?since=` (12 h, como "Mensajes") y lo nuevo, de `live.messages`.
- **Envío:** "Hablar" usa `POST /messages/audio?to=<driverId>`, con la misma grabación (`MediaRecorder`, m4a si el navegador puede, si no webm) y el mismo `api()`.
- **Reproducción:** el audio se baja con `fetch` y el bearer, y se reproduce desde un blob, igual que el componente `Audio` de `Messages.tsx`.
- **Reglas de `AGENTS.md`:**
  - mostrar carga y error al enviar ("No se pudo enviar el audio");
  - deshabilitar "Hablar" mientras se envía;
  - clases en `styles.css`, sin `style=""`;
  - `import type` desde core.
- **Datos personales:** los audios no se loguean ni salen a servicios externos (ya es así).

## Enfoques
1. **Elegido: el panel se arma con los mensajes que ya existen y sólo cambia la consola.** Es poco código y no requiere migración ni prueba en el iPhone.
2. **Descartado: un registro de "llamadas" en el servidor.** Duplicaría lo que ya guardan los mensajes, sin ganar nada mientras una llamada sea sólo un audio.
3. **Descartado: rehacer la pestaña Mensajes como radio.** Queda escondida entre otras secciones, y la radio tiene que estar siempre a la vista.

## Bosquejo
```
┌ Radio ───────────────────┐
│   MÓVIL 14   hace 8 s    │
│ [ Mantener para hablar ] │
│ 21:42  Móvil 14  ▶       │
│ 21:40  Móvil 3   ▶       │
│ 21:37  Móvil 14  ▶       │
└──────────────────────────┘
```

## Lo que queda al implementador
- **Código compartido con `Messages.tsx`:** si conviene, extraer de ahí la descarga del audio y la grabación para reutilizarlas, sin cambiar el comportamiento de "Mensajes".
- **Nombre del móvil:** se toma de `live.moviles[from].label`. Si el móvil ya no está en la flota, se muestra "Móvil".
- **"Mantener apretado":** se resuelve con eventos de puntero (`pointerdown`/`pointerup`/`pointerleave`). Si se suelta antes de que arranque la grabación, no se manda nada.
- **"Hace N s":** se actualiza con el `now` que ya recibe la consola.
