// ============================================================
// 幸运饭桶 · 弹珠机 - 品类候选集加载与键名契约校验
// 设计要点：结构键名在本文件显式声明（P23 契约定案：代码内声明不外置）；
// 必填缺失/重复 id/数量不符/空值 fail-fast 中文报错。
// 核心层零 IO：raw 数据由装配层 fetch 解析后传入，便于无头验证。
// 关联配置：config/candidates.json 的结构即本文件契约的镜像；
// 品类数量必须恰好等于弹珠机底部格子数 BIN_COUNT（8）。
// ============================================================

import { BIN_COUNT } from "./plinko.js";

// 品类必填键：缺一即契约失败（弹珠机 8 格每格一个品类）
const REQUIRED_KEYS = ["id", "name"];

// 校验原始品类数组是否符合键名契约（只读校验，不修改输入）
// 输入：rawList 待校验数组（已由装配层 JSON.parse）
// 输出：true（全部通过）
// 异常：非数组 / 数量不等于 BIN_COUNT / 元素非对象 / 缺必填键 /
//   空白 id / 重复 id / 空白 name → 中文 fail-fast
export function validateCandidates(rawList) {
  if (!Array.isArray(rawList)) {
    throw new Error(`品类集必须是数组，收到类型：${typeof rawList}`);
  }
  if (rawList.length !== BIN_COUNT) {
    throw new Error(
      `品类必须恰好 ${BIN_COUNT} 项（弹珠机底部 ${BIN_COUNT} 个格子，顺序即格序），当前 ${rawList.length} 项，请检查 config/candidates.json`,
    );
  }
  const seenIds = new Set();
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`品类集第 ${i + 1} 项必须是对象`);
    }
    for (const key of REQUIRED_KEYS) {
      if (!(key in item) || item[key] === undefined || item[key] === null) {
        throw new Error(`品类集第 ${i + 1} 项缺少必填键「${key}」`);
      }
    }
    const id = String(item.id).trim();
    if (id === "") {
      throw new Error(`品类集第 ${i + 1} 项的 id 不能为空白`);
    }
    if (seenIds.has(id)) {
      throw new Error(`品类集存在重复 id「${id}」`);
    }
    seenIds.add(id);
    const name = String(item.name).trim();
    if (name === "") {
      throw new Error(`品类集第 ${i + 1} 项（id=${id}）的 name 不能为空白`);
    }
  }
  return true;
}

// 加载品类集：契约校验 + 规范化，返回全新规范化数组（数组顺序即格子顺序）
// 输入：rawList 装配层传入的已解析 JSON 数组
// 输出：[{id, name}]（trim 后字符串，与原序一致）
// 异常：契约失败抛中文错误；调用方捕获后走降级提示不崩溃
export function loadCandidates(rawList) {
  validateCandidates(rawList);
  return rawList.map((item) => ({
    id: String(item.id).trim(),
    name: String(item.name).trim(),
  }));
}

// ===== js/candidates.js 模块说明 =====
// 常量：REQUIRED_KEYS = ["id", "name"]（品类结构必填键声明）
// 函数清单与逻辑：
// - validateCandidates(rawList)：五路 fail-fast——非数组 / 数量不等于 BIN_COUNT /
//   元素非对象 / 缺必填键（id/name）/ 空白或重复 id / 空白 name，中文报错带定位
// - loadCandidates(rawList)：先 validate 再规范化（id/name trim 为字符串），
//   保留数组顺序 = 弹珠机 8 格从左到右的品类顺序
// 设计理由：核心层纯函数零 IO——fetch 与坏 JSON 处理留在装配层；
//   本模块只对"已解析的结构"负责，node 无头直测、浏览器复用同一份逻辑
// 异常处理：契约坏值 fail-fast 中文报错（错误策略：伤语义的部分明确拒绝，
//   不静默回落）；规格对照 BIN_COUNT 单一来源（plinko.js），防格子数与品类数脱节
// 关联配置：config/candidates.json（8 项品类）；js/plinko.js BIN_COUNT 契约
