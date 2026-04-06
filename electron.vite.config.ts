import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, "main/index.ts")
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          preload: path.resolve(__dirname, "main/preload.ts")
        }
      }
    }
  },
  renderer: {
    root: path.resolve(__dirname, "renderer"),
    build: {
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, "renderer/index.html")
        }
      }
    },
    plugins: [react()],
    resolve: {
      alias: {
        "@soniox-lab": path.resolve(__dirname, "../soniox-react-lab/src/components/soniox"),
        // Force single instance of react and soniox to avoid duplicate context
        "react": path.resolve(__dirname, "node_modules/react"),
        "react-dom": path.resolve(__dirname, "node_modules/react-dom"),
        "@soniox/react": path.resolve(__dirname, "node_modules/@soniox/react"),
        "@soniox/client": path.resolve(__dirname, "node_modules/@soniox/client")
      }
    }
  }
});
