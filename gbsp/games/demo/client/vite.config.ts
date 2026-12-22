import { client } from "@gbsp/frame/vite";
import { defineConfig } from "vite";

export default defineConfig(client({ id: "demo", documents: ["state", "places", "playthroughs", "quests"] }));
