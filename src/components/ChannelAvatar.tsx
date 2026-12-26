import { useEffect, useState } from 'react';

interface ChannelAvatarProps {
  src?: string;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ChannelAvatarProps['size']>, string> = {
  xs: 'h-5 w-5 text-[10px]',
  sm: 'h-7 w-7 text-[11px]',
  md: 'h-10 w-10 text-sm',
  lg: 'h-14 w-14 text-lg',
};

export function ChannelAvatar({ src, name, size = 'md', className = '' }: ChannelAvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  const dim = SIZE_CLASSES[size];

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className={`${dim} rounded-full object-cover border border-[#1E2636] bg-[#131926] shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      aria-label={name}
      className={`${dim} flex items-center justify-center rounded-full border border-[#1E2636] bg-[#131926] font-bold text-sky-400 shrink-0 ${className}`}
    >
      {initial}
    </div>
  );
}
