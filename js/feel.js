// Sound (synthesized, nothing to download), vibration and rank names.

const RANKS = [
  [1, 'Drifter'], [3, 'Scavenger'], [5, 'Tinkerer'], [8, 'Settler'], [12, 'Ranger'],
  [16, 'Pathfinder'], [20, 'Warden'], [25, 'Outpost Chief'], [32, 'Wasteland Legend'],
];
export const rankFor = lvl => RANKS.filter(([l]) => lvl >= l).pop()[1];

let ctx = null, soundOn = false;
export function setSound(on) { soundOn = on; }
function tone(freq, start, dur, type = 'square', vol = 0.05) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime + start);
  g.gain.setValueAtTime(vol, ctx.currentTime + start);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start); o.stop(ctx.currentTime + start + dur + 0.02);
}
export function sfx(name) {
  if (!soundOn) return;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    switch (name) {
      case 'tab': tone(1200, 0, 0.03, 'square', 0.025); break;
      case 'type': tone(1800 + Math.random() * 400, 0, 0.012, 'square', 0.015); break;
      case 'done': tone(660, 0, 0.07); tone(990, 0.07, 0.12); break;
      case 'undo': tone(330, 0, 0.1, 'sawtooth', 0.03); break;
      case 'level': [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.09, 0.22, 'square', 0.045)); break;
      case 'perk': [784, 988, 1175].forEach((f, i) => tone(f, i * 0.12, 0.3, 'triangle', 0.07)); break;
      case 'alarm': tone(440, 0, 0.18, 'sawtooth', 0.04); tone(330, 0.2, 0.25, 'sawtooth', 0.04); break;
    }
  } catch {}
}
export function buzz(pattern) { try { navigator.vibrate?.(pattern); } catch {} }
