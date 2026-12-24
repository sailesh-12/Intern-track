/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        parchment: '#efeadd',
        ink: '#2d3235',
        mute: '#5a5f63',
        brick: '#c24b46',
        tang: '#d67035',
        mustard: '#e8b056',
        forest: '#1d8f6d',
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
        display: ['"Space Grotesk"', '"JetBrains Mono"', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        'hard-2': '2px 2px 0 0 #2d3235',
        'hard-sm': '4px 4px 0 0 #2d3235',
        hard: '5px 5px 0 0 #2d3235',
        'hard-lg': '8px 8px 0 0 #2d3235',
        soft: '6px 6px 0 0 rgba(45, 50, 53, 0.2)',
        mustard: '8px 8px 0 0 #e8b056',
        'mustard-sm': '4px 4px 0 0 #e8b056',
        brick: '10px 10px 0 0 #c24b46',
        green: '5px 5px 0 0 #1d8f6d',
        'green-sm': '3px 3px 0 0 #1d8f6d',
      },
    },
  },
  plugins: [],
};
