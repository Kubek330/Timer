// Test dekodera Stackmata na sztucznym sygnale (uruchomienie: node tools/stackmat_test.js)
// Generujemy ramki tak jak timer (UART 1200 bit/s), "przepuszczamy" je przez kartę dźwiękową
// (filtr górnoprzepustowy jak kondensator na wejściu mikrofonu), dodajemy szum i rozjazd zegara.
const path = require('path');
const Stackmat = require(path.join(__dirname, '..', 'js', 'stackmat.js'));

function packet(status, ms, gen) {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const digits = gen === 4
    ? [m, Math.floor(s / 10), s % 10, Math.floor((ms % 1000) / 100), Math.floor((ms % 100) / 10), ms % 10]
    : [m, Math.floor(s / 10), s % 10, Math.floor((ms % 1000) / 100), Math.floor((ms % 100) / 10)];
  const sum = 64 + digits.reduce((a, b) => a + b, 0);
  return [status.charCodeAt(0), ...digits.map((d) => 48 + d), sum, 10, 13];
}

function render(packets, opts) {
  const { rate, invert, amp, noise, hpHz, clock, gapBits, lpHz, baud } = opts;
  const bits = [];
  const idle = (n) => { for (let i = 0; i < n; i++) bits.push(1); };
  idle(30);
  packets.forEach((p) => {
    p.forEach((b) => {
      bits.push(0);
      for (let k = 0; k < 8; k++) bits.push((b >> k) & 1);
      bits.push(1);
      idle(Math.floor(Math.random() * 3));
    });
    idle(gapBits);
  });
  const spb = (rate / (baud || 1200)) * clock; // próbki na bit (z rozjazdem zegara timera)
  const out = new Float32Array(Math.ceil(bits.length * spb) + 10);
  const dt = 1 / rate;
  const rc = 1 / (2 * Math.PI * hpHz);
  const a = rc / (rc + dt);
  let prevX = 0; let prevY = 0; let lp = 0;
  const b = lpHz ? 1 - Math.exp(-2 * Math.PI * lpHz / rate) : 1; // dolnoprzepustowy (rozmyte zbocza)
  for (let i = 0; i < out.length; i++) {
    const bit = bits[Math.min(bits.length - 1, Math.floor(i / spb))];
    lp += b * ((bit ? 1 : -1) * amp * (invert ? -1 : 1) - lp);
    const x = lp;
    const y = a * (prevY + x - prevX); // kondensator sprzęgający
    prevX = x; prevY = y;
    out[i] = y + (Math.random() * 2 - 1) * noise;
  }
  return out;
}

let fails = 0;
const cases = [
  { name: 'Gen3 48 kHz', rate: 48000, gen: 3, invert: false },
  { name: 'Gen3 44.1 kHz odwrócony', rate: 44100, gen: 3, invert: true },
  { name: 'Gen4 48 kHz', rate: 48000, gen: 4, invert: false },
  { name: 'Gen4 44.1 kHz odwrócony, szum', rate: 44100, gen: 4, invert: true, noise: 0.08 },
  { name: 'Gen3 16 kHz (słaba karta), cichy', rate: 16000, gen: 3, invert: false, amp: 0.05, noise: 0.01 },
  { name: 'Gen3 zegar timera +3%', rate: 48000, gen: 3, invert: false, clock: 1.03 },
  { name: 'Gen3 zegar timera -3%, mocny filtr', rate: 48000, gen: 3, invert: true, clock: 0.97, hpHz: 80 },
  { name: 'Gen4 rozmyte zbocza (słaba karta)', rate: 44100, gen: 4, invert: false, lpHz: 3000, noise: 0.02 },
  { name: 'Gen3 rozmyte zbocza 16 kHz', rate: 16000, gen: 3, invert: true, lpHz: 2500 },
  { name: 'Gen3 2400 bit/s (szybszy timer)', rate: 48000, gen: 3, invert: true, baud: 2400 },
];
for (const c of cases) {
  // przebieg: wyzerowany, ręce na macie, gotowy, start, czas leci, stop
  const seq = [['I', 0], ['C', 0], ['A', 0], [' ', 0], [' ', 133], [' ', 1257], [' ', 9870], ['S', 12345], ['S', 12345], ['S', 65432]];
  const sent = seq.map(([st, ms]) => [st, c.gen === 3 ? Math.floor(ms / 10) * 10 : ms]);
  const got = [];
  const dec = Stackmat.createDecoder(c.rate, (p) => got.push([p.status, p.ms, p.gen]), c.baud || 1200);
  // dekodery pozostałych prędkości słuchają tego samego sygnału i nie mogą niczego "wymyślić"
  const wrong = []; const others = [1200, 2400, 4800].filter((b) => b !== (c.baud || 1200)).map((b) => Stackmat.createDecoder(c.rate, (p) => wrong.push(p), b));
  const samples = render(sent.map(([st, ms]) => packet(st, ms, c.gen)), {
    rate: c.rate, invert: c.invert, amp: c.amp || 0.5, noise: c.noise || 0.005, hpHz: c.hpHz || 25, clock: c.clock || 1, gapBits: 12, lpHz: c.lpHz, baud: c.baud,
  });
  for (let i = 0; i < samples.length; i += 2048) { dec.push(samples.subarray(i, i + 2048)); others.forEach((o) => o.push(samples.subarray(i, i + 2048))); }
  dec.push(new Float32Array(c.rate / 10));
  // timer nadaje bez przerwy, więc pierwsza ramka może zginąć, zanim dekoder złapie rytm; reszta musi być bezbłędna
  const match = (exp) => got.length === exp.length && got.every((g, i) => g[0] === exp[i][0] && g[1] === exp[i][1] && g[2] === c.gen);
  const ok = (match(sent) || match(sent.slice(1))) && wrong.length === 0;
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'BŁĄD ') + c.name.padEnd(42) + `ramki ${got.length}/${sent.length}` + (wrong.length ? `  fałszywe z innych prędkości: ${wrong.length}` : '') + (ok ? '' : '  ' + JSON.stringify(got)));
}
// szum bez sygnału nie może dawać fałszywych ramek
const junk = []; const dj = Stackmat.createDecoder(48000, (p) => junk.push(p));
const nz = new Float32Array(48000 * 5); for (let i = 0; i < nz.length; i++) nz[i] = (Math.random() * 2 - 1) * 0.3;
dj.push(nz);
console.log((junk.length ? 'BŁĄD ' : 'ok   ') + 'sam szum (5 s)'.padEnd(42) + `fałszywe ramki: ${junk.length}`);
if (junk.length) fails++;
process.exit(fails ? 1 : 0);
