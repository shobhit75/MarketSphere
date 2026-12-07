import type { Config } from "tailwindcss";

// Design tokens. Palette: deep teal ink, cool mist background, saffron for the one action colour.
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#10303A",
        mist: "#F1F4F6",
        line: "#D5DDE2",
        muted: "#53666F",
        saffron: { DEFAULT: "#E8A200", dark: "#B87E00" },
        danger: "#B3261E",
        ok: "#1E7A4C",
      },
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        body: ["var(--font-body)", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
export default config;
