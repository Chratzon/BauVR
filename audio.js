// Prozedurale Geräusche über die Web Audio API (keine Audiodateien nötig).
// Motor, Hydraulik, Drehwerk, Ketten, Fahrwarner, Graben, Auskippen, LKW.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function makeNoise(ctx, seconds, brown) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;   // tiefes, rumpelndes Rauschen
      d[i] = last * 3.5;
    } else {
      d[i] = w;
    }
  }
  return buf;
}

export class SoundSystem {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.enabled = true;
    this.rpm = 900;
    this.clankPhase = 0;
    this.alarmPhase = 0;
    this.clangTimer = 0;
    this.wasDigging = false;
  }

  // Muss aus einer Nutzeraktion (Tippen, Klick, Taste) heraus aufgerufen werden
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.white = makeNoise(ctx, 2, false);
    this.brown = makeNoise(ctx, 3, true);

    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.9 : 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    // --- Dieselmotor: Grundton, Unterton, Takt-Modulation, Rumpeln, Turbo ---
    const eng = this.eng = {};
    eng.out = this.gain(0, this.master);
    eng.am = this.gain(0.65, eng.out);
    eng.lp = this.filter('lowpass', 240, 0.8, eng.am);
    eng.o1 = this.osc('sawtooth', 45, this.gain(0.5, eng.lp));
    eng.o2 = this.osc('square', 22.5, this.gain(0.28, eng.lp));
    eng.lfo = this.osc('sine', 22.5, this.gain(0.35, eng.am.gain));
    eng.rumble = this.gain(0.5, eng.out);
    this.loop(this.brown, this.filter('bandpass', 90, 0.9, eng.rumble));
    eng.turboGain = this.gain(0, this.master);
    eng.turbo = this.osc('sine', 2600, eng.turboGain);

    // --- Hydraulik: Strömungsrauschen, Pumpenpfeifen, Druckbegrenzungsventil ---
    this.hydGain = this.gain(0, this.master);
    this.hydBp = this.filter('bandpass', 1000, 1.8, this.hydGain);
    this.loop(this.white, this.hydBp);
    this.whineGain = this.gain(0, this.master);
    this.whine = this.osc('sine', 420, this.whineGain);
    this.reliefGain = this.gain(0, this.master);
    this.loop(this.white, this.filter('bandpass', 3200, 9, this.reliefGain));

    // --- Drehwerk ---
    this.slewGain = this.gain(0, this.master);
    this.slew = this.osc('triangle', 70, this.filter('lowpass', 320, 0.7, this.slewGain));
    this.slewWhineGain = this.gain(0, this.master);
    this.slewWhine = this.osc('sine', 330, this.slewWhineGain);

    // --- Graben und Auskippen ---
    this.digGain = this.gain(0, this.master);
    this.loop(this.brown, this.filter('lowpass', 700, 0.7, this.digGain));
    this.gritGain = this.gain(0, this.master);
    this.loop(this.white, this.filter('bandpass', 2400, 1.4, this.gritGain));
    this.spillGain = this.gain(0, this.master);
    this.loop(this.brown, this.filter('lowpass', 380, 0.6, this.spillGain));
    this.whooshGain = this.gain(0, this.master);
    this.loop(this.white, this.filter('bandpass', 700, 0.8, this.whooshGain));

    // --- Fahrwarner (Piepser beim Fahren) ---
    this.alarmGain = this.gain(0, this.master);
    this.osc('square', 1150, this.filter('bandpass', 1150, 4, this.alarmGain));

    // --- LKW mit Richtungsklang ---
    this.truckPanner = ctx.createPanner();
    Object.assign(this.truckPanner, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 6, rolloffFactor: 1.2, maxDistance: 200 });
    this.truckPanner.connect(this.master);
    this.truckGain = this.gain(0.05, this.truckPanner);
    this.truckOsc = this.osc('sawtooth', 38, this.filter('lowpass', 200, 0.8, this.truckGain));
    this.truckRumble = this.gain(0.05, this.truckPanner);
    this.loop(this.brown, this.filter('bandpass', 110, 1, this.truckRumble));

    this.ready = true;
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
  }

  // ---------- Bausteine ----------
  gain(v, dest) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    g.connect(dest);
    return g;
  }
  filter(type, f, q, dest) {
    const b = this.ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    b.connect(dest);
    return b;
  }
  osc(type, f, dest) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.connect(dest);
    o.start();
    return o;
  }
  loop(buf, dest) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.loopStart = Math.random() * (buf.duration - 0.5);
    s.connect(dest);
    s.start(0, s.loopStart);
    return s;
  }
  // Nur bei echter Änderung neu planen; NaN/Unendlich werden ignoriert (würden eine Ausnahme werfen)
  set(param, v, tc = 0.05) {
    if (!Number.isFinite(v)) return;
    const last = param._bauvrLast;
    if (last !== undefined && Math.abs(v - last) <= Math.max(1e-4, Math.abs(last) * 0.01)) return;
    param._bauvrLast = v;
    param.setTargetAtTime(v, this.ctx.currentTime, tc);
  }
  // kurzer Rauschimpuls (Kettenglied, Steinchen, Schlag)
  burst(dest, freq, q, peak, dur, delay = 0) {
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource();
    s.buffer = this.white;
    const b = this.ctx.createBiquadFilter();
    b.type = 'bandpass';
    b.frequency.value = freq;
    b.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(b); b.connect(g); g.connect(dest);
    s.start(t, Math.random() * 1.5, dur + 0.05);
  }
  tone(dest, type, freq, peak, dur, delay = 0, endFreq) {
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // ---------- Einzelereignisse ----------
  event(name, strength = 1) {
    if (!this.ready) return;
    if (name === 'chime') {                      // Aufgabe erledigt
      this.tone(this.master, 'sine', 880, 0.12, 0.35);
      this.tone(this.master, 'sine', 1320, 0.12, 0.5, 0.15);
    } else if (name === 'horn') {                // LKW fährt ab
      for (const d of [0, 0.5]) {
        this.tone(this.truckPanner, 'sawtooth', 330, 0.25, 0.32, d);
        this.tone(this.truckPanner, 'sawtooth', 415, 0.2, 0.32, d);
      }
    } else if (name === 'airbrake') {            // LKW hält an
      this.burst(this.truckPanner, 3500, 0.6, 0.35, 0.9);
    } else if (name === 'thud') {                // Zähne treffen den Boden
      this.tone(this.master, 'sine', 70, 0.35 * strength, 0.25, 0, 40);
      this.burst(this.master, 500, 1, 0.25 * strength, 0.15);
    } else if (name === 'clang') {               // Material schlägt in die leere Mulde
      this.tone(this.truckPanner, 'triangle', 140, 0.3 * strength, 0.5, 0, 120);
      this.tone(this.truckPanner, 'sine', 233, 0.15 * strength, 0.35);
      this.burst(this.truckPanner, 600, 1.2, 0.3 * strength, 0.25);
    }
  }

  // ---------- Pro Bild ----------
  // s: { tl, tr, flow, relief, swing, cut, spill, toTruck, truckLoadFrac, truckSpeed, truckPos, listener }
  update(s, dt) {
    if (!this.ready || this.ctx.state !== 'running') return;
    if (!Number.isFinite(this.rpm)) this.rpm = 900;
    this.thudCooldown = Math.max(0, (this.thudCooldown || 0) - dt);
    const travel = (Math.abs(s.tl) + Math.abs(s.tr)) / 2;
    const load = clamp(s.flow * 0.75 + travel * 0.5 + (s.relief ? 0.5 : 0) + clamp(s.cut, 0, 1) * 0.5, 0, 1);

    // Motor: Drehzahl folgt der Last, beim Druckbegrenzen sackt sie leicht ab
    const target = 900 + 1000 * load - (s.relief ? 120 : 0);
    this.rpm += (target - this.rpm) * Math.min(1, dt * 2.2);
    const firing = this.rpm / 20;                // 6 Zylinder, Viertakt
    const e = this.eng;
    this.set(e.o1.frequency, firing, 0.03);
    this.set(e.o2.frequency, firing / 2, 0.03);
    this.set(e.lfo.frequency, firing / 2, 0.03);
    this.set(e.out.gain, 0.3 + 0.2 * load, 0.1);
    this.set(e.lp.frequency, 200 + 260 * load, 0.1);
    this.set(e.turbo.frequency, 1800 + this.rpm * 1.3, 0.2);
    this.set(e.turboGain.gain, 0.003 + 0.018 * load, 0.2);

    // Hydraulik
    this.set(this.hydGain.gain, 0.1 * s.flow, 0.04);
    this.set(this.hydBp.frequency, 700 + 1400 * s.flow, 0.06);
    this.set(this.whineGain.gain, 0.018 * s.flow, 0.06);
    this.set(this.whine.frequency, 380 + 320 * s.flow + this.rpm * 0.05, 0.08);
    this.set(this.reliefGain.gain, s.relief ? 0.07 : 0, 0.03);

    // Drehwerk
    const sw = Math.abs(s.swing);
    this.set(this.slewGain.gain, 0.12 * sw, 0.06);
    this.set(this.slew.frequency, 55 + 40 * sw, 0.08);
    this.set(this.slewWhineGain.gain, 0.012 * sw, 0.06);

    // Graben: Rumpeln, Knirschen, Schlag beim Eindringen
    const cut = clamp(s.cut * 0.9, 0, 0.5);
    this.set(this.digGain.gain, cut, 0.04);
    this.set(this.gritGain.gain, cut > 0 ? 0.03 + Math.random() * 0.08 * cut * 2 : 0, 0.02);
    const digging = s.cut > 0.01;
    if (digging && !this.wasDigging && this.thudCooldown <= 0) { this.event('thud', 0.8); this.thudCooldown = 0.5; }
    if (digging && Math.random() < dt * 6) this.burst(this.master, 1500 + Math.random() * 2500, 3, 0.08, 0.05);
    this.wasDigging = digging;

    // Auskippen: Rutschen, Rieseln, Schläge in der Mulde
    const sp = clamp(s.spill * 0.35, 0, 0.4);
    this.set(this.spillGain.gain, sp * (s.toTruck ? 0.7 : 1), 0.05);
    this.set(this.whooshGain.gain, sp * 0.15, 0.05);
    this.clangTimer -= dt;
    if (s.toTruck && s.spill > 0.05 && this.clangTimer <= 0) {
      this.event('clang', clamp(1 - s.truckLoadFrac * 1.5, 0.15, 1));
      this.clangTimer = 0.12 + Math.random() * 0.2;
    }

    // Ketten: Rasseln mit der Gliedfrequenz, Fahrwarner im Takt
    const links = travel * 1.8 / 0.21;           // Glieder pro Sekunde
    this.clankPhase += links * dt;
    if (this.clankPhase >= 1) {
      this.clankPhase -= Math.floor(this.clankPhase);
      this.burst(this.master, 450 + Math.random() * 500, 4, 0.06 + 0.06 * travel, 0.06);
      if (Math.random() < 0.15) this.burst(this.master, 2800 + Math.random() * 1500, 6, 0.03, 0.12); // Quietschen
    }
    if (travel > 0.05) {
      this.alarmPhase = (this.alarmPhase + dt) % 0.9;
      this.set(this.alarmGain.gain, this.alarmPhase < 0.45 ? 0.03 : 0, 0.01);
    } else {
      this.alarmPhase = 0;
      this.set(this.alarmGain.gain, 0, 0.02);
    }

    // LKW: Motor lauter beim Fahren, Position im Raum
    const ts = clamp(s.truckSpeed / 5, 0, 1);
    this.set(this.truckGain.gain, 0.05 + 0.2 * ts, 0.2);
    this.set(this.truckOsc.frequency, 36 + 22 * ts, 0.2);
    this.set(this.truckRumble.gain, 0.04 + 0.12 * ts, 0.2);
    this.place(this.truckPanner, s.truckPos);

    // Zuhörer = Kamera
    this.listenerTimer = (this.listenerTimer || 0) - dt;
    if (this.listenerTimer > 0) return;
    this.listenerTimer = 0.05;
    const L = this.ctx.listener, p = s.listener.pos, f = s.listener.fwd, u = s.listener.up;
    if (![p.x, p.y, p.z, f.x, f.y, f.z, u.x, u.y, u.z].every(Number.isFinite)) return;
    if (L.positionX) {
      const t = this.ctx.currentTime;
      L.positionX.setValueAtTime(p.x, t); L.positionY.setValueAtTime(p.y, t); L.positionZ.setValueAtTime(p.z, t);
      L.forwardX.setValueAtTime(f.x, t); L.forwardY.setValueAtTime(f.y, t); L.forwardZ.setValueAtTime(f.z, t);
      L.upX.setValueAtTime(u.x, t); L.upY.setValueAtTime(u.y, t); L.upZ.setValueAtTime(u.z, t);
    } else {
      L.setPosition(p.x, p.y, p.z);
      L.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z);
    }
  }
  place(panner, p) {
    if (panner.positionX) {
      const t = this.ctx.currentTime;
      panner.positionX.setValueAtTime(p.x, t);
      panner.positionY.setValueAtTime(p.y, t);
      panner.positionZ.setValueAtTime(p.z, t);
    } else {
      panner.setPosition(p.x, p.y, p.z);
    }
  }
  debug() {
    if (!this.ready) return { ready: false };
    return {
      ready: true, state: this.ctx.state, rpm: Math.round(this.rpm),
      hyd: +this.hydGain.gain.value.toFixed(3), relief: +this.reliefGain.gain.value.toFixed(3),
      slew: +this.slewGain.gain.value.toFixed(3), dig: +this.digGain.gain.value.toFixed(3),
      spill: +this.spillGain.gain.value.toFixed(3), alarm: +this.alarmGain.gain.value.toFixed(3),
      truck: +this.truckGain.gain.value.toFixed(3), master: +this.master.gain.value.toFixed(2),
    };
  }
}
