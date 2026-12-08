import {
  fp,
  GROUND_SCREEN_Y,
  INTERNAL_HEIGHT,
  INTERNAL_WIDTH,
  STAGE_HALF_WIDTH,
  toPx,
} from "@/engine/fixed";
import type { CameraState } from "@/engine/types";

export interface StageDef {
  readonly id: "shibuya_rooftop" | "sakura_dojo" | "crater_wasteland" | "final_valley";
  readonly name: string;
  readonly subtitle: string;
  readonly bgmTheme: "shibuya" | "sakura" | "crater" | "final_valley";
  readonly skyColor: string;
  readonly floorColor: string;
  readonly accentColor: string;
}

export const STAGE_LIST: readonly StageDef[] = [
  {
    id: "shibuya_rooftop",
    name: "SHIBUYA ROOFTOP",
    subtitle: "TWILIGHT METROPOLIS",
    bgmTheme: "shibuya",
    skyColor: "#1a1428",
    floorColor: "#242936",
    accentColor: "#f59e0b",
  },
  {
    id: "sakura_dojo",
    name: "SAKURA DOJO",
    subtitle: "CRIMSON BLOSSOM COURTYARD",
    bgmTheme: "sakura",
    skyColor: "#161b2e",
    floorColor: "#3b2c24",
    accentColor: "#f472b6",
  },
  {
    id: "crater_wasteland",
    name: "CRATER WASTELAND",
    subtitle: "CATACLYSMIC GROUND ZERO",
    bgmTheme: "crater",
    skyColor: "#111921",
    floorColor: "#29221e",
    accentColor: "#22d3ee",
  },
  {
    id: "final_valley",
    name: "FINAL VALLEY",
    subtitle: "STATUES OF LEGENDS WATERFALL",
    bgmTheme: "final_valley",
    skyColor: "#0c1426",
    floorColor: "#173454",
    accentColor: "#38bdf8",
  },
] as const;

export const STAGE_REGISTRY: Readonly<Record<string, StageDef>> = {
  shibuya_rooftop: STAGE_LIST[0],
  sakura_dojo: STAGE_LIST[1],
  crater_wasteland: STAGE_LIST[2],
  final_valley: STAGE_LIST[3],
};

interface PrebakedStageLayers {
  farSky: HTMLCanvasElement;
  midBackdrop: HTMLCanvasElement;
}

const stageCache = new Map<string, PrebakedStageLayers>();

