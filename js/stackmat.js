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
  function createDecoder(sampleRate, onPacket) {
    const bitLen = sampleRate / BAUD;
    const decay = Math.exp(-1 / (sampleRate * 0.4)); // obwiednia amplitudy
    let peak = 0;
    let level = 1;
    let run = 0;

    const lanes = [0, 1].map((invert) => ({
      invert,
      state: 'idle', k: 0, byte: 0,
      buf: [],
      good: 0,
    }));

    function onByte(lane, b) {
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
        onPacket({ status, ms, gen: digits === 6 ? 4 : 3, invert: lane.invert });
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
        if (bit === 1) onByte(lane, lane.byte);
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

    return { push, stats: () => ({ peak, good: lanes.map((l) => l.good) }) };
  }

  /* ---------- przechwytywanie dźwięku w przeglądarce ---------- */
  let ctx = null;
  let stream = null;
  let node = null;
  let lastPacket = 0;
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
    const dec = createDecoder(ctx.sampleRate, (p) => {
      lastPacket = performance.now();
      if (handlers.packet) handlers.packet(p);
    });
    // ScriptProcessor jest przestarzały, ale działa wszędzie i wystarcza przy 1200 bit/s
    node = ctx.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = (e) => dec.push(e.inputBuffer.getChannelData(0));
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
    state: () => (!ctx ? 'off' : ctx.state === 'suspended' ? 'suspended' : 'listening'),
    connected: () => lastPacket && performance.now() - lastPacket < 1000,
    supported: () => !!(root.navigator && navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
  };
  root.Stackmat = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
