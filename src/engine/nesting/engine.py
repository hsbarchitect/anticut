"""
AntiCut Nesting Engine
True Shape Nesting using No-Fit Polygon (NFP) algorithm
Compatible with Python 3.10+

Dependencies: shapely, numpy, scipy
"""

from __future__ import annotations
import json
import math
import argparse
import sys

# Force UTF-8 encoding on Windows console to prevent UnicodeEncodeError (e.g. cp1254)
if sys.platform == 'win32':
    try:
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
    except AttributeError:
        import io
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
        sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', errors='replace')

from dataclasses import dataclass, field
from typing import Optional
from pathlib import Path

# ─────────────────────────────────────────────────────────────
# Try importing optional heavy dependencies
# ─────────────────────────────────────────────────────────────
try:
    import numpy as np
    from shapely.geometry import Polygon, MultiPolygon, Point
    from shapely.affinity import rotate, translate
    from shapely.ops import unary_union
    HAS_SHAPELY = True
except ImportError:
    HAS_SHAPELY = False
    print("[WARN] shapely/numpy not found. Using bounding-box fallback mode.", file=sys.stderr)


# ─────────────────────────────────────────────────────────────
# DATA MODELS
# ─────────────────────────────────────────────────────────────

@dataclass
class ShapeData:
    """Represents a single shape from CorelDRAW."""
    id: int
    name: str
    shape_type: str
    x: float          # left-x in document units
    y: float          # bottom-y in document units
    width: float
    height: float
    path: str = ""    # space-separated "x,y x,y ..." vertex list
    quantity: int = 1 # how many copies to nest

    def to_polygon(self) -> Optional["Polygon"]:
        """Convert shape path to Shapely Polygon."""
        if not HAS_SHAPELY:
            return None
        if self.path:
            try:
                coords = []
                for pair in self.path.strip().split():
                    px, py = map(float, pair.split(","))
                    coords.append((px, py))
                if len(coords) >= 3:
                    poly = Polygon(coords)
                    if poly.is_valid:
                        return poly
            except (ValueError, AttributeError):
                pass
        # Fallback: bounding box
        return Polygon([
            (self.x, self.y),
            (self.x + self.width, self.y),
            (self.x + self.width, self.y + self.height),
            (self.x, self.y + self.height),
        ])

    @property
    def area(self) -> float:
        if HAS_SHAPELY and self.path:
            poly = self.to_polygon()
            if poly:
                return poly.area
        return self.width * self.height

    @property
    def perimeter(self) -> float:
        if HAS_SHAPELY and self.path:
            poly = self.to_polygon()
            if poly:
                return poly.length
        return 2 * (self.width + self.height)

    @property
    def bbox(self) -> tuple[float, float, float, float]:
        return (self.x, self.y, self.x + self.width, self.y + self.height)


@dataclass
class NestingConfig:
    """Configuration for the nesting algorithm."""
    sheet_width: float = 1000.0    # Material sheet width (document units)
    sheet_height: float = 2000.0   # Material sheet height (document units)
    spacing: float = 2.0           # Minimum gap between parts (document units)
    margin: float = 0.0            # Sheet edge margin (document units)
    rotation_step: int = 45        # Rotation sweep step in degrees (0=no rotation)
    use_true_shape: bool = True     # True Shape vs bounding box
    algorithm: str = "bottom_left" # "bottom_left" | "genetic"
    allow_flip: bool = False        # Allow horizontal mirroring
    timeout_seconds: float = 30.0  # Max seconds for nesting before giving up
    iterations: int = 1            # Number of nesting attempts (best result kept)


@dataclass
class PlacedShape:
    """A shape after nesting placement."""
    original_id: int
    x: float
    y: float
    rotation: float = 0.0
    flipped: bool = False
    points: list = field(default_factory=list)  # Normalized polygon points for preview


# ─────────────────────────────────────────────────────────────
# NESTING ENGINE
# ─────────────────────────────────────────────────────────────