function getPrebakedStageLayers(stageId: string): PrebakedStageLayers {
  const existing = stageCache.get(stageId);
  if (existing) return existing;

  const farW = 580;
  const farH = 220;
  const farSky = document.createElement("canvas");
  farSky.width = farW;
  farSky.height = farH;
  const fctx = farSky.getContext("2d");

  const midW = 720;
  const midH = 190;
  const midBackdrop = document.createElement("canvas");
  midBackdrop.width = midW;
  midBackdrop.height = midH;
  const mctx = midBackdrop.getContext("2d");

  if (fctx && mctx) {
    fctx.imageSmoothingEnabled = false;
    mctx.imageSmoothingEnabled = false;

    if (stageId === "sakura_dojo") {
      // Stepped pixel twilight sky bands
      const bands = ["#121629", "#1a2038", "#262b47", "#3b3554", "#59415c"];
      bands.forEach((col, idx) => {
        fctx.fillStyle = col;
        fctx.fillRect(0, idx * 44, farW, 45);
      });
      // Pixel Full Moon
      fctx.fillStyle = "#fef3c7";
      fctx.fillRect(410, 26, 36, 36);
      fctx.fillStyle = "#fde68a";
      fctx.fillRect(414, 30, 28, 28);

      // Distant Mt. Fuji & mountain ridge
      fctx.fillStyle = "#1e2238";
      for (let x = 0; x < farW; x += 4) {
        const h = Math.max(12, 68 - Math.abs(x - 290) * 0.34);
        fctx.fillRect(x, farH - h, 4, h);
      }
      fctx.fillStyle = "#e2e8f0";
      for (let x = 266; x <= 314; x += 4) {
        const capH = Math.max(4, 18 - Math.abs(x - 290) * 0.5);
        fctx.fillRect(x, farH - 68 + (18 - capH), 4, capH);
      }

      // Mid layer: Wooden Dojo Wall + Shoji Screens + Cherry Blossom Canopies
      mctx.fillStyle = "#241b18";
      mctx.fillRect(140, 56, 440, 134);
      // Tiled Roof Eaves
      mctx.fillStyle = "#141824";
      mctx.fillRect(118, 40, 484, 20);
      mctx.fillStyle = "#334155";
      for (let x = 122; x < 598; x += 14) {
        mctx.fillRect(x, 42, 10, 14);
      }
      // Illuminated Shoji Panels
      for (let sx = 176; sx <= 500; sx += 64) {
        mctx.fillStyle = "#451a03";
        mctx.fillRect(sx - 2, 78, 44, 76);
        mctx.fillStyle = "#fde68a";
        mctx.fillRect(sx, 80, 40, 72);
        mctx.fillStyle = "#78350f";
        mctx.fillRect(sx + 19, 80, 2, 72);
        mctx.fillRect(sx, 104, 40, 2);
        mctx.fillRect(sx, 128, 40, 2);
      }
      // Left & Right Sakura Trees
      for (const tx of [74, 636]) {
        mctx.fillStyle = "#3f2722";
        mctx.fillRect(tx - 8, 68, 16, 122);
        const clusters = [
          [-28, 48, 46, 30],
          [0, 36, 48, 32],
          [-16, 22, 42, 28],
        ];
        for (const [ox, oy, cw, ch] of clusters) {
          mctx.fillStyle = "#be185d";
          mctx.fillRect(tx + ox, oy, cw, ch);
          mctx.fillStyle = "#f472b6";
          mctx.fillRect(tx + ox + 4, oy + 2, cw - 8, ch - 8);
          mctx.fillStyle = "#fbcfe8";
          mctx.fillRect(tx + ox + 8, oy + 4, cw - 18, ch - 16);
        }
      }
    } else if (stageId === "crater_wasteland") {
      // Stormy Finale Sky
      const bands = ["#0b1017", "#131d27", "#1b2a36", "#29353c", "#3f2e2b"];
      bands.forEach((col, idx) => {
        fctx.fillStyle = col;
        fctx.fillRect(0, idx * 44, farW, 45);
      });
      // Distant jagged spires
      fctx.fillStyle = "#161920";
      for (let x = 0; x < farW; x += 22) {
        const spireH = 30 + ((x * 37) % 65);
        fctx.fillRect(x, farH - spireH, 18, spireH);
      }
      // Mid layer: Shattered canyon monoliths & glowing magma seam
      mctx.fillStyle = "#1f1918";
      for (let x = 0; x < midW; x += 36) {
        const h = 44 + ((x * 19) % 58);
        mctx.fillRect(x, midH - h, 30, h);
        mctx.fillStyle = "#332926";
        mctx.fillRect(x + 2, midH - h, 8, h);
        mctx.fillStyle = "#1f1918";
      }
      mctx.fillStyle = "#ea580c";
      mctx.fillRect(0, midH - 6, midW, 4);
      mctx.fillStyle = "#fde047";
      for (let x = 16; x < midW; x += 48) {
        mctx.fillRect(x, midH - 5, 22, 2);
      }
    } else if (stageId === "final_valley") {
      // Stormy Twilight Anime Gorge Sky
      const bands = ["#080d1a", "#0f172a", "#172554", "#1e3a5f", "#334155"];
      bands.forEach((col, idx) => {
        fctx.fillStyle = col;
        fctx.fillRect(0, idx * 44, farW, 45);
      });
      // Dramatic storm clouds & break of moonlight
      fctx.fillStyle = "#94a3b8";
      fctx.fillRect(268, 20, 44, 4);
      fctx.fillStyle = "#e2e8f0";
      fctx.fillRect(280, 14, 20, 20);
      fctx.fillStyle = "#0f172a";
      fctx.fillRect(0, 76, 165, 144);
      fctx.fillRect(415, 76, 165, 144);
      // Distant gorge walls
      fctx.fillStyle = "#1e293b";
      for (let x = 0; x < 190; x += 14) {
        fctx.fillRect(x, 68 + (x % 3) * 8, 12, farH);
      }
      for (let x = 390; x < farW; x += 14) {
        fctx.fillRect(x, 68 + (x % 3) * 8, 12, farH);
      }

      // Mid layer: Central Roaring Waterfall Gorge + Twin Monumental Stone Statues!
      // Deep canyon rock flanks
      mctx.fillStyle = "#1e293b";
      mctx.fillRect(0, 32, 250, 158);
      mctx.fillRect(470, 32, 250, 158);
      // Central Waterfall Base Column
      mctx.fillStyle = "#0284c7";
      mctx.fillRect(250, 22, 220, 168);
      mctx.fillStyle = "#38bdf8";
      for (let wx = 264; wx < 458; wx += 18) {
        mctx.fillRect(wx, 24, 8, 166);
      }
      mctx.fillStyle = "#bae6fd";
      for (let wx = 282; wx < 444; wx += 32) {
        mctx.fillRect(wx, 24, 4, 166);
      }

      // Left Legendary Stone Statue (facing right across the waterfall)
      mctx.fillStyle = "#334155";
      mctx.fillRect(142, 42, 74, 148); // Body / Robe torso
      mctx.fillRect(154, 14, 44, 30); // Head & hair crest
      mctx.fillRect(198, 72, 46, 18); // Extended stone hand sign!
      mctx.fillStyle = "#475569";
      mctx.fillRect(150, 46, 52, 140);
      mctx.fillRect(160, 18, 32, 22);
      mctx.fillStyle = "#64748b";
      mctx.fillRect(196, 74, 44, 6);
      mctx.fillRect(162, 24, 24, 4); // Brow highlight

      // Right Legendary Stone Statue (facing left across the waterfall)
      mctx.fillStyle = "#334155";
      mctx.fillRect(504, 42, 74, 148);
      mctx.fillRect(522, 14, 44, 30);
      mctx.fillRect(476, 72, 46, 18); // Opposing stone hand sign!
      mctx.fillStyle = "#475569";
      mctx.fillRect(518, 46, 52, 140);
      mctx.fillRect(528, 18, 32, 22);
      mctx.fillStyle = "#64748b";
      mctx.fillRect(480, 74, 44, 6);
      mctx.fillRect(534, 24, 24, 4);

      // Waterfall Mist Base
      mctx.fillStyle = "rgba(186, 230, 253, 0.55)";
      mctx.fillRect(220, midH - 18, 280, 18);
    } else {
      // Shibuya Rooftop at Dusk (Default)
      const bands = ["#121024", "#1f1836", "#392249", "#692c4f", "#9e4747", "#d97736"];
      bands.forEach((col, idx) => {
        fctx.fillStyle = col;
        fctx.fillRect(0, idx * 37, farW, 38);
      });

      // Distant Tokyo Tower pixel silhouette
      fctx.fillStyle = "#dc2626";
      fctx.fillRect(284, 48, 6, 110);
      fctx.fillRect(278, 96, 18, 62);
      fctx.fillStyle = "#f8fafc";
      fctx.fillRect(284, 72, 6, 10);
      fctx.fillRect(280, 114, 14, 8);

      // Far city skyline + lit pixel windows
      for (let x = 10; x < farW; x += 34) {
        const bh = 55 + ((x * 29) % 75);
        fctx.fillStyle = "#141624";
        fctx.fillRect(x, farH - bh, 28, bh);
        fctx.fillStyle = (x / 34) % 2 === 0 ? "#fde047" : "#38bdf8";
        for (let wy = farH - bh + 8; wy < farH - 10; wy += 10) {
          for (let wx = x + 4; wx < x + 24; wx += 7) {
            if ((wx + wy) % 3 !== 0) {
              fctx.fillRect(wx, wy, 3, 4);
            }
          }
        }
      }

      // Mid layer: Closer Shibuya Neon Billboards + Rooftop Chain Fence
      for (let x = 30; x < midW; x += 110) {
        mctx.fillStyle = "#0f131d";
        mctx.fillRect(x, 68, 72, 122);
        // Neon arcade sign frame
        const signColor = (x / 110) % 2 === 0 ? "#e11d48" : "#0284c7";
        mctx.fillStyle = signColor;
        mctx.fillRect(x + 8, 78, 56, 28);
        mctx.fillStyle = "#090a10";
        mctx.fillRect(x + 10, 80, 52, 24);
        mctx.fillStyle = "#fde047";
        mctx.fillRect(x + 16, 86, 40, 4);
        mctx.fillRect(x + 16, 94, 26, 4);
      }

      // Rooftop safety fence posts & mesh rail
      mctx.fillStyle = "#334155";
      mctx.fillRect(0, midH - 36, midW, 3);
      mctx.fillRect(0, midH - 18, midW, 2);
      for (let fx = 0; fx < midW; fx += 32) {
        mctx.fillRect(fx, midH - 38, 3, 38);
      }
    }
  }

  const built = { farSky, midBackdrop };
  stageCache.set(stageId, built);
  return built;
}

