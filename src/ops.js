"use strict";
// F01-F04: Background job queue, crash/sanitized diagnostics, offline version/update/rollback planner,
// and release package whitelist + perf baseline checks. Pure JS (WebView2 & Node compatible).

const OPS_VERSION = "0.3.1-beta";

// ---- F01: Background job queue with concurrency/memory budgets, cancellation, retries, recovery & epoch guard ----
class BackgroundJobQueue {
  constructor(opts = {}) {
    const mc = Number(opts.maxConcurrent ?? 2);
    this.maxConcurrent = Number.isFinite(mc) && mc >= 1 ? Math.floor(mc) : 2;
    const mm = Number(opts.maxMemoryMiB ?? 4096);
    this.maxMemoryMiB = Number.isFinite(mm) && mm > 0 ? mm : 4096;
    const rd = Number(opts.retryDelayMs ?? 0);
    this.retryDelayMs = Number.isFinite(rd) && rd >= 0 ? rd : 0;
    const mh = Number(opts.maxHistory ?? 500);
    this.maxHistory = Number.isFinite(mh) && mh >= 1 ? Math.floor(mh) : 500;
    this.onUpdate = typeof opts.onUpdate === "function" ? opts.onUpdate : () => {};
    this.workspaceEpoch = opts.workspaceEpoch ?? 1;
    this.jobs = new Map();
    this.pending = [];
    this.running = new Map(); // id -> AbortController
    this.retryTimers = new Map(); // id -> timeout handle
    this.usedMemoryMiB = 0;
    this._seq = 0;
  }

  _emit(job) {
    if(["completed","failed","cancelled","stale"].includes(job.status)){
      // Finished closures may hold entire surveys. Keep only the public summary.
      const settle=job.settle;
      job.run=job.settle=null;
      if(settle)settle(job.status,job.error);
      this._pruneHistory();
    }
    try {
      this.onUpdate(this._snapshotJob(job));
    } catch {
      // Never let a faulty listener stall the queue or leak concurrency/memory slots.
    }
  }

  _pruneHistory() {
    if (this.jobs.size <= this.maxHistory) return;
    for (const [id, j] of this.jobs.entries()) {
      if (this.jobs.size <= this.maxHistory) break;
      if (j.status === "completed" || j.status === "failed" || j.status === "cancelled" || j.status === "stale") {
        this.jobs.delete(id);
      }
    }
  }

  _clearRetryTimer(id) {
    const handle = this.retryTimers.get(id);
    if (handle !== undefined) {
      clearTimeout(handle);
      this.retryTimers.delete(id);
    }
  }

