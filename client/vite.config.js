import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "");

  const API_BASE = env.VITE_API_URL || "http://127.0.0.1:3333";
  const csp = command === "build"
    ? "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http://127.0.0.1:3333; media-src 'self' data: blob: https: http://127.0.0.1:3333; font-src 'self' data: https:; connect-src 'self' https: http://127.0.0.1:3333; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'"
    : "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' http://localhost:*; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http:; media-src 'self' data: blob: https: http:; font-src 'self' data: https:; connect-src 'self' https: http: ws://localhost:*; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'";
  const contentSecurityPolicy = {
    name: "smartstock-content-security-policy",
    transformIndexHtml(html) {
      return html.replace(
        "</head>",
        `    <meta http-equiv="Content-Security-Policy" content="${csp}" />\n  </head>`
      );
    },
  };

  return {
    /* 🔥 CRITICAL FIX FOR ELECTRON */
    base: env.VITE_ASSET_BASE || "./",

    plugins: [react(), contentSecurityPolicy],

    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },

    optimizeDeps: {},

    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: API_BASE,
          changeOrigin: true,
        },
      },
    },

    build: {
      outDir: "dist",
      manifest: true,

      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ["react", "react-dom"],
          },
        },
      },

      chunkSizeWarningLimit: 1000,
    },
  };
});