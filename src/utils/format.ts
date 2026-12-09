import type React from 'react';

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val < 10 && i > 0 ? val.toFixed(1) : Math.round(val)} ${units[i]}`;
}

export function formatPlaytime(seconds: number): string {
  if (!seconds || seconds < 60) return '< 1 min';
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hours === 0) return `${mins} min`;
  return `${hours}h ${mins}m`;
}

export function formatDateTime(iso?: string): string {
  if (!iso) return 'Nunca';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `game-${Date.now()}`
  );
}

export const COVER_PRESETS = [
  'linear-gradient(135deg, #0b2a6f 0%, #1d63dc 48%, #f59e0b 100%)',
  'linear-gradient(135deg, #4c1d95 0%, #7c3aed 45%, #06b6d4 100%)',
  'linear-gradient(135deg, #064e3b 0%, #059669 55%, #fbbf24 100%)',
  'linear-gradient(135deg, #3b0764 0%, #9333ea 50%, #e11d48 100%)',
  'linear-gradient(135deg, #991b1b 0%, #dc2626 52%, #2563eb 100%)',
  'linear-gradient(135deg, #0f172a 0%, #0284c7 55%, #38bdf8 100%)',
];

export function getCoverStyle(coverColor: string, coverUrl?: string): React.CSSProperties {
  if (coverUrl && coverUrl.trim()) {
    return {
      background: coverColor,
      backgroundImage: `url("${coverUrl.trim()}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    };
  }
  return { background: coverColor };
}
