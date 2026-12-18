// Ajustes compartidos entre la pantalla y los controles.
export const PEER_PREFIX = 'karts-fiesta-v1-';
export const COLORS = [
  { name: 'Rojo', hex: '#ff4d4d' },
  { name: 'Azul', hex: '#3d8bff' },
  { name: 'Verde', hex: '#2fd36b' },
  { name: 'Amarillo', hex: '#ffd23d' },
];
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}
// Para pruebas locales: ?kfpeer=localhost:9000 usa un PeerServer propio.
export const LOCAL_PEER = new URLSearchParams(location.search).get('kfpeer');

export function peerOptions() {
  // Servidor público de señalización de PeerJS; STUN de Google + TURN público de PeerJS.
  const local = LOCAL_PEER ? { host: LOCAL_PEER.split(':')[0], port: +(LOCAL_PEER.split(':')[1] || 9000), path: '/', secure: false } : {};
  return {
    ...local,
    debug: 1,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
      ],
    },
  };
}
