// ============================================================
// 幸运饭桶 · 弹珠机 - 启动装配与对局状态机（唯一持业务状态的模块）
// 设计要点：fetch 配置 → 双契约校验 → seed 三来源链 → 3 颗弹珠对局：
// 拖拽/按钮投点 → simulateBall 确定性物理（含钉碰撞 hits）→ 轨迹回放
// （按 playback 缩放时长；减弱动效直达）→ 落格反馈叠层（钉闪/机台轻震/
// 战绩行/猫跳/音效）→ 「就吃这个 / 再弹一颗 / 3 颗点行拍板 / 再来一局」；
// 结果浮层模态（背景 inert、Tab 约束、Esc 关闭）；静音开关持久化。
// 错误统一中文提示不崩溃（降级不中断主线）；核心层（plinko/rules/
// candidates/random）纯函数零 DOM，本文件只做装配与状态流转。
// 关联配置：config/candidates.json（8 品类）+ config/rules.json（balls/physics/playback）
// ============================================================

import { loadCandidates } from "./candidates.js";
import { validateRules } from "./rules.js";
import { simulateBall, clampDropX, BIN_COUNT } from "./plinko.js";
import { createSfx } from "./sfx.js";
import {
  collectRefs,
  bindSlotDrag,
  bindRecordRows,
  renderHeader,
  renderMachine,
  setSlotPosition,
  setSlotVisible,
  playPath,
  hideFlyBall,
  highlightBin,
  clearBinHighlight,
  renderRecord,
  renderOps,
  renderResult,
  hideResult,
  showFatal,
  setStatus,
  setSeedLine,
  resolveSeedSource,
  SEED_STORAGE_KEY,
  flashPeg,
  bumpMachine,
  pulseLastRow,
  pulseEat,
  hopCats,
  prefersReducedMotion,
} from "./ui.js";

// 对局状态（唯一可变业务状态容器，渲染层只读消费快照）
const state = {
  refs: null,
  candidates: [],
  rules: null,
  seedInfo: { seed: "", source: "random" },
  results: [], // [{ ballIndex, binIndex, id, name }]
  selectedIndex: -1, // 当前选中/默认最新的战绩行
  phase: "idle", // idle | dropping | landed | done | result
  dropX: 0.5, // 滑槽当前投点（归一化横坐标）
  fatal: false, // 启动失败标志（重试走 reload）
};

// 音效引擎（无 AudioContext 环境自动 no-op）
const sfx = createSfx();

// 轻震动：可用则触发；不支持/受限一律静默忽略（降级不中断）
function buzz(ms) {
  try {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.vibrate === "function"
    ) {
      navigator.vibrate(ms);
    }
  } catch {
    // 忽略
  }
}

// 同步静音按钮外观与无障碍属性（class/aria-pressed/aria-label）
function syncMuteButton() {
  const btn = state.refs?.btnMute;
  if (!btn) {
    return;
  }
  const muted = sfx.isMuted();
  btn.classList.toggle("muted", muted);
  btn.setAttribute("aria-pressed", String(muted));
  btn.setAttribute("aria-label", muted ? "声音：关" : "声音：开");
}

// 拉取配置 JSON：非 2xx 抛中文错误（装配层 IO 唯一入口，核心层零 IO）
async function loadJson(path) {
  const res = await fetch(path);
  if (!res.ok) {
    throw new Error(`配置加载失败：${path}（HTTP ${res.status}）`);
  }
  return res.json();
}

// 持久化 seed 到 localStorage：隐私模式等写入失败仅提示，不影响对局
function persistSeed(seed) {
  try {
    localStorage.setItem(SEED_STORAGE_KEY, seed);
  } catch {
    setStatus(state.refs, "本地存储不可用，seed 记忆将不会跨次生效");
  }
}

// 致命错误展示：结果浮层位置显示中文原因（配置坏/骨架缺时游戏无法成立）
function fatal(message) {
  state.fatal = true;
  state.phase = "result";
  showFatal(state.refs, message);
  setStatus(state.refs, "请修复问题后点击重试");
}

