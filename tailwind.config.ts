import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        gold: {
          light: "#FBF2DF",
          DEFAULT: "#C9992F",
          dark: "#8A6A22",
        },
      },
      // The scale of app/globals.css.
      fontSize: {
        xs: ["var(--fs-xs)", "1.35"],
        sm: ["var(--fs-md)", "1.45"],
        base: ["var(--fs-lg)", "1.5"],
        lg: ["var(--fs-xl)", "1.5"],
        xl: ["var(--fs-xl)", "1.4"],
        "2xl": ["var(--fs-2xl)", "1.35"],
      },
      fontFamily: {
        display: ["var(--font-sans)"],
      },
    },
  },
  plugins: [],
};
export default config;
