// ============================================================
// 幸运饭桶 · 弹珠机 - 零资源合成音效（WebAudio）
// 设计要点：零外部资源、零第三方库——振荡器 + 增益包络实时合成；
// 单一 Master 增益总线（静音即总闸）；首次用户手势 unlock 解锁；
// 无 AudioContext 环境（node 探针 / 老 WebView）自动降级 no-op，
// 所有方法不抛错、不阻塞玩法。
// 静音偏好持久化在 localStorage（key 见 MUTE_STORAGE_KEY）。
// ============================================================

// 静音偏好的 localStorage 键
export const MUTE_STORAGE_KEY = "fortune-noodle:muted";

// 钉行 → 基础音高（纯函数，可无头测试）：行号越高音越高（520→1030Hz）
// 输入：row 钉行 0..6；输出：频率 Hz（越界夹到 0..6，非法按 0）
export function pegTone(row) {
  const r = Number.isFinite(row)
    ? Math.max(0, Math.min(6, Math.round(row)))
    : 0;
  return 520 + r * 85;
}

// 读取静音偏好（存储不可用/隐私模式静默回落 false）
export function loadMuted() {
  try {
    if (typeof localStorage === "undefined") {
      return false;
    }
    return localStorage.getItem(MUTE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

// 写入静音偏好（失败静默：不影响对局）
export function saveMuted(muted) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
    }
  } catch {
    // 存储不可用：降级为本次会话内存态
  }
}

// 创建音效引擎（无 AudioContext 环境返回完整 no-op 对象）
// 输出：{ unlock, isMuted, setMuted, toggleMuted, click, peg, land, win }
// 设计理由：音效只做即时反馈（短包络 + 轻随机音高防机械），不影响任何游戏状态；
//   Master 增益同时承载静音总闸，避免逐音源改音量。
export function createSfx() {
  let ctx = null;
  let master = null;
  let muted = loadMuted();

  // 惰性创建 AudioContext（首次手势后调用，避免自动播放策略拦截）
  function ensureContext() {
    if (ctx) {
      return ctx;
    }
    const Ctor =
      typeof globalThis !== "undefined" &&
      (globalThis.AudioContext || globalThis.webkitAudioContext);
    if (typeof Ctor !== "function") {
      return null;
    }
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.7;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      master = null;
    }
    return ctx;
  }

  // 单音合成：起始频率/波形/延时/时长/增益（指数包络，无爆音）
  function tone({
    freq = 440,
    type = "triangle",
    start = 0,
    dur = 0.08,
    gain = 0.1,
    sweepTo = null,
  } = {}) {
    const ac = ensureContext();
    if (!ac || !master || muted) {
      return;
    }
    try {
      const t0 = ac.currentTime + start;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (sweepTo) {
        osc.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
      }
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    } catch {
      // 合成失败静默（降级不中断）
    }
  }

  return {
    // 首次手势解锁（AudioContext suspended → resume；失败静默）
    unlock() {
      const ac = ensureContext();
      if (ac && ac.state === "suspended" && typeof ac.resume === "function") {
        try {
          const p = ac.resume();
          if (p && typeof p.catch === "function") {
            p.catch(() => {});
          }
        } catch {
          // 忽略
        }
      }
    },
    isMuted() {
      return muted;
    },
    setMuted(next) {
      muted = Boolean(next);
      saveMuted(muted);
      if (master) {
        master.gain.value = muted ? 0 : 0.7;
      }
      return muted;
    },
    toggleMuted() {
      return this.setMuted(!muted);
    },
    // 按钮点击：短促清脆
    click() {
      tone({ freq: 660, type: "triangle", dur: 0.05, gain: 0.07 });
    },
    // 钉碰撞：音高随行升高 + ±24Hz 随机微扰（避免同音连击机械感）
    peg(row) {
      const freq = pegTone(row) + (Math.random() * 2 - 1) * 24;
      tone({ freq, type: "triangle", dur: 0.045, gain: 0.05 });
    },
    // 落格：低频 thud + 高频 ding；边缘格加亮音；末颗加大一点
    land({ edge = false, final = false } = {}) {
      tone({ freq: 150, type: "sine", dur: 0.16, gain: 0.16, sweepTo: 90 });
      tone({ freq: 880, type: "triangle", start: 0.01, dur: 0.14, gain: 0.08 });
      if (edge) {
        tone({ freq: 1320, type: "sine", start: 0.06, dur: 0.18, gain: 0.06 });
      }
      if (final) {
        tone({
          freq: 660,
          type: "triangle",
          start: 0.08,
          dur: 0.16,
          gain: 0.07,
        });
        tone({
          freq: 990,
          type: "triangle",
          start: 0.17,
          dur: 0.22,
          gain: 0.06,
        });
      }
    },
    // 结果浮层：三音上行小和弦（拍板仪式感）
    win() {
      tone({ freq: 523, type: "triangle", dur: 0.14, gain: 0.07 });
      tone({ freq: 784, type: "triangle", start: 0.1, dur: 0.18, gain: 0.07 });
      tone({ freq: 1046, type: "triangle", start: 0.2, dur: 0.24, gain: 0.06 });
    },
  };
}

// ===== js/sfx.js 模块说明 =====
// 常量：MUTE_STORAGE_KEY = "fortune-noodle:muted"
// 函数清单与逻辑：
// - pegTone(row)：钉行 → 基础音高（520 + row×85，夹 0..6），纯函数
// - loadMuted()/saveMuted(muted)：localStorage 静音偏好读写（失败静默降级）
// - createSfx()：惰性建 AudioContext + Master 增益（0.7 / 静音 0）
//   · unlock()：首次手势 resume（自动播放策略）
//   · click()/peg(row)/land({edge,final})/win()：短包络合成音（指数淡入淡出防爆音）
//   · setMuted/isMuted/toggleMuted：静音总闸 + 持久化
// 设计理由：零外部音频资源（离线包体积 0）、WebAudio 原生可用（Chromium ≥93）；
//   无 AudioContext（node 探针/受限环境）时全部 no-op，不抛错不影响玩法；
//   静音走 Master 单点，不逐个音源调音量
// 异常处理：AudioContext 构造失败/合成失败一律静默降级（错误策略：不阻塞主线）
// 关联配置：无（表现层工具模块）；由 main.js 持有实例并订阅落格/钉碰撞事件
