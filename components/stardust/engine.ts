// 星光圣诞 · 渲染引擎
// 移植自参考站（粉色星尘圣诞树 + 星芒 + 飘雪 + 烟花 + 星尘祝福文字），
// 用原生 WebGL 点精灵 + 2D Canvas 叠层实现，不依赖任何外部库/外部资源。
// 对外暴露手势/按钮可调用的方法：颜色主题、聚拢/散开、飘雪、烟花、重播。

export type Palette = 'pink' | 'gold' | 'blue';

export interface Wish {
  lines: string;
  sender: string;
  date: string;
  color: Palette;
}

export const PALETTES: Palette[] = ['pink', 'gold', 'blue'];
export const PALETTE_NAMES: Record<Palette, string> = {
  pink: '玫瑰粉',
  gold: '香槟金',
  blue: '冰川蓝',
};
export const PALETTE_COLORS: Record<Palette, [number, number, number]> = {
  pink: [1, 0.5, 0.79],
  gold: [1, 0.73, 0.36],
  blue: [0.4, 0.7, 1],
};

function rand(a = 1, b?: number): number {
  return b === undefined ? Math.random() * a : a + Math.random() * (b - a);
}
function clamp(x: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, x));
}
function smooth(a: number, b: number, x: number): number {
  x = clamp((x - a) / (b - a), 0, 1);
  return x * x * (3 - 2 * x);
}

interface LetterPoint {
  x: number;
  y: number;
  a: number;
  r: number;
  phase: number;
  appear: number;
}
interface FireworkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  c: [number, number, number];
}
interface Launch {
  x: number;
  y: number;
  tx: number;
  ty: number;
  vy: number;
  trail: [number, number][];
}
interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  drift: number;
  phase: number;
  alpha: number;
}

const VERT_SRC = `
precision highp float;
attribute vec3 aPosition;attribute vec3 aColor;attribute float aSize;attribute float aKind;
uniform vec2 uResolution;uniform float uDpr;uniform float uTime;uniform float uRotation;uniform float uMobile;uniform float uBurst;uniform vec3 uTint;
varying vec4 vColor;
void main(){
vec3 p=aPosition;float t=uTime;float aspect=uResolution.x/uResolution.y;float kind=aKind;
float visibility=1.;vec3 color=aColor;float size=aSize;
if(kind<2.5){
float a=uRotation+t*.11;float c=cos(a),s=sin(a);p.xz=mat2(c,-s,s,c)*p.xz;
float build=smoothstep(.6,5.4,t);float explode=(1.-build)*(.55+sin(aPosition.y*44.+aSize)*.1)+uBurst;
p+=normalize(vec3(aPosition.x+.001,aPosition.y+.13,aPosition.z+.001))*explode;
visibility=smoothstep(.3,1.8,t)*(1.-uBurst*.8);
if(kind<.5){color*=uTint*1.4;visibility*=.68+.32*sin(aSize*9.+t*1.7+aPosition.y*30.);}
if(kind>1.5){visibility*=smoothstep(1.4,4.8,t);color*=mix(vec3(1.),uTint,.45);}
float center=mix(-.077*aspect,0.,uMobile);
p.x+=center;p.y=mix(p.y,p.y*.76-.105,uMobile);
p.y+=p.z*.15;size*=1.+p.z*.4;
}else if(kind<3.5){
p.x=mod(p.x+aspect*.5+sin(t*.055+aSize)*.01,aspect)-aspect*.5;
p.y=mod(p.y+.5-t*(.004+aSize*.0018),1.)-.5;
visibility=(.6+.4*sin(t*.7+aPosition.x*50.))*smoothstep(.3,4.,t);size*=.85;
}else{
p.y+=sin(t*.4+aPosition.x*12.)*.003;visibility=smoothstep(1.,5.,t)*(.5+.5*sin(t*.5+aSize*12.));color*=mix(vec3(1.),uTint,.55);
p.x+=mix(-.077*aspect,0.,uMobile);p.y=mix(p.y,p.y*.76-.105,uMobile);
}
gl_Position=vec4(p.x*2./aspect,p.y*2.,0.,1.);gl_PointSize=clamp(size*uDpr,.7,16.);
vColor=vec4(color,visibility);
}`;

