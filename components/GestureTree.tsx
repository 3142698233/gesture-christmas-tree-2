import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Landmark, Results } from '../types';
import {
  StardustEngine,
  Wish,
  Palette,
  PALETTES,
  PALETTE_NAMES,
} from './stardust/engine';
import '../stardust.css';

// MediaPipe 手部关键点连线（21 个关键点的骨架连接关系）
const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const STORAGE_KEY = 'starlight-christmas';
const DEFAULT_WISH: Wish = {
  lines: '圣诞快乐\n愿所有的美好都如约而至',
  sender: '爱你的我',
  date: '2026.12.25',
  color: 'pink',
};
const SWATCH_HEX: Record<Palette, string> = {
  pink: '#df75b5',
  gold: '#e5be7f',
  blue: '#8bbfee',
};

function loadWish(): Wish {
  const base: Wish = { ...DEFAULT_WISH };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      for (const key of Object.keys(base) as (keyof Wish)[]) {
        const v = (saved as Record<string, unknown>)[key];
        if (typeof v === 'string') (base as unknown as Record<string, string>)[key] = v;
      }
    }
  } catch {}
  if (!PALETTES.includes(base.color)) base.color = 'pink';
  return base;
}

const GestureTree: React.FC = () => {
  // ---------- 引擎 / 画布 refs ----------
  const sceneRef = useRef<HTMLElement>(null);
  const universeRef = useRef<HTMLCanvasElement>(null);
  const magicRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<StardustEngine | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  // ---------- 摄像头 / 模型 refs ----------
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const landmarksRef = useRef<Landmark[][]>([]);
  const handsRef = useRef<any>(null);
  const inferenceBusyRef = useRef(false);
  const lastInferenceAtRef = useRef(0);
  const modelReadyRef = useRef(false);
  const handDetectedRef = useRef(false);
  const modelErrorRef = useRef(false);
  const sendCallsRef = useRef(0);
  const sendDoneRef = useRef(0);
  const frameDrawnRef = useRef(0);
  const cameraActiveAtRef = useRef(0);

  // 手势去抖 / 状态 refs
  const wasOneFingerRef = useRef(false);
  const wasTwoFingersRef = useRef(false);
  const wasThreeFingersRef = useRef(false);
  const lastFistXRef = useRef<number | null>(null);
  const paletteRef = useRef<Palette>(loadWish().color);
  const snowOnRef = useRef(true);
  const autoFireworksRef = useRef(true);
  const musicDesiredRef = useRef(true);
  const musicOnRef = useRef(false);
  const gestureNameRef = useRef('—');
  const toastTimerRef = useRef<number | null>(null);

  // ---------- UI 状态 ----------
  const initialWishRef = useRef<Wish | null>(null);
  if (!initialWishRef.current) initialWishRef.current = loadWish();

  const [wish, setWish] = useState<Wish>(() => initialWishRef.current!);
  const [palette, setPaletteState] = useState<Palette>(() => initialWishRef.current!.color);
  const [snowOn, setSnowOn] = useState(true);
  const [autoFireworks, setAutoFireworks] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const [draftLines, setDraftLines] = useState(DEFAULT_WISH.lines);
  const [draftSender, setDraftSender] = useState(DEFAULT_WISH.sender);
  const [draftDate, setDraftDate] = useState(DEFAULT_WISH.date);

  const [cameraStatus, setCameraStatus] = useState<'LOADING' | 'ACTIVE' | 'ERROR'>('LOADING');
  const [modelReady, setModelReady] = useState(false);
  const [handDetected, setHandDetected] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [debugInfo, setDebugInfo] = useState({ sec: 0, frames: 0, sends: 0, done: 0, paused: true, readyState: 0 });
  const [gestureName, setGestureName] = useState('—');
  const [musicOn, setMusicOn] = useState(false);

  const reportGesture = useCallback((g: string) => {
    if (gestureNameRef.current !== g) {
      gestureNameRef.current = g;
      setGestureName(g);
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2500);
  }, []);

  // ---------- 颜色主题 ----------
  const applyPalette = useCallback(
    (p: Palette, announce = true) => {
      paletteRef.current = p;
      setPaletteState(p);
      setWish((prev) => ({ ...prev, color: p }));
      engineRef.current?.setPalette(p);
      if (announce) showToast(`星光颜色：${PALETTE_NAMES[p]}`);
    },
    [showToast]
  );

  const cyclePalette = useCallback(() => {
    const cur = paletteRef.current;
    const next = PALETTES[(PALETTES.indexOf(cur) + 1) % PALETTES.length];
    applyPalette(next, true);
  }, [applyPalette]);

  // ---------- 重播 ----------
  const replay = useCallback(() => {
    engineRef.current?.replay();
    setReplayKey((k) => k + 1);
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      try {
        audio.currentTime = 0;
      } catch {}
    }
  }, []);

  // ---------- 挂载星光引擎 ----------
  useEffect(() => {
    const scene = sceneRef.current;
    const canvas = universeRef.current;
    const overlay = magicRef.current;
    if (!scene || !canvas || !overlay) return;
    let engine: StardustEngine;
    try {
      engine = new StardustEngine(scene, canvas, overlay, initialWishRef.current!);
    } catch (e) {
      console.error('stardust engine init failed', e);
      return;
    }
    engine.setAutoFireworks(autoFireworksRef.current);
    engine.setSnowEnabled(true);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    autoFireworksRef.current = autoFireworks;
    engineRef.current?.setAutoFireworks(autoFireworks);
  }, [autoFireworks]);

  // ---------- 背景音乐（参考站本地音轨，循环播放；浏览器要求先有交互才能出声） ----------
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = 0.55;
    let cancelled = false;
    const tryPlay = () => {
      if (cancelled || !musicDesiredRef.current || !audio.paused) return;
      audio
        .play()
        .then(() => {
          if (!cancelled) setMusicOn(true);
        })
        .catch(() => {});
    };
    const onGesture = () => tryPlay();
    window.addEventListener('pointerdown', onGesture);
    window.addEventListener('keydown', onGesture);
    return () => {
      cancelled = true;
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, []);

  const toggleMusic = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      musicDesiredRef.current = true;
      try {
        await audio.play();
        setMusicOn(true);
        showToast('音乐已开启');
      } catch {
        setMusicOn(false);
        showToast('音乐暂时无法播放，请再试一次');
      }
    } else {
      audio.pause();
      musicDesiredRef.current = false;
      setMusicOn(false);
    }
  };

  useEffect(() => {
    musicOnRef.current = musicOn;
  }, [musicOn]);

  // ---------- 全屏 / 设置面板 ----------
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (sceneRef.current?.requestFullscreen) await sceneRef.current.requestFullscreen();
      else showToast('可横屏欣赏完整星空');
    } catch {
      showToast('当前浏览器暂不支持全屏');
    }
  };

  const openSettings = () => {
    setDraftLines(wish.lines);
    setDraftSender(wish.sender);
    setDraftDate(wish.date);
    setSettingsOpen(true);
  };
  const closeSettings = () => setSettingsOpen(false);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => document.getElementById('wish')?.focus(), 30);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(t);
    };
  }, [settingsOpen]);

  const submitWish = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Wish = {
      lines: draftLines.trim() || '圣诞快乐',
      sender: draftSender.trim() || '爱你的我',
      date: draftDate.trim(),
      color: paletteRef.current,
    };
    setWish(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {}
    engineRef.current?.setWish(next);
    setSettingsOpen(false);
    replay();
    showToast('你的祝福，正在被星光点亮');
  };

  // ---------- 右下角摄像头预览：画面 + 手部骨架 ----------
  const drawPreview = () => {
    const video = videoRef.current;
    const canvas = previewCanvasRef.current;
    if (!video || !canvas) return;
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = video.videoWidth;
    const h = video.videoHeight;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(video, 0, 0, w, h);
    frameDrawnRef.current++;

    const hands = landmarksRef.current;
    if (hands && hands.length > 0) {
      const lineWidth = Math.max(2, w / 160);
      const dotRadius = Math.max(2.5, w / 90);
      ctx.strokeStyle = 'rgba(255, 192, 222, 0.95)';
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(237, 90, 171, 0.9)';
      ctx.shadowBlur = 8;
      for (const landmarks of hands) {
        for (const [a, b] of HAND_CONNECTIONS) {
          ctx.beginPath();
          ctx.moveTo(landmarks[a].x * w, landmarks[a].y * h);
          ctx.lineTo(landmarks[b].x * w, landmarks[b].y * h);
          ctx.stroke();
        }
      }
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fff4fa';
      for (const landmarks of hands) {
        for (let i = 0; i < landmarks.length; i++) {
          ctx.beginPath();
          const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
          ctx.arc(landmarks[i].x * w, landmarks[i].y * h, isTip ? dotRadius * 1.4 : dotRadius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  };

  // ---------- 摄像头 + MediaPipe Hands 初始化 ----------
  useEffect(() => {
    let handsInstance: any = null;
    let stream: MediaStream | null = null;
    let isMounted = true;

    const initCamera = async () => {
      // 调试开关：地址栏带 ?nocam 时只渲染星光场景，不打开摄像头（方便无摄像头环境预览）
      if (new URLSearchParams(window.location.search).has('nocam')) return;
      try {
        let attempts = 0;
        while (!window.Hands && attempts < 100) {
          await new Promise((r) => setTimeout(r, 50));
          attempts++;
        }
        if (!isMounted) return;
        if (!window.Hands) {
          setErrorMessage('MediaPipe failed to load. Please check connection and refresh.');
          setCameraStatus('ERROR');
          return;
        }

        const video = videoRef.current;
        if (!video) return;
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('当前浏览器不支持摄像头访问（getUserMedia 不可用）');
        }

        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: 640, height: 480 },
          audio: false,
        });
        if (!isMounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        if (!isMounted) return;
        cameraActiveAtRef.current = performance.now();
        setCameraStatus('ACTIVE');

        handsInstance = new window.Hands({
          locateFile: (file: string) => `/gesture-christmas-tree-2/mediapipe/hands/${file}`,
        });
        handsInstance.setOptions({
          maxNumHands: 1,
          modelComplexity: 1,
          minDetectionConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });

        handsInstance.onResults((results: Results) => {
          if (!isMounted) return;
          landmarksRef.current = results.multiHandLandmarks || [];
          if (!modelReadyRef.current) {
            modelReadyRef.current = true;
            setModelReady(true);
          }
          const hasHand = landmarksRef.current.length > 0;
          if (hasHand !== handDetectedRef.current) {
            handDetectedRef.current = hasHand;
            setHandDetected(hasHand);
          }

          const engine = engineRef.current;
          if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
            const landmarks = results.multiHandLandmarks[0];
            const thumbTip = landmarks[4];
            const indexTip = landmarks[8];
            const middleTip = landmarks[12];
            const ringTip = landmarks[16];
            const pinkyTip = landmarks[20];
            const palmBase = landmarks[9];

            const indexCurled = Math.abs(indexTip.y - palmBase.y) < 0.12;
            const middleCurled = Math.abs(middleTip.y - palmBase.y) < 0.12;
            const ringCurled = Math.abs(ringTip.y - palmBase.y) < 0.12;
            const pinkyCurled = Math.abs(pinkyTip.y - palmBase.y) < 0.12;
            const thumbCurled = Math.abs(thumbTip.y - palmBase.y) < 0.18;

            const indexExtended = Math.abs(indexTip.y - palmBase.y) > 0.15;
            const middleExtended = Math.abs(middleTip.y - palmBase.y) > 0.15;
            const ringExtended = Math.abs(ringTip.y - palmBase.y) > 0.15;
            const pinkyExtended = Math.abs(pinkyTip.y - palmBase.y) > 0.15;

            const fingersCurled = [indexCurled, middleCurled, ringCurled, pinkyCurled].filter((x) => x).length;
            const isFist = fingersCurled >= 3 && thumbCurled;
            const isOneFinger = indexExtended && !middleExtended && !ringExtended && !pinkyExtended;
            const isTwoFingers = indexExtended && middleExtended && !ringExtended && !pinkyExtended;
            const isThreeFingers = indexExtended && middleExtended && ringExtended && !pinkyExtended;

            reportGesture(
              isFist
                ? '✊ 握拳'
                : isOneFinger
                ? '☝️ 1指'
                : isTwoFingers
                ? '✌️ 2指'
                : isThreeFingers
                ? '🤟 3指'
                : '🖐️ 张开'
            );

            // 1 指：切换星光颜色（玫瑰粉 → 香槟金 → 冰川蓝）
            if (isOneFinger && !wasOneFingerRef.current) {
              wasOneFingerRef.current = true;
              cyclePalette();
            } else if (!isOneFinger) {
              wasOneFingerRef.current = false;
            }

            // 2 指：开 / 关飘雪
            if (isTwoFingers && !wasTwoFingersRef.current) {
              wasTwoFingersRef.current = true;
              const next = !snowOnRef.current;
              snowOnRef.current = next;
              setSnowOn(next);
              engine?.setSnowEnabled(next);
              showToast(next ? '飘雪：开启' : '飘雪：关闭');
            } else if (!isTwoFingers) {
              wasTwoFingersRef.current = false;
            }

            // 3 指：烟花
            if (isThreeFingers && !wasThreeFingersRef.current) {
              wasThreeFingersRef.current = true;
              const x = (1 - palmBase.x) * window.innerWidth;
              const y = palmBase.y * window.innerHeight;
              engine?.fireworkShow(x, y);
              showToast('烟花绽放 ✨');
            } else if (!isThreeFingers) {
              wasThreeFingersRef.current = false;
            }

            if (isFist) {
              // 握拳：星尘聚拢成树，左右移动拳头还能带着树旋转
              engine?.setBurstGoal(0);
              if (lastFistXRef.current !== null) {
                engine?.addRotation((palmBase.x - lastFistXRef.current) * -3.2);
              }
              lastFistXRef.current = palmBase.x;
            } else {
              lastFistXRef.current = null;
              if (!isOneFinger && !isTwoFingers && !isThreeFingers) {
                // 张开手掌：星尘散开
                engine?.setBurstGoal(0.62);
              }
            }
          } else {
            // 没有手在画面里：保持当前形态
            reportGesture('—');
          }
        });

        handsRef.current = handsInstance;
      } catch (e: any) {
        console.error(e);
        if (isMounted) {
          setCameraStatus('ERROR');
          const msg = e?.message || '';
          setErrorMessage(
            e?.name === 'NotAllowedError' || /permission|denied/i.test(msg)
              ? 'Camera access denied. Please allow camera permissions.'
              : `摄像头初始化失败：${msg || e}`
          );
        }
      }
    };

    initCamera();

    return () => {
      isMounted = false;
      handsRef.current = null;
      if (handsInstance) {
        try {
          handsInstance.close();
        } catch {}
      }
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- 预览 + 推理驱动：同一个 rAF 循环 ----------
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      drawPreview();
      const video = videoRef.current;
      const hands = handsRef.current;
      if (
        video &&
        hands &&
        video.readyState >= 2 &&
        !inferenceBusyRef.current &&
        performance.now() - lastInferenceAtRef.current >= 33
      ) {
        inferenceBusyRef.current = true;
        lastInferenceAtRef.current = performance.now();
        sendCallsRef.current++;
        hands
          .send({ image: video })
          .then(() => {
            sendDoneRef.current++;
          })
          .catch((err: any) => {
            if (!modelErrorRef.current) {
              modelErrorRef.current = true;
              setModelError(err?.message || 'hand model failed');
            }
          })
          .finally(() => {
            inferenceBusyRef.current = false;
          });
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- 运行诊断（每 300ms 汇总一次，显示在右下角角标里） ----------
  useEffect(() => {
    const id = window.setInterval(() => {
      const v = videoRef.current;
      const info = {
        sec: cameraActiveAtRef.current ? (performance.now() - cameraActiveAtRef.current) / 1000 : 0,
        frames: frameDrawnRef.current,
        sends: sendCallsRef.current,
        done: sendDoneRef.current,
        paused: v ? v.paused : true,
        readyState: v ? v.readyState : 0,
      };
      (window as any).__gestureDebug = {
        ...info,
        modelReady: modelReadyRef.current,
        modelError: modelErrorRef.current,
        palette: paletteRef.current,
        snowOn: snowOnRef.current,
      };
      setDebugInfo(info);
    }, 300);
    return () => window.clearInterval(id);
  }, []);

  const badgeText =
    modelError && !modelReady
      ? 'MODEL ERROR'
      : !modelReady
      ? debugInfo.sec > 3 && debugInfo.sends === 0
        ? 'CAMERA NO FRAMES'
        : `LOADING MODEL… ${debugInfo.sec.toFixed(0)}s`
      : handDetected
      ? 'HAND DETECTED'
      : 'CAMERA';

  const dotClass = handDetected
    ? 'hand'
    : modelError && !modelReady
    ? 'error'
    : modelReady
    ? 'ready'
    : 'loading';

  const accessibleLetter = [wish.lines.replace(/\n/g, '，'), `——${wish.sender}`, wish.date]
    .filter(Boolean)
    .join('，');
  const parsedLines = wish.lines.split('\n').map((l) => l.trim()).filter(Boolean);
  const wishLines = parsedLines.length > 0 ? parsedLines : ['圣诞快乐'];
  const wishBaseDelay = 1.6;
  const wishLineGap = 1.35;
  const wishSignDelay = wishBaseDelay + wishLines.length * wishLineGap + 0.15;
  const wishDateDelay = wishSignDelay + 0.55;

  const dateYear = '2026';

  return (
    <>
      <main id="scene" ref={sceneRef} aria-label="粉色星尘圣诞树，伴随飘雪、烟花与圣诞祝福">
        <div className="sky" />
        <div className="hills hills-back" />
        <div className="hills hills-front" />
        <div className="ground-glow" />
        <canvas id="universe" ref={universeRef} aria-hidden="true" />
        <canvas id="magic" ref={magicRef} aria-hidden="true" />

        <div className="star" id="star" key={`star-${replayKey}`}>
          <div className="star-halo" />
          <i />
          <i />
          <i />
          <b />
        </div>

        <header className="greeting-heading" key={`heading-${replayKey}`}>
          <h1>Merry Christmas</h1>
          <p>
            愿你被温柔的光照亮 <span>·</span> {dateYear}
          </p>
        </header>

        <div
          className="stardust-wish"
          key={`wish-${replayKey}`}
          aria-label={accessibleLetter}
          role="img"
        >
          {wishLines.map((line, i) => (
            <p
              key={i}
              className="wish-line"
              style={{ animationDelay: `${(wishBaseDelay + i * wishLineGap).toFixed(2)}s` }}
            >
              {line}
            </p>
          ))}
          {wish.sender && (
            <p className="wish-sign" style={{ animationDelay: `${wishSignDelay.toFixed(2)}s` }}>
              —— {wish.sender}
            </p>
          )}
          {wish.date && (
            <p className="wish-date" style={{ animationDelay: `${wishDateDelay.toFixed(2)}s` }}>
              {wish.date}
            </p>
          )}
        </div>

        <nav className="controls" aria-label="页面控制">
          <button
            className="icon-button"
            onClick={toggleMusic}
            aria-label={musicOn ? '暂停音乐' : '播放音乐'}
            title={musicOn ? '暂停音乐' : '播放音乐'}
          >
            <svg viewBox="0 0 24 24">
              <path d="M11 5 6 9H3v6h3l5 4V5Z" />
              {musicOn ? (
                <path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" />
              ) : (
                <path d="m16 9 5 6m0-6-5 6" />
              )}
            </svg>
          </button>
          <button className="icon-button" onClick={toggleFullscreen} aria-label="全屏欣赏" title="全屏欣赏">
            <svg viewBox="0 0 24 24">
              <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
            </svg>
          </button>
          <button
            className="icon-button"
            onClick={openSettings}
            aria-label="定制祝福"
            title="定制祝福"
            aria-expanded={settingsOpen}
          >
            <svg viewBox="0 0 24 24">
              <path d="M3 6h8m4 0h6M3 12h2m4 0h12M3 18h12m4 0h2" />
              <circle cx="13" cy="6" r="2" />
              <circle cx="7" cy="12" r="2" />
              <circle cx="17" cy="18" r="2" />
            </svg>
          </button>
        </nav>

        <footer className="scene-footer" key={`footer-${replayKey}`}>
          <button onClick={replay} aria-label="重播星光动画">
            <svg viewBox="0 0 20 20">
              <path d="M4 7a6 6 0 1 1 0 6M4 3v4h4" />
            </svg>{' '}
            重播
          </button>
          <span>·</span>
          <span className="desktop-hint">拖动旋转</span>
          <span className="mobile-hint">滑动旋转</span>
          <span>·</span>
          <span>点击星空，绽放烟花</span>
        </footer>

        <div className="gesture-hint" aria-hidden="true">
          ✊ 聚树旋转 · 🖐 散开 · ☝️ 换色 · ✌️ 飘雪 · 🤟 烟花
        </div>

        {/* 右下角摄像头手势预览 */}
        {cameraStatus === 'ACTIVE' && (
          <div className="cam-preview">
            <div className="cam-frame">
              <canvas ref={previewCanvasRef} />
            </div>
            <div className="cam-meta">
              <div className="cam-meta-row">
                <span className={`cam-dot ${dotClass}`} />
                <span>{badgeText}</span>
              </div>
              {!modelReady && (
                <span className="cam-sub">
                  cam {debugInfo.frames}帧 · send {debugInfo.sends}/{debugInfo.done} ·{' '}
                  {debugInfo.paused ? 'paused' : 'playing'} rs{debugInfo.readyState}
                </span>
              )}
              {modelReady && <span className="cam-gesture">手势: {gestureName}</span>}
            </div>
          </div>
        )}

        <div id="toast" role="status" className={toast ? 'show' : ''}>
          {toast || ''}
        </div>

        {errorMessage && (
          <div className="cam-error">
            <div className="cam-error-icon">⚠️</div>
            <h3>System Error</h3>
            <p>{errorMessage}</p>
            <button className="retry-btn" onClick={() => window.location.reload()}>
              RETRY
            </button>
          </div>
        )}

        {/* 摄像头源：不能 display:none，否则部分浏览器不会解码出可绘制帧；改为 1px 透明占位 */}
        <video
          ref={videoRef}
          playsInline
          muted
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: 1,
            height: 1,
            opacity: 0,
            pointerEvents: 'none',
            zIndex: -1,
          }}
        />

        <audio
          ref={audioRef}
          src={`${import.meta.env.BASE_URL}assets/christmas.m4a`}
          loop
          preload="auto"
          onPlay={() => setMusicOn(true)}
          onPause={() => setMusicOn(false)}
        />
      </main>

      {settingsOpen && (
        <>
          <div className="panel-backdrop" onClick={closeSettings} />
          <aside className="settings" aria-label="定制圣诞祝福" aria-modal="true" role="dialog">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">A LITTLE CHRISTMAS MAGIC</span>
                <h2>把星光，送给你</h2>
              </div>
              <button className="close" onClick={closeSettings} aria-label="关闭设置">
                ×
              </button>
            </div>
            <p className="panel-intro">写下祝福，让它在星光里慢慢浮现。</p>
            <form onSubmit={submitWish}>
              <label htmlFor="wish">
                你的祝福 <span>每行一句</span>
              </label>
              <textarea
                id="wish"
                rows={3}
                maxLength={70}
                value={draftLines}
                onChange={(e) => setDraftLines(e.target.value)}
              />
              <div className="form-row">
                <div>
                  <label htmlFor="sender">落款</label>
                  <input
                    id="sender"
                    value={draftSender}
                    maxLength={14}
                    onChange={(e) => setDraftSender(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="wishDate">日期</label>
                  <input
                    id="wishDate"
                    value={draftDate}
                    maxLength={16}
                    onChange={(e) => setDraftDate(e.target.value)}
                  />
                </div>
              </div>
              <fieldset>
                <legend>星光颜色</legend>
                <div className="colors">
                  {PALETTES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`swatch ${palette === c ? 'selected' : ''}`}
                      aria-label={PALETTE_NAMES[c]}
                      aria-pressed={palette === c}
                      style={{ '--swatch': SWATCH_HEX[c] } as React.CSSProperties}
                      onClick={() => applyPalette(c, false)}
                    />
                  ))}
                  <span>{PALETTE_NAMES[palette]}</span>
                </div>
              </fieldset>
              <label className="toggle-row" htmlFor="fireworksToggle">
                自动烟花
                <input
                  id="fireworksToggle"
                  type="checkbox"
                  checked={autoFireworks}
                  onChange={(e) => setAutoFireworks(e.target.checked)}
                />
                <span className="toggle" />
              </label>
              <button className="primary" type="submit">
                点亮这份祝福
              </button>
              <p className="saved-note">祝福将保存在当前浏览器中</p>
            </form>
          </aside>
        </>
      )}
    </>
  );
};

export default GestureTree;