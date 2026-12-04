import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // GitHub Pages serve o site em /chat-simples/ — sem isto os assets
  // saem como /assets/... e dão 404.
  base: "/chat-simples/",
  plugins: [react()],
});
