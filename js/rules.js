// ============================================================
// 幸运饭桶 · 弹珠机 - 对局规则契约（config/rules.json 的守门人）
// 设计要点：必填键显式声明（P23 契约定案），缺键/坏值装配期
// fail-fast 中文报错；physics 缺项回落 PHYSICS_DEFAULTS（容忍部分配置）；
// 输出规范化对象供全链消费（balls + physics + configVersion）。
// 关联配置：config/rules.json 是本文件契约的数据镜像（rules-v4）。
// ============================================================

import { PHYSICS_DEFAULTS } from "./plinko.js";

// 必填键：缺一即契约失败（对局无法成立的核心参数）
const REQUIRED_KEYS = ["balls", "physics"];

// 回放节奏缺省（可选项 playback 缺项回落；只影响表现时长，不影响物理确定性）
export const PLAYBACK_DEFAULTS = Object.freeze({
  speed: 1.35,
  maxDurationMs: 2200,
});

// 物理参数键集：与 plinko.js PHYSICS_DEFAULTS 对齐（缺省回落默认值）
const PHYSICS_KEYS = [
  "gravity",
  "restitution",
  "wallRestitution",
  "jitter",
  "pegRadius",
  "ballRadius",
  "stepSeconds",
  "maxSteps",
  "binTopY",
];

// 弹性数值解析内核：数字直用；数字字符串转数字；其余拒绝（配置侧宽容口径）
// 输入：value 任意值；label 报错定位描述；输出：有限数字
function toNumber(value, label) {
  let num = value;
  if (typeof num === "string") {
    num = Number(num.trim());
  }
  if (typeof num !== "number" || !Number.isFinite(num)) {
    throw new Error(`${label}必须是有限数字，收到：${JSON.stringify(value)}`);
  }
  return num;
}

