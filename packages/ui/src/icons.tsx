import type { ReactNode } from 'react';

const iconProps = {
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export interface BrandIconPreset {
  key: string;
  label: string;
  render: (size?: number) => ReactNode;
}

/** 供「系统配置 → 图标设置」选用的 6 款内置矢量品牌图标。 */
export const BRAND_ICON_PRESETS: BrandIconPreset[] = [
  {
    key: 'cube',
    label: '魔方',
    render: (size = 16) => (
      <svg {...iconProps} width={size} height={size}>
        <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" />
        <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
      </svg>
    ),
  },
  {
    key: 'sparkles',
    label: '星芒',
    render: (size = 16) => (
      <svg {...iconProps} width={size} height={size}>
        <path d="M12 3l2.2 6.2L20.5 11l-6.3 2.2L12 19.5l-2.2-6.3L3.5 11l6.3-1.8L12 3Z" />
      </svg>
    ),
  },
  {
    key: 'shield',
    label: '盾牌',
    render: (size = 16) => (
      <svg {...iconProps} width={size} height={size}>
        <path d="M12 3 4 7v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V7l-8-4Z" />
        <path d="m9.5 12 2 2 3.5-4" />
      </svg>
    ),
  },
  {
    key: 'layers',
    label: '叠层',
    render: (size = 16) => (
      <svg {...iconProps} width={size} height={size}>
        <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
        <path d="m3 12 9 4.5 9-4.5" />
        <path d="m3 16.5 9 4.5 9-4.5" />
      </svg>
    ),
  },
  {
    key: 'compass',
    label: '罗盘',
    render: (size = 16) => (
      <svg {...iconProps} width={size} height={size}>
        <circle cx="12" cy="12" r="9" />
        <path d="m16 8-2.5 5.5L8 16l2.5-5.5L16 8Z" />
      </svg>
    ),
  },
  {
    key: 'bolt',
    label: '闪电',
    render: (size = 16) => (
      <svg {...iconProps} width={size} height={size}>
        <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
      </svg>
    ),
  },
];

export function renderBrandIcon(
  logoType: 'text' | 'preset' | 'url' | undefined,
  logoValue: string | undefined,
  fallbackTitle: string,
  size = 28,
): ReactNode {
  if (logoType === 'url' && logoValue) {
    return (
      <img
        src={logoValue}
        alt={fallbackTitle}
        style={{
          width: size,
          height: size,
          borderRadius: 8,
          objectFit: 'cover',
          flexShrink: 0,
        }}
      />
    );
  }
  if (logoType === 'preset' && logoValue) {
    const found = BRAND_ICON_PRESETS.find((item) => item.key === logoValue);
    if (found) {
      return (
        <span className="mg-brand-mark" style={{ width: size, height: size }}>
          {found.render(Math.round(size * 0.58))}
        </span>
      );
    }
  }
  const initial = (logoValue?.trim() || fallbackTitle.trim()).slice(0, 1) || 'M';
  return (
    <span className="mg-brand-mark" style={{ width: size, height: size }}>
      {initial}
    </span>
  );
}

/** 根据菜单 key 自动匹配轻量线性图标，确保左侧导航展开与折叠态均有清晰视觉识别。 */
export function renderMenuIcon(key: string): ReactNode {
  const lower = key.toLowerCase();

  if (lower === 'home' || lower.includes('dashboard') || lower.includes('index')) {
    return (
      <svg {...iconProps}>
        <path d="M3 10.5 12 3l9 7.5" />
        <path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />
      </svg>
    );
  }
  if (lower === 'system') {
    return (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
      </svg>
    );
  }
  if (lower.includes('setting') || lower.includes('config')) {
    return (
      <svg {...iconProps}>
        <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" />
        <path d="M1 14h6M9 8h6M17 16h6" />
      </svg>
    );
  }
  if (lower.includes('user')) {
    return (
      <svg {...iconProps}>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="3.5" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a3.5 3.5 0 0 1 0 6.75" />
      </svg>
    );
  }
  if (lower.includes('role') || lower.includes('perm')) {
    return (
      <svg {...iconProps}>
        <path d="M12 3 4 7v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V7l-8-4Z" />
        <path d="m9.5 12 2 2 3.5-4" />
      </svg>
    );
  }
  if (lower.includes('dict')) {
    return (
      <svg {...iconProps}>
        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        <path d="M9 7h6M9 11h4" />
      </svg>
    );
  }
  if (lower.includes('audit') || lower.includes('log')) {
    return (
      <svg {...iconProps}>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
        <path d="M14 2v6h6M8 13h8M8 17h5" />
      </svg>
    );
  }
  if (lower.includes('order')) {
    return (
      <svg {...iconProps}>
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 8h8M8 12h8M8 16h5" />
      </svg>
    );
  }
  if (lower.includes('report') || lower.includes('chart') || lower.includes('stat')) {
    return (
      <svg {...iconProps}>
        <path d="M4 19h16" />
        <path d="M7 16v-5M12 16V7M17 16v-3" />
      </svg>
    );
  }
  if (lower.includes('business') || lower.includes('work')) {
    return (
      <svg {...iconProps}>
        <rect x="3" y="7" width="18" height="13" rx="2" />
        <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      </svg>
    );
  }
  return (
    <svg {...iconProps}>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </svg>
  );
}
