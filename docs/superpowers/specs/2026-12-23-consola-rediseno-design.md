# Rediseño de la consola

Fecha: 2026-12-23. Pedido directo del usuario; se revisa sobre la consola andando.

## Pedido
- Formulario de carga moderno y "premium"; todo en una pantalla, sin scroll.
- Sanciones en su propia pestaña, como Administración.
- Con el mapa en otra ventana, la consola ocupa todo el ancho.
- Jornadas de 8 h o más: colores y ubicación que no cansen.
- En el mapa, cada móvil muestra su número o su patente, con un botón para elegir.

## Decisiones
- **Brillo:** fondos grises, sin blanco puro. El color fuerte queda para lo que pide una acción. Los pedidos manuales siguen en verde, pero en tono suave con una franja.
- **Movimiento:** el aviso de despacho manual late 6 s cuando cambia la cantidad y queda fijo. Sin pitido (pedido del usuario). Las transiciones duran menos de 0,25 s y se apagan si el sistema pide menos movimiento.
- **Ubicación fija:** sugerencias y resultados se abren por encima; nada empuja al formulario.
- **Carga:** origen y destino unidos, con los colores de los puntos del mapa. Abajo, una barra con el importe y "Cargar pedido"; si falta algo, dice qué.
- **Direcciones:** al elegir un resultado, la calle y la altura van cada una a su campo. Si el mapa no conoce la altura, queda la escrita y la lista avisa "sin altura exacta".
- **Teclado:** Enter en una dirección sin ubicar la busca; Escape cierra la lista; al cargar, el cursor vuelve a Teléfono.
- **Vistas:** Pedidos, Finalizados y Mensajes comparten lugar. Si hay despacho manual y se está en otra vista, se ve el número en rojo.
- **Administración:** Choferes, Autos, Lugares y Parámetros, de a una; cambiar no pierde lo escrito.
- **Letra:** Barlow y Barlow Semi Condensed (`@fontsource`, licencia OFL), servidas por la consola.
- **Etiqueta del móvil:** el número sale del nombre del auto ("Móvil 12" → "12"); la patente viaja en `MovilView.plate`. Si falta el dato, se ve el nombre. La elección se guarda en el navegador.

## Límites
- Con muchos pedidos, las tablas se desplazan por dentro.
- En ventanas de menos de unos 700 px de alto el panel todavía necesita un poco de scroll (15 px a 1366×650, 86 px a 1024×700).

## Modo oscuro (2026-12-23)
Pedido del usuario: con poca luz en la central, la pantalla clara choca. Botón en la barra; la elección se guarda en esa computadora y, sin elección, sigue al sistema. Mismos colores de estado; en el mapa se oscurecen las calles, no los móviles ni los pedidos. La ventana del mapa cambia junto.