// 刷新全部 UI 快照（header/战绩/按钮/滑槽显隐与 idle 引导类），不含业务判断
function refresh() {
  const { refs, rules, results, phase } = state;
  renderHeader(refs, { total: rules.balls, spent: results.length });
  renderRecord(refs, {
    results,
    selectedIndex: state.selectedIndex,
    phase,
    ballsTotal: rules.balls,
  });
  renderOps(refs, {
    phase,
    resultsCount: results.length,
    spent: results.length,
    ballsTotal: rules.balls,
  });
  const showSlot =
    phase !== "dropping" && phase !== "result" && results.length < rules.balls;
  setSlotVisible(refs, showSlot);
  if (showSlot) {
    setSlotPosition(refs, state.dropX);
  }
  // 首次引导（珠子呼吸+光环）只在未投第一颗的待投状态出现
  refs.machine.classList.toggle(
    "idle",
    phase === "idle" && results.length === 0,
  );
}

// 开新一局：清空战绩/高亮/浮层，复位投点与滑槽，刷新 UI
function newGame() {
  state.results = [];
  state.selectedIndex = -1;
  state.phase = "idle";
  state.dropX = 0.5;
  hideFlyBall(state.refs);
  clearBinHighlight(state.refs);
  hideResult(state.refs);
  state.refs.btnEat.classList.remove("pop");
  state.refs.machine.classList.remove("hop-left", "hop-right", "bump");
  setStatus(state.refs, "");
  setSeedLine(
    state.refs,
    state.seedInfo.seed,
    state.seedInfo.source,
    state.rules.configVersion,
  );
  refresh();
}

// 投一颗弹珠：确定性模拟 → 轨迹回放（按 playback 缩放 / 减弱动效直达）→
// 追加战绩 → 落格反馈叠层 → 判定后续状态
// 输入：dropX 投点横坐标（夹紧）；异常：无（模拟/回放内部均兜底）
async function throwBall(dropX) {
  if (state.fatal || state.phase === "dropping" || state.phase === "result") {
    return;
  }
  if (state.results.length >= state.rules.balls) {
    return;
  }
  const index = state.results.length;
  state.dropX = clampDropX(dropX);
  const sim = simulateBall({
    seed: state.seedInfo.seed,
    index,
    dropX: state.dropX,
    physics: state.rules.physics,
  });
  state.phase = "dropping";
  refresh();
  sfx.unlock();

  // 回放时长独立于物理步长：min(maxDurationMs, 原始时长/speed)；减弱动效直达落点
  const reduced = prefersReducedMotion();
  const rawMs = (sim.path.length - 1) * state.rules.physics.stepSeconds * 1000;
  const playback = state.rules.playback;
  const playMs = reduced
    ? 0
    : Math.min(playback.maxDurationMs, rawMs / playback.speed);
  const stepMs = sim.path.length > 1 ? playMs / (sim.path.length - 1) : 0;

  await playPath(state.refs, sim.path, stepMs, {
    hits: reduced ? [] : sim.hits,
    onHit: (pegIndex, row) => {
      flashPeg(state.refs, pegIndex);
      sfx.peg(row);
    },
  });
  hideFlyBall(state.refs);

  const cand = state.candidates[sim.binIndex];
  state.results.push({
    ballIndex: index,
    binIndex: sim.binIndex,
    id: cand.id,
    name: cand.name,
  });
  state.selectedIndex = state.results.length - 1;
  state.dropX = 0.5;
  state.phase = state.results.length >= state.rules.balls ? "done" : "landed";
  highlightBin(state.refs, sim.binIndex);
  refresh();

  // 落格反馈叠层（只动 class → CSS transform/opacity 动画；减弱动效时跳过视觉层）
  if (!reduced) {
    bumpMachine(state.refs);
    pulseLastRow(state.refs);
    hopCats(state.refs, sim.binIndex);
  }
  if (state.results.length === 1) {
    pulseEat(state.refs);
  }
  sfx.land({
    edge: sim.binIndex === 0 || sim.binIndex === BIN_COUNT - 1,
    final: index === state.rules.balls - 1,
  });
  buzz(index === state.rules.balls - 1 ? 18 : 8);
}

