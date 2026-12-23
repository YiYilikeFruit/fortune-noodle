// ============================================================
// 幸运饭桶 · 弹珠机 - 渲染层（DOM 构建 / 拖拽 / 回放，只读不改业务状态）
// 设计要点：renderMachine 渲染同源钉板与 8 格品类；滑槽拖拽换算
// dropX（pointer events）；playPath 只动 transform 回放物理轨迹；
// 战绩区/余珠圆点/结果浮层纯快照刷新。所有业务决策留在装配层
// （main.js），本模块只画快照；DOM 依赖集中本文件与 main.js，
// 核心层（plinko/rules/candidates/random）保持无头可测。
// 关联配置：品类来自 candidates；钉板 PEGS/落格 BIN_COUNT 来自 plinko.js；
//   规则参数（balls/physics）由 main.js 传入，本模块不做业务判断。
// ============================================================

import { PEGS, BIN_COUNT, clampDropX } from "./plinko.js";

// localStorage 记忆键（seed 链路第二优先级的存储位）
export const SEED_STORAGE_KEY = "fortune-noodle:seed";

// 解析整局 seed 的来源链：URL #seed= → localStorage 记忆 → 随机生成
// 输入：urlHash location.hash 原文（可为 null）；stored 记忆值（可为 null）；
//   randomFn 随机源注入（测试确定性；缺省 Math.random）
// 输出：{ seed: string, source: "url" | "stored" | "random" }
// 口径：#seed= 后空值视为未提供；非 seed 开头的 hash 不误读；
//   decodeURIComponent 失败时用原文（宽容解析）；纯函数不触碰任何存储
export function resolveSeedSource(urlHash, stored, randomFn = Math.random) {
  if (typeof urlHash === "string" && urlHash.startsWith("#seed=")) {
    const raw = urlHash.slice("#seed=".length);
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // 编码异常回落原文（宽容解析主线）
    }
    if (decoded.trim() !== "") {
      return { seed: decoded.trim(), source: "url" };
    }
  }
  if (typeof stored === "string" && stored.trim() !== "") {
    return { seed: stored.trim(), source: "stored" };
  }
  return { seed: String(randomFn()), source: "random" };
}

// 收集页面骨架的关键元素引用（main.js 启动时调用一次）
// 输入：无（约定 id 见 index.html 骨架）；输出：refs 对象供全部渲染函数使用
// 异常：任一关键节点缺失抛中文错误（骨架与脚本版本失配早暴露）
export function collectRefs() {
  const byId = (id) => document.getElementById(id);
  const refs = {
    app: byId("app"),
    topbar: byId("topbar"),
    main: byId("main"),
    ballsText: byId("balls-text"),
    ballDots: byId("ball-dots"),
    btnMute: byId("btn-mute"),
    machine: byId("machine"),
    slot: byId("slot"),
    slotBall: byId("slot-ball"),
    board: byId("board"),
    pegs: byId("pegs"),
    flyBall: byId("fly-ball"),
    bins: byId("bins"),
    recordTitle: byId("record-title"),
    recordStatus: byId("record-status"),
    recordEmpty: byId("record-empty"),
    recordRows: byId("record-rows"),
    recordHint: byId("record-hint"),
    btnEat: byId("btn-eat"),
    btnAgain: byId("btn-again"),
    resultCard: byId("result-card"),
    resultSmall: byId("result-small"),
    resultTitle: byId("result-title"),
    resultList: byId("result-list"),
    resultSeed: byId("result-seed"),
    btnReplay: byId("btn-replay"),
    statusBar: byId("status-bar"),
  };
  for (const [name, el] of Object.entries(refs)) {
    if (!el) {
      throw new Error(`页面骨架缺少节点 #${name}，请核对 index.html`);
    }
  }
  return refs;
}

