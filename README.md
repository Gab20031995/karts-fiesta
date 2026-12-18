# 🏁 Karts Fiesta

https://gab20031995.github.io/karts-fiesta/

Juego de carreras de karts para jugar en grupo: la **pantalla grande** (TV, proyector o laptop) muestra la carrera y cada jugador usa **su teléfono como control**. Hasta **4 jugadores**, en pantalla dividida. Todo corre en el navegador, sin instalar nada.

## Cómo jugar

1. Abre la página del juego en la computadora conectada al proyector o TV.
2. Cada jugador escanea el **código QR** con su teléfono (o entra a la dirección que aparece y escribe el código de sala de 4 letras).
3. Escribe tu nombre y toca **Unirme**. El jugador 1 es el líder: puede cambiar la pista e iniciar la carrera desde su teléfono (o desde la pantalla).
4. ¡A correr! Gira el teléfono en horizontal.

### Controles del teléfono
- **◀ ▶** girar · **ACELERAR** · **FRENO** (también reversa) · **OBJETO** usar el objeto.
- En ⚙ puedes activar **girar inclinando el teléfono**, **acelerar automáticamente** y la vibración.

### Objetos (cajas ❓ en la pista)
| | Objeto | Efecto |
|---|---|---|
| ⚡ | Turbo | Acelera mucho durante un momento |
| 🛢️ | Aceite | Deja una mancha detrás; quien la pisa da vueltas |
| 🚀 | Cohete | Persigue al kart que va delante |
| 🛡️ | Escudo | Bloquea un golpe y empuja a quien choques |

Los que van atrás reciben más turbos y cohetes; los de adelante, más aceite y escudos.

### Pistas
Valle Verde, Dunas Doradas y Pico Nevado. Puedes elegir 1 a 5 vueltas y rellenar los lugares libres con bots.

### Sin teléfono
En la sala, abre "¿Sin teléfono? Jugar con teclado": flechas + Espacio, o WASD + Q.

## Cómo funciona

- Sitio 100 % estático (HTML + JavaScript), ideal para **GitHub Pages**.
- Gráficos 3D con [three.js](https://threejs.org/).
- Teléfono ↔ pantalla por **WebRTC** usando [PeerJS](https://peerjs.com/) y su servidor público gratuito de señalización (solo para presentarse; los mandos viajan directo entre dispositivos).
- Funciona mejor con todos en la misma red Wi-Fi, aunque también sirve por datos móviles.

## Desarrollo local

```bash
python3 -m http.server 8080
# abre http://localhost:8080
```

Para probar sin internet puedes correr tu propio PeerServer (`npx peerjs --port 9000`) y abrir `http://localhost:8080/?kfpeer=localhost:9000`.

Librerías incluidas en `lib/` (licencia MIT): three.js r170, PeerJS 1.5.5, qrcode-generator.
