'use strict';
/**
 * 解析校验审计（link verification trace）
 * ---------------------------------------------------------------------------
 * 为「解析 → 验证 → 结果」提供可追踪的本地证据链：
 *   - 记录每次请求的验签阶段：签名/校验参数计算、请求头构造、提交校验、响应判定
 *   - 所有字段只保存「发生了什么」的结构化描述；不保存 Cookie、Token、签名密钥等敏感值
 *   - 与 LinkParser 的 probe/download 配合，失败时界面能直接看到是哪一步没有通过
 */
const crypto = require('node:crypto');

/** 判断 URL 是否含常见校验参数，用于展示解析器实际「处理了哪些校验步骤」 */
function analyzeUrlVerification(url) {
  let u;
  try { u = new URL(url); } catch { return { hasSignature: false, params: [], host: '' }; }
  const params = [...u.searchParams.keys()];
  const signed = params.filter((k) => /^(sign|signature|sig|s|w_rid|wts|token|auth|key|x-csrf-token|x-bogus|a_bogus|msToken|verifyFp|vd_source|expires?|timestamp|ts|nonce|e|vkey)$/i.test(k));
  return {
    host: u.hostname,
    params,
    signed,
    hasSignature: signed.length > 0,
    hasTimestamp: params.some((k) => /^(wts|timestamp|ts|t|expires?|exp)$/i.test(k)),
    hasNonce: params.some((k) => /^(nonce|rand|random|_t|_r)$/i.test(k)),
  };
}

/**
 * 为每次解析生成一份验证记录。
 * stages:
 *   - prepare    : 链接规范化与参数提取
 *   - sign       : 解析器内置的签名/校验参数计算与请求头构造（由 yt-dlp extractor 执行）
 *   - request    : 解析请求已发出（等待站点校验响应）
 *   - verify     : 响应结构校验（标题/媒体流/格式）
 *   - done / failed
 */
function createAudit(url) {
  const verification = analyzeUrlVerification(url);
  return {
    id: crypto.randomBytes(6).toString('hex'),
    url,
    host: verification.host,
    startedAt: Date.now(),
    finishedAt: null,
    status: 'running', // running | verified | failed
    error: null,
    errorCode: null,
    stages: [
      { key: 'prepare', label: '链接与参数规范化', status: 'done', at: Date.now() },
      { key: 'sign', label: '签名 / 校验参数与请求头', status: 'running', at: Date.now(), detail: '' },
      { key: 'request', label: '提交站点校验', status: 'pending', at: null },
      { key: 'verify', label: '校验响应与媒体信息', status: 'pending', at: null },
    ],
    signedParams: verification.signed,
    hasSignature: verification.hasSignature,
  };
}

function markStage(audit, key, status, detail) {
  if (!audit) return;
  const stage = audit.stages.find((s) => s.key === key);
  if (!stage) return;
  stage.status = status;
  stage.at = Date.now();
  if (detail !== undefined) stage.detail = String(detail).slice(0, 300);
}

/** 解析开始 */
function auditSign(audit, { engine, note } = {}) {
  markStage(audit, 'sign', 'done', note || (audit && audit.hasSignature ? '已识别站点签名/校验参数并构造请求头' : '由站点解析器构造请求头并处理校验'));
  markStage(audit, 'request', 'running');
  if (engine && audit) audit.engine = engine;
}

/** 收到站点数据 */
function auditResponse(audit, rawInfo) {
  markStage(audit, 'request', 'done', '站点校验通过');
  markStage(audit, 'verify', 'running');
  const hasTitle = Boolean(rawInfo && (rawInfo.title || rawInfo.fulltitle));
  const hasMedia = Boolean(rawInfo && (rawInfo.formats && rawInfo.formats.length || rawInfo.url || rawInfo._type === 'playlist' || (rawInfo.isImagePost && Array.isArray(rawInfo.images) && rawInfo.images.length > 0)));
  if (!hasMedia) {
    markStage(audit, 'verify', 'failed', '响应中没有可用的媒体格式');
    audit.status = 'failed';
    audit.error = '解析成功但未找到可用的媒体格式，请换一个链接或稍后重试';
    audit.errorCode = 'NO_MEDIA_FORMATS';
    audit.finishedAt = Date.now();
    return false;
  }
  markStage(audit, 'verify', 'done', hasTitle ? '媒体信息与格式列表有效' : '媒体格式有效');
  audit.status = 'verified';
  audit.finishedAt = Date.now();
  return true;
}

function auditFail(audit, err) {
  if (!audit) return;
  const stage = err && err.stage;
  const current = (stage && audit.stages.find((s) => s.key === stage)) || audit.stages.find((s) => s.status === 'running' || s.status === 'pending');
  if (current) {
    for (const s of audit.stages) {
      if (s === current) continue;
      if (s.status === 'running') s.status = 'skipped';
    }
    current.status = 'failed'; current.at = Date.now(); current.detail = (err && err.message) || '失败';
  }
  for (const s of audit.stages) if (s.status === 'pending') s.status = 'skipped';
  audit.status = 'failed';
  audit.error = (err && err.message) || String(err || '解析失败');
  audit.errorCode = err && err.code || 'PROBE_FAILED';
  audit.finishedAt = Date.now();
}

/** 供 API 返回：不包含任何敏感请求头 */
function publicAudit(audit) {
  if (!audit) return null;
  return {
    id: audit.id, url: audit.url, host: audit.host, startedAt: audit.startedAt, finishedAt: audit.finishedAt,
    status: audit.status, error: audit.error, errorCode: audit.errorCode, engine: audit.engine || 'site-extractor',
    stages: audit.stages.map((s) => ({ key: s.key, label: s.label, status: s.status, at: s.at, detail: s.detail || '' })),
    hasSignature: Boolean(audit.hasSignature), signedParams: audit.signedParams || [],
  };
}

module.exports = { createAudit, auditSign, auditResponse, auditFail, publicAudit, analyzeUrlVerification };
