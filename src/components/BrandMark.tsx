import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { ResponsiveImageAsset } from '../lib/constants';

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
  src?: string;
  asset?: ResponsiveImageAsset;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  priority?: boolean;
  width?: number;
  height?: number;
  caption?: string;
}

export function SmartImage({
  src,
  asset,
  alt,
  className = 'w-full h-full object-cover',
  fallbackTitle,
  priority = false,
  width,
  height,
  caption,
}: SmartImageProps) {
  const [failed, setFailed] = useState(false);

  const imgSrc = asset?.jpg || src || '';
  const imgWidth = asset?.width || width;
  const imgHeight = asset?.height || height;

  if (failed || !imgSrc) {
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

  const mediaElement = asset ? (
    <picture className="block w-full h-full">
      <source type="image/avif" srcSet={asset.avifSrcSet} sizes={asset.sizes} />
      <source type="image/webp" srcSet={asset.webpSrcSet} sizes={asset.sizes} />
      <img
        src={asset.jpg}
        alt={alt}
        width={imgWidth}
        height={imgHeight}
        loading={priority ? 'eager' : 'lazy'}
        decoding={priority ? 'sync' : 'async'}
        fetchPriority={priority ? 'high' : 'auto'}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={className}
      />
    </picture>
  ) : (
    <img
      src={imgSrc}
      alt={alt}
      width={imgWidth}
      height={imgHeight}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      fetchPriority={priority ? 'high' : 'auto'}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );

  if (caption) {
    return (
      <figure className="relative w-full h-full m-0">
        {mediaElement}
        <figcaption className="absolute bottom-0 inset-x-0 bg-[#0B1F3A]/80 backdrop-blur-[2px] text-white/90 text-[11px] px-3 py-1.5 leading-snug">
          {caption}
        </figcaption>
      </figure>
    );
  }

  return mediaElement;
}
