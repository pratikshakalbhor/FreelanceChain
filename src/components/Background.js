import { useTheme } from "../context/ThemeContext";

export default function Background() {
  const { isDark } = useTheme();
  // Phase 7A: remove particle/neon/space background; keep calm light base.
  return (
    <div
      aria-hidden="true"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 0,
        pointerEvents: "none",
        background: isDark
          ? "linear-gradient(180deg, #0F1A1D 0%, #122226 100%)"
          : "linear-gradient(180deg, #F6FAFA 0%, #F3F8F7 100%)",
      }}
    />
  );
}
