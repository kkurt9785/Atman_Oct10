import type { Config } from 'tailwindcss';
import { brand, statusScales } from './brand-palette';

// 40대+ 시니어 친화 토큰: 큰 글씨·고대비·넉넉한 여백 (토스 시니어 UX 참고)
export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './brand-palette.ts'],
  theme: {
    extend: {
      colors: {
        ...brand,         // 남보라 primary·상태 4색 — brand-palette.ts (근무자 앱과 같은 값)
        ...statusScales,
        surface: '#FFFFFF',     // sticky 헤더 등 불투명 표면
      },
      boxShadow: {
        card: '0 1px 3px rgba(25,31,40,0.08)',
        btn: '0 4px 12px rgba(74,47,208,0.25)',
      },
      fontSize: {
        // rem 기반 → 큰글씨 토글(root 16→20px) 시 전체 ×1.25 확대
        label: ['0.875rem', '1.4'],
        body: ['1rem', '1.6'],
        title: ['1.25rem', '1.35'],
        display: ['1.75rem', '1.25'],
        money: ['1.75rem', '1.2'],
      },
      borderRadius: { xl: '16px', '2xl': '22px', '3xl': '28px' },
      minHeight: { tap: '56px' },   // 최소 터치 영역
      maxWidth: { app: '480px' },   // 모바일 우선 폭
    },
  },
  plugins: [],
} satisfies Config;