const FRAG_SRC = `
precision mediump float;varying vec4 vColor;
void main(){float d=length(gl_PointCoord-vec2(.5))*2.;if(d>1.)discard;float light=exp(-d*d*4.5);gl_FragColor=vec4(vColor.rgb,light*vColor.a);}`;

export class StardustEngine {
  private scene: HTMLElement;
  private canvas: HTMLCanvasElement;
  private overlay: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private gl: WebGLRenderingContext | null;

  private W = 1;
  private H = 1;
  private dpr = 1;
  private mobile = false;

  private start = performance.now();
  private last = 0;
  private rotation = 0;
  private goalRotation = 0;
  private drag = false;
  private moved = false;
  private dragX = 0;

  private palette: Palette;
  private autoFireworks = true;
  private snowEnabled = true;
  private wish: Wish;
  private letterPoints: LetterPoint[] = [];
  private fireworks: FireworkParticle[] = [];
  private launches: Launch[] = [];
  private nextFire = 15;
  private scatter = 0;
  private scatterGoal = 0;
  private flakes: Flake[] = [];
  private snowSprite: HTMLCanvasElement | null = null;

  private program: WebGLProgram | null = null;
  private buffer: WebGLBuffer | null = null;
  private n = 0;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private fallbackGroups: number[][][] = [];

  private rafId = 0;
  private disposed = false;
  private abort = new AbortController();

