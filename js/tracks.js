// Definición de pistas originales de Karts Fiesta.
// Cada pista es una curva cerrada (puntos x,z) por la que se genera la carretera.
export const TRACKS = [
  {
    id: 'valle',
    name: 'Valle Verde',
    halfWidth: 9,
    points: [[0,0],[90,-5],[150,20],[175,80],[140,130],[80,120],[40,150],[-30,170],[-100,140],[-130,80],[-90,40],[-140,0],[-120,-60],[-60,-60]],
    sky: 0x8fd3ff, fog: 0xbfe6ff, ground: '#4caf50', ground2: '#3f9a45',
    road: '#55575c', wall: ['#ffffff', '#e53935'], deco: 'trees',
  },
  {
    id: 'dunas',
    name: 'Dunas Doradas',
    halfWidth: 9,
    points: [[0,0],[120,0],[200,-30],[230,-100],[190,-160],[120,-150],[90,-100],[40,-120],[-20,-180],[-100,-170],[-140,-110],[-110,-50],[-60,-40]],
    sky: 0xffc98a, fog: 0xffe0b0, ground: '#e0b36a', ground2: '#d1a157',
    road: '#6d5d50', wall: ['#ffffff', '#1e88e5'], deco: 'cactus',
  },
  {
    id: 'nieve',
    name: 'Pico Nevado',
    halfWidth: 9,
    points: [[0,0],[70,-20],[110,-80],[80,-140],[20,-130],[-10,-80],[-60,-70],[-80,-130],[-150,-140],[-190,-80],[-170,-10],[-110,20],[-60,40]],
    sky: 0xa9c8e8, fog: 0xdbe7f3, ground: '#f3f7fb', ground2: '#dfe9f2',
    road: '#4e5560', wall: ['#ffffff', '#8e24aa'], deco: 'pines',
  },
];
