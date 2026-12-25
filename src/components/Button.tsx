import type { ButtonHTMLAttributes, Ref } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  ref?: Ref<HTMLButtonElement>;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink font-semibold hover:bg-accent-hover active:opacity-90',
  secondary:
    'border border-border bg-surface-elevated text-text font-medium hover:bg-hover hover:border-border-strong active:bg-base',
  ghost:
    'text-text-secondary font-medium hover:bg-hover hover:text-text active:bg-base',
  danger:
    'border border-error/40 bg-error/10 text-error font-medium hover:bg-error/20 active:bg-error/25',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-7 px-2.5 text-xs rounded-md',
  md: 'h-9 px-4 text-[13px] rounded-md',
  lg: 'h-10 px-4 text-sm rounded-md',
};

export function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  className = '',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 transition-colors duration-150 disabled:pointer-events-none disabled:opacity-40 ${sizeClasses[size]} ${variantClasses[variant]} ${className}`}
      {...props}
    />
  );
}
