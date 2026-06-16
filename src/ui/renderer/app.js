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
  resTime:         document.getElementById("res-time"),
  resultTimeBadge: document.getElementById("result-time"),
  canvas:          document.getElementById("preview-canvas"),
  canvasInfo:      document.getElementById("canvas-info"),
  loadingOverlay:  document.getElementById("loading-overlay"),
  loadingText:     document.getElementById("loading-text"),
  loadingElapsed:  document.getElementById("loading-elapsed"),
  logOutput:       document.getElementById("log-output"),
  btnClearLog:     document.getElementById("btn-clear-log"),
  calcResultCard:  document.getElementById("calc-result-card"),
  engineStatus:    document.getElementById("engine-status"),
  presetSheets:    document.getElementById("preset-sheets"),
  docUnitBadge:    document.getElementById("doc-unit-badge"),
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

  // Apply to CorelDRAW
  document.getElementById("btn-apply-coreldraw")?.addEventListener("click", applyToCorelDRAW);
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
  docUnit = data.document_unit || "mm";

  // Update unit badge
  if (els.docUnitBadge) els.docUnitBadge.textContent = docUnit;

  // Update dimension labels to reflect document unit
  const wLabel = document.querySelector("label[for='sheet-width']");
  const hLabel = document.querySelector("label[for='sheet-height']");
  const sLabel = document.querySelector("label[for='spacing']");
  const mLabel = document.querySelector("label[for='margin']");
  if (wLabel) wLabel.textContent = `Genışlik (${docUnit})`;
  if (hLabel) hLabel.textContent = `Yükseklik (${docUnit})`;
  if (sLabel) sLabel.textContent = `Minimum Mesafe (${docUnit})`;
  if (mLabel) mLabel.textContent = `Kenar Boşluğu (${docUnit})`;

  renderShapeList();
  updateShapeSummary();
  els.btnRunNesting.disabled = shapes.length === 0;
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
    sheet_width:      parseFloat(document.getElementById("sheet-width")?.value  || 1220),
    sheet_height:     parseFloat(document.getElementById("sheet-height")?.value || 2440),
    spacing:          parseFloat(document.getElementById("spacing")?.value       || 2),
    margin:           parseFloat(document.getElementById("margin")?.value        || 0),
    iterations:       parseInt(document.getElementById("iterations")?.value      || 1),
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

  const eff   = stats.efficiency_pct ?? 0;
  const placed = result.placements?.length ?? 0;
  const total  = stats.total ?? shapes.length;
  const timeSec = stats.time_seconds ?? null;

  if (els.resEfficiency) els.resEfficiency.textContent = `${eff}%`;
  if (els.resPlaced)     els.resPlaced.textContent     = `${placed}/${total}`;
  if (els.resSheets)     els.resSheets.textContent     = stats.sheets_needed ?? 1;
  if (els.resTime)       els.resTime.textContent       = timeSec != null ? `${timeSec}s` : "—";
  if (els.resultTimeBadge) els.resultTimeBadge.textContent = timeSec != null ? `${timeSec}s` : "";

  drawPreview(result);
}