// 渲染机台：同源钉板 35 颗钉（PEGS 坐标→百分比定位）+ 8 个品类格
// 输入：refs；pegs 钉坐标数组（缺省 PEGS）、candidates 规范化品类数组
// 行为：清空重建（一次性，不随对局变化）；dataset 标记供高亮/选择定位
export function renderMachine(refs, { pegs = PEGS, candidates } = {}) {
  if (!Array.isArray(candidates) || candidates.length !== BIN_COUNT) {
    throw new Error(
      `renderMachine 需要 ${BIN_COUNT} 个品类，收到：${candidates?.length}`,
    );
  }
  refs.pegs.innerHTML = "";
  for (const peg of pegs) {
    const el = document.createElement("i");
    el.className = "peg";
    el.dataset.row = String(peg.row);
    el.style.left = `${(peg.x * 100).toFixed(3)}%`;
    el.style.top = `${(peg.y * 100).toFixed(3)}%`;
    refs.pegs.appendChild(el);
  }
  refs.bins.innerHTML = "";
  candidates.forEach((cand, index) => {
    const bin = document.createElement("div");
    bin.className = "bin";
    bin.dataset.index = String(index);
    bin.textContent = cand.name;
    refs.bins.appendChild(bin);
  });
}

// 渲染顶部剩余弹珠：文字（剩 N 颗 / N 颗已弹完）+ 圆点（金=未用、暗=已用）
// 输入：refs；total 总颗数；spent 已弹颗数
export function renderHeader(refs, { total, spent }) {
  const remaining = Math.max(0, total - spent);
  refs.ballsText.textContent =
    remaining > 0 ? `剩 ${remaining} 颗` : `${total} 颗已弹完`;
  refs.ballDots.innerHTML = "";
  for (let i = 0; i < total; i++) {
    const dot = document.createElement("span");
    dot.className = i < remaining ? "ball-dot" : "ball-dot off";
    refs.ballDots.appendChild(dot);
  }
}

// 更新滑槽珠子位置（拖拽/复位共用；同步 aria-valuenow 与 dataset 供键盘操作）
// 输入：refs；dropX 归一化横坐标（内部 clampDropX 夹紧）
export function setSlotPosition(refs, dropX) {
  const x = clampDropX(dropX);
  refs.slotBall.style.left = `${(x * 100).toFixed(2)}%`;
  refs.slotBall.dataset.dropX = x.toFixed(4);
  refs.slotBall.setAttribute("aria-valuenow", String(Math.round(x * 100)));
}

// 显隐滑槽珠子（投放中隐藏；剩余 0 颗永久隐藏）
export function setSlotVisible(refs, visible) {
  refs.slotBall.hidden = !visible;
}

// 指针横坐标 → 投点归一化横坐标（滑槽矩形换算 + clampDropX 夹紧）
// 输入：clientX 指针横坐标；rect 滑槽 getBoundingClientRect 结果
// 输出：0..1 投点；rect 非法回落 0.5
export function calcDropX(clientX, rect) {
  if (!rect || !Number.isFinite(rect.width) || rect.width <= 0) {
    return 0.5;
  }
  return clampDropX((clientX - rect.left) / rect.width);
}

