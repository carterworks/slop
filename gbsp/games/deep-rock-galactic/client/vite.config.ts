import { client } from "@gbsp/frame/vite";
import { defineConfig } from "vite";

export default defineConfig(client({ id: "deep-rock-galactic", documents: ["progress"] }));
