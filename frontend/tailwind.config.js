/** @type {import('tailwindcss').Config} */
export default {
    darkMode: ["class"],
    content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
  	extend: {
  		borderRadius: {
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)'
  		},
  		fontFamily: {
  			sans: ['"Figtree Variable"', 'system-ui', 'sans-serif'],
  			display: ['"Gabarito Variable"', 'system-ui', 'sans-serif']
  		},
  		colors: {
  			// The brand palette. Every page was written with Tailwind's slate
  			// (neutrals) and teal (accent), so those two names are redefined
  			// here instead of editing a thousand class names. Green, amber, red
  			// and sky keep their usual meaning: success, warning, error, info.
  			butter: { DEFAULT: '#ffd55a', soft: '#fff1c2', hover: '#ffe07f' },
  			lilac: '#efe5f7',
  			plum: { DEFAULT: '#3b1238', light: '#5a2355' },
  			slate: {
  				50: '#faf7fa', 100: '#f4eef3', 200: '#e8dfe7', 300: '#d3c4d1',
  				400: '#857083', 500: '#6b566a', 600: '#5a4659', 700: '#472f46',
  				800: '#5a2355', 900: '#3b1238', 950: '#2a0d28'
  			},
  			teal: {
  				50: '#f8f3fb', 100: '#efe5f7', 200: '#dfcbee', 300: '#c9a6e0',
  				400: '#a974c9', 500: '#8f4a97', 600: '#7b2d74', 700: '#5a2355',
  				800: '#4a1a46', 900: '#3b1238', 950: '#2a0d28'
  			},
  			background: 'hsl(var(--background))',
  			foreground: 'hsl(var(--foreground))',
  			card: {
  				DEFAULT: 'hsl(var(--card))',
  				foreground: 'hsl(var(--card-foreground))'
  			},
  			popover: {
  				DEFAULT: 'hsl(var(--popover))',
  				foreground: 'hsl(var(--popover-foreground))'
  			},
  			primary: {
  				DEFAULT: 'hsl(var(--primary))',
  				foreground: 'hsl(var(--primary-foreground))'
  			},
  			secondary: {
  				DEFAULT: 'hsl(var(--secondary))',
  				foreground: 'hsl(var(--secondary-foreground))'
  			},
  			muted: {
  				DEFAULT: 'hsl(var(--muted))',
  				foreground: 'hsl(var(--muted-foreground))'
  			},
  			accent: {
  				DEFAULT: 'hsl(var(--accent))',
  				foreground: 'hsl(var(--accent-foreground))'
  			},
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive))',
  				foreground: 'hsl(var(--destructive-foreground))'
  			},
  			border: 'hsl(var(--border))',
  			input: 'hsl(var(--input))',
  			ring: 'hsl(var(--ring))',
  			chart: {
  				'1': 'hsl(var(--chart-1))',
  				'2': 'hsl(var(--chart-2))',
  				'3': 'hsl(var(--chart-3))',
  				'4': 'hsl(var(--chart-4))',
  				'5': 'hsl(var(--chart-5))'
  			}
  		}
  	}
  },
  plugins: [require("tailwindcss-animate")],
}
