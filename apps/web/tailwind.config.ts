import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        navy: {
          DEFAULT: "#172B4D",
          50: "#F4F6F9",
          100: "#E9EDF2",
          200: "#D3DBE5",
          700: "#223B64",
          800: "#1C3256",
          900: "#172B4D",
          950: "#0F1C33",
        },
        primary: {
          DEFAULT: "#172B4D",
          hover: "#0F1C33",
        },
        secondary: {
          DEFAULT: "#202938",
          hover: "#152238",
        },
        brand: {
          DEFAULT: "#F36B21",
          50: "#FEF7F2",
          100: "#FDEEE5",
          200: "#FCD8C6",
          400: "#F68B4D",
          500: "#F36B21",
          600: "#E0550B",
          700: "#BA4405",
        },
        accent: {
          DEFAULT: "#F36B21",
          hover: "#E0550B",
          subtle: "#FEF7F2",
        },
        surface: {
          DEFAULT: "#FFFFFF",
          secondary: "#F7F8FA",
          muted: "#F0F2F5",
        },
        slate: {
          850: "#152238",
          900: "#202938",
        },
        emerald: {
          DEFAULT: "#16865B",
          50: "#ECFDF5",
          600: "#16865B",
          700: "#116846",
        },
        border: {
          DEFAULT: "#E5E7EB",
          subtle: "#E5E7EB",
          muted: "#F0F2F5",
        },
      },
      textColor: {
        primary: "#202938",
        secondary: "#667085",
        muted: "#98A2B3",
      },
      fontFamily: {
        sans: [
          "Inter",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
        heading: [
          "Manrope",
          "Inter",
          "-apple-system",
          "BlinkMacSystemFont",
          "sans-serif",
        ],
      },
      boxShadow: {
        subtle: "0 1px 2px 0 rgba(16, 24, 40, 0.05)",
        card: "0 1px 3px 0 rgba(16, 24, 40, 0.06), 0 1px 2px -1px rgba(16, 24, 40, 0.04)",
        dropdown: "0 10px 15px -3px rgba(16, 24, 40, 0.08), 0 4px 6px -4px rgba(16, 24, 40, 0.03)",
      },
      borderRadius: {
        lg: "0.5rem",
        xl: "0.75rem",
        "2xl": "1rem",
      },
    },
  },
  plugins: [],
};

export default config;
