// 程序化生成的背景音乐：八音盒版《Jingle Bells》(公有领域旋律) + 低音伴奏 + 雪橇铃
// 全部用 Web Audio API 实时合成，不需要任何音频文件，也不需要联网。

type MelodyNote = { n: string; d: number };

// 《Jingle Bells》副歌，每项：音名 + 拍数（1 拍 = 1 个四分音符），共 16 小节 64 拍
const MELODY: MelodyNote[] = [
  // Jingle bells, jingle bells, jingle all the way
  { n: 'E5', d: 1 }, { n: 'E5', d: 1 }, { n: 'E5', d: 2 },
  { n: 'E5', d: 1 }, { n: 'E5', d: 1 }, { n: 'E5', d: 2 },
  { n: 'E5', d: 1 }, { n: 'G5', d: 1 }, { n: 'C5', d: 1 }, { n: 'D5', d: 1 },
  { n: 'E5', d: 4 },
  // Oh what fun it is to ride in a one horse open sleigh
  { n: 'F5', d: 1 }, { n: 'F5', d: 1 }, { n: 'F5', d: 1.5 }, { n: 'F5', d: 0.5 },
  { n: 'F5', d: 1 }, { n: 'E5', d: 1 }, { n: 'E5', d: 1.5 }, { n: 'E5', d: 0.5 },
  { n: 'E5', d: 1 }, { n: 'D5', d: 1 }, { n: 'D5', d: 1.5 }, { n: 'E5', d: 0.5 },
  { n: 'D5', d: 2 }, { n: 'G5', d: 2 },
  // 再来一遍副歌
  { n: 'E5', d: 1 }, { n: 'E5', d: 1 }, { n: 'E5', d: 2 },
  { n: 'E5', d: 1 }, { n: 'E5', d: 1 }, { n: 'E5', d: 2 },
  { n: 'E5', d: 1 }, { n: 'G5', d: 1 }, { n: 'C5', d: 1 }, { n: 'D5', d: 1 },
  { n: 'E5', d: 4 },
  { n: 'F5', d: 1 }, { n: 'F5', d: 1 }, { n: 'F5', d: 1.5 }, { n: 'F5', d: 0.5 },
  { n: 'F5', d: 1 }, { n: 'E5', d: 1 }, { n: 'E5', d: 1.5 }, { n: 'E5', d: 0.5 },
  { n: 'G5', d: 1 }, { n: 'G5', d: 1 }, { n: 'F5', d: 1 }, { n: 'D5', d: 1 },
  { n: 'C5', d: 4 },
];

// 每小节低音根音（16 小节，与旋律和声大致对应）
const BASS: string[] = [
  'C3', 'C3', 'C3', 'C3',
  'F3', 'C3', 'G3', 'G3',
  'C3', 'C3', 'C3', 'C3',
  'F3', 'C3', 'G3', 'C3',
];

const LOOP_BEATS = 64;
const TEMPO_BPM = 122;

const SEMITONES: Record<string, number> = {
  C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11,
};

