import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "react-vendor",
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/
            },
            {
              name: "firebase-webchannel",
              test: /[\\/]node_modules[\\/]@firebase[\\/]webchannel-wrapper[\\/]/
            },
            {
              name: "firebase-firestore",
              test: /[\\/]node_modules[\\/]@firebase[\\/]firestore[\\/]/
            },
            {
              name: "firebase-database",
              test: /[\\/]node_modules[\\/]@firebase[\\/]database[\\/]/
            },
            {
              name: "firebase-auth",
              test: /[\\/]node_modules[\\/]@firebase[\\/]auth[\\/]/
            },
            {
              name: "firebase-core",
              test: /[\\/]node_modules[\\/](firebase|@firebase)[\\/]/
            }
          ]
        }
      }
    }
  }
});
