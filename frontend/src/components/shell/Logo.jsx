import { cn } from '@/lib/utils';

/**
 * Brand logo. One file per theme: the dark one lightens the navy parts so they stay visible.
 * `compact` renders only the mark (used when the sidebar is collapsed). Size the full logo by
 * height through `imgClassName`; the width follows.
 */
export function Logo({ className, imgClassName = 'h-6', compact = false }) {
  const name = compact ? 'logo-mark' : 'logo';
  const ext = compact ? 'svg' : 'png';
  const size = compact ? { width: 666, height: 317 } : { width: 800, height: 128 };
  const img = cn('w-auto max-w-none shrink-0', compact ? 'h-[1.125rem]' : imgClassName);
  return (
    <span className={cn('inline-flex items-center', className)}>
      <img src={`/${name}-light.${ext}`} alt="YuktiOps" {...size} className={cn(img, 'dark:hidden')} />
      <img src={`/${name}-dark.${ext}`} alt="YuktiOps" {...size} className={cn(img, 'hidden dark:block')} />
    </span>
  );
}
