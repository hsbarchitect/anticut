const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const os = require("os");

// ─────────────────────────────────────────────────────────────
// PATHS
// ─────────────────────────────────────────────────────────────
const TEMP_DIR = os.tmpdir();
const INPUT_FILE = path.join(TEMP_DIR, "anticut_input.json");
const OUTPUT_FILE = path.join(TEMP_DIR, "anticut_output.json");

// Engine paths — try bundled first, then system Python
const ENGINE_SCRIPT = path.join(__dirname, "..", "engine", "nesting", "engine.py");
const ENGINE_EXE = path.join(process.env["ProgramFiles"] || "C:\\Program Files", "AntiCut", "anticut-engine.exe");

let mainWindow = null;

// ─────────────────────────────────────────────────────────────
// WINDOW CREATION
// ─────────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 480,
    height: 720,
    minWidth: 400,
    minHeight: 600,
    frame: false,          // Custom title bar
    transparent: false,
    resizable: true,
    alwaysOnTop: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      preload: path.join(__dirname, "preload.js"),
    },
    icon: path.join(__dirname, "assets", "icon.ico"),
    title: "AntiCut — Nesting Panel",
    backgroundColor: "#0f1117",
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));

  // If the input file already exists, load it immediately when the window is ready
  mainWindow.webContents.on("did-finish-load", () => {
    if (fs.existsSync(INPUT_FILE)) {
      try {
        const data = JSON.parse(fs.readFileSync(INPUT_FILE, "utf8"));
        mainWindow.webContents.send("shapes-loaded", data);
      } catch (err) {
        console.error("Initial load error:", err);
      }
    }
  });

  // Auto-watch for CorelDRAW exported input
  watchInputFile();
}

// ─────────────────────────────────────────────────────────────
// FILE WATCHER — auto-detect CorelDRAW export
// ─────────────────────────────────────────────────────────────
function watchInputFile() {
  let watching = false;
  setInterval(() => {
    if (!watching && fs.existsSync(INPUT_FILE)) {
      watching = true;
      
      // Load current shapes immediately when starting the watch
      try {
        const data = JSON.parse(fs.readFileSync(INPUT_FILE, "utf8"));
        mainWindow?.webContents.send("shapes-loaded", data);
      } catch (err) {
        console.error("Initial watch load error:", err);
      }

      fs.watch(INPUT_FILE, (eventType) => {
        if (eventType === "change") {
          try {
            const data = JSON.parse(fs.readFileSync(INPUT_FILE, "utf8"));
            mainWindow?.webContents.send("shapes-loaded", data);
          } catch (err) {
            console.error("Watch change load error:", err);
          }
        }
      });
    }
  }, 2000);
}

// ─────────────────────────────────────────────────────────────
// IPC HANDLERS
// ─────────────────────────────────────────────────────────────

// Run nesting engine
ipcMain.handle("run-nesting", async (event, config) => {
  // Merge config into existing input file
  try {
    let inputData = {};
    if (fs.existsSync(INPUT_FILE)) {
      inputData = JSON.parse(fs.readFileSync(INPUT_FILE, "utf8"));
    }
    inputData.config = config;
    fs.writeFileSync(INPUT_FILE, JSON.stringify(inputData, null, 2), "utf8");
  } catch (err) {
    return { error: `Input file error: ${err.message}` };
  }

  return runEngine("nesting");
});

// Run calculator
ipcMain.handle("run-calculator", async (event, config) => {
  try {
    let inputData = {};
    if (fs.existsSync(INPUT_FILE)) {
      inputData = JSON.parse(fs.readFileSync(INPUT_FILE, "utf8"));
    }
    inputData.config = config;
    fs.writeFileSync(INPUT_FILE, JSON.stringify(inputData, null, 2), "utf8");
  } catch (err) {
    return { error: `Input file error: ${err.message}` };
  }
  return runEngine("calculator");
});

// Load shapes from custom file
ipcMain.handle("load-file", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "AntiCut — Şekil Dosyası Seç",
    filters: [
      { name: "AntiCut JSON", extensions: ["json"] },
      { name: "SVG", extensions: ["svg"] },
    ],
    properties: ["openFile"],
  });
  if (result.canceled) return null;
  const filePath = result.filePaths[0];
  const content  = fs.readFileSync(filePath, "utf8");

  // SVG dosyasını parse et
  if (filePath.endsWith(".svg")) {
    return parseSvgToShapes(content, filePath);
  }

  // JSON
  try {
    return JSON.parse(content);
  } catch (e) {
    return { error: `JSON parse hatası: ${e.message}` };
  }
});

// Read output result
ipcMain.handle("get-result", () => {
  if (!fs.existsSync(OUTPUT_FILE)) return null;
  return JSON.parse(fs.readFileSync(OUTPUT_FILE, "utf8"));
});

// Window controls
ipcMain.on("window-minimize", () => mainWindow?.minimize());
ipcMain.on("window-close",    () => mainWindow?.close());