class NestingEngine:
    """
    True Shape Nesting Engine using NFP-inspired Bottom-Left algorithm.

    Strategy:
    1. Sort shapes by area (largest first)
    2. For each shape, try all rotation angles
    3. Find the lowest, leftmost valid placement position
    4. Track occupied area using Shapely union
    """

    def __init__(self, config: NestingConfig):
        import time
        self.config = config
        self.placements: list[PlacedShape] = []
        self.occupied: Optional["MultiPolygon"] = None
        self._start_time: float = time.monotonic()
        m = config.margin
        # Sheet with margin applied
        self.sheet = Polygon([
            (m, m),
            (config.sheet_width - m, m),
            (config.sheet_width - m, config.sheet_height - m),
            (m, config.sheet_height - m),
        ]) if HAS_SHAPELY else None

    def run(self, shapes: list[ShapeData]) -> list[PlacedShape]:
        """Execute nesting algorithm. Returns list of placements."""
        self.placements = []
        self.occupied = None

        # Expand quantities
        expanded: list[ShapeData] = []
        for s in shapes:
            for _ in range(s.quantity):
                expanded.append(s)

        # Sort: largest area first (better packing)
        expanded.sort(key=lambda s: s.area, reverse=True)

        if HAS_SHAPELY and self.config.use_true_shape:
            return self._run_true_shape(expanded)
        else:
            return self._run_bounding_box(expanded)

    def _run_true_shape(self, shapes: list[ShapeData]) -> list[PlacedShape]:
        """True Shape Nesting with Shapely."""
        placed_polys: list["Polygon"] = []
        result: list[PlacedShape] = []

        for shape in shapes:
            poly = shape.to_polygon()
            if poly is None or not poly.is_valid:
                continue

            # Normalize to origin
            minx, miny, _, _ = poly.bounds
            poly = translate(poly, -minx, -miny)

            best_placement = self._find_best_position(poly, placed_polys, shape)
            if best_placement:
                # Build normalized polygon points for canvas preview
                rot_poly = rotate(poly, best_placement.rotation, origin=(0, 0), use_radians=False)
                rx_min, ry_min = rot_poly.bounds[0], rot_poly.bounds[1]
                coords = list(rot_poly.exterior.coords)
                best_placement.points = [
                    [round(x - rx_min, 3), round(y - ry_min, 3)]
                    for x, y in coords
                ]

                result.append(best_placement)
                final_poly = translate(rot_poly, best_placement.x, best_placement.y)
                placed_polys.append(final_poly.buffer(self.config.spacing))
                print(f"  + Shape {shape.id} -> ({best_placement.x:.1f}, {best_placement.y:.1f}) rot={best_placement.rotation}deg")
            else:
                print(f"  ! Could not place shape {shape.id} -- sheet full", file=sys.stderr)

        return result

    def _find_best_position(
        self,
        poly: "Polygon",
        placed: list["Polygon"],
        shape: ShapeData
    ) -> Optional[PlacedShape]:
        """Find the best (lowest, leftmost) position for a shape."""
        import time
        cfg = self.config

        # Generate rotation candidates
        rotations = [0.0]
        if cfg.rotation_step > 0:
            rotations = [float(r) for r in range(0, 180, cfg.rotation_step)]

        best: Optional[PlacedShape] = None
        best_score = float("inf")  # lower y is better, then lower x

        occupied_union = unary_union(placed) if placed else None

        for angle in rotations:
            # Abort if global timeout exceeded
            elapsed = time.monotonic() - self._start_time
            if elapsed > cfg.timeout_seconds:
                print(f"  [TIMEOUT] Nesting surpassed {cfg.timeout_seconds}s limit, returning best so far.", file=sys.stderr)
                return best

            rotated = rotate(poly, angle, origin=(0, 0), use_radians=False)
            minx, miny, maxx, maxy = rotated.bounds
            w = maxx - minx
            h = maxy - miny

            if w > cfg.sheet_width or h > cfg.sheet_height:
                continue

            # Step = at least 1% of sheet's smaller dimension, or shape's smaller side / 4
            # This prevents millions of iterations on large sheets with tiny shapes
            min_dim = min(cfg.sheet_width, cfg.sheet_height)
            step = max(
                min_dim * 0.01,         # at least 1% of sheet
                min(w, h) * 0.25,       # or 25% of shape's smaller side
                cfg.spacing,            # or the spacing gap
            )

            # Scan grid positions (bottom-left heuristic)
            y = 0.0
            while y + h <= cfg.sheet_height:
                x = 0.0
                placed_this_y = False
                while x + w <= cfg.sheet_width:
                    candidate = translate(rotated, x - minx, y - miny)

                    # Check against sheet bounds
                    if not self.sheet.contains(candidate):
                        x += step
                        continue

                    # Check against placed shapes
                    if occupied_union and candidate.intersects(occupied_union):
                        x += step
                        continue

                    # Valid placement found — record and stop scanning this row
                    score = y * 10000 + x  # prioritize lower y, then lower x
                    if score < best_score:
                        best_score = score
                        best = PlacedShape(
                            original_id=shape.id,
                            x=round(x - minx, 4),
                            y=round(y - miny, 4),
                            rotation=angle,
                        )
                    placed_this_y = True
                    break  # found leftmost valid spot for this row, move to next row
                y += step
                # Once we found a placement, no need to scan further rows
                if placed_this_y and best is not None:
                    break

        return best

    def _run_bounding_box(self, shapes: list[ShapeData]) -> list[PlacedShape]:
        """Fallback: Simple bounding box packing (no Shapely required)."""
        result: list[PlacedShape] = []
        current_x = 0.0
        current_y = 0.0
        row_height = 0.0
        sp = self.config.spacing
        sw = self.config.sheet_width

        for shape in shapes:
            w = shape.width + sp
            h = shape.height + sp

            if current_x + w > sw:
                current_x = 0.0
                current_y += row_height
                row_height = 0.0

            if current_y + h > self.config.sheet_height:
                print(f"  ✗ Sheet full, cannot place shape {shape.id}", file=sys.stderr)
                continue

            result.append(PlacedShape(
                original_id=shape.id,
                x=round(current_x, 4),
                y=round(current_y, 4),
                rotation=0.0,
            ))
            current_x += w
            row_height = max(row_height, h)

        return result

    def efficiency(self, shapes: list[ShapeData], placements: list[PlacedShape]) -> float:
        """Calculate material utilization percentage."""
        total_shape_area = sum(s.area * s.quantity for s in shapes)
        sheet_area = self.config.sheet_width * self.config.sheet_height
        if sheet_area == 0:
            return 0.0
        return min(100.0, (total_shape_area / sheet_area) * 100.0)