  _snapshotJob(job) {
    return {
      id: job.id,
      label: job.label,
      workspaceEpoch: job.workspaceEpoch,
      memMiB: job.memMiB,
      status: job.status,
      progress: job.progress,
      note: job.note,
      attempts: job.attempts,
      maxRetries: job.maxRetries,
      error: job.error,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  }

  submit(label,memMiB,controller,run){
    return new Promise((resolve,reject)=>{
      if(controller.signal.aborted){reject(controller.signal.reason);return;}
      let id,out;
      const cancel=()=>this.cancel(id);
      const settle=(status,error)=>{
        controller.signal.removeEventListener("abort",cancel);
        if(status==="completed")resolve(out);
        else if(status==="failed")reject(Error(error));
        else {controller.abort();reject(controller.signal.reason);}
      };
      id=this.enqueue({label,memMiB,settle,run:async ctx=>{
        const stop=()=>controller.abort();
        ctx.signal.addEventListener("abort",stop,{once:true});
        try{out=await run(ctx)}finally{ctx.signal.removeEventListener("abort",stop)}
      }});
      controller.signal.addEventListener("abort",cancel,{once:true});
      if(controller.signal.aborted)cancel();
    });
  }

  enqueue(spec) {
    if (!spec || typeof spec.run !== "function") throw Error("后台任务必须提供 run 函数");
    const id = spec.id || `job_${++this._seq}`;
    if (this.jobs.has(id)) throw Error(`任务编号已存在：${id}`);
    const memMiB = Number(spec.memMiB ?? 0);
    if (!Number.isFinite(memMiB) || memMiB < 0 || memMiB > this.maxMemoryMiB) {
      throw Error(`任务预计内存 (${memMiB} MiB) 无效或超过队列预算 (${this.maxMemoryMiB} MiB)`);
    }
    const mr = Number(spec.maxRetries ?? 0);
    const maxRetries = Number.isFinite(mr) && mr >= 0 ? Math.floor(mr) : 0;
    const now = new Date().toISOString();
    const job = {
      id,
      label: String(spec.label || id),
      workspaceEpoch: spec.workspaceEpoch ?? this.workspaceEpoch,
      memMiB,
      maxRetries,
      attempts: 0,
      status: "queued",
      progress: 0,
      note: "",
      error: null,
      result: undefined,
      run: spec.run,
      settle: spec.settle,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(id, job);
    this.pending.push(id);
    this._emit(job);
    this._pump();
    return id;
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (job.status === "completed" || job.status === "failed" || job.status === "cancelled" || job.status === "stale") {
      return false;
    }
    if(job.status==="stopping")return false;
    job.status = this.running.has(id)?"stopping":"cancelled";
    job.error = "用户已取消";
    job.updatedAt = new Date().toISOString();
    this._clearRetryTimer(id);
    const qi = this.pending.indexOf(id);
    if (qi >= 0) this.pending.splice(qi, 1);
    const ctrl = this.running.get(id);
    if (ctrl) ctrl.abort();
    this._emit(job);
    this._pump();
    return true;
  }

  setWorkspaceEpoch(newEpoch) {
    if (newEpoch === this.workspaceEpoch) return 0;
    this.workspaceEpoch = newEpoch;
    let affected = 0;
    for (const job of this.jobs.values()) {
      if (job.workspaceEpoch === newEpoch) continue;
      if (job.status === "queued" || job.status === "running" || job.status==="stopping") {
        job.status = "stale";
        job.error = "工区已切换，任务已隔离";
        job.updatedAt = new Date().toISOString();
        this._clearRetryTimer(job.id);
        const qi = this.pending.indexOf(job.id);
        if (qi >= 0) this.pending.splice(qi, 1);
        const ctrl = this.running.get(job.id);
        if (ctrl) ctrl.abort();
        affected++;
        this._emit(job);
      }
    }
    this._pump();
    return affected;
  }

  get(id) {
    const job = this.jobs.get(id);
    return job ? this._snapshotJob(job) : null;
  }

  list() {
    return [...this.jobs.values()].map(j => this._snapshotJob(j));
  }

  stats() {
    const counts = { queued: 0, running: 0, stopping: 0, completed: 0, failed: 0, cancelled: 0, stale: 0, interrupted: 0 };
    for (const j of this.jobs.values()) counts[j.status] = (counts[j.status] || 0) + 1;
    return {
      ...counts,
      active: this.running.size,
      retrying: this.retryTimers.size,
      maxConcurrent: this.maxConcurrent,
      usedMemoryMiB: this.usedMemoryMiB,
      maxMemoryMiB: this.maxMemoryMiB,
      workspaceEpoch: this.workspaceEpoch,
    };
  }

  async waitForAll() {
    while (this.pending.length > 0 || this.running.size > 0 || this.retryTimers.size > 0) {
      await new Promise(r => setTimeout(r, 5));
    }
    return this.list();
  }

  serialize() {
    return JSON.stringify({
      version: 1,
      workspaceEpoch: this.workspaceEpoch,
      jobs: this.list().map(j => ({
        ...j,
        status: ["running","stopping"].includes(j.status) ? "interrupted" : j.status,
      })),
    });
  }

  static recoverSnapshot(text) {
    const data = JSON.parse(text);
    if (!data || data.version !== 1 || !Array.isArray(data.jobs)) {
      throw Error("任务队列恢复记录损坏或版本不兼容");
    }
    const recoverable = [];
    for (const j of data.jobs) {
      if (!j || typeof j !== "object") continue;
      if (j.status === "queued" || j.status === "interrupted" || j.status === "running") {
        recoverable.push({ ...j, status: "interrupted", note: j.note || "上次退出前未完成，可手动重提" });
      }
    }
    return { workspaceEpoch: data.workspaceEpoch ?? 1, total: data.jobs.length, recoverable };
  }

  _pump() {
    while (this.running.size < this.maxConcurrent && this.pending.length > 0) {
      const pickIdx = this.pending.findIndex(id => {
        const j = this.jobs.get(id);
        return j && j.status === "queued" && this.usedMemoryMiB + j.memMiB <= this.maxMemoryMiB;
      });
      if (pickIdx < 0) break;
      const [id] = this.pending.splice(pickIdx, 1);
      const job = this.jobs.get(id);
      if (!job || job.status !== "queued") continue;
      if (job.workspaceEpoch !== this.workspaceEpoch) {
        job.status = "stale";
        job.error = "工区已切换，任务未启动";
        job.updatedAt = new Date().toISOString();
        this._emit(job);
        continue;
      }
      this._startJob(job);
    }
  }

  _finalizeResult(job) {
    job.result = undefined;
    this._pruneHistory();
  }

  _startJob(job) {
    const ctrl = new AbortController();
    this.running.set(job.id, ctrl);
    this.usedMemoryMiB += job.memMiB;
    job.status = "running";
    job.attempts++;
    job.error = null;
    job.updatedAt = new Date().toISOString();
    this._emit(job);

    const ctx = {
      id: job.id,
      signal: ctrl.signal,
      epoch: job.workspaceEpoch,
      attempt: job.attempts,
      progress: (pct, note = "") => {
        if (job.status !== "running" || ctrl.signal.aborted || job.workspaceEpoch !== this.workspaceEpoch) return;
        const clamped = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : job.progress;
        job.progress = clamped;
        if (note) job.note = String(note).slice(0, 240);
        job.updatedAt = new Date().toISOString();
        this._emit(job);
      },
    };

    Promise.resolve()
      .then(() => {
        if (ctrl.signal.aborted) throw Error("已取消");
        return job.run(ctx);
      })
      .then(result => {
        this._release(job);
        if (job.status !== "running") {
          this._finalizeResult(job);
          this._pump();
          return;
        }
        if (job.workspaceEpoch !== this.workspaceEpoch) {
          job.status = "stale";
          job.error = "工区已切换，结果已丢弃";
          this._finalizeResult(job);
        } else {
          job.status = "completed";
          job.progress = 100;
          this._finalizeResult(job);
        }
        job.updatedAt = new Date().toISOString();
        this._emit(job);
        this._pump();
      })
      .catch(err => {
        this._release(job);
        if (job.status !== "running") {
          this._finalizeResult(job);
          this._pump();
          return;
        }
        if (job.workspaceEpoch !== this.workspaceEpoch) {
          job.status = "stale";
          job.error = "工区已切换，任务已隔离";
          job.updatedAt = new Date().toISOString();
          this._finalizeResult(job);
          this._emit(job);
          this._pump();
          return;
        }
        const msg = err && err.message ? err.message : String(err);
        if (job.attempts <= job.maxRetries) {
          job.status = "queued";
          job.error = msg;
          job.note = `第 ${job.attempts} 次失败，等待重试`;
          job.updatedAt = new Date().toISOString();
          this._emit(job);
          if (this.retryDelayMs > 0) {
            this._clearRetryTimer(job.id);
            const handle = setTimeout(() => {
              this.retryTimers.delete(job.id);
              if (job.status === "queued" && job.workspaceEpoch === this.workspaceEpoch) {
                this.pending.push(job.id);
                this._pump();
              }
            }, this.retryDelayMs);
            this.retryTimers.set(job.id, handle);
          } else {
            this.pending.push(job.id);
            this._pump();
          }
        } else {
          job.status = "failed";
          job.error = msg;
          job.updatedAt = new Date().toISOString();
          this._finalizeResult(job);
          this._emit(job);
          this._pump();
        }
      });
  }

  _release(job) {
    if(job.status==="stopping"){
      job.status="cancelled";job.updatedAt=new Date().toISOString();this._emit(job);
    }
    if (this.running.has(job.id)) {
      this.running.delete(job.id);
      this.usedMemoryMiB = Math.max(0, this.usedMemoryMiB - job.memMiB);
    }
  }
}

// ---- F02: Leveled logger, secret/path/data sanitizer, diagnostic bundle & project integrity checker ----
const LOG_LEVELS = { debug: 10, info: 20, warn: 30, error: 40, fatal: 50 };
const SENSITIVE_ARRAY_KEYS = new Set(["obs", "terrain", "values", "rows", "points", "samples", "survey3d", "dem3d", "plane", "rawValues"]);
const SENSITIVE_KEY_RE = /^(?!(?:max[-_]?tokens|tokenizer(?:[-_]?name)?)$).*(?:password|passwd|secret|token|api[_-]?key|authorization|cookie|credential)/i;
function redactAssignments(s) {
  const words=/([A-Za-z0-9_-]+)(["']?\s*[:=]\s*)?/g;
  let output="",cursor=0,match;
  while((match=words.exec(s))){
    if(!match[2]||!SENSITIVE_KEY_RE.test(match[1]))continue;
    let end=words.lastIndex;
    output+=s.slice(cursor,end)+"[REDACTED]";
    const quote=s[end];
    if(quote==='"'||quote==="'"){
      end++;
      while(end<s.length){
        const c=s[end++];
        if(c===quote)break;
        if(c==="\\")end++;
      }
    }else if(/cookie|authorization/i.test(match[1])){
      while(end<s.length&&!/[\r\n}]/.test(s[end]))end++;
    }else{
      while(end<s.length&&!/[\s,;&}]/.test(s[end]))end++;
    }
    cursor=words.lastIndex=end;
  }
  return output+s.slice(cursor);
}

function sanitizeText(input) {
  if (typeof input !== "string") return input;
  const bounded = input.length > 8192 ? input.slice(0, 8192) : input;
  return redactAssignments(bounded)
    .replace(/[\r\n]+/g, " ")
    .replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\r\n"':;*?<>|]+/gi, "%USERPROFILE%")
    .replace(/\/(home|Users)\/[^/\r\n"':;*?<>|]+/gi, "$HOME")
    .replace(/(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=\-]{4,}/gi, "Auth [REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_\-]{12,}|ghp_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_\-]{16,})\b/g, "[REDACTED_KEY]")
    .replace(/(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]");
}

function sanitizeDiagnostic(value, depth = 0, seen = new WeakSet()) {
  if (depth > 8) return "[DEPTH_LIMIT]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return sanitizeText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : "Invalid Date";
  if (value instanceof Error) {
    return {
      name: sanitizeText(String(value.name || "Error")),
      message: sanitizeText(String(value.message || "")),
      stack: value.stack ? sanitizeText(String(value.stack)).slice(0, 1000) : undefined,
    };
  }
  if (ArrayBuffer.isView(value)) {
    return `[redacted ${value.constructor?.name || "TypedArray"} len=${value.length ?? value.byteLength}]`;
  }
  if (value instanceof ArrayBuffer) {
    return `[redacted ArrayBuffer bytes=${value.byteLength}]`;
  }
  if (typeof value === "object") {
    if (seen.has(value)) return "[CIRCULAR_OR_SHARED]";
    seen.add(value);
    if (Array.isArray(value)) {
      if (value.length > 32 && value.every(v => v === null || typeof v === "number" || Array.isArray(v))) {
        return `[redacted array len=${value.length}]`;
      }
      return value.slice(0, 64).map(v => sanitizeDiagnostic(v, depth + 1, seen));
    }
    const out = Object.create(null);
    for (const [k, v] of Object.entries(value)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else if (SENSITIVE_ARRAY_KEYS.has(k) && (Array.isArray(v) || ArrayBuffer.isView(v))) {
        out[k] = `[redacted ${k} len=${v.length ?? v.byteLength}]`;
      } else {
        out[k] = sanitizeDiagnostic(v, depth + 1, seen);
      }
    }
    return out;
  }
  return sanitizeText(String(value));
}

class DiagnosticLogger {
  constructor(opts = {}) {
    const me = Number(opts.maxEntries ?? 500);
    this.maxEntries = Number.isFinite(me) && me >= 20 ? Math.floor(me) : 500;
    const minL = typeof opts.minLevel === "string" && Object.prototype.hasOwnProperty.call(LOG_LEVELS, opts.minLevel)
      ? LOG_LEVELS[opts.minLevel]
      : LOG_LEVELS.info;
    this.minLevel = minL;
    this.entries = [];
  }
  log(level, scope, message, detail = null) {
    if (typeof level !== "string" || !Object.prototype.hasOwnProperty.call(LOG_LEVELS, level)) {
      throw Error(`未知日志级别：${level}`);
    }
    const rank = LOG_LEVELS[level];
    if (rank < this.minLevel) return null;
    const entry = {
      time: new Date().toISOString(),
      level,
      scope: sanitizeText(String(scope || "app")).slice(0, 80),
      message: sanitizeText(String(message ?? "")).slice(0, 500),
      detail: detail === null || detail === undefined ? null : sanitizeDiagnostic(detail),
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.splice(0, this.entries.length - this.maxEntries);
    return entry;
  }
  debug(scope, msg, detail) { return this.log("debug", scope, msg, detail); }
  info(scope, msg, detail) { return this.log("info", scope, msg, detail); }
  warn(scope, msg, detail) { return this.log("warn", scope, msg, detail); }
  error(scope, msg, detail) { return this.log("error", scope, msg, detail); }
  fatal(scope, msg, detail) { return this.log("fatal", scope, msg, detail); }
  exportEntries(minLevel = "debug") {
    const rank = typeof minLevel === "string" && Object.prototype.hasOwnProperty.call(LOG_LEVELS, minLevel)
      ? LOG_LEVELS[minLevel]
      : 10;
    return this.entries.filter(e => LOG_LEVELS[e.level] >= rank);
  }
  clear() { this.entries.length = 0; }
}

function buildDiagnosticBundle(ctx = {}) {
  const logger = ctx.logger instanceof DiagnosticLogger ? ctx.logger : null;
  return {
    schemaVersion: 1,
    software: sanitizeText(String(ctx.software || `GravWeave beta v0.3.1 (${OPS_VERSION})`)),
    createdAt: new Date().toISOString(),
    sanitized: true,
    excluded: ["原始测点/观测数组", "工区文件内容", "用户目录名", "密钥/令牌/邮箱"],
    system: sanitizeDiagnostic(ctx.system || {}),
    workspaceMeta: sanitizeDiagnostic(ctx.workspaceMeta || {}),
    crashedJobs: sanitizeDiagnostic(ctx.crashedJobs || []),
    logs: logger ? logger.exportEntries("info") : sanitizeDiagnostic(ctx.logs || []),
  };
}

function inspectProjectIntegrity(bytes, fileName = "workspace.gmpz") {
  if (!(bytes instanceof Uint8Array || bytes instanceof ArrayBuffer)) {
    return { ok: false, kind: "unknown", issues: ["空数据或无效缓冲区（须为 Uint8Array/ArrayBuffer）"], recoverable: false };
  }
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const ext = String(fileName).toLowerCase().split(".").pop();
  if (u8.length === 0) return { ok: false, kind: ext, issues: ["文件为空（0 字节，可能写入中断）"], recoverable: false };
  if (u8.length > 256 * 1024 * 1024) {
    return { ok: false, kind: ext, issues: ["超过 256 MiB 上限"], recoverable: false };
  }

  if (ext === "gmpz") {
    const isLocalHeader = u8.length >= 22 && u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04;
    if (!isLocalHeader) {
      return { ok: false, kind: "gmpz", issues: ["缺少有效 ZIP/GMPZ 本地文件头（可能写入中断、空包或已损坏）"], recoverable: false };
    }
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const start = Math.max(0, u8.length - 65557);
    let eocdOffset = -1;
    for (let i = u8.length - 22; i >= start; i--) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) {
        const commentLen = dv.getUint16(i + 20, true);
        if (i + 22 + commentLen === u8.length) {
          eocdOffset = i;
          break;
        }
      }
    }
    if (eocdOffset < 0) {
      return { ok: false, kind: "gmpz", issues: ["缺少合法 ZIP 结束目录记录或存在尾随垃圾字节（写入被中断/损坏）"], recoverable: false };
    }
    const totalEntries = dv.getUint16(eocdOffset + 10, true);
    const cdSize = dv.getUint32(eocdOffset + 12, true);
    const cdOffset = dv.getUint32(eocdOffset + 16, true);
    if (totalEntries < 2 || cdOffset + cdSize > eocdOffset || cdOffset + 4 > u8.length) {
      return { ok: false, kind: "gmpz", issues: ["ZIP 中央目录异常或条目不足（GMPZ 至少含 project.json 与 checksums.bin）"], recoverable: false };
    }
    if (u8[cdOffset] !== 0x50 || u8[cdOffset + 1] !== 0x4b || u8[cdOffset + 2] !== 0x01 || u8[cdOffset + 3] !== 0x02) {
      return { ok: false, kind: "gmpz", issues: ["ZIP 中央目录签名无效"], recoverable: false };
    }
    const cdNames = new Set();
    let ptr = cdOffset;
    const dec = new TextDecoder("utf-8", { fatal: false });
    for (let k = 0; k < totalEntries; k++) {
      if (ptr + 46 > eocdOffset) {
        return { ok: false, kind: "gmpz", issues: ["ZIP 中央目录条目截断"], recoverable: false };
      }
      if (u8[ptr] !== 0x50 || u8[ptr + 1] !== 0x4b || u8[ptr + 2] !== 0x01 || u8[ptr + 3] !== 0x02) {
        return { ok: false, kind: "gmpz", issues: ["ZIP 中央目录条目签名无效"], recoverable: false };
      }
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const cmtLen = dv.getUint16(ptr + 32, true);
      if (ptr + 46 + nameLen + extraLen + cmtLen > eocdOffset) {
        return { ok: false, kind: "gmpz", issues: ["ZIP 中央目录条目越界"], recoverable: false };
      }
      cdNames.add(dec.decode(u8.subarray(ptr + 46, ptr + 46 + nameLen)));
      ptr += 46 + nameLen + extraLen + cmtLen;
    }
    if (!cdNames.has("project.json") || !cdNames.has("checksums.bin")) {
      return { ok: false, kind: "gmpz", issues: ["缺少必需 GMPZ 条目（project.json / checksums.bin）"], recoverable: false };
    }
    return { ok: true, kind: "gmpz", issues: [], recoverable: true };
  }

  if (ext === "gmproj") {
    const expected = "SQLite format 3\0";
    let sigOk = u8.length >= 100;
    for (let i = 0; sigOk && i < expected.length; i++) {
      if (u8[i] !== expected.charCodeAt(i)) sigOk = false;
    }
    if (!sigOk) {
      return { ok: false, kind: "gmproj", issues: ["非有效 SQLite 3 工区库头部（需含末尾 \\0）"], recoverable: false };
    }
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const appId = dv.getUint32(68, false); // big-endian at offset 68 per SQLite header spec
    if (appId !== 1196249137) {
      return { ok: false, kind: "gmproj", issues: [`application_id 不匹配（期望 1196249137，实际 ${appId}）`], recoverable: false };
    }
    return { ok: true, kind: "gmproj", issues: [], recoverable: true };
  }

  if (ext === "gmp" || ext === "gmp2") {
    const issues = [];
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(u8);
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        issues.push("工区 JSON 根节点须为对象");
      } else if (ext === "gmp2" && parsed.version !== 2) {
        issues.push("gmp2 版本字段不为 2");
      }
    } catch (e) {
      return { ok: false, kind: ext, issues: ["JSON 解析失败或 UTF-8 截断：" + e.message], recoverable: false };
    }
    return { ok: issues.length === 0, kind: ext, issues, recoverable: issues.length === 0 };
  }

  return { ok: false, kind: ext, issues: ["不支持的工区扩展名：" + ext], recoverable: false };
}

// ---- F03: Version comparison, offline update manifest & rollback planner ----
function parseVersion(v) {
  const s = String(v || "").trim();
  const betaMatch = s.match(/^beta\s+v?(\d+)\.(\d+)(?:\.(\d+))?(?:\.([0-9A-Za-z.\-]+))?$/i);
  if (betaMatch) {
    return {
      major: +betaMatch[1],
      minor: +betaMatch[2],
      patch: betaMatch[3] === undefined ? 0 : +betaMatch[3],
      pre: betaMatch[4] ? ["beta", ...betaMatch[4].split(".")] : ["beta"],
    };
  }
  const m = s.replace(/^v/i, "").match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.\-]+))?$/);
  if (!m) throw Error(`无效版本号：${v}`);
  return { major: +m[1], minor: +m[2], patch: m[3] === undefined ? 0 : +m[3], pre: m[4] ? m[4].split(".") : [] };
}