// ─────────────────────────────────────────────────────────────
// CANVAS PREVIEW — Real polygon drawing
// ─────────────────────────────────────────────────────────────
function drawPreview(result) {
  const canvas = els.canvas;
  if (!canvas || !result?.placements) return;

  const ctx = canvas.getContext("2d");
  const cfg = getNestingConfig();
  const CW = canvas.width;   // canvas pixel width
  const CH = canvas.height;  // canvas pixel height
  const SW = cfg.sheet_width;
  const SH = cfg.sheet_height;

  // Scale to fit sheet in canvas with 16px padding
  const pad = 16;
  const scale = Math.min((CW - pad * 2) / SW, (CH - pad * 2) / SH);
  const ox = Math.round((CW - SW * scale) / 2); // offset x
  const oy = Math.round((CH - SH * scale) / 2); // offset y

  ctx.clearRect(0, 0, CW, CH);

  // Dark background
  ctx.fillStyle = "#0a0c11";
  ctx.fillRect(0, 0, CW, CH);

  // Sheet area
  ctx.fillStyle = "#141720";
  ctx.fillRect(ox, oy, SW * scale, SH * scale);

  // Sheet border
  ctx.strokeStyle = "#30364a";
  ctx.lineWidth = 1;
  ctx.strokeRect(ox, oy, SW * scale, SH * scale);

  // Margin lines (if set)
  const margin = cfg.margin;
  if (margin > 0) {
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = "#ffb30044";
    ctx.strokeRect(
      ox + margin * scale,
      oy + margin * scale,
      (SW - margin * 2) * scale,
      (SH - margin * 2) * scale
    );
    ctx.setLineDash([]);
  }

  // Color palette per shape
  const palette = [
    { fill: "#00d4ff18", stroke: "#00d4ffcc" },
    { fill: "#00e67618", stroke: "#00e676cc" },
    { fill: "#ffb30018", stroke: "#ffb300cc" },
    { fill: "#ff6b3518", stroke: "#ff6b35cc" },
    { fill: "#a855f718", stroke: "#a855f7cc" },
    { fill: "#f4338818", stroke: "#f43388cc" },
  ];

  // Draw each placed shape
  result.placements.forEach((p, i) => {
    const color = palette[i % palette.length];

    ctx.fillStyle   = color.fill;
    ctx.strokeStyle = color.stroke;
    ctx.lineWidth   = 1;

    // Use engine-provided polygon points if available
    if (p.points && p.points.length >= 3) {
      ctx.beginPath();
      p.points.forEach(([px, py], idx) => {
        const cx = ox + (p.x + px) * scale;
        const cy = oy + (p.y + py) * scale;
        if (idx === 0) ctx.moveTo(cx, cy);
        else           ctx.lineTo(cx, cy);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      // Fallback: draw bounding box
      const shape = shapes.find(s => s.id === p.original_id) || shapes[i];
      if (!shape) return;
      const bx = ox + p.x * scale;
      const by = oy + p.y * scale;
      const bw = shape.width  * scale;
      const bh = shape.height * scale;
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeRect(bx, by, bw, bh);
    }
  });

  // Canvas info bar
  const stats = result.stats || {};
  const eff   = stats.efficiency_pct ?? 0;
  const secs  = stats.time_seconds   ?? 0;
  const placed = result.placements?.length ?? 0;
  const total  = stats.total ?? shapes.length;
  if (els.canvasInfo) {
    els.canvasInfo.innerHTML = `
      <span>${SW}×${SH} ${docUnit}</span>
      <span>Usage ${eff}% &nbsp;|&nbsp; ${placed}/${total} yerleşen &nbsp;|&nbsp; ${secs}s</span>
    `;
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
// APPLY TO CORELDRAW
// ─────────────────────────────────────────────────────────────
async function applyToCorelDRAW() {
  if (!nestingResult) return;

  const btn = document.getElementById("btn-apply-coreldraw");
  if (btn) { btn.disabled = true; btn.textContent = "Uygulanıyor…"; }

  try {
    const res = await ipcRenderer.invoke("apply-to-coreldraw");
    if (res?.success) {
      log("✓ Nesting sonucu CorelDRAW'a uygulandı!");
    } else if (res?.manual) {
      log(`⚠ Otomatik uygulama başarısız.`);
      log(res.message);
      alert(res.message);
    } else {
      log("⚠ CorelDRAW'da yapıştırmak için: Tools > Macros > Run Macro > AntiCut_ImportResult");
    }
  } catch (e) {
    log(`HATA: ${e.message}`);
  }

  if (btn) { btn.disabled = false; btn.textContent = "✓ CorelDRAW'a Uygula"; }
}

// ─────────────────────────────────────────────────────────────
// LOADING  
// ─────────────────────────────────────────────────────────────
let _loadTimer = null;

function showLoading(text = "Lütfen bekleyin…") {
  if (els.loadingOverlay) els.loadingOverlay.classList.remove("hidden");
  if (els.loadingText)    els.loadingText.textContent = text;

  // Elapsed timer
  const t0 = Date.now();
  if (_loadTimer) clearInterval(_loadTimer);
  _loadTimer = setInterval(() => {
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    if (els.loadingElapsed) els.loadingElapsed.textContent = `${elapsed}s`;
  }, 100);
}

function hideLoading() {
  els.loadingOverlay?.classList.add("hidden");
  if (_loadTimer) { clearInterval(_loadTimer); _loadTimer = null; }
  if (els.loadingElapsed) els.loadingElapsed.textContent = "";
}

// ─────────────────────────────────────────────────────────────
// UTILS
// ─────────────────────────────────────────────────────────────
function fmt(n) {
  return parseFloat(n || 0).toFixed(1);
}
