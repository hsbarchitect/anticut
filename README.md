# AntiCut — CorelDRAW True Shape Nesting Plugin

> eCut alternatifi | CorelDRAW 2020–2025 desteği | Ücretsiz & Açık

---

## 🎯 Özellikler

| Özellik | eCut (crack) | AntiCut |
|---------|-------------|---------|
| True Shape Nesting | ❌ | ✅ |
| CorelDRAW 2024/2025 | ❌ | ✅ |
| Rotasyon optimizasyonu | Sınırlı | ✅ 0-180° sweep |
| Malzeme hesaplama | ✅ | ✅ |
| Maliyet hesaplama | ✅ | ✅ |
| Lisans gerekliliği | Crack | Ücretsiz |

---

## 🏗️ Mimari

```
AntiCut/
├── src/
│   ├── macro/
│   │   └── AntiCut.bas          # CorelDRAW VBA Macro
│   ├── engine/
│   │   ├── nesting/
│   │   │   └── engine.py        # True Shape Nesting (Python + Shapely)
│   │   └── requirements.txt
│   └── ui/
│       ├── main.js              # Electron ana process
│       ├── preload.js
│       ├── package.json
│       └── renderer/
│           ├── index.html       # Panel UI
│           ├── style.css        # Dark industrial theme
│           └── app.js           # UI logic
└── installer/
    └── install.ps1              # Otomatik kurulum scripti
```

---

## 🚀 Kurulum

### 1. Bağımlılıklar

- **Node.js** v18+ (Electron için)
- **Python** 3.10+ (Nesting engine için)
- **CorelDRAW** 2020, 2021, 2022, 2023, 2024 veya 2025

### 2. Engine Bağımlılıkları

```powershell
pip install -r src/engine/requirements.txt
```

### 3. Macro Kurulumu

```powershell
.\installer\install.ps1
```

Bu script otomatik olarak:
- Kurulu CorelDRAW sürümünü tespit eder
- `AntiCut.bas` dosyasını GMS dizinine kopyalar
- Registry kaydı oluşturur
- Python bağımlılıklarını kurar

### 4. UI Başlatma

```powershell
cd src/ui
npm install
npm start
```

---

## 📖 Kullanım

### CorelDRAW'dan Nesting

1. CorelDRAW'ı açın
2. **Tools > Macros > Macro Manager**
3. `AntiCut` modülünü bulun
4. Şekilleri seçin
5. `AntiCut_OpenNesting` macro'sunu çalıştırın
6. AntiCut paneli açılacak → Parametreleri girin → **Nesting Başlat**
7. Sonuç `%TEMP%/anticut_output.json` dosyasına kaydedilir
8. CorelDRAW'da `AntiCut_ImportResult` çalıştırın

### Standalone (CorelDRAW olmadan)

```powershell
python src/engine/nesting/engine.py --input input.json --output output.json --mode nesting
```

---

## 🧮 Nesting Algoritması

AntiCut, sektör standardı **No-Fit Polygon (NFP)** tabanlı True Shape Nesting kullanır:

1. **Şekilleri sırala** → Büyükten küçüğe (daha iyi paketleme)
2. **Rotasyon tarama** → 0°, 45°, 90°, 135° (veya özel adım)
3. **Bottom-Left heuristik** → En düşük Y, sonra en sol X
4. **Shapely intersection check** → Çakışma tespiti
5. **Minimum boşluk** → Configurable gap (mm)

**Shapely kurulu değilse** → Otomatik olarak bounding-box moduna geçer.

---

## 🗂️ Input/Output Format

### Input (`anticut_input.json`)
```json
{
  "version": "1.0.0",
  "mode": "nesting",
  "document_unit": "mm",
  "config": {
    "sheet_width": 1220,
    "sheet_height": 2440,
    "spacing": 2,
    "rotation_step": 45,
    "use_true_shape": true
  },
  "shapes": [
    {
      "id": 1,
      "name": "Parça-1",
      "type": "curve",
      "x": 0, "y": 0,
      "width": 100, "height": 50,
      "path": "0,0 100,0 100,50 0,50",
      "quantity": 3
    }
  ]
}
```

### Output (`anticut_output.json`)
```json
{
  "version": "1.0.0",
  "stats": {
    "placed": 3,
    "total": 3,
    "efficiency_pct": 87.4,
    "total_area_m2": 0.015,
    "sheets_needed": 1
  },
  "placements": [
    { "original_id": 1, "x": 0.0, "y": 0.0, "rotation": 0.0, "flipped": false },
    { "original_id": 1, "x": 102.0, "y": 0.0, "rotation": 90.0, "flipped": false }
  ]
}
```

---

## 🔧 Geliştirici Notları

### CorelDRAW API Referansı
- Object Model: `Application > Document > Page > Layer > Shape`
- GMS dizini: `%APPDATA%\Corel\CorelDRAW Graphics Suite 202X\Draw\GMS`
- VBA Editor: `Alt+F11` (CorelDRAW içinde)

### eCut'tan Çıkarılan Modüller (Referans)
```
eCut_00_Nesting, eCut_01_Plot, eCut_02_Perimeter,
eCut_03_Area, eCut_04_CostAndService, eCut_10_RectangleNesting,
eCut_16_CADfunctions, eCut_28_ReduceNodes, eCut_46_DXFexport...
```

---

## 📄 Lisans

UNLICENSED — Özel kullanım. Ticari kullanım için iletişime geçin.
