import type { CSSProperties } from 'react';
import { avatarStyle, initials } from '../lib/format';

export function Avatar({
  name,
  avatar,
  size = 36,
  presence,
  className = '',
}: {
  name: string;
  avatar?: string | null;
  size?: number;
  presence?: 'online' | 'away' | 'busy' | 'offline';
  className?: string;
}) {
  const image = avatar?.startsWith('data:image/') ? avatar : null;
  return (
    <span
      className={`avatar ${image ? 'avatar-has-image' : ''} ${className}`}
      style={{
        ...(image ? {} : avatarStyle(avatar)),
        width: size,
        height: size,
        fontSize: Math.max(8, size * 0.32),
      } as CSSProperties}
      aria-hidden="true"
    >
      {image ? <img className="avatar-image" src={image} alt="" /> : initials(name)}
      {presence ? <i className={`presence ${presence === 'online' ? '' : presence}`} /> : null}
    </span>
  );
}