function noteToMidi(name: string): number {
  const m = /^([A-G]#?)(-?\d)$/.exec(name);
  if (!m) return 60;
  return 12 * (parseInt(m[2], 10) + 1) + SEMITONES[m[1]];
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

type MusicEvent = {
  beat: number; // 在循环内第几拍开始
  durBeats: number;
  midi: number;
  kind: 'melody' | 'bass' | 'jingle';
};

function buildEvents(): MusicEvent[] {
  const events: MusicEvent[] = [];

  // 旋律
  let beat = 0;
  for (const note of MELODY) {
    events.push({ beat, durBeats: note.d, midi: noteToMidi(note.n), kind: 'melody' });
    beat += note.d;
  }

  // 低音：每小节第 1 拍
  BASS.forEach((n, bar) => {
    events.push({ beat: bar * 4, durBeats: 3.5, midi: noteToMidi(n), kind: 'bass' });
  });

  // 雪橇铃：每小节第 2、4 拍打一下
  for (let bar = 0; bar < BASS.length; bar++) {
    events.push({ beat: bar * 4 + 1, durBeats: 0.4, midi: 0, kind: 'jingle' });
    events.push({ beat: bar * 4 + 3, durBeats: 0.4, midi: 0, kind: 'jingle' });
  }

  events.sort((a, b) => a.beat - b.beat);
  return events;
}

export class BackgroundMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private events: MusicEvent[] = buildEvents();
  private timer: number | null = null;
  private nextLoopTime = 0;
  private beatSec = 60 / TEMPO_BPM;

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return null;
    const ctx: AudioContext = new Ctor();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
    this.master = master;

    // 预生成 1 秒白噪声，用于雪橇铃
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buf;
    return ctx;
  }

  /** 开始/恢复播放（需在用户手势回调或已获得自动播放权限时调用） */
  async start() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      await ctx.resume();
    } catch {
      // 自动播放被拦截时忽略，等首次用户手势再恢复
    }
    if (ctx.state !== 'running') return;
    if (this.timer === null) {
      // 只有第一次启动才从「当前时间 + 一点余量」开始；暂停后恢复沿用已排好的时间轴，避免音符重叠
      if (this.nextLoopTime === 0 || this.nextLoopTime < ctx.currentTime - 0.05) {
        this.nextLoopTime = ctx.currentTime + 0.15;
      }
      this.tick();
      this.timer = window.setInterval(() => this.tick(), 60);
    }
  }

  /** 暂停（保留上下文与已排程的音符，恢复时接着播） */
  async pause() {
    if (!this.ctx) return;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    try {
      await this.ctx.suspend();
    } catch {
      // ignore
    }
  }

  dispose() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
      this.master = null;
    }
  }

  private tick() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const loopDur = LOOP_BEATS * this.beatSec;
    // 提前排好下一轮循环（留出足够余量，避免计时器抖动造成卡顿）
    let guard = 0;
    while (this.nextLoopTime < ctx.currentTime + 0.6 && guard++ < 4) {
      this.scheduleLoop(this.nextLoopTime);
      this.nextLoopTime += loopDur;
    }
  }

  private scheduleLoop(loopStart: number) {
    for (const ev of this.events) {
      const t = loopStart + ev.beat * this.beatSec;
      if (ev.kind === 'melody') this.playBell(t, ev.midi, ev.durBeats * this.beatSec, 0.16);
      else if (ev.kind === 'bass') this.playBass(t, ev.midi, ev.durBeats * this.beatSec);
      else this.playJingle(t);
    }
  }

  // 八音盒 / 铃铛音色：基频 + 两个高频泛音，快速起音 + 指数衰减
  private playBell(time: number, midi: number, durSec: number, volume: number) {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const freq = midiToFreq(midi);
    const decay = Math.max(durSec * 1.15, 0.45);

    const partials: Array<[number, number]> = [
      [1, 1],
      [2.0, 0.32],
      [3.01, 0.12],
    ];
    for (const [ratio, amp] of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.exponentialRampToValueAtTime(volume * amp, time + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, time + decay * (ratio > 1 ? 0.55 : 1));
      osc.connect(g).connect(master);
      osc.start(time);
      osc.stop(time + decay + 0.05);
    }
  }

  // 柔和低音
  private playBass(time: number, midi: number, durSec: number) {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = midiToFreq(midi);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(0.10, time + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, time + durSec * 0.9);
    osc.connect(g).connect(master);
    osc.start(time);
    osc.stop(time + durSec + 0.05);
  }

  // 雪橇铃：一小段高通噪声，听起来像 "jingle" 的铃串声
  private playJingle(time: number) {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6500;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 8200;
    bp.Q.value = 0.9;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(0.035, time + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);

    src.connect(hp).connect(bp).connect(g).connect(master);
    src.start(time);
    src.stop(time + 0.25);
  }
}