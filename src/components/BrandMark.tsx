import { useState } from 'react';
import { BookOpen } from 'lucide-react';

export function BrandCrest({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="14" fill="#0B1F3A" />
      <path d="M32 13L11 23.5L32 34L53 23.5L32 13Z" fill="#C8A24A" />
      <path
        d="M18 30.5V42.5C18 46.6 24.3 50 32 50C39.7 50 46 46.6 46 42.5V30.5L32 37.5L18 30.5Z"
        fill="#FFFFFF"
        fillOpacity="0.95"
      />
      <path d="M51 25V39" stroke="#C8A24A" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="51" cy="41.5" r="2.5" fill="#C8A24A" />
    </svg>
  );
}

interface SmartImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
}

export function SmartImage({ src, alt, className = 'w-full h-full object-cover', fallbackTitle }: SmartImageProps) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0B1F3A] via-[#112A4E] to-[#1A3A68] text-white p-6 text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <BookOpen className="w-8 h-8 text-[#C8A24A] mb-3" strokeWidth={1.5} />
        <p className="font-display text-sm font-medium text-white/90 max-w-xs">
          {fallbackTitle || alt}
        </p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
