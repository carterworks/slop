import type { SVGProps } from "react"

type IconProps = SVGProps<SVGSVGElement>

const base = { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": true } as const

export const BackIcon = (p: IconProps) => (
  <svg {...base} {...p}>
    <path d="M10.5 2.5 L5 8 L10.5 13.5" fill="none" stroke="currentColor" strokeWidth="2.6" />
  </svg>
)

export const ForwardIcon = (p: IconProps) => (
  <svg {...base} {...p}>
    <path d="M5.5 2.5 L11 8 L5.5 13.5" fill="none" stroke="currentColor" strokeWidth="2.6" />
  </svg>
)

export const ReloadIcon = (p: IconProps) => (
  <svg {...base} {...p}>
    <path d="M13 8 A5 5 0 1 1 11.5 4.4" fill="none" stroke="#2c8a2c" strokeWidth="2.2" />
    <path d="M9 1.5 L13.5 2.5 L12.5 7 Z" fill="#2c8a2c" />
  </svg>
)

export const StopIcon = (p: IconProps) => (
  <svg {...base} {...p}>
    <circle cx="8" cy="8" r="6.5" fill="#d23a2a" stroke="#8a1a10" />
    <path d="M5.3 5.3 L10.7 10.7 M10.7 5.3 L5.3 10.7" stroke="#fff" strokeWidth="2" />
  </svg>
)

export const HomeIcon = (p: IconProps) => (
  <svg {...base} {...p}>
    <path d="M1.5 8 L8 2 L14.5 8" fill="none" stroke="#5b3a12" strokeWidth="1.6" />
    <path d="M3.5 7.5 V14 H12.5 V7.5 L8 3.5 Z" fill="#f0d9a0" stroke="#5b3a12" />
    <rect x="6.6" y="9.5" width="2.8" height="4.5" fill="#a8452a" />
  </svg>
)

export const LockIcon = (p: IconProps) => (
  <svg {...base} {...p}>
    <path d="M5 7 V5 A3 3 0 0 1 11 5 V7" fill="none" stroke="#8a6d00" strokeWidth="1.6" />
    <rect x="3.5" y="7" width="9" height="7" rx="1" fill="#f5cf38" stroke="#8a6d00" />
  </svg>
)

export const CloseIcon = (p: IconProps) => (
  <svg {...base} width={10} height={10} {...p}>
    <path d="M3 3 L13 13 M13 3 L3 13" stroke="currentColor" strokeWidth="2.4" />
  </svg>
)

export const PlusIcon = (p: IconProps) => (
  <svg {...base} {...p}>
    <path d="M8 3 V13 M3 8 H13" stroke="currentColor" strokeWidth="2" />
  </svg>
)

export const MenuIcon = (p: IconProps) => (
  <svg {...base} {...p}>
    <path d="M2 4 H14 M2 8 H14 M2 12 H14" stroke="currentColor" strokeWidth="2" />
  </svg>
)

export const TractorIcon = (p: IconProps) => (
  <svg {...base} viewBox="0 0 20 16" width={20} {...p}>
    <rect x="3" y="5" width="9" height="5" fill="#2f9e2f" stroke="#0b3d0b" />
    <rect x="8" y="1.5" width="4" height="4" fill="#bfe8ff" stroke="#0b3d0b" />
    <rect x="12" y="7" width="5" height="3" fill="#2f9e2f" stroke="#0b3d0b" />
    <circle cx="6" cy="12" r="3.2" fill="#222" stroke="#000" />
    <circle cx="6" cy="12" r="1.2" fill="#f5cf38" />
    <circle cx="15.5" cy="12.5" r="2.2" fill="#222" stroke="#000" />
    <circle cx="15.5" cy="12.5" r="0.8" fill="#f5cf38" />
  </svg>
)

export const StarIcon = (p: IconProps) => (
  <svg {...base} {...p}>
    <path
      d="M8 1 L10 6 L15 6 L11 9.5 L12.5 15 L8 11.8 L3.5 15 L5 9.5 L1 6 L6 6 Z"
      fill="#f5cf38"
      stroke="#9a7a00"
    />
  </svg>
)

export const Throbber = ({ spinning, ...p }: IconProps & { spinning: boolean }) => (
  <svg {...base} width={20} height={20} viewBox="0 0 20 20" {...p}>
    <g
      style={
        spinning
          ? { transformOrigin: "10px 10px", animation: "throb 0.9s steps(8) infinite" }
          : undefined
      }
    >
      {Array.from({ length: 8 }, (_, i) => (
        <rect
          key={i}
          x="9"
          y="1.5"
          width="2"
          height="5"
          rx="1"
          fill={spinning ? "#3a62b8" : "#9aa0ab"}
          opacity={spinning ? 0.25 + (i / 8) * 0.75 : 0.6}
          transform={`rotate(${i * 45} 10 10)`}
        />
      ))}
    </g>
  </svg>
)