// 「就吃这个」：确认当前选中（默认最新一颗）记录 → 弹结果浮层
function onEat() {
  if (state.fatal || state.phase === "dropping" || state.phase === "result") {
    return;
  }
  if (state.results.length === 0) {
    return;
  }
  const chosen =
    state.selectedIndex >= 0 && state.selectedIndex < state.results.length
      ? state.selectedIndex
      : state.results.length - 1;
  state.selectedIndex = chosen;
  state.phase = "result";
  refresh();
  renderResult(state.refs, { results: state.results, chosenIndex: chosen });
  sfx.win();
}

// 「再弹一颗」：从当前投点快速投出下一颗（点数用尽/进行中忽略）
function onAgain() {
  if (state.fatal || state.phase === "dropping" || state.phase === "result") {
    return;
  }
  if (state.results.length === 0) {
    return;
  }
  if (state.results.length >= state.rules.balls) {
    return;
  }
  throwBall(state.dropX);
}

// 点击战绩行：选中；3 颗弹完（done）时点行直接拍板出结果浮层
function pickRow(index) {
  if (state.fatal || state.phase === "dropping" || state.phase === "result") {
    return;
  }
  if (!Number.isInteger(index) || index < 0 || index >= state.results.length) {
    return;
  }
  state.selectedIndex = index;
  if (state.phase === "done" || state.results.length >= state.rules.balls) {
    state.phase = "result";
    refresh();
    renderResult(state.refs, { results: state.results, chosenIndex: index });
    sfx.win();
    return;
  }
  refresh();
}

// Esc 关闭结果浮层：回到弹珠界面（3 颗弹完→done，否则→landed）
function closeResult() {
  if (state.phase !== "result" || state.fatal) {
    return;
  }
  hideResult(state.refs);
  state.phase = state.results.length >= state.rules.balls ? "done" : "landed";
  refresh();
  sfx.click();
}

// 「再来一局」：致命错误时重试 reload；否则换全新随机 seed + 重置对局
function onReplay() {
  if (state.fatal) {
    if (
      typeof location !== "undefined" &&
      typeof location.reload === "function"
    ) {
      location.reload();
    }
    return;
  }
  if (state.phase === "dropping") {
    return;
  }
  state.seedInfo = resolveSeedSource(null, "", Math.random);
  persistSeed(state.seedInfo.seed);
  newGame();
}

// 启动装配：seed 链 → 配置加载 + 双契约 → 渲染机台 → 绑定交互 → 首局
async function bootstrap() {
  state.refs = collectRefs();

  // seed 三来源链（url → 记忆 → 随机），解析失败属编程错误直接致命提示
  try {
    state.seedInfo = resolveSeedSource(
      typeof location !== "undefined" ? location.hash : null,
      typeof localStorage !== "undefined"
        ? localStorage.getItem(SEED_STORAGE_KEY)
        : null,
    );
    persistSeed(state.seedInfo.seed);
  } catch (e) {
    fatal(`seed 初始化失败：${e.message}`);
    return;
  }

  // 配置加载与双契约校验：任一失败 fail-fast 展示，不进入残缺对局
  let candidatesRaw;
  let rulesRaw;
  try {
    [candidatesRaw, rulesRaw] = await Promise.all([
      loadJson("config/candidates.json"),
      loadJson("config/rules.json"),
    ]);
    state.candidates = loadCandidates(candidatesRaw);
    state.rules = validateRules(rulesRaw);
  } catch (e) {
    fatal(`配置校验未通过：${e.message}`);
    return;
  }

  // 机台渲染（钉板 + 8 格品类）+ 滑槽拖拽 + 战绩行点击 + 按钮
  renderMachine(state.refs, { candidates: state.candidates });
  bindSlotDrag(state.refs, {
    canThrow: () =>
      !state.fatal &&
      state.phase !== "dropping" &&
      state.phase !== "result" &&
      state.results.length < state.rules.balls,
    onMove: (x) => {
      state.dropX = x;
      setSlotPosition(state.refs, x);
    },
    onDrop: (x) => {
      state.dropX = x;
      throwBall(x);
    },
  });
  bindRecordRows(state.refs, pickRow);
  state.refs.btnEat.addEventListener("click", onEat);
  state.refs.btnAgain.addEventListener("click", onAgain);
  state.refs.btnReplay.addEventListener("click", onReplay);

  // 静音开关（偏好持久化在 sfx localStorage）
  state.refs.btnMute.addEventListener("click", () => {
    sfx.toggleMuted();
    syncMuteButton();
  });
  syncMuteButton();

  // 首次手势解锁音频；按钮点击统一 click 音（pointerdown 委托）
  window.addEventListener("pointerdown", () => sfx.unlock(), { once: true });
  window.addEventListener("keydown", () => sfx.unlock(), { once: true });
  window.addEventListener("pointerdown", (ev) => {
    const t = ev.target;
    if (t && typeof t.closest === "function" && t.closest("button")) {
      sfx.click();
    }
  });

  // 结果浮层键盘：Esc 关闭回对局；Tab 约束在浮层（唯一按钮「再来一局」）
  document.addEventListener("keydown", (ev) => {
    if (state.phase !== "result" || state.fatal) {
      return;
    }
    if (ev.key === "Escape") {
      if (typeof ev.preventDefault === "function") {
        ev.preventDefault();
      }
      closeResult();
    } else if (ev.key === "Tab") {
      if (typeof ev.preventDefault === "function") {
        ev.preventDefault();
      }
      if (
        state.refs.btnReplay &&
        typeof state.refs.btnReplay.focus === "function"
      ) {
        state.refs.btnReplay.focus();
      }
    }
  });

  newGame();
}

