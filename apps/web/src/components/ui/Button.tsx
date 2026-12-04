import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";

const buttonVariants = cva(
  "inline-flex items-center justify-center font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 select-none active:scale-[0.98]",
  {
    variants: {
      variant: {
        default:
          "bg-navy-900 text-white hover:bg-navy-950 focus-visible:ring-navy-900 shadow-subtle",
        primary:
          "bg-navy-900 text-white hover:bg-navy-950 focus-visible:ring-navy-900 shadow-subtle",
        secondary:
          "bg-slate-800 text-white hover:bg-slate-900 focus-visible:ring-slate-800 shadow-subtle",
        accent:
          "bg-brand-500 text-white hover:bg-brand-600 focus-visible:ring-brand-500 shadow-glow",
        outline:
          "border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 focus-visible:ring-slate-400",
        ghost:
          "text-slate-700 hover:bg-slate-100 hover:text-slate-900 focus-visible:ring-slate-300",
        destructive:
          "bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-500 shadow-subtle",
        success:
          "bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:ring-emerald-500 shadow-subtle",
      },
      size: {
        sm: "h-9 rounded-lg px-3 text-xs gap-1.5",
        md: "h-11 rounded-xl px-5 text-sm gap-2",
        lg: "min-h-[48px] h-12 rounded-2xl px-6 py-3 text-base gap-2.5 font-semibold",
        icon: "h-10 w-10 rounded-xl",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  isLoading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, isLoading, children, disabled, ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || isLoading}
        {...props}
      >
        {isLoading && <Loader2 className="h-4 w-4 animate-spin text-current" />}
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";
