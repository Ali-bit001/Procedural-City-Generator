/**
 * Advertising artwork for the city's screens and billboards, painted once on canvases:
 *   - landscape ads (2 x 8 cells of 512 x 256): big screens, billboards, the blimp
 *   - portrait ads (4 x 4 cells of 256 x 512): tall screens and blade signs
 *   - a news ticker strip (headlines on black), scrolled along the ticker bands
 * Every brand is made up. Bright, bold, toy-like artwork: gradients, chunky shapes, big type.
 */
import * as THREE from 'three';

export interface AdAtlas {
  landscape: THREE.CanvasTexture;
  portrait: THREE.CanvasTexture;
  ticker: THREE.CanvasTexture;
  /** Grid (columns, rows) of each atlas. */
  landscapeGrid: [number, number];
  portraitGrid: [number, number];
  /** Ticker strip aspect (width / height). */
  tickerAspect: number;
}

type Icon = (c: CanvasRenderingContext2D, x: number, y: number, s: number, fg: string, ac: string) => void;

interface Ad {
  bg: [string, string];
  fg: string;
  ac: string;
  title: string;
  sub: string;
  icon: Icon;
  /** Decoration behind: rays, dots, stripes, waves, grid or none. */
  deco: 'rays' | 'dots' | 'stripes' | 'waves' | 'grid' | 'none';
}

const FONT = "'Arial Black', 'Segoe UI Black', Impact, 'Helvetica Neue', Arial, sans-serif";

// ---------------------------------------------------------------- icons (centred at x, y; size s)

const round = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
};

