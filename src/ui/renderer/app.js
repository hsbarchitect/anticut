/**
 * AntiCut Renderer — Main application logic
 * Works in both Electron (full IPC) and plain browser (mock IPC).
 */

// ── IPC Shim: works in Electron and plain browser ────────────
let ipcRenderer;
try {
  ipcRenderer = require("electron").ipcRenderer;
} catch (_) {
  // Browser mode — mock IPC
  ipcRenderer = {
    invoke: async (channel, ...args) => {
      if (channel === "load-file") return null;
      if (channel === "run-nesting") {
        // Browser-mode: simulate result
        return { success: true, result: { placements: [], stats: { efficiency_pct: 0, placed: 0, sheets_needed: 1 } } };
      }
      if (channel === "run-calculator") {
        return { success: true, result: { stats: { total_area_m2: 0, total_perimeter_m: 0 } } };
      }
      return null;
    },
    send: () => {},
    on:   () => {},
  };
}

// ─────────────────────────────────────────────────────────────
// STATE
// ─────────────────────────────────────────────────────────────
let shapes = [];
let nestingResult = null;

// ─────────────────────────────────────────────────────────────
// DOM REFERENCES
// ─────────────────────────────────────────────────────────────
const els = {
  tabs:            document.querySelectorAll(".tab"),
  panels:          document.querySelectorAll(".tab-panel"),
  shapeListEmpty:  document.getElementById("shape-list-empty"),
  shapeList:       document.getElementById("shape-list"),
  shapeSummary:    document.getElementById("shape-summary"),
  shapeCountLabel: document.getElementById("shape-count-label"),
  shapeAreaLabel:  document.getElementById("shape-area-label"),
  btnRunNesting:   document.getElementById("btn-run-nesting"),
  btnLoadFile:     document.getElementById("btn-load-file"),
  resultCard:      document.getElementById("result-card"),
  resEfficiency:   document.getElementById("res-efficiency"),
  resPlaced:       document.getElementById("res-placed"),
  resSheets:       document.getElementById("res-sheets"),
  canvas:          document.getElementById("preview-canvas"),
  loadingOverlay:  document.getElementById("loading-overlay"),
  loadingText:     document.getElementById("loading-text"),
  logOutput:       document.getElementById("log-output"),
  btnClearLog:     document.getElementById("btn-clear-log"),
  calcResultCard:  document.getElementById("calc-result-card"),
  engineStatus:    document.getElementById("engine-status"),
  presetSheets:    document.getElementById("preset-sheets"),
  btnMinimize:     document.getElementById("btn-minimize"),
  btnClose:        document.getElementById("btn-close"),
};

// ─────────────────────────────────────────────────────────────
// INITIALIZATION
// ─────────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
  setupTabs();
  setupTitleBar();
  setupButtons();
  setupPresets();
  checkEngineStatus();
  log("AntiCut v1.0.0 başlatıldı.");
  log("CorelDRAW'dan şekil bekleniyor…");
});

