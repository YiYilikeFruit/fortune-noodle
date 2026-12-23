// ============================================================
// 幸运饭桶 · 弹珠机 - 确定性弹珠物理核心（纯函数零 DOM）
// 设计要点：弹珠物理是玩法本体——seed + 弹珠序号 + 投点 =
// 唯一轨迹与落格（可复现可解释）；固定步长 semi-implicit Euler
// 积分，圆-圆碰撞（钉/墙）与弹性恢复；全程只用 + - * / sqrt，
// 禁用三角函数（跨引擎浮点一致，node 可无头直测）。
// 关联配置：config/rules.json 的 physics 参数组（缺省回落
// PHYSICS_DEFAULTS）；UI 层用同一份 PEGS/常量定位钉子与格子。
// 平台约束：零依赖零 DOM，禁 eval/WebGL 场景可用（AGENTS.md）。
// ============================================================

import { createRNG, deriveSeed } from "./random.js";

// 底部格子数：8 个品类格（与 config/candidates.json 数量契约同源）
export const BIN_COUNT = 8;

// 钉板行数：8 格需要 7 行钉（第 r 行 r+2 颗，共 35 颗，三角交错）
export const PEG_ROWS = BIN_COUNT - 1;

// 投点范围（滑槽可拖动区，归一化横坐标 0..1，留边防止贴墙）
export const DROP_MIN = 0.06;
export const DROP_MAX = 0.94;

// 弹珠初始位置（板内归一化坐标：y=0 板顶、y=1 板底）
export const BALL_START_Y = 0.02;

// 钉板布局（归一化坐标）：首行 y 与行距——UI 与物理同源（PL007 铺满棋盘）
export const PEG_TOP_Y = 0.1;
export const PEG_ROW_GAP_Y = 0.125;

// 物理缺省参数（config/rules.json physics 缺项时的回落基准）
export const PHYSICS_DEFAULTS = Object.freeze({
  gravity: 1.8,
  restitution: 0.42,
  wallRestitution: 0.35,
  jitter: 0.12,
  pegRadius: 0.012,
  ballRadius: 0.016,
  stepSeconds: 1 / 120,
  maxSteps: 900,
  binTopY: 0.93,
});

// 构建钉板布局：第 r 行 r+2 颗钉，x 等分居中、y 按行距递增
// 输入：无（模块级常量）；输出：冻结数组 [{row, x, y}]，共 35 颗
// 异常：无（纯常量计算）
export function buildPegs() {
  const pegs = [];
  for (let r = 0; r < PEG_ROWS; r++) {
    const n = r + 2;
    const gap = 1 / (n + 1);
    const y = PEG_TOP_Y + r * PEG_ROW_GAP_Y;
    for (let j = 0; j < n; j++) {
      pegs.push(Object.freeze({ row: r, x: gap * (j + 1), y }));
    }
  }
  return Object.freeze(pegs);
}

// 钉板常量布局（只读单例，UI 渲染与物理模拟共用同一份坐标）
export const PEGS = buildPegs();

// 投点夹紧：把任意横向坐标夹到滑槽可投范围 [DROP_MIN, DROP_MAX]
// 输入：x 数字（非法/NaN 回落中位 0.5）；输出：夹紧后的横坐标
export function clampDropX(x) {
  const n = Number.isFinite(x) ? x : 0.5;
  return Math.min(DROP_MAX, Math.max(DROP_MIN, n));
}

// 横坐标 → 落格格序号：floor(x×8) 并夹到 0..BIN_COUNT-1
// 输入：x 归一化横坐标；输出：0..7 整数
// 异常：非有限数字抛中文错（落格判定不接受坏值）
export function binIndexAt(x) {
  if (!Number.isFinite(x)) {
    throw new Error(`落格横坐标必须是有限数字，收到：${x}`);
  }
  const idx = Math.floor(x * BIN_COUNT);
  return Math.min(BIN_COUNT - 1, Math.max(0, idx));
}

