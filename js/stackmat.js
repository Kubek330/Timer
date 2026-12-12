/* CubeClock – odczyt timera Stackmat (SpeedStacks Gen3/Gen4/Gen5 i zgodne) przez wejście mikrofonowe.
 *
 * Timer wysyła po kablu sygnał szeregowy 1200 bit/s (8 bitów danych, bez parzystości, 1 bit stopu).
 * Ramka: znak stanu, 5 cyfr (Gen3: m ss cc) albo 6 cyfr (Gen4: m ss ccc), suma kontrolna (64 + suma cyfr), LF, CR.
 * Stany: 'I' wyzerowany, 'A' gotowy do startu, ' ' czas leci, 'S' zatrzymany, 'L'/'R' ręka na lewym/prawym polu, 'C' obie ręce.
 */
(function (root) {
  'use strict';

  const STATUS = ' ACILRS';
  const BAUD = 1200;

  /**
   * Dekoder działający na surowych próbkach audio. Biegunowość sygnału zależy od kabla i karty
   * dźwiękowej, więc dekodujemy jednocześnie obie i używamy tej, która daje poprawne ramki.
   */
  function createDecoder(sampleRate, onPacket, baud) {
    const bitLen = sampleRate / (baud || BAUD);
    const decay = Math.exp(-1 / (sampleRate * 0.4)); // obwiednia amplitudy
    let peak = 0;
    let level = 1;
    let run = 0;

    const lanes = [0, 1].map((invert) => ({
      invert,
      state: 'idle', k: 0, byte: 0,
      buf: [],
      good: 0,
      bytes: 0,      // bajty z poprawnym bitem stopu
      errors: 0,     // bajty z błędnym bitem stopu
      recent: [],    // ostatnie bajty (diagnostyka)
    }));

    function onByte(lane, b) {
      lane.bytes++;
      lane.recent.push(b);
      if (lane.recent.length > 24) lane.recent.shift();
      lane.buf.push(b);
      if (lane.buf.length > 16) lane.buf.shift();
      const n = lane.buf.length;
      if (n < 9) return;
      const a = lane.buf[n - 2];
      const z = lane.buf[n - 1];
      if (!((a === 10 && z === 13) || (a === 13 && z === 10))) return;
      // Gen4 (6 cyfr) albo Gen3 (5 cyfr)
      for (const digits of [6, 5]) {
        const len = digits + 4;
        if (n < len) continue;
        const p = lane.buf.slice(n - len, n - 2);
        const status = String.fromCharCode(p[0]);
        if (STATUS.indexOf(status) < 0) continue;
        const d = p.slice(1, 1 + digits).map((c) => c - 48);
        if (d.some((x) => x < 0 || x > 9)) continue;
        if (p[1 + digits] !== 64 + d.reduce((s, x) => s + x, 0)) continue;
        const ms = digits === 6
          ? d[0] * 60000 + (d[1] * 10 + d[2]) * 1000 + d[3] * 100 + d[4] * 10 + d[5]
          : d[0] * 60000 + (d[1] * 10 + d[2]) * 1000 + (d[3] * 10 + d[4]) * 10;
        lane.good++;
        lane.buf.length = 0;
        onPacket({ status, ms, gen: digits === 6 ? 4 : 3, invert: lane.invert, baud: baud || BAUD });
        return;
      }
    }

    // UART: bit startu 0, 8 bitów danych od najmłodszego, bit stopu 1; w spoczynku linia = 1
    function onBit(lane, bit) {
      if (lane.state === 'idle') {
        if (bit === 0) { lane.state = 'data'; lane.k = 0; lane.byte = 0; }
      } else if (lane.state === 'data') {
        lane.byte |= bit << lane.k;
        if (++lane.k === 8) lane.state = 'stop';
      } else {
        if (bit === 1) onByte(lane, lane.byte); else lane.errors++;
        lane.state = 'idle';
      }
    }

    function flushRun(lvl, len) {
      let bits = Math.round(len / bitLen);
      if (bits < 1) return; // krótkie zakłócenie
      if (bits > 40) bits = 40; // długa przerwa = spoczynek
      for (const lane of lanes) {
        const v = lane.invert ? 1 - lvl : lvl;
        for (let i = 0; i < bits; i++) onBit(lane, v);
      }
    }

    // Wykrywamy zbocza, a nie poziom: karta dźwiękowa ma na wejściu kondensator, więc poziom sygnału
    // "pływa" (długie ciągi tych samych bitów opadają do zera), ale skok przy zmianie bitu zawsze jest wyraźny.
    const k = Math.max(1, Math.round(bitLen / 4)); // odstęp próbek do liczenia skoku
    const ring = new Float32Array(k);
    let ri = 0;

    function push(samples) {
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const d = s - ring[ri]; // zmiana względem próbki sprzed k kroków
        ring[ri] = s;
        ri = (ri + 1) % k;
        const a = d < 0 ? -d : d;
        peak = a > peak ? a : peak * decay;
        const thr = Math.max(peak * 0.4, 0.01);
        let next = level;
        if (level === 1 && d < -thr) next = 0;
        else if (level === 0 && d > thr) next = 1;
        run++;
        if (next !== level) {
          flushRun(level, run);
          level = next;
          run = 0;
        }
      }
      // bardzo długi brak zmian: domykamy bieg, żeby ostatnia ramka nie czekała
      if (run > bitLen * 60) { flushRun(level, run); run = 0; }
    }

    return {
      push,
      stats: () => {
        // tor (biegunowość) z największą liczbą poprawnych bajtów
        const best = lanes.slice().sort((a, b) => (b.good - a.good) || (b.bytes - b.errors - (a.bytes - a.errors)))[0];
        return { baud: baud || BAUD, good: lanes.reduce((n, l) => n + l.good, 0), bytes: best.bytes, errors: best.errors, recent: best.recent.slice() };
      },
    };
  }

  /* ---------- diagnostyka: poziom sygnału, zbocza, szacowana prędkość, nagranie ---------- */
  function createAnalyzer(sampleRate) {
    const rec = new Float32Array(Math.round(sampleRate * 6)); // ostatnie 6 s sygnału
    let recPos = 0; let recFull = false;
    let peak = 0; let peakAge = 0;
    let level = 1; let run = 0; let edges = 0;
    const hist = new Uint32Array(400); // długości odcinków między zboczami (w próbkach)
    let windowStart = 0; let samplesSeen = 0;
    let lastRate = { edges: 0 };
    const k = Math.max(1, Math.round(sampleRate / 4800));
    const ring = new Float32Array(k); let ri = 0; let dpeak = 0;
    const decay = Math.exp(-1 / (sampleRate * 0.4));
    function push(x) {
      for (let i = 0; i < x.length; i++) {
        const v = x[i];
        rec[recPos++] = v; if (recPos === rec.length) { recPos = 0; recFull = true; }
        const a = v < 0 ? -v : v;
        if (a > peak) { peak = a; peakAge = 0; } else if (++peakAge > sampleRate / 2) { peak *= 0.9; }
        const d = v - ring[ri]; ring[ri] = v; ri = (ri + 1) % k;
        const ad = d < 0 ? -d : d;
        dpeak = ad > dpeak ? ad : dpeak * decay;
        const thr = Math.max(dpeak * 0.4, 0.01);
        let next = level;
        if (level === 1 && d < -thr) next = 0; else if (level === 0 && d > thr) next = 1;
        run++;
        if (next !== level) { edges++; if (run < hist.length) hist[run]++; level = next; run = 0; }
        samplesSeen++;
      }
      if (samplesSeen - windowStart >= sampleRate) { lastRate = { edges }; edges = 0; windowStart = samplesSeen; }
    }
    // najkrótszy często występujący odcinek = długość jednego bitu
    function baudEstimate() {
      const total = hist.reduce((s, v) => s + v, 0);
      if (total < 50) return 0;
      for (let i = 3; i < hist.length; i++) {
        let w = 0; for (let j = i; j < Math.min(hist.length, i + 4); j++) w += hist[j];
        if (w > total * 0.08) {
          let sum = 0; let cnt = 0; for (let j = i; j < Math.min(hist.length, i + 4); j++) { sum += j * hist[j]; cnt += hist[j]; }
          return Math.round(sampleRate / (sum / cnt));
        }
      }
      return 0;
    }
    function wav(seconds) {
      const n = Math.min(recFull ? rec.length : recPos, Math.round(sampleRate * seconds));
      const start = (recPos - n + rec.length) % rec.length;
      const buf = new ArrayBuffer(44 + n * 2); const dv = new DataView(buf);
      const str = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
      str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
      dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
      dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
      str(36, 'data'); dv.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) {
        const v = Math.max(-1, Math.min(1, rec[(start + i) % rec.length]));
        dv.setInt16(44 + i * 2, Math.round(v * 32767), true);
      }
      return new Blob([buf], { type: 'audio/wav' });
    }
    return { push, wav, info: () => ({ peak, edges: lastRate.edges, baud: baudEstimate(), sampleRate }) };
  }

  /* ---------- przechwytywanie dźwięku w przeglądarce ---------- */
  let ctx = null;
  let stream = null;
  let node = null;
  let lastPacket = 0;
  let decoders = [];
  let analyzer = null;
  let handlers = { packet: null, signal: null };

  async function start(deviceId, onPacket, onSignal) {
    stop();
    handlers = { packet: onPacket, signal: onSignal };
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    if (ctx.state === 'suspended') {
      // przeglądarka wznawia dźwięk dopiero po interakcji: pierwszy klik lub klawisz
      const resume = () => { if (ctx) ctx.resume(); window.removeEventListener('pointerdown', resume, true); window.removeEventListener('keydown', resume, true); };
      window.addEventListener('pointerdown', resume, true);
      window.addEventListener('keydown', resume, true);
      ctx.resume().catch(() => {});
    }
    const src = ctx.createMediaStreamSource(stream);
    const onP = (p) => {
      lastPacket = performance.now();
      if (handlers.packet) handlers.packet(p);
    };
    // Stackmat nadaje 1200 bit/s; część zgodnych timerów szybciej, więc słuchamy kilku prędkości naraz
    decoders = [1200, 2400, 4800].map((b) => createDecoder(ctx.sampleRate, onP, b));
    analyzer = createAnalyzer(ctx.sampleRate);
    // ScriptProcessor jest przestarzały, ale działa wszędzie i wystarcza przy tych prędkościach
    node = ctx.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = (e) => {
      const x = e.inputBuffer.getChannelData(0);
      analyzer.push(x);
      decoders.forEach((d) => d.push(x));
    };
    src.connect(node);
    node.connect(ctx.destination); // bez tego część przeglądarek nie wywołuje onaudioprocess (wyjście jest ciche)
    lastPacket = 0;
    return true;
  }

  function stop() {
    if (node) { try { node.disconnect(); } catch (e) { /* już odłączony */ } node = null; }
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    if (ctx) { try { ctx.close(); } catch (e) { /* już zamknięty */ } ctx = null; }
  }

  async function inputs() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const list = await navigator.mediaDevices.enumerateDevices();
    return list.filter((d) => d.kind === 'audioinput');
  }

  const api = {
    createDecoder,
    start,
    stop,
    inputs,
    running: () => !!ctx,
    // dane do panelu diagnostyki
    diagnostics: () => {
      if (!analyzer) return null;
      const info = analyzer.info();
      const st = decoders.map((d) => d.stats());
      const best = st.slice().sort((a, b) => (b.good - a.good) || (b.bytes - b.errors - (a.bytes - a.errors)))[0];
      return { ...info, frames: st.reduce((n, d) => n + d.good, 0), decoder: best };
    },
    recording: (seconds) => (analyzer ? analyzer.wav(seconds || 5) : null),
    state: () => (!ctx ? 'off' : ctx.state === 'suspended' ? 'suspended' : 'listening'),
    connected: () => lastPacket && performance.now() - lastPacket < 1000,
    supported: () => !!(root.navigator && navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
  };
  root.Stackmat = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
