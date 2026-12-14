import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';

import { cn } from '@/lib/utils';

/** A password field also gets an eye button that shows or hides what was typed. */
const Input = React.forwardRef(({ className, type, ...props }, ref) => {
  const [shown, setShown] = React.useState(false);
  const password = type === 'password';
  const input = (
    <input
      type={password && shown ? 'text' : type}
      className={cn(
        'flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm ring-offset-background transition-[border-color,box-shadow] duration-150 hover:border-foreground/30 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        password && 'pr-11',
        className,
      )}
      ref={ref}
      {...props}
    />
  );
  if (!password) return input;
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="relative">
      {input}
      {/* Named by hidden text, not aria-label, so "Password" still finds only the field. */}
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-pressed={shown}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon className="size-4" aria-hidden="true" />
        <span className="sr-only">Show password</span>
      </button>
    </div>
  );
});
Input.displayName = 'Input';

export { Input };