// 单颗弹珠确定性物理模拟（纯函数，不读写任何全局/外部状态）
// 输入：{ seed, index, dropX, physics }——
//   seed 基础 seed；index 弹珠序号（0 起，派生独立随机流）；
//   dropX 投点横坐标（夹紧）；physics 物理参数（缺省用默认）
// 输出：{ binIndex, steps, path, hits }——binIndex 落格格号，steps 积分步数，
//   path 轨迹采样 [[x,y], ...]（首点为起点，每步追加一点），
//   hits 钉碰撞事件 [{ step, peg, row }]（确定性，供回放钉子闪光/音效）
// 行为：semi-implicit Euler（先加速度后位移）；钉为圆-圆碰撞（推出
//   穿透 + 法向反射 × restitution + 种子化横向 jitter）；左右墙反弹；
//   y 到达 binTopY 判落格；maxSteps 用尽兜底按当前 x 判落格
// 异常：seed 空 / index 非法 → 中文 fail-fast；物理计算本身不抛错
export function simulateBall({
  seed,
  index = 0,
  dropX = 0.5,
  physics = PHYSICS_DEFAULTS,
}) {
  if (seed === undefined || seed === null || String(seed) === "") {
    throw new Error("simulateBall 需要非空 seed");
  }
  if (!Number.isInteger(index) || index < 0) {
    throw new Error(`弹珠序号必须是非负整数，收到：${index}`);
  }
  const p = { ...PHYSICS_DEFAULTS, ...(physics ?? {}) };
  const dt = p.stepSeconds;
  const pegMin = p.pegRadius + p.ballRadius;
  // 每颗弹珠独立派生随机流（种子化 jitter 用，不与其它弹珠互相污染）
  const rng = createRNG(deriveSeed(seed, index));

  let x = clampDropX(Number(dropX));
  let y = BALL_START_Y;
  let vx = (rng.next() * 2 - 1) * 0.02;
  let vy = 0;

  const path = [[x, y]];
  // 钉碰撞事件（确定性）：同一步/紧邻同钉不重复记，供回放层做闪光与音效
  const hits = [];
  let lastHitPeg = -1;
  let lastHitStep = -10;
  let steps = 0;

  while (steps < p.maxSteps) {
    steps += 1;
    // 固定步长积分：重力加速度 → 位移（y 向下为正）
    vy += p.gravity * dt;
    x += vx * dt;
    y += vy * dt;

    // 左右墙反弹（夹回可活动区，速度反向并按 wallRestitution 衰减）
    if (x < p.ballRadius) {
      x = p.ballRadius;
      vx = Math.abs(vx) * p.wallRestitution;
    } else if (x > 1 - p.ballRadius) {
      x = 1 - p.ballRadius;
      vx = -Math.abs(vx) * p.wallRestitution;
    }

    // 钉碰撞：圆-圆判定，只处理穿透的钉
    for (let i = 0; i < PEGS.length; i++) {
      const peg = PEGS[i];
      const dx = x - peg.x;
      const dy = y - peg.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= pegMin * pegMin) {
        continue;
      }
      const d = Math.sqrt(d2) || 1e-9;
      const nx = dx / d;
      const ny = dy / d;
      // 推出穿透：球心沿法线回推到相切位置
      x = peg.x + nx * pegMin;
      y = peg.y + ny * pegMin;
      const vn = vx * nx + vy * ny;
      if (vn < 0) {
        // 法向速度反射（弹性恢复系数 restitution）
        vx -= (1 + p.restitution) * vn * nx;
        vy -= (1 + p.restitution) * vn * ny;
        // 种子化侧向扰动：让同投点也有自然分叉（确定性可复现）
        vx += (rng.next() * 2 - 1) * p.jitter;
        // 记录碰撞事件（同钉紧邻步去重防连击音）
        if (i !== lastHitPeg || steps - lastHitStep > 2) {
          hits.push({ step: steps, peg: i, row: peg.row });
          lastHitPeg = i;
          lastHitStep = steps;
        }
      }
    }

    path.push([x, y]);
    if (y >= p.binTopY) {
      break;
    }
  }

  return { binIndex: binIndexAt(x), steps, path, hits };
}

// ===== js/plinko.js 模块说明 =====
// 常量：BIN_COUNT=8 / PEG_ROWS=7 / DROP_MIN·MAX / PEG_TOP_Y / PEG_ROW_GAP_Y /
//   PHYSICS_DEFAULTS（gravity/restitution/wallRestitution/jitter/pegRadius/
//   ballRadius/stepSeconds/maxSteps/binTopY）
// 函数清单：
// - buildPegs()/PEGS：35 颗钉（7 行 2..8 颗三角交错）归一化坐标，UI 与物理同源
// - clampDropX(x)：投点夹到 [0.06, 0.94]，非法回落 0.5
// - binIndexAt(x)：floor(x×8) 夹 0..7；非有限数字抛中文错
// - simulateBall({seed,index,dropX,physics})：确定性物理模拟 → {binIndex, steps, path, hits}
//   · 积分：固定步长 dt=p.stepSeconds，semi-implicit Euler（先 v+=g*dt 再 x+=v*dt）
//   · 碰撞：钉=圆-圆（推出穿透 + 法向反射 × restitution + rng jitter）；
//     墙=夹回活动区 + 反向衰减；y≥binTopY 判落格；maxSteps 用尽兜底
//   · 随机：仅 deriveSeed(seed,index) 派生的 rng 用于 jitter；无三角函数
// 设计理由：把"手感"完全放进可无头测试的纯函数——同 seed+index+投点必然
//   逐点一致（可复现、可调试）；渲染层只按 path 逐帧播放 transform，
//   物理与表现解耦。
// 异常处理：空 seed / 非整数 index / 非有限落格 x → 中文 fail-fast；
//   物理模拟内部不外抛（步数上限兜底保证有结果）
// 关联配置：config/rules.json rules-v4 的 physics；js/rules.js 校验后传入
