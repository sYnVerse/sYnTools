import './persian-font.css';
import type { GlobalThemeOverrides } from 'naive-ui';

export const lightThemeOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#be123cFF',
    primaryColorHover: '#e11d48FF',
    primaryColorPressed: '#9f1239FF',
    primaryColorSuppl: '#e11d48FF',
    // Keep <body> the same color as the Layout background: Safari 26+ ignores
    // theme-color and derives its browser chrome tint from the body background.
    bodyColor: '#f1f5f9',
  },

  Menu: {
    itemHeight: '32px',
  },

  Layout: { color: '#f1f5f9' },

  AutoComplete: {
    peers: {
      InternalSelectMenu: { height: '500px' },
    },
  },
};

export const darkThemeOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#fb7185FF',
    primaryColorHover: '#fda4afFF',
    primaryColorPressed: '#e11d48FF',
    primaryColorSuppl: '#f43f5eFF',
    // Match the Layout background (see lightThemeOverrides.common.bodyColor)
    bodyColor: '#1c1c1c',
  },

  Notification: {
    color: '#333333',
  },

  AutoComplete: {
    peers: {
      InternalSelectMenu: { height: '500px', color: '#1e1e1e' },
    },
  },

  Menu: {
    itemHeight: '32px',
  },

  Layout: {
    color: '#1c1c1c',
    siderColor: '#232323',
    siderBorderColor: 'transparent',
  },

  Card: {
    color: '#232323',
    borderColor: '#282828',
  },

  Table: {
    tdColor: '#232323',
    thColor: '#353535',
  },
};

const PERSIAN_FONT = "'Vazirmatn Variable', system-ui, -apple-system, 'Segoe UI', sans-serif";
const PERSIAN_CODE_FONT = "'Vazirmatn Arabic', v-mono, SFMono-Regular, Menlo, Consolas, Courier, monospace";

/** The font for Persian and Arabic. It is part of the app, and browsers only download it once a text uses it. */
export function withPersianFont(overrides: GlobalThemeOverrides): GlobalThemeOverrides {
  return {
    ...overrides,
    common: { ...overrides.common, fontFamily: PERSIAN_FONT, fontFamilyMono: PERSIAN_CODE_FONT },
  };
}
