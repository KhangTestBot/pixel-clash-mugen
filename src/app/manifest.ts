import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PIXEL CLASH: MUGEN ONLINE",
    short_name: "PIXEL CLASH",
    description:
      "2D Anime Pixel Fighting Game with 60Hz Rollback Netcode & Crossplay (PC + Mobile).",
    start_url: "/",
    display: "fullscreen",
    orientation: "landscape",
    background_color: "#0b0c0e",
    theme_color: "#0b0c0e",
    categories: ["games", "action"],
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
