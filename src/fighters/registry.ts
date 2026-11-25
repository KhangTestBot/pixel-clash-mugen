import { KAIRO_DEF } from "@/engine/sampleFighter";
import type { FighterDef } from "@/engine/types";
import { AKIRA_DEF } from "./akira";
import { GOKU_DEF } from "./goku";
import { NARUTO_DEF } from "./naruto";
import { RENJI_DEF } from "./renji";
import { YUKI_DEF } from "./yuki";

export { GOKU_DEF, NARUTO_DEF, KAIRO_DEF, RENJI_DEF, AKIRA_DEF, YUKI_DEF };

export const FIGHTER_LIST: readonly FighterDef[] = [
  GOKU_DEF,
  NARUTO_DEF,
  KAIRO_DEF,
  RENJI_DEF,
  AKIRA_DEF,
  YUKI_DEF,
] as const;

export const FIGHTER_REGISTRY: Readonly<Record<string, FighterDef>> = {
  goku: GOKU_DEF,
  naruto: NARUTO_DEF,
  kairo: KAIRO_DEF,
  renji: RENJI_DEF,
  akira: AKIRA_DEF,
  yuki: YUKI_DEF,
};