# ─────────────────────────────────────────────────────────────
# CALCULATOR MODULE
# ─────────────────────────────────────────────────────────────

def calculate_material(shapes: list[ShapeData], config: NestingConfig) -> dict:
    """Calculate perimeter, area, and estimated material cost."""
    total_area_mm2 = sum(s.area * s.quantity for s in shapes)
    total_area_m2 = total_area_mm2 / 1_000_000

    # Perimeter calculation (using shapes' actual perimeter if available)
    total_perimeter_mm = sum(s.perimeter * s.quantity for s in shapes)
    total_perimeter_m = total_perimeter_mm / 1000

    sheet_area_m2 = (config.sheet_width * config.sheet_height) / 1_000_000
    sheets_needed = math.ceil(total_area_m2 / sheet_area_m2)

    return {
        "total_area_mm2": round(total_area_mm2, 2),
        "total_area_m2": round(total_area_m2, 4),
        "total_perimeter_mm": round(total_perimeter_mm, 2),
        "total_perimeter_m": round(total_perimeter_m, 4),
        "sheets_needed": sheets_needed,
        "shape_count": len(shapes),
    }


# ─────────────────────────────────────────────────────────────
# I/O
# ─────────────────────────────────────────────────────────────

def load_input(path: str) -> tuple[list[ShapeData], NestingConfig]:
    """Load shape data from JSON file exported by CorelDRAW macro."""
    with open(path, encoding="utf-8") as f:
        data = json.load(f)

    shapes = []
    for item in data.get("shapes", []):
        shapes.append(ShapeData(
            id=item["id"],
            name=item.get("name", f"Shape_{item['id']}"),
            shape_type=item.get("type", "curve"),
            x=float(item.get("x", 0)),
            y=float(item.get("y", 0)),
            width=float(item.get("width", 10)),
            height=float(item.get("height", 10)),
            path=item.get("path", ""),
            quantity=int(item.get("quantity", 1)),
        ))

    cfg_data = data.get("config", {})
    config = NestingConfig(
        sheet_width=float(cfg_data.get("sheet_width", 1000)),
        sheet_height=float(cfg_data.get("sheet_height", 2000)),
        spacing=float(cfg_data.get("spacing", 2)),
        margin=float(cfg_data.get("margin", 0)),
        rotation_step=int(cfg_data.get("rotation_step", 45)),
        use_true_shape=bool(cfg_data.get("use_true_shape", True)),
        algorithm=cfg_data.get("algorithm", "bottom_left"),
        timeout_seconds=float(cfg_data.get("timeout_seconds", 30)),
        iterations=int(cfg_data.get("iterations", 1)),
    )

    return shapes, config


