interface AntigravityMarkProps {
  className?: string;
  spinning?: boolean;
}

export function AntigravityMark({
  className = "w-6 h-6",
  spinning = false,
}: AntigravityMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`${className} ${spinning ? "animate-spin" : ""}`}
      style={spinning ? { animationDuration: "2.4s" } : undefined}
    >
      <circle
        cx="16"
        cy="16"
        r="13"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="1.75"
      />
      <path
        d="M16 5.5L23.5 22.5L16 18.2L8.5 22.5L16 5.5Z"
        fill="currentColor"
      />
      <circle cx="16" cy="23.5" r="1.75" fill="currentColor" fillOpacity="0.6" />
    </svg>
  );
}