  constructor(
    scene: HTMLElement,
    canvas: HTMLCanvasElement,
    overlay: HTMLCanvasElement,
    initialWish: Wish
  ) {
    this.scene = scene;
    this.canvas = canvas;
    this.overlay = overlay;
    this.wish = { ...initialWish };
    this.palette = initialWish.color;
    const c2d = overlay.getContext('2d');
    if (!c2d) throw new Error('2D canvas unavailable');
    this.ctx = c2d;

    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: false,
        premultipliedAlpha: false,
      }) as WebGLRenderingContext | null;
    } catch {
      gl = null;
    }
    this.gl = gl;

    if (gl) this.initGL(gl);
    else canvas.hidden = true;

    this.bindPointer();
    window.addEventListener('resize', this.onResize, { signal: this.abort.signal });
    this.resize();
    if (document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!this.disposed) this.buildLetter();
      });
    }
    this.rafId = requestAnimationFrame(this.frame);
  }

  // ---------- WebGL ----------
  private initGL(gl: WebGLRenderingContext) {
    const compile = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s) || 'shader compile error');
      }
      return s;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT_SRC));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'program link error');
    }
    gl.useProgram(program);
    this.program = program;
    for (const name of ['uResolution', 'uDpr', 'uTime', 'uRotation', 'uMobile', 'uBurst', 'uTint']) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const aPos = gl.getAttribLocation(program, 'aPosition');
    const aColor = gl.getAttribLocation(program, 'aColor');
    const aSize = gl.getAttribLocation(program, 'aSize');
    const aKind = gl.getAttribLocation(program, 'aKind');
    const layout: [number, number, number][] = [
      [aPos, 3, 0],
      [aColor, 3, 12],
      [aSize, 1, 24],
      [aKind, 1, 28],
    ];
    for (const [loc, size, offset] of layout) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 32, offset);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.disable(gl.DEPTH_TEST);
  }

  private buildUniverse() {
    const gl = this.gl;
    const aspect = this.W / this.H;
    const data: number[] = [];
    const push = (x: number, y: number, z: number, r: number, g: number, b: number, size: number, kind: number) =>
      data.push(x, y, z, r, g, b, size, kind);
    const mobile = this.mobile;
    const count = gl ? (mobile ? 21000 : 35000) : mobile ? 13000 : 22000;

    // 1) 树体：锥形星尘云（带轻微层叠起伏）
    for (let i = 0; i < count; i++) {
      const h = Math.pow(rand(), 0.92);
      const angle = rand(Math.PI * 2);
      const rad = (1 - h) * 0.235 + 0.003;
      const tier = 0.8 + 0.2 * Math.sin(h * 85 + Math.sin(angle * 3) * 0.6);
      const shell = rand() < 0.78 ? rand(0.87, 1) : Math.sqrt(rand());
      const radius = rad * tier * shell;
      const bright = rand() < 0.025;
      const l = rand(0.13, 0.55);
      push(
        Math.cos(angle) * radius,
        -0.3 + h * 0.55,
        Math.sin(angle) * radius,
        l * (bright ? 1.6 : 1),
        l * (bright ? 1.3 : 0.72),
        l * (bright ? 1.4 : 1.05),
        bright ? rand(1.3, 2.4) : rand(0.65, 1.5),
        0
      );
    }
    // 2) 香槟金螺旋丝带
    for (let i = 0; i < 4800; i++) {
      const h = i / 4800;
      const a = h * Math.PI * 2 * 5.2;
      const rad = 0.258 * Math.pow(1 - h, 0.9) + 0.006;
      const r = rad + rand(-0.0018, 0.0018);
      const l = rand(0.25, 0.9);
      push(
        Math.cos(a) * r,
        -0.3 + h * 0.55 + rand(-0.001, 0.001),
        Math.sin(a) * r,
        l,
        l * 0.84,
        l * 0.63,
        rand(0.8, 1.7),
        1
      );
    }
    // 3) 淡紫点缀丝带
    for (let i = 0; i < 3600; i++) {
      const h = rand();
      const a = h * Math.PI * 2 * 11;
      const rad = 0.22 * (1 - h) * rand(0.88, 1.04);
      const l = rand(0.15, 0.4);
      push(
        Math.cos(a) * rad,
        -0.3 + h * 0.55 + rand(-0.005, 0.005),
        Math.sin(a) * rad,
        l,
        l * 0.65,
        l * 0.85,
        rand(0.65, 1.4),
        2
      );
    }
    // 4) 缓缓飘落的背景星雪
    for (let i = 0; i < (mobile ? 3000 : 6500); i++) {
      const l = rand(0.12, 0.85);
      push(
        rand(-aspect / 2, aspect / 2),
        rand(-0.5, 0.5),
        0,
        l * 0.82,
        l * 0.87,
        l,
        rand() < 0.045 ? rand(2, 3.8) : rand(0.6, 1.8),
        3
      );
    }
    // 5) 树底柔光
    for (let i = 0; i < (mobile ? 6000 : 12000); i++) {
      const r = Math.pow(rand(), 0.65) * 0.64;
      const a = rand(Math.PI * 2);
      const l = (1 - r / 0.67) * rand(0.18, 0.65);
      push(
        Math.cos(a) * r,
        -0.313 + Math.sin(a) * r * 0.2 + rand(-0.012, 0.012),
        0,
        l,
        l * 0.55,
        l * 0.8,
        rand(0.6, 1.5),
        4
      );
    }
    this.n = data.length / 8;

    if (!gl) {
      this.fallbackGroups = Array.from({ length: 25 }, () => []);
      for (let i = 0; i < data.length; i += 8) {
        const k = data[i + 7];
        const level = Math.min(4, Math.floor(data[i + 3] * 6));
        this.fallbackGroups[k * 5 + level].push(data.slice(i, i + 8));
      }
      return;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  }

  // ---------- 星尘祝福文字 ----------
  private buildLetter() {
    const W = this.W;
    const H = this.H;
    const mobile = this.mobile;
    const points: LetterPoint[] = [];
    const c = document.createElement('canvas');
    const cx = c.getContext('2d', { willReadFrequently: true });
    if (!cx) return;
    c.width = Math.ceil(W);
    c.height = Math.ceil(H);

    const font = mobile ? clamp(W * 0.045, 16, 23) : clamp(W * 0.029, 24, 48);
    const lineHeight = font * (mobile ? 1.65 : 1.7);
    const x = mobile ? W * 0.12 : W * 0.633;
    const y = mobile ? H * 0.267 : H * 0.315;
    const textWidth = mobile ? W * 0.76 : W * 0.34;

    cx.textBaseline = 'middle';
    cx.fillStyle = '#fff';
    const fontStr = (f: number) => `400 ${f}px "Noto Serif CJK SC", "Songti SC", "SimSun", serif`;

    const lines = this.wish.lines.split('\n').filter(Boolean);
    if (lines.length === 0) lines.push('圣诞快乐');
    let delay = 6.2;

    const addText = (text: string, xx: number, yy: number, f: number, maxWidth: number, d: number) => {
      cx.clearRect(0, 0, W, H);
      cx.font = fontStr(f);
      const measured = cx.measureText(text).width;
      const scale = Math.min(1, maxWidth / Math.max(1, measured));
      cx.save();
      cx.translate(xx, yy);
      cx.scale(scale, 1);
      cx.fillText(text, 0, 0);
      cx.restore();
      const pixels = cx.getImageData(0, 0, W, H).data;
      const step = mobile ? 1.65 : 1.9;
      const pxEnd = Math.min(W, xx + Math.min(measured, maxWidth) + 3);
      const pyStart = Math.max(0, Math.floor(yy - f));
      const pyEnd = Math.min(H, yy + f);
      const cw = Math.ceil(W);
      for (let py = pyStart; py < pyEnd; py += step) {
        for (let px = Math.max(0, Math.floor(xx)); px < pxEnd; px += step) {
          const alpha = pixels[(Math.floor(py) * cw + Math.floor(px)) * 4 + 3];
          if (alpha > 70 && rand() > 0.23) {
            points.push({
              x: px + rand(-0.6, 0.6),
              y: py + rand(-0.5, 0.5),
              a: rand(0.32, 0.95),
              r: rand(0.55, 1.1),
              phase: rand(6.28),
              appear: d + ((px - xx) / Math.min(measured, maxWidth)) * 1.9,
            });
          }
        }
      }
    };

    for (let i = 0; i < lines.length; i++) {
      addText(lines[i], x, y + i * lineHeight, font, textWidth, delay);
      delay += 2.3;
    }
    if (this.wish.date || this.wish.sender) {
      const sy = y + (lines.length + 0.25) * lineHeight;
      const small = font * 0.63;
      const signature = `—— ${this.wish.sender}`;
      const date = this.wish.date;
      const sw = cx.measureText(signature).width * 0.63;
      addText(
        signature,
        mobile ? x + textWidth * 0.45 : W * 0.97 - Math.min(textWidth, sw),
        sy,
        small,
        textWidth * 0.66,
        delay + 0.5
      );
      if (date) {
        addText(
          date,
          mobile ? x + textWidth * 0.52 : W * 0.97 - cx.measureText(date).width,
          sy + font * 1.1,
          small * 0.94,
          textWidth * 0.5,
          delay + 1.4
        );
      }
    }
    this.letterPoints = points;
  }

  // ---------- 飘雪 ----------
  private initSnow() {
    const sprite = document.createElement('canvas');
    sprite.width = 64;
    sprite.height = 64;
    const sc = sprite.getContext('2d');
    if (sc) {
      const g = sc.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,246,250,0.95)');
      g.addColorStop(0.28, 'rgba(255,214,236,0.55)');
      g.addColorStop(0.65, 'rgba(255,190,224,0.12)');
      g.addColorStop(1, 'rgba(255,190,224,0)');
      sc.fillStyle = g;
      sc.fillRect(0, 0, 64, 64);
    }
    this.snowSprite = sprite;

    const count = this.mobile ? 36 : 64;
    const flakes: Flake[] = [];
    for (let i = 0; i < count; i++) {
      const big = rand() < 0.1;
      flakes.push({
        x: rand(0, this.W),
        y: rand(0, this.H),
        r: big ? rand(3.5, 6.5) : rand(1.1, 2.6),
        vy: big ? rand(7, 15) : rand(16, 40),
        drift: rand(6, 20),
        phase: rand(6.28),
        alpha: big ? rand(0.1, 0.2) : rand(0.32, 0.62),
      });
    }
    this.flakes = flakes;
  }

  private drawSnow(dt: number, t: number) {
    const ctx = this.ctx;
    const sprite = this.snowSprite;
    if (!sprite) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const W = this.W;
    const H = this.H;
    for (const f of this.flakes) {
      f.y += f.vy * dt;
      f.x += Math.sin(t * 0.6 + f.phase) * f.drift * dt;
      if (f.y - f.r * 2 > H) {
        f.y = -f.r * 2;
        f.x = rand(0, W);
      }
      if (f.x < -30) f.x = W + 20;
      else if (f.x > W + 30) f.x = -20;
      const a = f.alpha * (0.65 + 0.35 * Math.sin(t * 1.4 + f.phase));
      ctx.globalAlpha = a;
      const size = f.r * 4;
      ctx.drawImage(sprite, f.x - size / 2, f.y - size / 2, size, size);
    }
    ctx.restore();
  }

  // ---------- 烟花 ----------
  burstAt(x: number, y: number, force = false) {
    const count = this.mobile ? 95 : 170;
    const hue: [number, number, number] = rand() < 0.5 ? [255, 219, 160] : [255, 160, 210];
    for (let i = 0; i < count; i++) {
      const a = rand(6.28);
      const speed = rand(18, 110) * (force ? 1 : 0.8);
      this.fireworks.push({
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life: rand(1.5, 3.8),
        max: 3.8,
        size: rand(0.6, 1.5),
        c: hue,
      });
    }
  }

  private launchAt(x: number, y: number) {
    this.launches.push({
      x: clamp(x, this.W * 0.05, this.W * 0.95),
      y: this.H * 0.87,
      tx: clamp(x + rand(-20, 20), this.W * 0.05, this.W * 0.95),
      ty: clamp(y, this.H * 0.05, this.H * 0.6),
      vy: -rand(260, 350),
      trail: [],
    });
  }

  /** 手势触发：在指定屏幕坐标来一场多枚烟花 + 立即绽放一朵 */
  fireworkShow(x: number, y: number) {
    for (let i = 0; i < 3; i++) {
      this.launchAt(x + rand(-90, 90), y + rand(-50, 30));
    }
    this.burstAt(x, y, true);
  }

  private drawFireworks(dt: number, t: number) {
    const ctx = this.ctx;
    const H = this.H;
    const W = this.W;
    for (let i = this.launches.length - 1; i >= 0; i--) {
      const p = this.launches[i];
      p.trail.push([p.x, p.y]);
      if (p.trail.length > 22) p.trail.shift();
      p.y += p.vy * dt;
      p.x += (p.tx - p.x) * dt;
      for (let j = 0; j < p.trail.length; j++) {
        ctx.fillStyle = `rgba(255,215,156,${(j / p.trail.length) * 0.65})`;
        ctx.fillRect(p.trail[j][0], p.trail[j][1], 1, j * 0.07 + 1);
      }
      ctx.shadowBlur = 12;
      ctx.shadowColor = '#ffdaaa';
      ctx.fillStyle = '#fff3d1';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.4, 0, 6.28);
      ctx.fill();
      ctx.shadowBlur = 0;
      if (p.y <= p.ty) {
        this.burstAt(p.x, p.y);
        this.launches.splice(i, 1);
      }
    }
    for (let i = this.fireworks.length - 1; i >= 0; i--) {
      const p = this.fireworks[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.fireworks.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.pow(0.75, dt);
      p.vy = p.vy * Math.pow(0.8, dt) + 17 * dt;
      const a = Math.min(1, p.life * 0.7) * (rand() > 0.1 ? 1 : 0.3);
      ctx.fillStyle = `rgba(${p.c.join(',')},${a})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, 6.28);
      ctx.fill();
      if (p.size > 1.3) {
        ctx.fillStyle = `rgba(${p.c.join(',')},${a * 0.12})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 3, 0, 6.28);
        ctx.fill();
      }
    }
    if (this.autoFireworks && t > this.nextFire && !document.hidden) {
      this.launchAt(rand(W * 0.1, W * 0.85), rand(H * 0.06, H * 0.23));
      this.nextFire = t + rand(5, 9);
    }
  }

  // ---------- 每帧 ----------
  private frame = (now: number) => {
    if (this.disposed) return;
    const t = (now - this.start) / 1000;
    const dt = Math.min((now - this.last) / 1000 || 0.016, 0.05);
    this.last = now;
    this.rotation += (this.goalRotation - this.rotation) * 0.045;
    this.scatter += (this.scatterGoal - this.scatter) * 0.055;

    const ctx = this.ctx;
    const W = this.W;
    const H = this.H;
    const mobile = this.mobile;
    const gl = this.gl;
    ctx.clearRect(0, 0, W, H);

    if (gl && this.program) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.program);
      gl.uniform2f(this.uniforms.uResolution, W, H);
      gl.uniform1f(this.uniforms.uDpr, this.dpr);
      gl.uniform1f(this.uniforms.uTime, t);
      gl.uniform1f(this.uniforms.uRotation, this.rotation);
      gl.uniform1f(this.uniforms.uMobile, mobile ? 1 : 0);
      gl.uniform1f(this.uniforms.uBurst, this.scatter);
      gl.uniform3fv(this.uniforms.uTint, PALETTE_COLORS[this.palette]);
      gl.drawArrays(gl.POINTS, 0, this.n);
    } else {
      this.drawFallback(t);
    }

    const build = smooth(2, 5, t) * (1 - this.scatter * 0.7);
    if (build > 0) {
      // 沿金色螺旋移动的 5 颗大亮点
      for (let j = 0; j < 5; j++) {
        const h = (t * 0.026 + j * 0.2) % 1;
        const a = h * Math.PI * 2 * 5.2 + this.rotation + t * 0.11;
        const r = 0.258 * Math.pow(1 - h, 0.9) + 0.006;
        const px = (Math.cos(a) * r - (mobile ? 0 : 0.077 * (W / H))) * H + W / 2;
        let py = -0.3 + h * 0.55 + Math.sin(a) * r * 0.15;
        if (mobile) py = py * 0.76 - 0.105;
        const sy = H / 2 - py * H;
        const g = ctx.createRadialGradient(px, sy, 0, px, sy, 8);
        g.addColorStop(0, `rgba(255,247,216,${build})`);
        g.addColorStop(0.2, `rgba(255,228,175,${0.7 * build})`);
        g.addColorStop(1, 'rgba(255,213,169,0)');
        ctx.fillStyle = g;
        ctx.fillRect(px - 8, sy - 8, 16, 16);
      }
    }

    // 飘雪
    if (this.snowEnabled && t > 1.0 && build > 0) this.drawSnow(dt, t);

    // 星尘祝福文字
    const rgb =
      this.palette === 'blue' ? '181,214,255' : this.palette === 'gold' ? '255,223,176' : '255,192,222';
    for (const p of this.letterPoints) {
      const a = smooth(p.appear, p.appear + 0.8, t) * p.a;
      if (a < 0.01) continue;
      const shimmer = 0.8 + 0.2 * Math.sin(t * 2 + p.phase);
      const dx = Math.sin(t * 0.7 + p.phase) * 0.45;
      const dy = Math.cos(t * 0.6 + p.phase) * 0.4;
      ctx.fillStyle = `rgba(${rgb},${a * shimmer})`;
      ctx.beginPath();
      ctx.arc(p.x + dx, p.y + dy, p.r, 0, 6.28);
      ctx.fill();
      if (p.a > 0.88) {
        ctx.fillStyle = `rgba(${rgb},${a * 0.08})`;
        ctx.beginPath();
        ctx.arc(p.x + dx, p.y + dy, p.r * 3, 0, 6.28);
        ctx.fill();
      }
    }

    this.drawFireworks(dt, t);
    this.rafId = requestAnimationFrame(this.frame);
  };

  private drawFallback(t: number) {
    const ctx = this.ctx;
    const W = this.W;
    const H = this.H;
    const aspect = W / H;
    const center = this.mobile ? 0 : -0.077 * aspect;
    const c = Math.cos(this.rotation + t * 0.11);
    const sn = Math.sin(this.rotation + t * 0.11);
    const build = smooth(0.6, 5.4, t);
    const tint = PALETTE_COLORS[this.palette];
    ctx.globalCompositeOperation = 'lighter';
    for (let bucket = 0; bucket < this.fallbackGroups.length; bucket++) {
      const kind = Math.floor(bucket / 5);
      const level = bucket % 5;
      const lum = (level + 0.7) / 6;
      const col =
        kind === 1
          ? [255, 221, 176]
          : kind === 3
          ? [191, 207, 235]
          : tint.map((v, i) => Math.round(255 * v * (i === 1 ? 0.9 : 1)));
      ctx.fillStyle = `rgb(${col.join(',')})`;
      ctx.globalAlpha =
        (kind === 3 ? 0.7 : kind === 4 ? 0.4 : kind === 1 ? 0.7 : 0.9) *
        lum *
        (kind === 3 ? smooth(0.3, 4, t) : smooth(0.3, 1.8, t));
      for (const p of this.fallbackGroups[bucket]) {
        let x = p[0];
        let y = p[1];
        let z = p[2];
        const size = p[6];
        if (kind < 3) {
          const xx = x * c + z * sn;
          z = -x * sn + z * c;
          x = xx;
          const explode = (1 - build) * 0.7 + this.scatter;
          const len = Math.hypot(x + 0.001, y + 0.13, z + 0.001);
          x += ((x + 0.001) / len) * explode;
          y += ((y + 0.13) / len) * explode;
          z += ((z + 0.001) / len) * explode;
          x += center;
          y += z * 0.15;
          if (this.mobile) y = y * 0.76 - 0.105;
        } else if (kind === 3) {
          x = ((((x + aspect * 0.5 + Math.sin(t * 0.055 + size) * 0.01) % aspect) + aspect) % aspect) - aspect * 0.5;
          y = ((((y + 0.5 - t * (0.004 + size * 0.0018)) % 1) + 1) % 1) - 0.5;
        } else {
          x += center;
          if (this.mobile) y = y * 0.76 - 0.105;
        }
        const sx = W / 2 + x * H;
        const sy = H / 2 - y * H;
        if (sx < 0 || sx > W || sy < 0 || sy > H) continue;
        if (size > 2.3) {
          ctx.fillRect(sx - 2, sy - 0.45, 4, 0.9);
          ctx.fillRect(sx - 0.45, sy - 2, 0.9, 4);
        }
        ctx.fillRect(sx - size * 0.4, sy - size * 0.4, Math.max(0.65, size * 0.8), Math.max(0.65, size * 0.8));
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- 尺寸 / 指针 ----------
  private onResize = () => this.resize();

  private resize() {
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.mobile = this.W < 700 && this.H > this.W;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(this.W * this.dpr);
    const ch = Math.round(this.H * this.dpr);
    this.canvas.width = cw;
    this.canvas.height = ch;
    this.overlay.width = cw;
    this.overlay.height = ch;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.gl) this.gl.viewport(0, 0, cw, ch);
    this.buildUniverse();
    this.buildLetter();
    this.initSnow();
  }

  private bindPointer() {
    const scene = this.scene;
    const sig = this.abort.signal;
    scene.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        const target = e.target as HTMLElement | null;
        if (target && target.closest('button,nav,footer')) return;
        this.drag = true;
        this.moved = false;
        this.dragX = e.clientX;
        try {
          scene.setPointerCapture(e.pointerId);
        } catch {}
        document.body.classList.add('dragging');
      },
      { signal: sig }
    );
    scene.addEventListener(
      'pointermove',
      (e: PointerEvent) => {
        if (!this.drag) return;
        const dx = e.clientX - this.dragX;
        if (Math.abs(dx) > 2) this.moved = true;
        this.goalRotation += dx * 0.008;
        this.dragX = e.clientX;
      },
      { signal: sig }
    );
    const end = (e: PointerEvent, allowClick: boolean) => {
      if (!this.drag) return;
      this.drag = false;
      document.body.classList.remove('dragging');
      if (allowClick && !this.moved) this.burstAt(e.clientX, e.clientY, true);
    };
    scene.addEventListener('pointerup', (e) => end(e, true), { signal: sig });
    scene.addEventListener('pointercancel', (e) => end(e, false), { signal: sig });
  }

  // ---------- 对外控制 ----------
  setPalette(p: Palette) {
    this.palette = p;
  }

  getPalette(): Palette {
    return this.palette;
  }

  setBurstGoal(v: number) {
    this.scatterGoal = clamp(v, 0, 1);
  }

  setSnowEnabled(on: boolean) {
    this.snowEnabled = on;
  }

  isSnowOn(): boolean {
    return this.snowEnabled;
  }

  setAutoFireworks(on: boolean) {
    this.autoFireworks = on;
  }

  setWish(w: Wish) {
    this.wish = { ...w };
    this.palette = w.color;
    this.buildLetter();
  }

  addRotation(delta: number) {
    this.goalRotation += delta;
  }

  replay() {
    this.start = performance.now();
    this.last = performance.now();
    this.nextFire = 15;
    this.fireworks = [];
    this.launches = [];
    this.scatterGoal = 0;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.abort.abort();
    document.body.classList.remove('dragging');
    this.gl = null;
  }
}