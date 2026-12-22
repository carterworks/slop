import { client } from "@gbsp/frame/vite";
import { defineConfig } from "vite";

export default defineConfig(client({ id: "animal-well", documents: ["slots", "map"] }));
