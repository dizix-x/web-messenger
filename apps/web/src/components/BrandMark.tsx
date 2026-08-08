export function BrandMark({ size = 64, withWordmark = false }: { size?: number; withWordmark?: boolean }) {
  const logoH = Math.round(size * 0.85);
  return (
    <div className="brand-mark" style={{ display: "inline-flex", alignItems: "center", gap: "0.85rem" }}>
      <img
        src="/logo.png"
        alt="Logos"
        width={size}
        height={logoH}
        style={{
          width: size,
          height: logoH,
          objectFit: "contain",
          filter: "drop-shadow(0 0 22px rgba(167,139,250,0.4))",
        }}
      />
      {withWordmark && (
        <div style={{ lineHeight: 1.1 }}>
          <div
            style={{
              fontWeight: 700,
              letterSpacing: "0.06em",
              fontSize: size >= 72 ? "1.55rem" : size >= 48 ? "1.25rem" : "1.1rem",
            }}
          >
            LOGOS
          </div>
          <div
            className="brand-tagline"
            style={{ color: "var(--text-muted)", fontSize: "0.75rem", letterSpacing: "0.04em" }}
          >
            ЗАЩИЩЁННЫЙ МЕССЕНДЖЕР
          </div>
        </div>
      )}
    </div>
  );
}
