"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/utils";

interface LogoProps {
  variant?: "full" | "mark" | "icon" | "full-shadow";
  size?: "sm" | "md" | "lg" | "xl";
  href?: string;
  className?: string;
  invertOnDark?: boolean;
}

export const Logo: React.FC<LogoProps> = ({
  variant = "full",
  size = "md",
  href = "/",
  className,
  invertOnDark = false,
}) => {
  const content = (() => {
    if (variant === "full") {
      const heightMap = {
        sm: 32,
        md: 42,
        lg: 52,
        xl: 64,
      };
      const widthMap = {
        sm: 140,
        md: 185,
        lg: 230,
        xl: 280,
      };

      return (
        <div className={cn("relative flex items-center shrink-0", className)}>
          <Image
            src="/logo.png"
            alt="KaamConnection"
            width={widthMap[size]}
            height={heightMap[size]}
            className={cn(
              "h-auto object-contain transition-transform group-hover:scale-[1.02]",
              invertOnDark && "brightness-0 invert drop-shadow-md"
            )}
            priority
          />
        </div>
      );
    }

    if (variant === "full-shadow") {
      const heightMap = {
        sm: 36,
        md: 46,
        lg: 56,
        xl: 70,
      };
      const widthMap = {
        sm: 150,
        md: 195,
        lg: 240,
        xl: 295,
      };

      return (
        <div className={cn("relative flex items-center shrink-0", className)}>
          <Image
            src="/logo-with-shadow.png"
            alt="KaamConnection"
            width={widthMap[size]}
            height={heightMap[size]}
            className={cn(
              "h-auto object-contain transition-transform group-hover:scale-[1.02]",
              invertOnDark && "brightness-0 invert drop-shadow-md"
            )}
            priority
          />
        </div>
      );
    }

    if (variant === "mark") {
      const sizeMap = {
        sm: 32,
        md: 44,
        lg: 56,
        xl: 72,
      };

      return (
        <div
          className={cn(
            "relative flex items-center justify-center shrink-0 transition-transform group-hover:scale-105",
            className
          )}
        >
          <Image
            src="/logo-3d.png"
            alt="KaamConnection"
            width={sizeMap[size]}
            height={sizeMap[size]}
            className="object-contain drop-shadow-sm"
            priority
          />
        </div>
      );
    }

    // Default icon
    const iconSizeMap = {
      sm: 32,
      md: 40,
      lg: 52,
      xl: 64,
    };

    return (
      <div
        className={cn(
          "relative flex items-center justify-center rounded-2xl overflow-hidden shadow-sm shrink-0 transition-transform group-hover:scale-105",
          className
        )}
      >
        <Image
          src="/app-icon.png"
          alt="KaamConnection App Icon"
          width={iconSizeMap[size]}
          height={iconSizeMap[size]}
          className="object-cover"
          priority
        />
      </div>
    );
  })();

  if (href) {
    return (
      <Link href={href} className="inline-flex items-center group">
        {content}
      </Link>
    );
  }

  return content;
};
