export type FathomMascotVariant = 'radar' | 'reading';
export type FathomMascotSize = 'xs' | 'sm' | 'md' | 'lg';

interface FathomMascotProps {
  variant: FathomMascotVariant;
  size?: FathomMascotSize;
  className?: string;
  alt?: string;
}

const SIZE_CLASSES: Record<FathomMascotSize, string> = {
  xs: 'size-8 rounded-lg p-0.5',
  sm: 'h-12 w-12 rounded-xl p-1',
  md: 'h-24 w-24 rounded-2xl p-2',
  lg: 'h-32 w-32 rounded-2xl p-2.5',
};

const DEFAULT_ALT: Record<FathomMascotVariant, string> = {
  radar: 'Fathom mascot scanning signals',
  reading: 'Fathom mascot calmly reading',
};

export function FathomMascot({
  variant,
  size = 'md',
  className = '',
  alt,
}: FathomMascotProps) {
  const base = import.meta.env.BASE_URL || '/';
  const src = `${base}mascot/fathom-${variant}.png`;

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center select-none bg-gradient-to-br from-white via-sky-50/75 to-blue-50/80 ring-1 ring-slate-200/85 shadow-xs dark:from-zinc-100 dark:via-sky-50 dark:to-blue-100/90 dark:ring-white/20 dark:shadow-[0_12px_28px_-14px_rgba(0,0,0,0.75)] ${SIZE_CLASSES[size]} ${className}`.trim()}
    >
      <img
        src={src}
        alt={alt ?? DEFAULT_ALT[variant]}
        width={512}
        height={512}
        decoding="async"
        draggable={false}
        className="h-full w-full object-contain"
      />
    </span>
  );
}
