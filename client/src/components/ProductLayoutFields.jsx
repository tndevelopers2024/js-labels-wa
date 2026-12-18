import React from 'react';

// 1UPS … 20UPS and 1A … 20A
const MAX_OPTIONS = 20;
export const UPS_OPTIONS = Array.from({ length: MAX_OPTIONS }, (_, i) => i + 1);
export const ACROSS_OPTIONS = Array.from({ length: MAX_OPTIONS }, (_, i) => i + 1);

export const SPACING_OPTIONS = [
  { value: 'with', label: 'With Spacing' },
  { value: 'without', label: 'Without Spacing' }
];

export const formatUps = (n) => `${Number(n) > 0 ? Number(n) : 1}UPS`;
export const formatAcross = (n) => `${Number(n) > 0 ? Number(n) : 1}A`;
export const formatSpacing = (v) => (v === 'with' ? 'With Spacing' : 'Without Spacing');

/** "2UPS · With Spacing · 3A" */
export const formatLayout = (p) =>
  `${formatUps(p?.ups)} · ${formatSpacing(p?.spacing)} · ${formatAcross(p?.across)}`;

export const DEFAULT_LAYOUT = { ups: 1, spacing: 'without', across: 1 };

const selectClass =
  'w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500 cursor-pointer';

/**
 * UPS / Spacing / Across inputs used by the Add/Edit Product form
 * and the inline "Create New Product" form in the order modal.
 */
export function LayoutFields({ value, onChange }) {
  const ups = Number(value?.ups) || 1;
  const across = Number(value?.across) || 1;
  const spacing = value?.spacing === 'with' ? 'with' : 'without';
  const set = (patch) => onChange({ ups, across, spacing, ...patch });

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div>
        <label className="block text-[11px] font-bold text-slate-700 mb-1">UPS</label>
        <select value={ups} onChange={(e) => set({ ups: Number(e.target.value) })} className={selectClass}>
          {UPS_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {formatUps(n)}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-[11px] font-bold text-slate-700 mb-1">Spacing</label>
        <select value={spacing} onChange={(e) => set({ spacing: e.target.value })} className={selectClass}>
          {SPACING_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-[11px] font-bold text-slate-700 mb-1">Across</label>
        <select value={across} onChange={(e) => set({ across: Number(e.target.value) })} className={selectClass}>
          {ACROSS_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {formatAcross(n)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** Compact read-only chips: [2UPS] [With Spacing] [3A] */
export function LayoutBadges({ product, className = '' }) {
  const chip = 'px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold whitespace-nowrap';
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <span className={chip}>{formatUps(product?.ups)}</span>
      <span className={chip}>{formatSpacing(product?.spacing)}</span>
      <span className={chip}>{formatAcross(product?.across)}</span>
    </div>
  );
}
