import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        shell: "rgb(var(--bg-shell-rgb) / <alpha-value>)",
        page: "rgb(var(--bg-page-rgb) / <alpha-value>)",
        surface: "rgb(var(--bg-surface-rgb) / <alpha-value>)",
        raised: "rgb(var(--bg-raised-rgb) / <alpha-value>)",
        hairline: "var(--border-hairline)",
        strong: "var(--border-strong)",
        fg: "rgb(var(--fg-primary-rgb) / <alpha-value>)",
        "fg-secondary": "rgb(var(--fg-secondary-rgb) / <alpha-value>)",
        "fg-muted": "rgb(var(--fg-muted-rgb) / <alpha-value>)",
        accent: "rgb(var(--accent-rgb) / <alpha-value>)",
        "accent-hover": "rgb(var(--accent-hover-rgb) / <alpha-value>)",
        "accent-subtle": "var(--accent-subtle)",
        "accent-ink": "rgb(var(--accent-ink-rgb) / <alpha-value>)",
        cta: "rgb(var(--cta-bg-rgb) / <alpha-value>)",
        "cta-fg": "rgb(var(--cta-fg-rgb) / <alpha-value>)",
        "cta-hover": "rgb(var(--cta-hover-rgb) / <alpha-value>)",
        positive: "rgb(var(--positive-rgb) / <alpha-value>)",
        "positive-subtle": "var(--positive-subtle)",
        negative: "rgb(var(--negative-rgb) / <alpha-value>)",
        "negative-subtle": "var(--negative-subtle)",
        warn: "rgb(var(--warn-rgb) / <alpha-value>)",
        "warn-border": "var(--warn-border)",
        "warn-subtle": "var(--warn-subtle)",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      transitionTimingFunction: {
        unslop: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
    },
  },
  plugins: [],
};

export default config;