function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  for (const k of ["major", "minor", "patch"]) {
    if (pa[k] !== pb[k]) return pa[k] < pb[k] ? -1 : 1;
  }
  if (!pa.pre.length && !pb.pre.length) return 0;
  if (!pa.pre.length) return 1;
  if (!pb.pre.length) return -1;
  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    if (i >= pa.pre.length) return -1;
    if (i >= pb.pre.length) return 1;
    const x = pa.pre[i], y = pb.pre[i];
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
    if (xn && yn) { if (+x !== +y) return +x < +y ? -1 : 1; }
    else if (xn !== yn) return xn ? -1 : 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

const RELEASE_WHITELIST = [
  "GravWeave.exe",
  "README.md",
  "requirements.txt",
  "sdk/geomodel.py",
  "sdk/field.dll",
  "sdk/workflow.cjs",
  "notices/SBOM.json",
  "notices/THIRD-PARTY.txt",
  "notices/WebView2-LICENSE.txt",
  "SHA256SUMS.txt",
];

function checkReleaseWhitelist(entryNames) {
  if (!Array.isArray(entryNames) || !entryNames.length) {
    return { ok: false, missing: [...RELEASE_WHITELIST], extra: [], unsafe: [], duplicates: [] };
  }
  const normalized = entryNames.map(n => String(n).replace(/\\/g, "/"));
  const unsafe = normalized.filter(n => n.startsWith("/") || /^[A-Za-z]:/.test(n) || n.split("/").includes(".."));
  const allow = new Set(RELEASE_WHITELIST);
  const seen = new Set();
  const seenLower = new Set();
  const duplicates = [];
  for (const n of normalized) {
    const low = n.toLowerCase();
    if (seen.has(n) || seenLower.has(low)) duplicates.push(n);
    seen.add(n);
    seenLower.add(low);
  }
  const missing = RELEASE_WHITELIST.filter(n => !seen.has(n));
  const extra = normalized.filter(n => !allow.has(n));
  return {
    ok: missing.length === 0 && extra.length === 0 && unsafe.length === 0 && duplicates.length === 0,
    missing,
    extra,
    unsafe,
    duplicates,
  };
}

