/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        amoled: "#080B12",
        surface: "#111827",
        accent: "#6366F1",
        secondary: "#06B6D4",
        success: "#22C55E",
        ink: "#F8FAFC",
      },
    },
  },
  plugins: [],
};
