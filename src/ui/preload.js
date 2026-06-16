// Preload script — expose safe APIs if contextIsolation is enabled
// Currently using nodeIntegration=true so this is minimal
window.addEventListener("DOMContentLoaded", () => {
  console.log("[AntiCut] Preload loaded");
});