function validateUpdateManifest(manifest) {
  const issues = [];
  if (!manifest || typeof manifest !== "object") return { ok: false, issues: ["更新清单不是对象"] };
  try { parseVersion(manifest.version); } catch (e) { issues.push(e.message); }
  if (!Array.isArray(manifest.files) || !manifest.files.length) issues.push("更新清单缺少 files 列表");
  else {
    const names = [];
    for (const f of manifest.files) {
      if (!f || typeof f.path !== "string" || !/^[0-9a-fA-F]{64}$/.test(f.sha256 || "")) {
        issues.push(`文件条目缺少有效 path/sha256：${JSON.stringify(f?.path)}`);
        continue;
      }
      if (f.bytes !== undefined && (!Number.isFinite(f.bytes) || f.bytes < 0)) {
        issues.push(`文件大小无效：${f.path}`);
        continue;
      }
      names.push(f.path);
    }
    const wl = checkReleaseWhitelist(names);
    if (!wl.ok) {
      if (wl.unsafe.length) issues.push("包含不安全路径：" + wl.unsafe.join(", "));
      if (wl.duplicates.length) issues.push("包含重复或大小写冲突条目：" + wl.duplicates.join(", "));
      if (wl.missing.length) issues.push("缺少必需白名单文件：" + wl.missing.join(", "));
      if (wl.extra.length) issues.push("包含白名单外文件：" + wl.extra.join(", "));
    }
  }
  return { ok: issues.length === 0, issues };
}

