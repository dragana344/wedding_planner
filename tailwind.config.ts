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
      fontFamily: {
        display: ["var(--font-sans)"],
      },
    },
  },
  plugins: [],
};
export default config;
