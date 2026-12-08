import { KAIRO_DEF } from "@/engine/sampleFighter";
import type { FighterDef } from "@/engine/types";
import { AKIRA_DEF } from "./akira";
import { GOJO_DEF } from "./gojo";
import { GOKU_DEF } from "./goku";
import { ICHIGO_DEF } from "./ichigo";
import { LUFFY_DEF } from "./luffy";
import { NARUTO_DEF } from "./naruto";
import { RENJI_DEF } from "./renji";
import { SASUKE_DEF } from "./sasuke";
import { YUKI_DEF } from "./yuki";

export {
  GOKU_DEF,
  NARUTO_DEF,
  LUFFY_DEF,
  ICHIGO_DEF,
  SASUKE_DEF,
  GOJO_DEF,
  KAIRO_DEF,
  RENJI_DEF,
  AKIRA_DEF,
  YUKI_DEF,
};

export const FIGHTER_LIST: readonly FighterDef[] = [
  GOKU_DEF,
  NARUTO_DEF,
  LUFFY_DEF,
  ICHIGO_DEF,
  SASUKE_DEF,
  GOJO_DEF,
  KAIRO_DEF,
  RENJI_DEF,
  AKIRA_DEF,
  YUKI_DEF,
] as const;

export const FIGHTER_REGISTRY: Readonly<Record<string, FighterDef>> = {
  goku: GOKU_DEF,
  naruto: NARUTO_DEF,
  luffy: LUFFY_DEF,
  ichigo: ICHIGO_DEF,
  sasuke: SASUKE_DEF,
  gojo: GOJO_DEF,
  kairo: KAIRO_DEF,
  renji: RENJI_DEF,
  akira: AKIRA_DEF,
  yuki: YUKI_DEF,
};
