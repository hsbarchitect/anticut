/**
 * AntiCut Dev Server
 * Electron olmadan sadece tarayıcıda UI'ı açmak için
 * node dev-server.js → http://localhost:3777
 */

const http = require("http");
const fs   = require("fs");
const path = require("path");

const PORT    = 3777;
const SERVE   = path.join(__dirname, "renderer");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css":  "text/css",
  ".js":   "application/javascript",
  ".png":  "image/png",
  ".ico":  "image/x-icon",
  ".svg":  "image/svg+xml",
};

const server = http.createServer((req, res) => {
  let filePath = path.join(SERVE, req.url === "/" ? "index.html" : req.url);
  if (!fs.existsSync(filePath)) {
    res.writeHead(404); res.end("Not found"); return;
  }
  const ext  = path.extname(filePath);
  const mime = MIME[ext] || "text/plain";
  res.writeHead(200, { "Content-Type": mime });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`\n  ✅ AntiCut UI çalışıyor!`);
  console.log(`  👉 Tarayıcıda aç: http://localhost:${PORT}\n`);
  // Auto-open browser on Windows
  try {
    require("child_process").exec(`start http://localhost:${PORT}`);
  } catch(_) {}
});
