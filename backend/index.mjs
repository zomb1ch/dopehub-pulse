#!/usr/bin/env node
// DopeHub module example: System Pulse.
// Reads local OS metrics with zero dependencies and renders through panel blocks.
import os from "node:os";
import readline from "node:readline";

let settings = {};
let previousCpu = null;

const DEFAULTS = {
  show_cpu: true,
  show_memory: true,
  load_threshold: 85,
  detail_level: "full",
};

function send(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function rpcError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function applySettings(next) {
  settings = { ...DEFAULTS, ...(next || {}) };
  const threshold = Number(settings.load_threshold);
  settings.load_threshold = Number.isFinite(threshold) ? Math.min(99, Math.max(50, threshold)) : 85;
  settings.detail_level = settings.detail_level === "compact" ? "compact" : "full";
  settings.show_cpu = Boolean(settings.show_cpu);
  settings.show_memory = Boolean(settings.show_memory);
}

function readCpuTimes() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const times = cpu.times;
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

function cpuLoadPercent() {
  const current = readCpuTimes();
  const base = previousCpu || { idle: 0, total: 0 };
  const idleDelta = current.idle - base.idle;
  const totalDelta = current.total - base.total;
  previousCpu = current;
  if (totalDelta <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((1 - idleDelta / totalDelta) * 100)));
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1).replace(".", ",")} ГБ`;
  if (value >= 1024 ** 2) return `${Math.round(value / 1024 ** 2)} МБ`;
  return `${Math.round(value / 1024)} КБ`;
}

function formatUptime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days} д ${hours} ч`;
  if (hours > 0) return `${hours} ч ${minutes} мин`;
  return `${minutes} мин`;
}

function buildPanel() {
  const load = cpuLoadPercent();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const memPercent = totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0;
  const blocks = [];
  const stats = [];
  if (settings.show_cpu) stats.push({ label: "Загрузка CPU", value: `${load}%`, hint: `${os.cpus().length} логических ядер` });
  if (settings.show_memory) stats.push({ label: "Занято памяти", value: `${memPercent}%`, hint: `${formatBytes(usedMem)} из ${formatBytes(totalMem)}` });
  stats.push({ label: "Аптайм", value: formatUptime(os.uptime()), hint: "с момента загрузки системы" });
  blocks.push({ type: "stats", items: stats });

  if (load >= settings.load_threshold) {
    blocks.push({
      type: "callout",
      tone: "warning",
      title: "Процессор под нагрузкой",
      text: `Загрузка ${load}% достигла порога ${settings.load_threshold}%. Проверьте, какие приложения сейчас работают.`,
    });
  }

  if (settings.detail_level === "compact") {
    blocks.push({
      type: "callout",
      tone: "info",
      title: "Краткий режим",
      text: "Список ядер и сведения о платформе скрыты. Переключите детализацию на «Подробно», чтобы увидеть больше.",
    });
    return { blocks };
  }

  const models = os.cpus();
  blocks.push({
    type: "list",
    title: "Процессор",
    items: models.slice(0, 8).map((cpuInfo, index) => ({
      title: `Ядро ${index + 1} · ${cpuInfo.model.trim()}`,
      subtitle: cpuInfo.speed ? `${cpuInfo.speed} МГц` : "частота недоступна",
    })),
  });
  blocks.push({
    type: "list",
    title: "Платформа",
    items: [
      { title: "Операционная система", subtitle: `${os.type()} ${os.release()}` },
      { title: "Архитектура", subtitle: os.arch() },
      { title: "Node.js", subtitle: process.version },
    ],
  });
  return { blocks };
}

function handle(request) {
  const { method, params = {} } = request;
  switch (method) {
    case "initialize":
      applySettings(params.settings);
      return { name: "pulse", ready: true };
    case "ping":
      return { pong: true };
    case "call": {
      const operation = params.method;
      const operationParams = params.params || {};
      if (operation === "getPanel") return buildPanel();
      if (operation === "runAction") {
        if (operationParams.action === "refresh") return { message: "Показатели обновлены" };
        throw rpcError(-32601, `Неизвестное действие: ${String(operationParams.action)}`);
      }
      throw rpcError(-32601, `Неизвестный метод: ${String(operation)}`);
    }
    case "shutdown":
      setTimeout(() => process.exit(0), 10);
      return { ok: true };
    default:
      throw rpcError(-32601, `Неизвестный метод: ${String(method)}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
process.stdin.on("end", () => process.exit(0));
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    console.error("pulse: ignored malformed JSON");
    return;
  }
  if (message.id === undefined || message.id === null) {
    if (message.method === "settingsChanged") applySettings(message.params?.settings);
    return;
  }
  try {
    const result = handle(message);
    send({ jsonrpc: "2.0", id: message.id, result });
  } catch (error) {
    send({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: Number.isInteger(error.code) ? error.code : -32603, message: error.message || "Внутренняя ошибка модуля" },
    });
  }
});

process.on("uncaughtException", (error) => console.error("pulse: uncaught", error));