bootstrap();

// ===== js/main.js 模块说明 =====
// 状态：{ refs, candidates, rules, seedInfo, results[], selectedIndex, phase,
//   dropX, fatal }；phase: idle（待拖）/ dropping（回放中）/ landed（已落可继续）/
//   done（3 颗弹完待点行）/ result（结果浮层）
// 函数清单：
// - buzz(ms)：轻震动（navigator.vibrate，不支持/失败静默）
// - syncMuteButton()：静音按钮 class muted / aria-pressed / aria-label 同步
// - loadJson(path)：fetch 配置（非 2xx 中文报错；装配层唯一 IO）
// - persistSeed(seed)：localStorage 记忆（失败仅提示不中断）
// - fatal(message)：启动失败 → 浮层展示（模态）+ 状态提示（重试 reload）
// - refresh()：渲染快照联动（header/record/ops/滑槽显隐位置/idle 引导类）
// - newGame()：清战绩/高亮/浮层/一次性动画类，复位投点 0.5，写 seed 行，刷新
// - throwBall(dropX)：确定性模拟（seed+index+dropX）→ 回放（playback 缩放 /
//   reduced-motion 直达；hits → flashPeg + sfx.peg）→ 追加战绩 → 落格叠层
//   （bump/pulseLastRow/hopCats/pulseEat/sfx.land/buzz）→ 状态推进
// - onEat()：就吃这个（确认 selectedIndex/最新一颗 → result 浮层 + sfx.win）
// - onAgain()：再弹一颗（用当前投点再投；点数用尽/忙时忽略）
// - pickRow(index)：点行选中；done 时点行直接拍板出结果
// - closeResult()：Esc 关闭结果浮层，回到 done/landed 并刷新
// - onReplay()：再来一局（换随机 seed 并记忆；fatal 时 reload）
// - bootstrap()：collectRefs → seed 链 → 双契约 → renderMachine → 绑定拖拽/
//   行/按钮/静音/音频解锁/键盘模态 → newGame
// 设计理由：状态集中在本文件，ui.js 只画快照；物理/契约/sfx 纯函数或可降级模块
//   可 node 无头直测，本文件只负责"何时调用、结果如何流转"
// 异常处理：seed/配置/骨架异常 → fatal 浮层中文原因（不崩溃）；存储/震动/
//   音频不可用降级提示或静默；忙/越界操作静默忽略（防连点）
// 关联配置：config/candidates.json、config/rules.json（rules-v4：balls/physics/playback）；
//   ui.js 渲染 API；plinko.simulateBall 物理核心；sfx.js 音效引擎
