import { client } from "@gbsp/frame/vite";
import { defineConfig } from "vite";

export default defineConfig(client({ id: "cyberpunk-2077", documents: ["playthroughs", "quests", "character", "map", "live"] }));
