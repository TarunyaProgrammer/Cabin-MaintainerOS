import React, { useState } from 'react';

interface AvatarProps {
  login: string;
  url?: string | null;
  size?: number;
  className?: string;
}

const HOST = 'https://avatars.githubusercontent.com/';

/** Decorative: the name always stands next to it or in the label of its parent. */
export const Avatar: React.FC<AvatarProps> = ({ login, url, size = 24, className = '' }) => {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const style = { width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) };
  if (!url?.startsWith(HOST) || failedUrl === url) {
    return (
      <span
        aria-hidden
        style={style}
        className={`inline-flex shrink-0 items-center justify-center rounded-full bg-zinc-200 font-medium uppercase leading-none text-zinc-800 ${className}`}
      >
        {login.replace(/[^a-z0-9]/gi, '').slice(0, 2)}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      draggable={false}
      onError={() => setFailedUrl(url)}
      style={style}
      className={`shrink-0 rounded-full bg-zinc-200 object-cover ${className}`}
    />
  );
};

interface AvatarStackProps {
  people: { login: string; avatarUrl?: string }[];
  size?: number;
  max?: number;
  className?: string;
}

export const AvatarStack: React.FC<AvatarStackProps> = ({ people, size = 28, max = 4, className = '' }) => (
  <span className="flex items-center" title={people.map((person) => person.login).join(', ')}>
    <span className="sr-only">{people.map((person) => person.login).join(', ')}</span>
    {people.slice(0, max).map((person, i) => (
      <span key={person.login} className={`rounded-full ${i > 0 ? '-ml-2' : ''} ${className}`}>
        <Avatar login={person.login} url={person.avatarUrl} size={size} className="block" />
      </span>
    ))}
    {people.length > max && (
      <span aria-hidden className="ml-1.5 text-xs tabular-nums">
        +{people.length - max}
      </span>
    )}
  </span>
);
