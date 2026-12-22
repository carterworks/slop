import { client } from "@gbsp/frame/vite";
import { defineConfig } from "vite";

export default defineConfig(client({ id: "big-walk", documents: ["state", "puzzles", "stations", "saved", "island-tile"] }));