// 校验并规范化规则配置：必填拦截 + 数值口径 + 物理参数逐键校验/缺省回落
// 输入：raw 装配层 JSON.parse 后的规则对象
// 输出：规范化对象 { balls, physics(完整 9 参数), playback, configVersion }
// 异常：非对象 / 缺 balls 或 physics / balls 非正整数 / physics 非对象 /
//   物理参数非数字或越界 / playback 非对象或非正数 → 中文 fail-fast（带键名定位）
export function validateRules(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`规则配置必须是对象，收到类型：${typeof raw}`);
  }
  for (const key of REQUIRED_KEYS) {
    if (!(key in raw) || raw[key] === undefined || raw[key] === null) {
      throw new Error(`规则配置缺少必填键「${key}」，请检查 config/rules.json`);
    }
  }

  const balls = toNumber(raw.balls, "balls ");
  if (!Number.isInteger(balls) || balls < 1) {
    throw new Error(`balls 必须是正整数，收到：${JSON.stringify(raw.balls)}`);
  }

  const rawPhysics = raw.physics;
  if (
    rawPhysics === null ||
    typeof rawPhysics !== "object" ||
    Array.isArray(rawPhysics)
  ) {
    throw new Error("physics 必须是物理参数对象");
  }

  // 逐键解析（缺省回落 PHYSICS_DEFAULTS）并做值域校验
  const physics = {};
  for (const key of PHYSICS_KEYS) {
    const fallback = PHYSICS_DEFAULTS[key];
    const value =
      rawPhysics[key] === undefined
        ? fallback
        : toNumber(rawPhysics[key], `physics.${key} `);
    physics[key] = value;
  }
  if (physics.gravity <= 0) {
    throw new Error(
      `physics.gravity 必须为正数，收到：${JSON.stringify(raw.physics.gravity)}`,
    );
  }
  if (physics.restitution <= 0 || physics.restitution >= 1) {
    throw new Error(
      `physics.restitution 必须在 (0, 1) 内，收到：${JSON.stringify(raw.physics.restitution)}`,
    );
  }
  if (physics.wallRestitution < 0 || physics.wallRestitution >= 1) {
    throw new Error(
      `physics.wallRestitution 必须在 [0, 1) 内，收到：${JSON.stringify(raw.physics.wallRestitution)}`,
    );
  }
  if (physics.jitter < 0) {
    throw new Error(
      `physics.jitter 不能为负，收到：${JSON.stringify(raw.physics.jitter)}`,
    );
  }
  if (physics.pegRadius <= 0 || physics.pegRadius >= 0.5) {
    throw new Error(
      `physics.pegRadius 必须在 (0, 0.5) 内，收到：${JSON.stringify(raw.physics.pegRadius)}`,
    );
  }
  if (physics.ballRadius <= 0 || physics.ballRadius >= 0.5) {
    throw new Error(
      `physics.ballRadius 必须在 (0, 0.5) 内，收到：${JSON.stringify(raw.physics.ballRadius)}`,
    );
  }
  if (physics.stepSeconds <= 0) {
    throw new Error(
      `physics.stepSeconds 必须为正数，收到：${JSON.stringify(raw.physics.stepSeconds)}`,
    );
  }
  if (!Number.isInteger(physics.maxSteps) || physics.maxSteps < 1) {
    throw new Error(
      `physics.maxSteps 必须是正整数，收到：${JSON.stringify(raw.physics.maxSteps)}`,
    );
  }
  if (physics.binTopY <= 0 || physics.binTopY > 1) {
    throw new Error(
      `physics.binTopY 必须在 (0, 1] 内，收到：${JSON.stringify(raw.physics.binTopY)}`,
    );
  }

  // 回放节奏（可选，缺省回落 PLAYBACK_DEFAULTS）：只影响回放时长，不影响物理轨迹
  let playback = { ...PLAYBACK_DEFAULTS };
  if (raw.playback !== undefined && raw.playback !== null) {
    if (typeof raw.playback !== "object" || Array.isArray(raw.playback)) {
      throw new Error("playback 必须是回放节奏对象 { speed, maxDurationMs }");
    }
    const speed =
      raw.playback.speed === undefined
        ? PLAYBACK_DEFAULTS.speed
        : toNumber(raw.playback.speed, "playback.speed ");
    if (speed <= 0) {
      throw new Error(
        `playback.speed 必须为正数，收到：${JSON.stringify(raw.playback.speed)}`,
      );
    }
    const maxDurationMs =
      raw.playback.maxDurationMs === undefined
        ? PLAYBACK_DEFAULTS.maxDurationMs
        : toNumber(raw.playback.maxDurationMs, "playback.maxDurationMs ");
    if (maxDurationMs <= 0) {
      throw new Error(
        `playback.maxDurationMs 必须为正数，收到：${JSON.stringify(raw.playback.maxDurationMs)}`,
      );
    }
    playback = { speed, maxDurationMs };
  }

  return {
    balls,
    physics,
    playback,
    configVersion:
      raw.configVersion === undefined ? null : String(raw.configVersion),
  };
}

// ===== js/rules.js 模块说明 =====
// 常量：REQUIRED_KEYS = ["balls", "physics"]；PHYSICS_KEYS 9 键（与 plinko.js 对齐）
// 函数清单与逻辑：
// - toNumber(value, label)：弹性解析内核（数字直用 / 字符串 trim 转数字 / 其余拒绝）
// - validateRules(raw)：守卫链——非对象 → 缺必填 → balls 正整数 → physics 对象 →
//   9 个物理参数逐键解析（缺项回落 PHYSICS_DEFAULTS）+ 值域校验（gravity>0、
//   restitution∈(0,1)、wallRestitution∈[0,1)、jitter≥0、两半径∈(0,0.5)、
//   stepSeconds>0、maxSteps 正整数、binTopY∈(0,1]）→ playback（可选，缺省回落
//   PLAYBACK_DEFAULTS，speed/maxDurationMs 必须为正）→ 规范化输出
// 设计理由：与 candidates.js 对称的"数据镜像契约"——config/rules.json 是数据，
//   本文件是结构的权威声明点；物理默认值单一来源在 plinko.js（DRY），
//   回放节奏默认值单一来源在本文件（只影响表现节奏，不影响物理确定性）
// 异常处理：全部中文 fail-fast 带键名定位；不静默回落必填项——规则残缺对局
//   不可解释，宁可明确拒绝启动
// 关联配置：config/rules.json（rules-v4）；消费方 main.js 装配期调用一次，
//   plinko.simulateBall 消费 physics、main 用 balls 控制额度、
//   playback 计算回放时长（min(maxDurationMs, 物理时长/speed)）