function normWinPath(p) {
  const s = String(p || "").replace(/\//g, "\\").trim();
  if (!s) return "";
  const m = s.match(/^([A-Za-z]:)(?:\\(.*))?$/);
  const drive = m ? m[1].toLowerCase() : "";
  const rest = m ? (m[2] || "") : s.replace(/^\\+/, "");
  const parts = [];
  for (const seg of rest.split("\\")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") { if (parts.length) parts.pop(); continue; }
    parts.push(seg.toLowerCase());
  }
  if (drive) return parts.length ? `${drive}\\${parts.join("\\")}` : drive;
  return parts.join("\\");
}

function pathsOverlap(a, b) {
  if (!a || !b) return false;
  return a === b || a.startsWith(b + "\\") || b.startsWith(a + "\\");
}

function planUpdateInstall({ currentVersion, targetManifest, mode = "install", targetDir, userDataDir, freeBytes = Infinity }) {
  if (mode !== "install" && mode !== "portable") throw Error("安装模式须为 install 或 portable");
  const check = validateUpdateManifest(targetManifest);
  if (!check.ok) throw Error("更新清单校验失败：" + check.issues.join("；"));
  const cmp = compareVersions(targetManifest.version, currentVersion);
  const cleanTargetRaw = String(targetDir || "").replace(/\//g, "\\").replace(/\\+$/, "");
  if (!cleanTargetRaw || /^[A-Za-z]:$/.test(cleanTargetRaw)) {
    throw Error("安装目录不得为空或盘符根目录");
  }
  const cleanTarget = normWinPath(cleanTargetRaw);
  const cleanUser = normWinPath(userDataDir);
  if (pathsOverlap(cleanTarget, cleanUser)) {
    throw Error("安装目录与用户数据目录不得相同或互为父子目录，以免升级误覆盖配置与工程");
  }
  const totalBytes = targetManifest.files.reduce((s, f) => s + (Number(f.bytes) || 0), 0);
  const needBytes = totalBytes * 2 + 16 * 1024 * 1024;
  if (!Number.isFinite(freeBytes)) {
    if (freeBytes !== Infinity) throw Error("可用磁盘空间参数无效");
  } else if (freeBytes < needBytes) {
    throw Error(`磁盘空间不足：需要约 ${Math.ceil(needBytes / 1048576)} MiB（含回滚备份），当前可用 ${Math.floor(freeBytes / 1048576)} MiB`);
  }
  return {
    mode,
    upgrade: cmp > 0,
    downgrade: cmp < 0,
    sameVersion: cmp === 0,
    backupDir: `${cleanTargetRaw}.prev`,
    preserveDirs: [String(userDataDir || "").replace(/\//g, "\\").replace(/\\+$/, ""), "recent.json", "theme.txt", "Learning/settings.json"],
    rollbackOnFailure: true,
    steps: [
      "校验更新包内全部文件 SHA-256、重复项与发布白名单",
      `将当前版本暂存备份至 ${cleanTargetRaw}.prev.new 后原子替换 ${cleanTargetRaw}.prev`,
      `离线写入新版本文件至 ${cleanTargetRaw}`,
      "写入后复核全部文件 SHA-256，失败则自动从备份回滚",
      "保留用户配置与工程目录不动",
    ],
  };
}

// ---- F04: Perf baseline evaluator ----
function evaluatePerfBaseline(measured, budgets) {
  const entries = Object.entries(budgets || {});
  if (!entries.length) return { ok: false, rows: [], reason: "基线预算为空" };
  const rows = [];
  let ok = true;
  for (const [metric, maxVal] of entries) {
    const val = measured?.[metric];
    const pass = Number.isFinite(maxVal) && maxVal >= 0 && Number.isFinite(val) && val >= 0 && val <= maxVal;
    if (!pass) ok = false;
    rows.push({ metric, measured: val ?? null, budget: maxVal, pass });
  }
  return { ok, rows };
}

if (typeof module !== "undefined") {
  module.exports = {
    OPS_VERSION,
    BackgroundJobQueue,
    LOG_LEVELS,
    sanitizeText,
    sanitizeDiagnostic,
    DiagnosticLogger,
    buildDiagnosticBundle,
    inspectProjectIntegrity,
    parseVersion,
    compareVersions,
    RELEASE_WHITELIST,
    checkReleaseWhitelist,
    validateUpdateManifest,
    planUpdateInstall,
    evaluatePerfBaseline,
  };
}