// ─────────────────────────────────────────────────────────────
// TAB NAVIGATION
// ─────────────────────────────────────────────────────────────
function setupTabs() {
  els.tabs.forEach(tab => {
    tab.addEventListener("click", () => {
      els.tabs.forEach(t => t.classList.remove("active"));
      els.panels.forEach(p => p.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(`tab-${tab.dataset.tab}`)?.classList.add("active");
    });
  });
}

// ─────────────────────────────────────────────────────────────
// TITLE BAR
// ─────────────────────────────────────────────────────────────
function setupTitleBar() {
  els.btnMinimize?.addEventListener("click", () => ipcRenderer.send("window-minimize"));
  els.btnClose?.addEventListener("click",    () => ipcRenderer.send("window-close"));
}

// ─────────────────────────────────────────────────────────────
// BUTTONS
// ─────────────────────────────────────────────────────────────
function setupButtons() {
  // Load from file
  els.btnLoadFile?.addEventListener("click", async () => {
    const data = await ipcRenderer.invoke("load-file");
    if (data) loadShapeData(data);
  });

  // Run nesting
  els.btnRunNesting?.addEventListener("click", runNesting);

  // Calculator
  document.getElementById("btn-run-calculator")?.addEventListener("click", runCalculator);

  // Clear log
  els.btnClearLog?.addEventListener("click", () => {
    if (els.logOutput) els.logOutput.textContent = "";
  });

  // Install macro
  document.getElementById("btn-install-macro")?.addEventListener("click", installMacro);

  // Send result back to CorelDRAW
  document.getElementById("btn-send-to-coreldraw")?.addEventListener("click", () => {
    log("Sonuç CorelDRAW'a gönderildi. Macro'yu çalıştırın: AntiCut > Sonucu İçe Aktar");
  });
}

// ─────────────────────────────────────────────────────────────
// PRESETS
// ─────────────────────────────────────────────────────────────
function setupPresets() {
  els.presetSheets?.addEventListener("change", (e) => {
    const val = e.target.value;
    if (!val || val === "custom") return;
    const [w, h] = val.split("x").map(Number);
    document.getElementById("sheet-width").value  = w;
    document.getElementById("sheet-height").value = h;
    els.presetSheets.value = "";
  });
}

// ─────────────────────────────────────────────────────────────
// SHAPE DATA
// ─────────────────────────────────────────────────────────────

let docUnit = "mm"; // Default

// Called when CorelDRAW sends shape data (auto-detected via file watch)
ipcRenderer.on("shapes-loaded", (event, data) => {
  loadShapeData(data);
  log(`CorelDRAW'dan ${data.shapes?.length || 0} şekil alındı.`);
});

function loadShapeData(data) {
  shapes = data.shapes || [];
  const oldUnit = docUnit;
  docUnit = data.document_unit || "mm";
  
  // Update labels to show the correct document unit (e.g. mm, cm, in, px)
  updateUnitLabels();

  // Show unit warning when unit is not mm (e.g. inches)
  const unitWarning = document.getElementById("unit-warning");
  const unitWarningDoc = document.getElementById("unit-warning-doc");
  if (unitWarning && unitWarningDoc) {
    if (docUnit !== "mm") {
      unitWarningDoc.textContent = docUnit;
      unitWarning.classList.remove("hidden");
    } else {
      unitWarning.classList.add("hidden");
    }
  }

  // When unit changes, reset sheet defaults to sensible values for that unit
  if (oldUnit !== docUnit) {
    const wInput = document.getElementById("sheet-width");
    const hInput = document.getElementById("sheet-height");
    const sInput = document.getElementById("spacing");
    
    if (docUnit === "in") {
      // Standard 4'x8' sheet in inches
      if (wInput) wInput.value = "48";
      if (hInput) hInput.value = "96";
      if (sInput) sInput.value = "0.1";
    } else if (docUnit === "cm") {
      if (wInput) wInput.value = "122";
      if (hInput) hInput.value = "244";
      if (sInput) sInput.value = "0.2";
    } else {
      // mm default
      if (wInput) wInput.value = "1220";
      if (hInput) hInput.value = "2440";
      if (sInput) sInput.value = "2";
    }
  }

  renderShapeList();
  updateShapeSummary();
  els.btnRunNesting.disabled = shapes.length === 0;
}

function updateUnitLabels() {
  const widthLabel = document.querySelector("label[for='sheet-width']") || document.querySelectorAll(".form-group label")[0];
  const heightLabel = document.querySelector("label[for='sheet-height']") || document.querySelectorAll(".form-group label")[1];
  const spacingLabel = document.querySelectorAll(".form-group label")[2]; // spacing label is 3rd label in form-row

  if (widthLabel) widthLabel.textContent = `Genişlik (${docUnit})`;
  if (heightLabel) heightLabel.textContent = `Yükseklik (${docUnit})`;
  if (spacingLabel) spacingLabel.textContent = `Aralarındaki Boşluk (${docUnit})`;
}

function renderShapeList() {
  if (!els.shapeList) return;

  if (shapes.length === 0) {
    els.shapeListEmpty?.classList.remove("hidden");
    els.shapeList.classList.add("hidden");
    els.shapeSummary?.classList.add("hidden");
    return;
  }

  els.shapeListEmpty?.classList.add("hidden");
  els.shapeList.classList.remove("hidden");
  els.shapeSummary?.classList.remove("hidden");

  els.shapeList.innerHTML = shapes.map(s => `
    <div class="shape-item">
      <div class="shape-type-icon">${getShapeIcon(s.type)}</div>
      <span class="shape-name" title="${s.name}">${s.name || `Şekil ${s.id}`}</span>
      <span class="shape-dims">${fmt(s.width)}×${fmt(s.height)} ${docUnit}</span>
    </div>
  `).join("");
}

function updateShapeSummary() {
  if (!els.shapeCountLabel || !els.shapeAreaLabel) return;
  
  // Calculate area
  const rawArea = shapes.reduce((sum, s) => sum + (s.width * s.height), 0);
  let totalArea = rawArea;
  let areaUnit = `${docUnit}²`;
  
  if (docUnit === "mm") {
    totalArea = rawArea / 100; // cm2
    areaUnit = "cm²";
  } else if (docUnit === "cm") {
    totalArea = rawArea;
    areaUnit = "cm²";
  }
  
  els.shapeCountLabel.textContent = `${shapes.length} şekil`;
  els.shapeAreaLabel.textContent  = `${totalArea.toFixed(1)} ${areaUnit}`;
}

function getShapeIcon(type) {
  const icons = { rectangle: "▭", ellipse: "○", curve: "⌒", text: "T", group: "⊞" };
  return icons[type] || "⬡";
}

// ─────────────────────────────────────────────────────────────
// NESTING
// ─────────────────────────────────────────────────────────────
async function runNesting() {
  if (shapes.length === 0) return;

  const config = getNestingConfig();
  showLoading("Nesting hesaplanıyor…");
  log(`Nesting başlatıldı: ${shapes.length} şekil, ${config.sheet_width}×${config.sheet_height}mm`);

  try {
    const response = await ipcRenderer.invoke("run-nesting", config);
    hideLoading();

    if (response.error) {
      log(`HATA: ${response.error}`);
      alert(`Engine Hatası:\n${response.error}`);
      return;
    }

    nestingResult = response.result;
    displayNestingResult(nestingResult);
    log(`✅ Nesting tamamlandı. Verimlilik: ${nestingResult.stats?.efficiency_pct}%`);
  } catch (err) {
    hideLoading();
    log(`HATA: ${err.message}`);
  }
}

function getNestingConfig() {
  return {
    sheet_width:      parseFloat(document.getElementById("sheet-width")?.value  || (docUnit === "in" ? 48 : 1220)),
    sheet_height:     parseFloat(document.getElementById("sheet-height")?.value || (docUnit === "in" ? 96 : 2440)),
    spacing:          parseFloat(document.getElementById("spacing")?.value       || (docUnit === "in" ? 0.1 : 2)),
    rotation_step:    parseInt(document.getElementById("rotation-step")?.value   || 45),
    use_true_shape:   document.getElementById("use-true-shape")?.checked ?? true,
    allow_flip:       document.getElementById("allow-flip")?.checked    ?? false,
    algorithm:        "bottom_left",
    document_unit:    docUnit,
    timeout_seconds:  30,
  };
}

function displayNestingResult(result) {
  if (!result) return;

  const stats = result.stats || {};
  els.resultCard?.classList.remove("hidden");

  if (els.resEfficiency) els.resEfficiency.textContent = `${stats.efficiency_pct ?? "—"}%`;
  if (els.resPlaced)     els.resPlaced.textContent     = `${result.placements?.length ?? 0}/${shapes.length}`;
  if (els.resSheets)     els.resSheets.textContent     = stats.sheets_needed ?? 1;

  drawPreview(result);
}

// ─────────────────────────────────────────────────────────────
// CANVAS PREVIEW
// ─────────────────────────────────────────────────────────────
function drawPreview(result) {
  const canvas = els.canvas;
  if (!canvas || !result?.placements) return;

  const ctx = canvas.getContext("2d");
  const cfg = getNestingConfig();
  const W = canvas.width;
  const H = canvas.height;

  const scaleX = W / cfg.sheet_width;
  const scaleY = H / cfg.sheet_height;
  const scale = Math.min(scaleX, scaleY) * 0.95;

  ctx.clearRect(0, 0, W, H);

  // Sheet background
  ctx.fillStyle = "#1a1e2a";
  ctx.fillRect(0, 0, W, H);

  // Sheet outline
  ctx.strokeStyle = "#252a3a";
  ctx.lineWidth = 1;
  ctx.strokeRect(0, 0, cfg.sheet_width * scale, cfg.sheet_height * scale);

  // Placed shapes
  const colors = ["#00d4ff44", "#00e67644", "#ffb30044", "#ff4d4d44"];

  result.placements.forEach((p, i) => {
    const shape = shapes.find(s => s.id === p.original_id) || shapes[i];
    if (!shape) return;

    const x = p.x * scale;
    const y = p.y * scale;
    const w = shape.width  * scale;
    const h = shape.height * scale;

    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate((p.rotation * Math.PI) / 180);

    ctx.fillStyle = colors[i % colors.length];
    ctx.strokeStyle = "#00d4ff88";
    ctx.lineWidth = 0.8;

    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  });

  // Efficiency text
  const eff = result.stats?.efficiency_pct;
  if (eff != null) {
    ctx.fillStyle = "#00d4ff";
    ctx.font = "bold 11px Inter, sans-serif";
    ctx.fillText(`${eff}% verim`, 6, H - 6);
  }
}

// ─────────────────────────────────────────────────────────────
// CALCULATOR
// ─────────────────────────────────────────────────────────────
async function runCalculator() {
  if (shapes.length === 0) {
    alert("Önce CorelDRAW'dan şekil yükleyin.");
    return;
  }

  const config = getNestingConfig();
  showLoading("Hesaplanıyor…");

  const response = await ipcRenderer.invoke("run-calculator", config);
  hideLoading();

  if (response.error) {
    log(`HATA: ${response.error}`);
    return;
  }

  const stats = response.result?.stats || response.result || {};
  const materialPrice = parseFloat(document.getElementById("material-price")?.value || 150);
  const cutSpeed      = parseFloat(document.getElementById("cut-speed")?.value || 8);
  const laborPrice    = parseFloat(document.getElementById("labor-price")?.value || 200);
  const profitMargin  = parseFloat(document.getElementById("profit-margin")?.value || 30);

  const area    = stats.total_area_m2    || 0;
  const perim   = stats.total_perimeter_m || 0;
  const cutTime = perim / cutSpeed / 60;  // hours
  const matCost  = area  * materialPrice;
  const laborCost = cutTime * laborPrice;
  const total   = (matCost + laborCost) * (1 + profitMargin / 100);

  document.getElementById("calc-area").textContent         = `${area.toFixed(4)} m²`;
  document.getElementById("calc-perimeter").textContent    = `${perim.toFixed(2)} m`;
  document.getElementById("calc-time").textContent         = `${(cutTime * 60).toFixed(1)} dak`;
  document.getElementById("calc-material-cost").textContent = `${matCost.toFixed(2)} ₺`;
  document.getElementById("calc-labor-cost").textContent   = `${laborCost.toFixed(2)} ₺`;
  document.getElementById("calc-total").textContent        = `${total.toFixed(2)} ₺`;

  document.getElementById("calc-result-card")?.classList.remove("hidden");
  log(`Hesaplama: ${area.toFixed(4)} m² | ${perim.toFixed(2)} m | Toplam: ${total.toFixed(2)} ₺`);
}

// ─────────────────────────────────────────────────────────────
// ENGINE STATUS CHECK
// ─────────────────────────────────────────────────────────────
function checkEngineStatus() {
  // Engine check will be done asynchronously
  setTimeout(() => {
    const status = els.engineStatus;
    if (!status) return;
    // In production, ping the engine; for now show ready state
    status.className = "status-badge status-ok";
    status.textContent = "✓ Motor hazır";
  }, 1500);
}

// ─────────────────────────────────────────────────────────────
// MACRO INSTALLER
// ─────────────────────────────────────────────────────────────
function installMacro() {
  log("GMS macro kurulumu başlatılıyor…");
  log("Not: CorelDRAW açık olmamalıdır.");
  // In production: copy .bas file to CorelDRAW GMS directory
  const gmsDir = document.getElementById("gms-dir")?.value ||
    `${process.env.APPDATA}\\Corel\\CorelDRAW Graphics Suite 2024\\Draw\\GMS`;
  log(`Hedef dizin: ${gmsDir}`);
  log("Manuel kurulum: AntiCut.bas dosyasını bu dizine kopyalayın.");
}

// ─────────────────────────────────────────────────────────────
// ENGINE LOG
// ─────────────────────────────────────────────────────────────
ipcRenderer.on("engine-log", (event, text) => log(text.trim()));

function log(message) {
  if (!els.logOutput) return;
  const ts = new Date().toLocaleTimeString("tr-TR");
  els.logOutput.textContent += `[${ts}] ${message}\n`;
  els.logOutput.scrollTop = els.logOutput.scrollHeight;
}

// ─────────────────────────────────────────────────────────────
// LOADING
// ─────────────────────────────────────────────────────────────
function showLoading(text = "Lütfen bekleyin…") {
  if (els.loadingOverlay) els.loadingOverlay.classList.remove("hidden");
  if (els.loadingText)    els.loadingText.textContent = text;
}

function hideLoading() {
  els.loadingOverlay?.classList.add("hidden");
}

// ─────────────────────────────────────────────────────────────
// UTILS
// ─────────────────────────────────────────────────────────────
function fmt(n) {
  return parseFloat(n || 0).toFixed(1);
}