// 绑定滑槽拖拽投点（pointer events 一次绑定；键盘可达：←→ 微调、Enter/Space 投放）
// 输入：refs；handlers = { onMove(dropX), onDrop(dropX), canThrow() }
// 行为：按下开始拖（machine 加 .dragging 供发球员爪显隐），松手 onDrop；
//   pointercancel 放弃；canThrow 返回 false 时不响应
export function bindSlotDrag(refs, handlers = {}) {
  let dragging = false;
  const canThrow = () => (handlers.canThrow ? handlers.canThrow() : true);
  const eventDropX = (ev) => {
    const rect = refs.slot.getBoundingClientRect();
    return calcDropX(ev.clientX, rect);
  };
  const start = (ev) => {
    if (!canThrow()) {
      return;
    }
    dragging = true;
    refs.machine.classList.add("dragging");
    if (handlers.onMove) {
      handlers.onMove(eventDropX(ev));
    }
    if (typeof refs.slot.setPointerCapture === "function") {
      try {
        refs.slot.setPointerCapture(ev.pointerId);
      } catch {
        // 捕获失败不影响拖拽主线（降级不中断）
      }
    }
    if (typeof ev.preventDefault === "function") {
      ev.preventDefault();
    }
  };
  const move = (ev) => {
    if (!dragging) {
      return;
    }
    if (handlers.onMove) {
      handlers.onMove(eventDropX(ev));
    }
  };
  const end = (ev) => {
    if (!dragging) {
      return;
    }
    dragging = false;
    refs.machine.classList.remove("dragging");
    if (ev.type === "pointercancel") {
      return;
    }
    if (handlers.onDrop) {
      handlers.onDrop(eventDropX(ev));
    }
  };
  refs.slot.addEventListener("pointerdown", start);
  refs.slot.addEventListener("pointermove", move);
  refs.slot.addEventListener("pointerup", end);
  refs.slot.addEventListener("pointercancel", end);

  // 键盘可达：左右方向键微调投点、回车/空格投放
  refs.slotBall.addEventListener("keydown", (ev) => {
    if (!canThrow()) {
      return;
    }
    const current = Number(refs.slotBall.dataset.dropX ?? "0.5");
    if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
      const delta = ev.key === "ArrowRight" ? 0.05 : -0.05;
      if (handlers.onMove) {
        handlers.onMove(clampDropX(current + delta));
      }
      if (typeof ev.preventDefault === "function") {
        ev.preventDefault();
      }
    } else if (ev.key === "Enter" || ev.key === " ") {
      if (handlers.onDrop) {
        handlers.onDrop(clampDropX(current));
      }
      if (typeof ev.preventDefault === "function") {
        ev.preventDefault();
      }
    }
  });
}

