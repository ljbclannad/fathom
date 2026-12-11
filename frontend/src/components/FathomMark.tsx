export function FathomMark({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Geometric sonar / sounding depth mark: precision rings + plumb depth line */}
      <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.6" strokeOpacity="0.35" />
      <circle cx="12" cy="12" r="5.5" stroke="currentColor" strokeWidth="1.6" strokeOpacity="0.72" />
      <line x1="12" y1="2.75" x2="12" y2="9.2" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="12" cy="12" r="2.1" fill="currentColor" />
      <line x1="12" y1="14.8" x2="12" y2="21.25" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeDasharray="1.5 2.2" />
    </svg>
  );
}