const bottle: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  round(c, x - s * 0.18, y - s * 0.2, s * 0.36, s * 0.7, s * 0.1);
  c.fill();
  round(c, x - s * 0.08, y - s * 0.48, s * 0.16, s * 0.32, s * 0.05);
  c.fill();
  c.fillStyle = ac;
  c.fillRect(x - s * 0.18, y + s * 0.02, s * 0.36, s * 0.16);
  c.fillRect(x - s * 0.09, y - s * 0.52, s * 0.18, s * 0.07);
};
const phone: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  round(c, x - s * 0.22, y - s * 0.45, s * 0.44, s * 0.9, s * 0.08);
  c.fill();
  const g = c.createLinearGradient(x - s * 0.2, y - s * 0.4, x + s * 0.2, y + s * 0.4);
  g.addColorStop(0, ac);
  g.addColorStop(1, '#1b1f3a');
  c.fillStyle = g;
  round(c, x - s * 0.19, y - s * 0.4, s * 0.38, s * 0.8, s * 0.05);
  c.fill();
  c.fillStyle = fg;
  c.beginPath();
  c.arc(x, y - s * 0.34, s * 0.025, 0, Math.PI * 2);
  c.fill();
};
const burger: Icon = (c, x, y, s) => {
  c.fillStyle = '#e8a33c';
  c.beginPath();
  c.ellipse(x, y - s * 0.12, s * 0.42, s * 0.24, 0, Math.PI, 0);
  c.fill();
  c.fillStyle = '#3cb043';
  c.fillRect(x - s * 0.45, y - s * 0.1, s * 0.9, s * 0.07);
  c.fillStyle = '#ffd23f';
  c.fillRect(x - s * 0.43, y - s * 0.03, s * 0.86, s * 0.06);
  c.fillStyle = '#6b3a1e';
  round(c, x - s * 0.42, y + s * 0.03, s * 0.84, s * 0.14, s * 0.06);
  c.fill();
  c.fillStyle = '#e8a33c';
  round(c, x - s * 0.42, y + s * 0.17, s * 0.84, s * 0.13, s * 0.06);
  c.fill();
  c.fillStyle = '#fff3c4';
  for (const [dx, dy] of [[-0.2, -0.22], [0, -0.28], [0.18, -0.2], [-0.05, -0.16]]) {
    c.beginPath();
    c.ellipse(x + dx * s, y + dy * s, s * 0.025, s * 0.012, 0.4, 0, Math.PI * 2);
    c.fill();
  }
};
const plane: Icon = (c, x, y, s, fg) => {
  c.save();
  c.translate(x, y);
  c.rotate(-0.5);
  c.fillStyle = fg;
  round(c, -s * 0.5, -s * 0.06, s, s * 0.12, s * 0.06);
  c.fill();
  c.beginPath();
  c.moveTo(-s * 0.05, -s * 0.04);
  c.lineTo(-s * 0.25, -s * 0.42);
  c.lineTo(-s * 0.12, -s * 0.42);
  c.lineTo(s * 0.18, -s * 0.04);
  c.moveTo(-s * 0.05, s * 0.04);
  c.lineTo(-s * 0.25, s * 0.42);
  c.lineTo(-s * 0.12, s * 0.42);
  c.lineTo(s * 0.18, s * 0.04);
  c.moveTo(-s * 0.4, 0);
  c.lineTo(-s * 0.5, -s * 0.18);
  c.lineTo(-s * 0.42, -s * 0.18);
  c.lineTo(-s * 0.3, 0);
  c.fill();
  c.restore();
};
const shoe: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  c.beginPath();
  c.moveTo(x - s * 0.45, y + s * 0.15);
  c.lineTo(x - s * 0.42, y - s * 0.2);
  c.quadraticCurveTo(x - s * 0.2, y - s * 0.25, x - s * 0.05, y - s * 0.05);
  c.quadraticCurveTo(x + s * 0.3, y + s * 0.0, x + s * 0.45, y + s * 0.12);
  c.lineTo(x + s * 0.45, y + s * 0.2);
  c.lineTo(x - s * 0.45, y + s * 0.2);
  c.fill();
  c.fillStyle = ac;
  c.fillRect(x - s * 0.45, y + s * 0.14, s * 0.9, s * 0.07);
  c.strokeStyle = ac;
  c.lineWidth = s * 0.04;
  c.beginPath();
  c.moveTo(x - s * 0.3, y - s * 0.12);
  c.quadraticCurveTo(x, y + s * 0.02, x + s * 0.25, y + s * 0.06);
  c.stroke();
};
const star: Icon = (c, x, y, s, fg) => {
  c.fillStyle = fg;
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? s * 0.2 : s * 0.48;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  c.fill();
};
const coin: Icon = (c, x, y, s, fg, ac) => {
  for (const [dx, dy] of [[-0.16, 0.12], [0.16, 0.12], [0, -0.12]]) {
    c.fillStyle = fg;
    c.beginPath();
    c.arc(x + dx * s, y + dy * s, s * 0.26, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = ac;
    c.font = `${Math.round(s * 0.3)}px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('$', x + dx * s, y + dy * s + s * 0.01);
  }
};
const pixel: Icon = (c, x, y, s, fg, ac) => {
  const P = ['..aaaa..', '.aaaaaa.', '.affaff.', '.aaaaaa.', '..a..a..', '.bbbbbb.', 'b.bbbb.b', '..b..b..'];
  const u = s / 8;
  P.forEach((row, j) =>
    [...row].forEach((ch, i) => {
      if (ch === '.') return;
      c.fillStyle = ch === 'a' ? ac : ch === 'b' ? fg : '#ffffff';
      c.fillRect(x - s / 2 + i * u, y - s / 2 + j * u, u + 0.5, u + 0.5);
    }),
  );
};
const orange: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  c.beginPath();
  c.arc(x, y, s * 0.4, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = ac;
  c.lineWidth = s * 0.03;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(a) * s * 0.36, y + Math.sin(a) * s * 0.36);
    c.stroke();
  }
  c.beginPath();
  c.arc(x, y, s * 0.36, 0, Math.PI * 2);
  c.stroke();
};
const car: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  round(c, x - s * 0.48, y - s * 0.05, s * 0.96, s * 0.22, s * 0.08);
  c.fill();
  c.beginPath();
  c.moveTo(x - s * 0.28, y - s * 0.04);
  c.lineTo(x - s * 0.16, y - s * 0.22);
  c.lineTo(x + s * 0.16, y - s * 0.22);
  c.lineTo(x + s * 0.3, y - s * 0.04);
  c.fill();
  c.fillStyle = ac;
  c.fillRect(x - s * 0.14, y - s * 0.19, s * 0.13, s * 0.13);
  c.fillRect(x + s * 0.02, y - s * 0.19, s * 0.13, s * 0.13);
  c.fillStyle = '#1d1d1f';
  for (const dx of [-0.28, 0.28]) {
    c.beginPath();
    c.arc(x + dx * s, y + s * 0.17, s * 0.1, 0, Math.PI * 2);
    c.fill();
  }
};
const pizza: Icon = (c, x, y, s) => {
  c.fillStyle = '#e8a33c';
  c.beginPath();
  c.moveTo(x, y + s * 0.45);
  c.lineTo(x - s * 0.36, y - s * 0.3);
  c.quadraticCurveTo(x, y - s * 0.48, x + s * 0.36, y - s * 0.3);
  c.closePath();
  c.fill();
  c.fillStyle = '#ffd23f';
  c.beginPath();
  c.moveTo(x, y + s * 0.36);
  c.lineTo(x - s * 0.29, y - s * 0.24);
  c.quadraticCurveTo(x, y - s * 0.38, x + s * 0.29, y - s * 0.24);
  c.closePath();
  c.fill();
  c.fillStyle = '#d7263d';
  for (const [dx, dy] of [[-0.1, -0.15], [0.12, -0.12], [0, 0.08], [-0.06, -0.02]]) {
    c.beginPath();
    c.arc(x + dx * s, y + dy * s, s * 0.055, 0, Math.PI * 2);
    c.fill();
  }
};
const drop: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  c.beginPath();
  c.moveTo(x, y - s * 0.45);
  c.bezierCurveTo(x + s * 0.4, y, x + s * 0.32, y + s * 0.4, x, y + s * 0.4);
  c.bezierCurveTo(x - s * 0.32, y + s * 0.4, x - s * 0.4, y, x, y - s * 0.45);
  c.fill();
  c.fillStyle = ac;
  c.beginPath();
  c.ellipse(x - s * 0.1, y + s * 0.1, s * 0.05, s * 0.12, 0.3, 0, Math.PI * 2);
  c.fill();
};
const tv: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  round(c, x - s * 0.46, y - s * 0.3, s * 0.92, s * 0.56, s * 0.04);
  c.fill();
  const g = c.createLinearGradient(x - s * 0.4, y - s * 0.25, x + s * 0.4, y + s * 0.2);
  g.addColorStop(0, ac);
  g.addColorStop(0.5, '#ff5ec4');
  g.addColorStop(1, '#3a7bff');
  c.fillStyle = g;
  c.fillRect(x - s * 0.42, y - s * 0.26, s * 0.84, s * 0.48);
  c.fillStyle = fg;
  c.fillRect(x - s * 0.06, y + s * 0.26, s * 0.12, s * 0.1);
  c.fillRect(x - s * 0.2, y + s * 0.34, s * 0.4, s * 0.04);
};
const crown: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  c.beginPath();
  c.moveTo(x - s * 0.42, y + s * 0.25);
  c.lineTo(x - s * 0.45, y - s * 0.25);
  c.lineTo(x - s * 0.2, y);
  c.lineTo(x, y - s * 0.38);
  c.lineTo(x + s * 0.2, y);
  c.lineTo(x + s * 0.45, y - s * 0.25);
  c.lineTo(x + s * 0.42, y + s * 0.25);
  c.fill();
  c.fillStyle = ac;
  for (const dx of [-0.22, 0, 0.22]) {
    c.beginPath();
    c.arc(x + dx * s, y + s * 0.13, s * 0.05, 0, Math.PI * 2);
    c.fill();
  }
};
const bricks: Icon = (c, x, y, s) => {
  const cols = ['#e8352c', '#2f7de1', '#f5c21b', '#2fbf4f'];
  const B = (bx: number, by: number, w: number, col: string) => {
    c.fillStyle = col;
    c.fillRect(x + bx * s, y + by * s, w * s, s * 0.2);
    c.fillStyle = 'rgba(255,255,255,0.35)';
    for (let k = 0; k < Math.round(w / 0.12); k++) c.fillRect(x + (bx + 0.03 + k * 0.12) * s, y + (by - 0.05) * s, s * 0.07, s * 0.05);
  };
  B(-0.45, 0.2, 0.48, cols[0]);
  B(0.05, 0.2, 0.4, cols[1]);
  B(-0.3, -0.02, 0.5, cols[2]);
  B(-0.1, -0.24, 0.36, cols[3]);
};
const cup: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  c.beginPath();
  c.moveTo(x - s * 0.3, y - s * 0.3);
  c.lineTo(x + s * 0.3, y - s * 0.3);
  c.lineTo(x + s * 0.22, y + s * 0.42);
  c.lineTo(x - s * 0.22, y + s * 0.42);
  c.fill();
  c.fillStyle = ac;
  c.fillRect(x - s * 0.34, y - s * 0.4, s * 0.68, s * 0.1);
  c.fillRect(x - s * 0.27, y - s * 0.02, s * 0.54, s * 0.14);
  c.strokeStyle = fg;
  c.lineWidth = s * 0.04;
  c.beginPath();
  c.moveTo(x - s * 0.06, y - s * 0.42);
  c.bezierCurveTo(x - s * 0.15, y - s * 0.55, x + s * 0.12, y - s * 0.55, x + s * 0.02, y - s * 0.68);
  c.stroke();
};
const heart: Icon = (c, x, y, s, fg) => {
  c.fillStyle = fg;
  c.beginPath();
  c.moveTo(x, y + s * 0.4);
  c.bezierCurveTo(x - s * 0.6, y, x - s * 0.3, y - s * 0.5, x, y - s * 0.2);
  c.bezierCurveTo(x + s * 0.3, y - s * 0.5, x + s * 0.6, y, x, y + s * 0.4);
  c.fill();
};
const headphones: Icon = (c, x, y, s, fg, ac) => {
  c.strokeStyle = fg;
  c.lineWidth = s * 0.08;
  c.beginPath();
  c.arc(x, y, s * 0.34, Math.PI * 1.05, Math.PI * 1.95);
  c.stroke();
  c.fillStyle = ac;
  round(c, x - s * 0.44, y - s * 0.08, s * 0.18, s * 0.34, s * 0.06);
  c.fill();
  round(c, x + s * 0.26, y - s * 0.08, s * 0.18, s * 0.34, s * 0.06);
  c.fill();
};
const glasses: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  for (const dx of [-0.24, 0.24]) {
    round(c, x + dx * s - s * 0.2, y - s * 0.12, s * 0.4, s * 0.26, s * 0.1);
    c.fill();
  }
  c.fillRect(x - s * 0.06, y - s * 0.08, s * 0.12, s * 0.05);
  c.fillStyle = ac;
  for (const dx of [-0.3, 0.18]) c.fillRect(x + dx * s, y - s * 0.07, s * 0.08, s * 0.04);
};
const bolt: Icon = (c, x, y, s, fg) => {
  c.fillStyle = fg;
  c.beginPath();
  c.moveTo(x + s * 0.1, y - s * 0.48);
  c.lineTo(x - s * 0.28, y + s * 0.06);
  c.lineTo(x - s * 0.02, y + s * 0.06);
  c.lineTo(x - s * 0.12, y + s * 0.48);
  c.lineTo(x + s * 0.28, y - s * 0.08);
  c.lineTo(x + s * 0.02, y - s * 0.08);
  c.closePath();
  c.fill();
};
const icecream: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = '#e8a33c';
  c.beginPath();
  c.moveTo(x - s * 0.2, y - s * 0.02);
  c.lineTo(x + s * 0.2, y - s * 0.02);
  c.lineTo(x, y + s * 0.48);
  c.fill();
  c.fillStyle = fg;
  c.beginPath();
  c.arc(x - s * 0.1, y - s * 0.1, s * 0.16, 0, Math.PI * 2);
  c.arc(x + s * 0.1, y - s * 0.1, s * 0.16, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = ac;
  c.beginPath();
  c.arc(x, y - s * 0.28, s * 0.17, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#d7263d';
  c.beginPath();
  c.arc(x, y - s * 0.47, s * 0.06, 0, Math.PI * 2);
  c.fill();
};
const note: Icon = (c, x, y, s, fg) => {
  c.fillStyle = fg;
  c.beginPath();
  c.ellipse(x - s * 0.18, y + s * 0.28, s * 0.14, s * 0.1, -0.4, 0, Math.PI * 2);
  c.ellipse(x + s * 0.24, y + s * 0.18, s * 0.14, s * 0.1, -0.4, 0, Math.PI * 2);
  c.fill();
  c.fillRect(x - s * 0.08, y - s * 0.4, s * 0.06, s * 0.68);
  c.fillRect(x + s * 0.34, y - s * 0.5, s * 0.06, s * 0.68);
  c.beginPath();
  c.moveTo(x - s * 0.08, y - s * 0.4);
  c.lineTo(x + s * 0.4, y - s * 0.5);
  c.lineTo(x + s * 0.4, y - s * 0.36);
  c.lineTo(x - s * 0.08, y - s * 0.26);
  c.fill();
};
const mask: Icon = (c, x, y, s, fg, ac) => {
  c.fillStyle = fg;
  c.beginPath();
  c.arc(x, y, s * 0.4, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = ac;
  for (const dx of [-0.14, 0.14]) {
    c.beginPath();
    c.ellipse(x + dx * s, y - s * 0.08, s * 0.08, s * 0.05, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.lineWidth = s * 0.05;
  c.strokeStyle = ac;
  c.beginPath();
  c.arc(x, y + s * 0.05, s * 0.2, 0.2, Math.PI - 0.2);
  c.stroke();
};

// ---------------------------------------------------------------- the ads (all brands invented)

const LANDSCAPE: Ad[] = [
  { bg: ['#e8202a', '#a3101a'], fg: '#ffffff', ac: '#ffd23f', title: 'FIZZ COLA', sub: 'TASTE THE POP!', icon: bottle, deco: 'waves' },
  { bg: ['#141a3a', '#3b1f6e'], fg: '#ffffff', ac: '#5ee7ff', title: 'NOVA X', sub: 'THINK BRIGHTER', icon: phone, deco: 'grid' },
  { bg: ['#ffcf26', '#ff9a1f'], fg: '#b3141c', ac: '#ffffff', title: 'BURGER BLAST', sub: '2 FOR $5 TODAY', icon: burger, deco: 'rays' },
  { bg: ['#4fc3ff', '#1f6fd6'], fg: '#ffffff', ac: '#ffd23f', title: 'SKYWAY AIR', sub: 'FLY THE WORLD', icon: plane, deco: 'stripes' },
  { bg: ['#ff6a1f', '#e8202a'], fg: '#ffffff', ac: '#1d1d1f', title: 'ZOOMERS', sub: 'RUN THE CITY', icon: shoe, deco: 'stripes' },
  { bg: ['#0b0b16', '#24124a'], fg: '#ffd23f', ac: '#ffffff', title: 'SPACE BRICKS 3', sub: 'NOW SHOWING • STAR CINEMA', icon: star, deco: 'dots' },
  { bg: ['#1fae5b', '#0e6b3a'], fg: '#ffd23f', ac: '#0e6b3a', title: 'MEGA BANK', sub: 'YOUR MONEY, SMARTER', icon: coin, deco: 'grid' },
  { bg: ['#8a2be2', '#3a0f8a'], fg: '#2fe0ff', ac: '#ffd23f', title: 'PIXEL QUEST', sub: 'OUT NOW • PLAY FREE', icon: pixel, deco: 'dots' },
  { bg: ['#ffb31f', '#ff6a1f'], fg: '#ff8a1f', ac: '#ffffff', title: 'SUNNY JUICE', sub: '100% FRESH SQUEEZED', icon: orange, deco: 'rays' },
  { bg: ['#2a2b2e', '#5a5f66'], fg: '#e8352c', ac: '#9fe7ff', title: 'TURBO T-9', sub: 'DRIVE THE FUTURE', icon: car, deco: 'stripes' },
  { bg: ['#2fbf4f', '#13802f'], fg: '#ffffff', ac: '#ffd23f', title: 'ROBO PIZZA', sub: 'HOT IN 10 MINUTES', icon: pizza, deco: 'dots' },
  { bg: ['#7fe0ff', '#2f7de1'], fg: '#ffffff', ac: '#bff3ff', title: 'AQUA PURE', sub: 'STAY FRESH', icon: drop, deco: 'waves' },
  { bg: ['#d7263d', '#7a0e1c'], fg: '#ffffff', ac: '#ffd23f', title: 'CITY NEWS 24', sub: 'LIVE • BREAKING • 24/7', icon: tv, deco: 'grid' },
  { bg: ['#3a1452', '#120624'], fg: '#ffd23f', ac: '#e8352c', title: 'THE BRICK KING', sub: "THE CITY'S #1 MUSICAL", icon: crown, deco: 'rays' },
  { bg: ['#ffffff', '#e6eef7'], fg: '#e8352c', ac: '#2f7de1', title: 'HAPPY BLOCKS', sub: 'BUILD ANYTHING', icon: bricks, deco: 'dots' },
  { bg: ['#0f2a5a', '#1f6fd6'], fg: '#ffffff', ac: '#ffd23f', title: 'GALAXY TV', sub: 'ULTRA 8K • BIGGER THAN LIFE', icon: tv, deco: 'grid' },
];

const PORTRAIT: Ad[] = [
  { bg: ['#ff6fae', '#9b4dd6'], fg: '#ffffff', ac: '#ffd23f', title: 'LUNA', sub: 'THE NEW SCENT', icon: heart, deco: 'dots' },
  { bg: ['#7fd8ff', '#ff9ad1'], fg: '#fff3e0', ac: '#ff6fae', title: 'FROSTY', sub: 'ICE CREAM', icon: icecream, deco: 'waves' },
  { bg: ['#5a3a1a', '#2a1d12'], fg: '#f4f4f2', ac: '#e8a33c', title: 'BEAN', sub: 'COFFEE CO.', icon: cup, deco: 'stripes' },
  { bg: ['#1f3f73', '#0b1a33'], fg: '#ffd23f', ac: '#5ee7ff', title: 'BOOM', sub: 'HEADPHONES', icon: headphones, deco: 'grid' },
  { bg: ['#ffd23f', '#ff8a1f'], fg: '#1d1d1f', ac: '#e8352c', title: 'SHADES', sub: 'SUMMER 50% OFF', icon: glasses, deco: 'rays' },
  { bg: ['#2fe070', '#13802f'], fg: '#ffff66', ac: '#1d1d1f', title: 'VOLT', sub: 'ENERGY DRINK', icon: bolt, deco: 'stripes' },
  { bg: ['#120624', '#3a1452'], fg: '#ff4fd8', ac: '#5ee7ff', title: 'NEON', sub: 'LIVE TONIGHT', icon: note, deco: 'dots' },
  { bg: ['#e8352c', '#7a0e1c'], fg: '#ffffff', ac: '#ffd23f', title: 'SALE', sub: 'EVERYTHING MUST GO', icon: star, deco: 'rays' },
  { bg: ['#1fc4c4', '#0f6a6a'], fg: '#ffffff', ac: '#ff6fae', title: 'SPLASH', sub: 'WATER PARK', icon: drop, deco: 'waves' },
  { bg: ['#ff8a1f', '#d7263d'], fg: '#ffd23f', ac: '#2fbf4f', title: 'TACO', sub: 'TUESDAY', icon: pizza, deco: 'dots' },
  { bg: ['#2a2b2e', '#0b0b16'], fg: '#e8352c', ac: '#ffffff', title: 'MASKS', sub: 'A NEW PLAY', icon: mask, deco: 'grid' },
  { bg: ['#9b4dd6', '#2f7de1'], fg: '#ffffff', ac: '#ffd23f', title: 'PLAY', sub: 'PIXEL QUEST', icon: pixel, deco: 'grid' },
  { bg: ['#f4f4f2', '#d6dde6'], fg: '#2f7de1', ac: '#e8352c', title: 'FLY', sub: 'SKYWAY AIR', icon: plane, deco: 'stripes' },
  { bg: ['#e8202a', '#a3101a'], fg: '#ffffff', ac: '#ffd23f', title: 'FIZZ', sub: 'ICE COLD', icon: bottle, deco: 'waves' },
  { bg: ['#141a3a', '#3b1f6e'], fg: '#ffffff', ac: '#5ee7ff', title: 'NOVA', sub: 'X PRO', icon: phone, deco: 'grid' },
  { bg: ['#ffcf26', '#ff9a1f'], fg: '#1f6fd6', ac: '#e8352c', title: 'BLOCKS', sub: 'TOY STORE', icon: bricks, deco: 'rays' },
];

const HEADLINES = [
  'CITY NEWS 24',
  'MARKETS CLOSE UP 2.4% ON TECH RALLY',
  'NEW SKYLINE TOWER OPENS DOWNTOWN',
  'WEATHER: SUNNY, 24°C, LIGHT BREEZE FROM THE BAY',
  'RAIL LINK TO THE AIRPORT CARRIES ONE MILLION RIDERS',
  'HARBOUR WELCOMES THE BIGGEST SHIP OF THE YEAR',
  'CITY MARATHON THIS SUNDAY - ROADS CLOSED 7AM TO 2PM',
  'THE BRICK KING BREAKS BOX OFFICE RECORDS',
  'FARMERS MARKET RETURNS TO THE OLD TOWN SQUARE',
  'MAYOR CUTS RIBBON ON NEW HARBOUR PARK',
  'LOCAL TEAM WINS 3-1 IN EXTRA TIME',
];

// ---------------------------------------------------------------- painting

function deco(c: CanvasRenderingContext2D, kind: Ad['deco'], w: number, h: number, col: string): void {
  c.save();
  c.globalAlpha = 0.16;
  c.fillStyle = col;
  c.strokeStyle = col;
  if (kind === 'rays') {
    const cx = w * 0.28;
    const cy = h * 0.5;
    for (let i = 0; i < 16; i += 2) {
      const a0 = (i / 16) * Math.PI * 2;
      const a1 = ((i + 1) / 16) * Math.PI * 2;
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(cx + Math.cos(a0) * w * 2, cy + Math.sin(a0) * w * 2);
      c.lineTo(cx + Math.cos(a1) * w * 2, cy + Math.sin(a1) * w * 2);
      c.fill();
    }
  } else if (kind === 'dots') {
    const r = Math.min(w, h) * 0.025;
    for (let y = r * 2; y < h; y += r * 5) for (let x = (y / (r * 5)) % 2 ? r * 2 : r * 4.5; x < w; x += r * 5) {
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
  } else if (kind === 'stripes') {
    c.lineWidth = Math.min(w, h) * 0.06;
    for (let x = -h; x < w + h; x += Math.min(w, h) * 0.22) {
      c.beginPath();
      c.moveTo(x, h);
      c.lineTo(x + h, 0);
      c.stroke();
    }
  } else if (kind === 'waves') {
    c.lineWidth = Math.min(w, h) * 0.04;
    for (let y = h * 0.15; y < h; y += h * 0.18) {
      c.beginPath();
      for (let x = 0; x <= w; x += 8) c.lineTo(x, y + Math.sin(x / (w * 0.06)) * h * 0.04);
      c.stroke();
    }
  } else if (kind === 'grid') {
    c.lineWidth = 1.5;
    const st = Math.min(w, h) * 0.1;
    for (let x = 0; x < w; x += st) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
    for (let y = 0; y < h; y += st) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }
  }
  c.restore();
}

/** Fit text to a width: the biggest size up to `max`. */
function fitText(c: CanvasRenderingContext2D, text: string, maxW: number, max: number): number {
  let s = max;
  c.font = `${s}px ${FONT}`;
  while (s > 8 && c.measureText(text).width > maxW) {
    s -= 2;
    c.font = `${s}px ${FONT}`;
  }
  return s;
}

function paintAd(c: CanvasRenderingContext2D, ad: Ad, x0: number, y0: number, w: number, h: number, portrait: boolean): void {
  c.save();
  c.beginPath();
  c.rect(x0, y0, w, h);
  c.clip();
  c.translate(x0, y0);
  const g = c.createLinearGradient(0, 0, portrait ? 0 : w, portrait ? h : h * 0.6);
  g.addColorStop(0, ad.bg[0]);
  g.addColorStop(1, ad.bg[1]);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  deco(c, ad.deco, w, h, ad.fg);
  // A soft glow behind the product.
  const [ix, iy, is] = portrait ? [w * 0.5, h * 0.36, w * 0.78] : [w * 0.24, h * 0.52, h * 0.78];
  const glow = c.createRadialGradient(ix, iy, 0, ix, iy, is * 0.75);
  glow.addColorStop(0, 'rgba(255,255,255,0.45)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = glow;
  c.fillRect(0, 0, w, h);
  ad.icon(c, ix, iy, is, ad.fg, ad.ac);
  // Headline and tag line with a hard drop shadow (bold toy-poster type).
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const tx = portrait ? w * 0.5 : w * 0.66;
  const tw = portrait ? w * 0.9 : w * 0.6;
  const ts = fitText(c, ad.title, tw, portrait ? Math.round(w * 0.26) : Math.round(h * 0.26));
  const ty = portrait ? h * 0.72 : h * 0.42;
  c.fillStyle = 'rgba(0,0,0,0.35)';
  c.fillText(ad.title, tx + ts * 0.06, ty + ts * 0.06);
  c.fillStyle = ad.fg;
  c.fillText(ad.title, tx, ty);
  const ss = fitText(c, ad.sub, tw, portrait ? Math.round(w * 0.09) : Math.round(h * 0.1));
  const sy = portrait ? h * 0.85 : h * 0.68;
  // Tag line on a pill.
  const sw = c.measureText(ad.sub).width + ss * 1.2;
  c.fillStyle = ad.ac;
  round(c, tx - sw / 2, sy - ss * 0.75, sw, ss * 1.5, ss * 0.75);
  c.fill();
  c.fillStyle = ad.bg[1];
  c.fillText(ad.sub, tx, sy + ss * 0.04);
  // A thin inner frame.
  c.strokeStyle = 'rgba(255,255,255,0.5)';
  c.lineWidth = Math.max(2, w * 0.008);
  c.strokeRect(w * 0.02, h * 0.03, w * 0.96, h * 0.94);
  c.restore();
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return [cv, cv.getContext('2d')!];
}

function texture(cv: HTMLCanvasElement, repeatX = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(cv);
  // Stored as plain RGBA (sRGB values, decoded in the shaders): mipmap generation for sRGB textures
  // isn't reliable everywhere.
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  if (repeatX) t.wrapS = THREE.RepeatWrapping;
  return t;
}

let cached: AdAtlas | null = null;

/** The atlases (painted on first use, then shared). */
export function adAtlas(): AdAtlas {
  if (cached) return cached;
  // Landscape: 2 x 8 cells of 512 x 256 (a few pixels of each cell are margin, against mip bleeding).
  const [lc, l2] = canvas(1024, 2048);
  LANDSCAPE.forEach((ad, i) => paintAd(l2, ad, (i % 2) * 512 + 4, Math.floor(i / 2) * 256 + 4, 504, 248, false));
  // Portrait: 4 x 4 cells of 256 x 512.
  const [pc, p2] = canvas(1024, 2048);
  PORTRAIT.forEach((ad, i) => paintAd(p2, ad, (i % 4) * 256 + 4, Math.floor(i / 4) * 512 + 4, 248, 504, true));
  // Ticker: the headlines in amber on black.
  const text = HEADLINES.join('   •   ') + '   •   ';
  const [, m] = canvas(8, 8);
  m.font = `52px ${FONT}`;
  const tw = Math.min(8192, Math.ceil(m.measureText(text).width));
  const [tc, t2] = canvas(tw, 64);
  t2.fillStyle = '#07080c';
  t2.fillRect(0, 0, tw, 64);
  t2.font = `52px ${FONT}`;
  t2.textBaseline = 'middle';
  t2.fillStyle = '#ffc83a';
  t2.fillText(text, 0, 34);
  cached = {
    landscape: texture(lc),
    portrait: texture(pc),
    ticker: texture(tc, true),
    landscapeGrid: [2, 8],
    portraitGrid: [4, 4],
    tickerAspect: tw / 64,
  };
  return cached;
}

export const AD_COUNTS = { landscape: LANDSCAPE.length, portrait: PORTRAIT.length };
