import type { Config } from 'tailwindcss';
import { brand, statusScales } from './brand-palette';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './brand-palette.ts'],
  theme: {
    extend: {
      colors: {
        ...brand,
        ...statusScales,
        card: '#FFFFFF',
      },
      fontFamily: {
        sans: ['Pretendard', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
      borderRadius: {
        card: '16px',
        btn: '12px',
      },
      boxShadow: {
        card: '0 4px 16px rgba(0,0,0,0.04)',
        btn: '0 4px 12px rgba(74,47,208,0.25)',
      },
      maxWidth: {
        app: '390px',
      },
    },
  },
  plugins: [],
};
export default config;