def save_output(path: str, placements: list[PlacedShape], stats: dict):
    """Save nesting result as JSON for CorelDRAW macro to import."""
    output = {
        "version": "1.0.0",
        "stats": stats,
        "placements": [
            {
                "original_id": p.original_id,
                "x": p.x,
                "y": p.y,
                "rotation": p.rotation,
                "flipped": p.flipped,
                "points": p.points,   # Polygon coords for UI preview
            }
            for p in placements
        ],
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)


# ─────────────────────────────────────────────────────────────
# CLI ENTRY POINT
# ─────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(
        prog="anticut-engine",
        description="AntiCut True Shape Nesting Engine",
    )
    parser.add_argument("--input",  required=True, help="Input JSON from CorelDRAW")
    parser.add_argument("--output", default=None,   help="Output JSON for CorelDRAW (default: same dir)")
    parser.add_argument("--mode",   default="nesting", choices=["nesting", "calculator", "offset"])
    args = parser.parse_args()

    input_path = Path(args.input)
    output_path = Path(args.output) if args.output else input_path.parent / "anticut_output.json"

    print(f"AntiCut Engine v1.0.0  |  mode={args.mode}")
    print(f"Input:  {input_path}")
    print(f"Output: {output_path}")
    print("-" * 50)

    shapes, config = load_input(str(input_path))
    print(f"Loaded {len(shapes)} shapes from CorelDRAW")
    print(f"Sheet: {config.sheet_width}×{config.sheet_height}mm  spacing={config.spacing}mm")
    print(f"Engine: {'True Shape (Shapely)' if HAS_SHAPELY else 'Bounding Box (fallback)'}")
    print()

    if args.mode == "nesting":
        import time as _time
        t0 = _time.monotonic()

        best_placements = []
        best_eff = -1.0

        for iteration in range(max(1, config.iterations)):
            if config.iterations > 1:
                print(f"  Iteration {iteration + 1}/{config.iterations}...")
            engine = NestingEngine(config)
            placements = engine.run(shapes)
            eff = engine.efficiency(shapes, placements)
            if eff > best_eff:
                best_eff = eff
                best_placements = placements

        elapsed = round(_time.monotonic() - t0, 2)
        calc = calculate_material(shapes, config)

        stats = {
            "placed": len(best_placements),
            "total": sum(s.quantity for s in shapes),
            "efficiency_pct": round(best_eff, 2),
            "time_seconds": elapsed,
            **calc,
        }

        print()
        print("=" * 50)
        print(f"Nesting complete: {len(best_placements)}/{stats['total']} placed")
        print(f"Efficiency: {best_eff:.1f}%  |  Time: {elapsed}s")
        print(f"Area: {calc['total_area_m2']:.4f} m2  |  Perimeter: {calc['total_perimeter_m']:.2f} m")
        print("=" * 50)

        save_output(str(output_path), best_placements, stats)
        print(f"Result saved: {output_path}")

    elif args.mode == "calculator":
        calc = calculate_material(shapes, config)
        print(json.dumps(calc, indent=2, ensure_ascii=False))
        save_output(str(output_path), [], calc)


if __name__ == "__main__":
    main()