// Apply nesting result to CorelDRAW via PowerShell COM automation
ipcMain.handle("apply-to-coreldraw", async () => {
  // PowerShell script: get running CorelDRAW instance and run the import macro
  const psScript = `
    try {
      $app = [System.Runtime.InteropServices.Marshal]::GetActiveObject('CorelDRAW.Application')
      if ($app -eq $null) { throw "CorelDRAW bulunamadi" }
      $macro = $app.GlobalMacroStorage('AntiCut')
      $macro.Macros('AntiCut_ImportResult').Run()
      Write-Output "OK"
    } catch {
      Write-Error $_.Exception.Message
      exit 1
    }
  `;

  return new Promise((resolve) => {
    const proc = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", psScript]);
    let out = "", err = "";
    proc.stdout?.on("data", d => { out += d.toString(); });
    proc.stderr?.on("data", d => { err += d.toString(); });
    proc.on("close", (code) => {
      if (code === 0 && out.includes("OK")) {
        resolve({ success: true });
      } else {
        // Fallback: clear manual instruction
        resolve({
          success: false,
          manual: true,
          message: "CorelDRAW'da manuel olarak çalıştırın:\nTools → Macros → Run Macro → AntiCut_ImportResult",
          error: err.trim(),
        });
      }
    });
    proc.on("error", () => {
      resolve({
        success: false,
        manual: true,
        message: "CorelDRAW'da manuel olarak çalıştırın:\nTools → Macros → Run Macro → AntiCut_ImportResult",
      });
    });
  });
});

// ─────────────────────────────────────────────────────────────
// SVG PARSER — convert SVG rects/paths to shape data
// ─────────────────────────────────────────────────────────────
function parseSvgToShapes(svgContent, filePath) {
  const shapes = [];
  let id = 1;

  // Simple regex-based SVG parser (handles rect elements)
  const rectRegex = /<rect[^>]*>/g;
  let match;
  while ((match = rectRegex.exec(svgContent)) !== null) {
    const el = match[0];
    const getAttr = (attr) => {
      const m = el.match(new RegExp(`${attr}="([^"]+)"`));
      return m ? parseFloat(m[1]) : 0;
    };
    const getStrAttr = (attr) => {
      const m = el.match(new RegExp(`${attr}="([^"]+)"`));
      return m ? m[1] : "";
    };
    shapes.push({
      id: id++,
      name: getStrAttr("id") || `Rect-${id}`,
      type: "rectangle",
      x: getAttr("x"),
      y: getAttr("y"),
      width: getAttr("width"),
      height: getAttr("height"),
      path: "",
      quantity: 1,
    });
  }

  // Handle path elements (bounding box only)
  const pathRegex = /<path[^>]*>/g;
  while ((match = pathRegex.exec(svgContent)) !== null) {
    const el = match[0];
    const getStrAttr = (attr) => {
      const m = el.match(new RegExp(`${attr}="([^"]+)"`));
      return m ? m[1] : "";
    };
    const d = getStrAttr("d");
    if (d) {
      // Extract numbers from path for rough bbox
      const nums = d.match(/-?\d+\.?\d*/g)?.map(Number) || [];
      if (nums.length >= 4) {
        const xs = nums.filter((_, i) => i % 2 === 0);
        const ys = nums.filter((_, i) => i % 2 === 1);
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minY = Math.min(...ys), maxY = Math.max(...ys);
        shapes.push({
          id: id++,
          name: getStrAttr("id") || `Path-${id}`,
          type: "curve",
          x: minX, y: minY,
          width: maxX - minX,
          height: maxY - minY,
          path: d,
          quantity: 1,
        });
      }
    }
  }

  if (shapes.length === 0) {
    return { error: "SVG içinde rect veya path bulunamadı." };
  }

  return { shapes, version: "1.0.0", source: "svg" };
}

// ─────────────────────────────────────────────────────────────
// ENGINE RUNNER
// ─────────────────────────────────────────────────────────────
function runEngine(mode) {
  return new Promise((resolve) => {
    let proc = null;
    let stdout = "";
    let stderr = "";
    let settled = false;

    function settle(value) {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    }

    // Hard timeout — kill engine after 60 seconds to prevent UI hang
    const killTimer = setTimeout(() => {
      if (!settled) {
        try { proc?.kill(); } catch (_) {}
        settle({ error: "Engine zaman aşımına uğradı (60 saniye). Lütfen şekil sayısını veya levha boyutunu küçültün." });
      }
    }, 60_000);

    // Try compiled EXE first
    if (fs.existsSync(ENGINE_EXE)) {
      proc = spawn(ENGINE_EXE, [
        "--input",  INPUT_FILE,
        "--output", OUTPUT_FILE,
        "--mode",   mode,
      ]);
    } else {
      // Try Python script
      const pythonCmds = ["python", "python3", "py"];
      const pyCmd = pythonCmds.find(cmd => {
        try {
          require("child_process").execSync(`${cmd} --version`, { stdio: "ignore" });
          return true;
        } catch { return false; }
      });

      if (!pyCmd) {
        clearTimeout(killTimer);
        return settle({ error: "Python veya anticut-engine.exe bulunamadı. Lütfen Python 3.10+ yükleyin." });
      }

      proc = spawn(pyCmd, [
        ENGINE_SCRIPT,
        "--input",  INPUT_FILE,
        "--output", OUTPUT_FILE,
        "--mode",   mode,
      ]);
    }

    proc.stdout?.on("data", d => {
      stdout += d.toString();
      mainWindow?.webContents.send("engine-log", d.toString());
    });
    proc.stderr?.on("data", d => {
      stderr += d.toString();
      mainWindow?.webContents.send("engine-log", `[WARN] ${d.toString()}`);
    });

    proc.on("close", (code) => {
      clearTimeout(killTimer);
      if (code === 0 && fs.existsSync(OUTPUT_FILE)) {
        const result = JSON.parse(fs.readFileSync(OUTPUT_FILE, "utf8"));
        settle({ success: true, result });
      } else {
        settle({ error: stderr || `Engine exited with code ${code}` });
      }
    });

    proc.on("error", (err) => {
      clearTimeout(killTimer);
      settle({ error: err.message });
    });
  });
}

// ─────────────────────────────────────────────────────────────
// APP LIFECYCLE
// ─────────────────────────────────────────────────────────────
app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