export function renderParallaxStage(
  ctx: CanvasRenderingContext2D,
  stageId: string,
  camera: CameraState,
  frame: number,
  shakeX: number,
  shakeY: number,
): void {
  const stage = STAGE_REGISTRY[stageId] ?? STAGE_LIST[0];
  const layers = getPrebakedStageLayers(stage.id);
  const zoom = camera.zoomPermille / 1000;
  const camPxX = toPx(camera.x);
  const camPxY = toPx(camera.y);
  const floorScreenY = Math.round(GROUND_SCREEN_Y + camPxY * zoom * 0.35 + shakeY);

  // 1. Base Sky Fill
  ctx.fillStyle = stage.skyColor;
  ctx.fillRect(0, 0, INTERNAL_WIDTH, INTERNAL_HEIGHT);

  // 2. Far Parallax Layer (0.22x camera scroll)
  const farScrollX = Math.round(-50 - camPxX * 0.22 + shakeX * 0.3);
  const farScrollY = Math.round(floorScreenY - 210);
  ctx.drawImage(layers.farSky, farScrollX, farScrollY);

  // Crater Wasteland periodic distant lightning bolt
  if (stage.id === "crater_wasteland" && frame % 140 < 5) {
    ctx.fillStyle = "#e0f2fe";
    const lx = 140 + ((frame * 53) % 200);
    ctx.fillRect(lx, 12, 3, 38);
    ctx.fillRect(lx - 8, 48, 10, 3);
    ctx.fillRect(lx - 8, 50, 3, 44);
  }

  // 3. Mid Parallax Layer (0.55x camera scroll)
  const midScrollX = Math.round(-120 - camPxX * 0.55 + shakeX * 0.6);
  const midScrollY = Math.round(floorScreenY - layers.midBackdrop.height);
  ctx.drawImage(layers.midBackdrop, midScrollX, midScrollY);

  // Final Valley animated waterfall foam streaks & mist billows
  if (stage.id === "final_valley") {
    const fallLeft = midScrollX + 258;
    ctx.fillStyle = "rgba(224, 242, 254, 0.72)";
    for (let s = 0; s < 14; s++) {
      const fx = fallLeft + ((s * 17) % 196);
      const fy = midScrollY + 26 + ((frame * 3 + s * 23) % 150);
      ctx.fillRect(fx, fy, 4, 14);
    }
    // Rising mist puffs at base of waterfall
    ctx.fillStyle = "rgba(186, 230, 253, 0.38)";
    for (let m = 0; m < 8; m++) {
      const mx = fallLeft - 14 + m * 28 + Math.round(Math.sin((frame + m * 12) * 0.08) * 6);
      const my = floorScreenY - 12 - ((frame + m * 7) % 10);
      ctx.fillRect(mx, my, 24, 10);
    }
  }

  // Crater Wasteland floating levitating rocks
  if (stage.id === "crater_wasteland") {
    for (let r = 0; r < 6; r++) {
      const bob = Math.round(Math.sin((frame + r * 25) * 0.06) * 5);
      const rx = Math.round(60 + r * 74 - camPxX * 0.65);
      const ry = floorScreenY - 58 - (r % 3) * 22 + bob;
      ctx.fillStyle = "#292524";
      ctx.fillRect(rx, ry, 14, 10);
      ctx.fillStyle = "#57534e";
      ctx.fillRect(rx + 2, ry + 1, 8, 3);
    }
  }

  // 4. Stage Ground Deck (1.0x world scroll)
  ctx.fillStyle = stage.floorColor;
  ctx.fillRect(0, floorScreenY, INTERNAL_WIDTH, INTERNAL_HEIGHT - floorScreenY);

  // Crisp Top Floor Curb & Perspective Tile Lines
  ctx.fillStyle = stage.accentColor;
  ctx.fillRect(0, floorScreenY, INTERNAL_WIDTH, 2);

  const worldToScreenX = (wx: number) =>
    Math.round(toPx(wx - camera.x) * zoom + INTERNAL_WIDTH / 2 + shakeX);

  ctx.fillStyle = "rgba(255, 255, 255, 0.10)";
  for (let gx = -360; gx <= 360; gx += 36) {
    const sx = worldToScreenX(fp(gx));
    ctx.fillRect(sx, floorScreenY + 3, 2, INTERNAL_HEIGHT - floorScreenY);
  }

  // Final Valley shimmering water surface ripples across floor
  if (stage.id === "final_valley") {
    ctx.fillStyle = "rgba(125, 211, 252, 0.25)";
    for (let w = 0; w < 10; w++) {
      const rx = ((w * 61 + frame * 2) % (INTERNAL_WIDTH + 40)) - 20;
      const ry = floorScreenY + 6 + (w % 4) * 8;
      ctx.fillRect(rx, ry, 24, 2);
    }
  }

  // Stage Left & Right Corner Pillars
  for (const wallWx of [-STAGE_HALF_WIDTH, STAGE_HALF_WIDTH]) {
    const wx = worldToScreenX(wallWx);
    ctx.fillStyle = "#090a10";
    ctx.fillRect(wx - 4, floorScreenY - 120, 8, 122);
    ctx.fillStyle = stage.accentColor;
    ctx.fillRect(wx - 2, floorScreenY - 118, 4, 118);
  }

  // 5. Foreground Ambient Particles (Sakura Petals / Final Valley Rain / Shibuya Beacons)
  if (stage.id === "sakura_dojo") {
    for (let p = 0; p < 22; p++) {
      const px = ((p * 67 + frame * (1 + (p % 2))) % (INTERNAL_WIDTH + 40)) - 20;
      const py = (p * 31 + Math.floor(frame * 0.9)) % (floorScreenY + 12);
      ctx.fillStyle = p % 2 === 0 ? "#f472b6" : "#fbcfe8";
      ctx.fillRect(px, py, 3, 2);
    }
  } else if (stage.id === "final_valley") {
    ctx.fillStyle = "rgba(186, 230, 253, 0.42)";
    for (let r = 0; r < 24; r++) {
      const rx = (((r * 53 - frame * 2) % INTERNAL_WIDTH) + INTERNAL_WIDTH) % INTERNAL_WIDTH;
      const ry = (r * 29 + frame * 5) % (floorScreenY + 6);
      ctx.fillRect(rx, ry, 1, 7);
    }
  } else if (stage.id === "shibuya_rooftop" && Math.floor(frame / 24) % 2 === 0) {
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(farScrollX + 285, farScrollY + 44, 4, 4);
  }
}