// 回放物理轨迹：按 path 逐帧把珠子 transform 平移到位（只动 transform）
// 输入：refs；path 采样点数组 [[x,y],...]（归一化）；stepMs 每步时长（毫秒）；
//   options = { hits: [{step, peg, row}], onHit(peg, row) }（PL007 钉碰撞回调）
// 输出：Promise（播放完成 resolve；无 rAF/无布局环境直接 resolve）
// 行为：飞行球先显示；按时间比例索引 path 点；逐条触发到达当前步的钉碰撞事件
export function playPath(refs, path, stepMs, { hits = [], onHit = null } = {}) {
  if (!Array.isArray(path) || path.length < 2) {
    return Promise.resolve();
  }
  refs.flyBall.hidden = false;
  refs.flyBall.style.transform = "translate(0px, 0px)";
  if (
    typeof requestAnimationFrame !== "function" ||
    typeof refs.board.getBoundingClientRect !== "function"
  ) {
    return Promise.resolve();
  }
  const rect = refs.board.getBoundingClientRect();
  const width = rect.width || 1;
  const height = rect.height || 1;
  const size = refs.flyBall.offsetWidth || 15;
  const total = (path.length - 1) * stepMs;
  const hitList = Array.isArray(hits) ? hits : [];
  let hitPtr = 0;
  return new Promise((resolve) => {
    const start =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const frame = (now) => {
      // rAF 时间戳可能早于基准（帧开始时间）→ 夹到 [0,1] 防负索引取空
      const elapsed = now - start;
      const t = total > 0 ? Math.min(1, Math.max(0, elapsed / total)) : 1;
      const idx = Math.max(
        0,
        Math.min(path.length - 1, Math.floor(t * (path.length - 1))),
      );
      const [x, y] = path[idx];
      refs.flyBall.style.transform = `translate(${x * width - size / 2}px, ${y * height - size / 2}px)`;
      if (onHit) {
        while (hitPtr < hitList.length && hitList[hitPtr].step <= idx) {
          const hit = hitList[hitPtr];
          hitPtr += 1;
          onHit(hit.peg, hit.row);
        }
      }
      if (t < 1) {
        requestAnimationFrame(frame);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(frame);
  });
}

// 隐藏飞行珠子（落格后调用）
export function hideFlyBall(refs) {
  refs.flyBall.hidden = true;
}

// 是否偏好减弱动效（prefers-reduced-motion；node/老环境无 matchMedia 返回 false）
export function prefersReducedMotion() {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

// 钉子命中闪光：给对应钉加 .hit（180ms 缩放+金光），重新触发动画
export function flashPeg(refs, pegIndex) {
  const peg = refs.pegs.children?.[pegIndex];
  if (!peg) {
    return;
  }
  peg.classList.remove("hit");
  if (typeof peg.offsetWidth === "number") {
    void peg.offsetWidth; // 强制重排以重播动画（stub 环境跳过）
  }
  peg.classList.add("hit");
  if (typeof setTimeout === "function") {
    setTimeout(() => peg.classList.remove("hit"), 200);
  }
}

// 机台轻震（落格瞬间 220ms bump；只动 transform，可重播）
export function bumpMachine(refs) {
  const el = refs.machine;
  el.classList.remove("bump");
  if (typeof el.offsetWidth === "number") {
    void el.offsetWidth;
  }
  el.classList.add("bump");
  if (typeof setTimeout === "function") {
    setTimeout(() => el.classList.remove("bump"), 240);
  }
}

// 最新战绩行滑入（给最后一行加 .fresh，一次性动画不随重渲染重播）
export function pulseLastRow(refs) {
  const rows = refs.recordRows.querySelectorAll(".record-row");
  if (!rows.length) {
    return;
  }
  rows[rows.length - 1].classList.add("fresh");
}

// 「就吃这个」首次可用时轻脉冲（一次性 class；下次新局由 main 决定是否再加）
export function pulseEat(refs) {
  refs.btnEat.classList.add("pop");
}

// 看盘猫跳跃：落点左半区白猫跳、右半区奶牛猫跳（.hop-left/.hop-right 320ms）
export function hopCats(refs, binIndex) {
  const cls = binIndex < BIN_COUNT / 2 ? "hop-left" : "hop-right";
  refs.machine.classList.remove("hop-left", "hop-right");
  if (typeof refs.machine.offsetWidth === "number") {
    void refs.machine.offsetWidth;
  }
  refs.machine.classList.add(cls);
  if (typeof setTimeout === "function") {
    setTimeout(() => refs.machine.classList.remove(cls), 360);
  }
}

// 模态背景隔离：结果浮层打开时背景 inert + aria-hidden + 聚焦降级（PL007）
// 输入：refs；open=true 进入模态（背景不可聚焦/不可读屏），false 恢复
// 行为：inert 属性（Chromium ≥102 原生）+ aria-hidden；老引擎兜底把 main 内
//   可聚焦元素的 tabindex 暂存并置 -1，关闭时恢复原值
export function setModalState(refs, open) {
  for (const el of [refs.topbar, refs.main]) {
    try {
      el.inert = open;
    } catch {
      // 不支持 inert 的引擎：仍走下方 tabindex 兜底
    }
    if (open) {
      el.setAttribute("aria-hidden", "true");
    } else if (typeof el.removeAttribute === "function") {
      el.removeAttribute("aria-hidden");
    }
  }
  const focusables = refs.main.querySelectorAll("button, [tabindex]");
  for (const el of focusables) {
    if (open) {
      if (!("tabSaved" in el.dataset)) {
        const prev =
          typeof el.getAttribute === "function"
            ? el.getAttribute("tabindex")
            : null;
        el.dataset.tabSaved = prev === null || prev === undefined ? "" : prev;
      }
      el.setAttribute("tabindex", "-1");
    } else if ("tabSaved" in el.dataset) {
      const saved = el.dataset.tabSaved;
      if (saved === "") {
        if (typeof el.removeAttribute === "function") {
          el.removeAttribute("tabindex");
        }
      } else {
        el.setAttribute("tabindex", saved);
      }
      delete el.dataset.tabSaved;
    }
  }
}

// 落格高亮：给落点格加 .hit（其余清除）
// 输入：refs；binIndex 落格格号 0..7
export function highlightBin(refs, binIndex) {
  for (const bin of refs.bins.querySelectorAll(".bin")) {
    bin.classList.toggle("hit", bin.dataset.index === String(binIndex));
  }
}

// 清除落格高亮（新一局/开新投时）
export function clearBinHighlight(refs) {
  for (const bin of refs.bins.querySelectorAll(".bin")) {
    bin.classList.remove("hit");
  }
}

// 渲染战绩区快照：标题/状态/空态/记录行（可点选）/提示
// 输入：refs；{ results, selectedIndex, phase, ballsTotal }
//   phase: "idle" | "dropping" | "landed" | "done" | "result"
// 行为：行按钮 dataset.index 供事件委托；selectedIndex 高亮当前选中行
export function renderRecord(
  refs,
  { results = [], selectedIndex = -1, phase = "idle", ballsTotal = 3 } = {},
) {
  const count = results.length;
  const done = phase === "done" || phase === "result" || count >= ballsTotal;
  refs.recordTitle.textContent = done ? `战绩 · ${count} 颗弹完` : "战绩";

  let status = "";
  if (phase === "dropping") {
    status = "弹跳中…";
  } else if (done) {
    status = count > 0 ? "点一行拍板" : "";
  } else if (count > 0) {
    status = `第 ${count} 颗 · 已落格`;
  }
  refs.recordStatus.textContent = status;

  refs.recordEmpty.hidden = count > 0;
  refs.recordRows.innerHTML = "";
  results.forEach((r, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = i === selectedIndex ? "record-row selected" : "record-row";
    btn.dataset.index = String(i);
    const dot = document.createElement("i");
    dot.className = "row-dot";
    const label = document.createElement("span");
    label.textContent = `第 ${i + 1} 颗 · ${r.name}`;
    btn.append(dot, label);
    refs.recordRows.appendChild(btn);
  });

  let hint = "";
  if (phase === "dropping") {
    hint = "弹跳中…";
  } else if (count > 0 && !done) {
    hint = "落哪算哪；满意就吃这个，不满意再弹一颗";
  }
  refs.recordHint.textContent = hint;
}

// 渲染操作按钮可用态：忙（投放/结果）全禁；无战绩时全禁；3 颗用尽后禁「再弹一颗」
// 输入：refs；{ phase, resultsCount, spent, ballsTotal }
export function renderOps(
  refs,
  { phase = "idle", resultsCount = 0, spent = 0, ballsTotal = 3 } = {},
) {
  const busy = phase === "dropping" || phase === "result";
  refs.btnEat.disabled = busy || resultsCount === 0;
  refs.btnAgain.disabled = busy || resultsCount === 0 || spent >= ballsTotal;
}

// 绑定战绩行点击（事件委托一次绑定）
// 输入：refs；handler(index) 行序号回调
export function bindRecordRows(refs, handler) {
  refs.recordRows.addEventListener("click", (ev) => {
    const target =
      ev.target && typeof ev.target.closest === "function"
        ? ev.target.closest(".record-row")
        : null;
    if (!target) {
      return;
    }
    const idx = Number(target.dataset.index);
    if (Number.isInteger(idx)) {
      handler(idx);
    }
  });
}

// 展示终局结果浮层：全屏遮罩 + 居中奶油卡 + 三颗回顾 + 再来一局
// 输入：refs；{ results, chosenIndex }（chosenIndex 为拍板选的记录行）
// 行为：app 加 .result-open（看盘员猫退场/探头猫出场由 CSS 驱动，去重换岗）
export function renderResult(refs, { results, chosenIndex }) {
  if (!Array.isArray(results) || results.length === 0) {
    throw new Error("renderResult 需要至少一条战绩结果");
  }
  const count = results.length;
  const chosen = results[chosenIndex] ?? results[count - 1];
  refs.resultSmall.textContent =
    count >= 3
      ? "3 颗弹完 · 就吃这个"
      : count === 2
        ? "2 颗选定 · 就吃这个"
        : "1 颗定音 · 就吃这个";
  refs.resultTitle.textContent = `今晚吃「${chosen.name}」！`;
  refs.resultList.textContent = results
    .map((r, i) => `第 ${i + 1} 颗 ${r.name}`)
    .join(" · ");
  refs.resultCard.hidden = false;
  refs.app.classList.add("result-open");
  setModalState(refs, true);
  refs.btnReplay.textContent = "再来一局";
  if (typeof refs.btnReplay.focus === "function") {
    try {
      refs.btnReplay.focus();
    } catch {
      // 焦点设置失败不影响展示（降级不中断）
    }
  }
}

// 隐藏结果浮层（再来一局/重开/Esc 关闭）
export function hideResult(refs) {
  refs.resultCard.hidden = true;
  refs.app.classList.remove("result-open");
  setModalState(refs, false);
}

// 展示启动失败信息（配置坏/骨架缺等致命错误；复用结果浮层容器）
// 输入：refs；message 中文原因；行为：按钮文案改「重试」，由 main 决定重试行为
export function showFatal(refs, message) {
  refs.resultSmall.textContent = "启动失败";
  refs.resultTitle.textContent = "出了点问题";
  refs.resultList.textContent = message;
  refs.btnReplay.textContent = "重试";
  refs.resultCard.hidden = false;
  refs.app.classList.add("result-open");
  setModalState(refs, true);
}

// 状态提示（错误策略主线：有提示不弹窗；空串隐藏）
export function setStatus(refs, message) {
  refs.statusBar.textContent = message;
}

// 更新 seed 溯源信息（PL007：移至结果卡底部小字，记录区更干净）
// 输入：refs；seed 字符串；source "url"|"stored"|"random"；configVersion 可空
export function setSeedLine(refs, seed, source, configVersion) {
  const sourceName =
    source === "url" ? "URL" : source === "stored" ? "本地记忆" : "随机生成";
  refs.resultSeed.textContent = `seed: ${seed}（${sourceName}）${configVersion ? ` · 规则 ${configVersion}` : ""}`;
}

// ===== js/ui.js 模块说明 =====
// 常量：SEED_STORAGE_KEY（本地 seed 记忆键）
// 函数清单与逻辑：
// - resolveSeedSource(urlHash, stored, randomFn)：seed 三来源解析（URL → 记忆 → 随机），
//   编码异常回落原文（宽容解析），纯函数
// - collectRefs()：骨架 27 个关键节点收集与缺失守卫（中文报错点名 #id）
// - renderMachine(refs, {pegs, candidates})：35 颗钉（PEGS 同源坐标→百分比）+ 8 个品类格，
//   一次性重建；品类数必须等于 BIN_COUNT（防契约脱节）
// - renderHeader(refs, {total, spent})：剩 N 颗 / N 颗已弹完 + 金/暗圆点
// - setSlotPosition / setSlotVisible：滑槽珠子位置（clampDropX）与显隐
// - calcDropX(clientX, rect)：指针横坐标→投点（夹紧；rect 非法回落 0.5）
// - bindSlotDrag(refs, handlers)：pointer 拖拽（.dragging 类供爪显隐）+ 键盘（←→/Enter/Space）
// - playPath(refs, path, stepMs, {hits, onHit})：rAF 回放（只改 transform；逐条触发钉碰撞回调）
// - hideFlyBall / highlightBin / clearBinHighlight：落格显隐与金色高亮
// - prefersReducedMotion()：读 prefers-reduced-motion 媒体查询（无 matchMedia 返回 false）
// - flashPeg / bumpMachine / pulseLastRow / pulseEat / hopCats：落格与碰撞的轻反馈 class
// - setModalState(refs, open)：结果浮层模态隔离（背景 inert + aria-hidden + tabindex 兜底）
// - renderRecord(refs, {...})：战绩标题/状态/空态/行（selected 高亮）/提示快照
// - renderOps(refs, {...})：按钮可用态（dropping/result 全禁；0 战绩全禁；珠子用尽禁再弹）
// - bindRecordRows(refs, handler)：记录行事件委托（data-index）
// - renderResult / hideResult / showFatal：结果浮层（.result-open 换岗 + 模态隔离）、隐藏、致命错误
// - setStatus / setSeedLine：状态提示与 seed 溯源（结果卡底部 rb-seed）
// 设计理由：渲染层零业务状态——main 传快照、本文件只画；DOM 依赖集中此处，
//   核心物理（plinko.js）与规则（rules.js）保持无头直测
// 异常处理：collectRefs 缺节点/goods 数不符/空结果渲染 → 中文 fail-fast；
//   其余路径容错降级（焦点/指针捕获失败静默）
// 关联配置：PEGS/BIN_COUNT/clampDropX 来自 plinko.js；品类来自 candidates.js；
//   rules（balls/physics）由 main.js 传入；CSS 变量集中在 css/plinko.css :root
